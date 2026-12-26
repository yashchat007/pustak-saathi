"use client";

import { useEffect, useRef, useState } from "react";
import { AudioPlayer } from "@/components/AudioPlayer";
import {
  HeadphonesIcon,
  OpenBookQuoteIcon,
  SparkAskIcon,
  SpinnerIcon,
  detectQuoteLang,
} from "@/components/Icons";
import { MicButton } from "@/components/MicButton";
import type { AskResponse, TtsResponse } from "@/lib/contracts";
import { LONG_BOOK_ASK_CHARS } from "@/lib/text-utils";
import { flowCopy, userFacingError } from "@/lib/flow-copy";
import { bilingual, uiCopy } from "@/lib/ui-copy";

const ASK_TIMEOUT_MS = 50_000;
const LONG_ASK_TIMEOUT_MS = 120_000;

type AskPanelProps = {
  fileHash: string;
  bookText: string;
  title: string;
  language?: string;
  onAnswerReady?: () => void;
  onPlayingChange?: (playing: boolean) => void;
};

async function readError(response: Response, fallback: string, language = "hi"): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return userFacingError(data.error ?? fallback, language, fallback);
  } catch {
    return fallback;
  }
}

export function AskPanel({ fileHash, bookText, title, language = "hi", onAnswerReady, onPlayingChange }: AskPanelProps) {
  const copy = uiCopy(language);
  const flow = flowCopy(language);
  const askError = bilingual(copy.couldNotAsk, "Could not ask the book.");
  const speakError = bilingual(copy.couldNotSpeakAnswer, "Could not speak the answer.");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<AskResponse | null>(null);
  const [audio, setAudio] = useState<TtsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyMode, setBusyMode] = useState<"short" | "explain" | "audio" | null>(null);
  const [error, setError] = useState("");
  const [lastQuestion, setLastQuestion] = useState("");
  const longBook = bookText.length > LONG_BOOK_ASK_CHARS;
  const [preparing, setPreparing] = useState(longBook);
  const audioRequest = useRef(0);
  const mountedRef = useRef(true);
  const askInFlightRef = useRef(false);
  const askGenRef = useRef(0);
  const askAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      askAbortRef.current?.abort();
      ttsAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!longBook) {
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), LONG_ASK_TIMEOUT_MS);
    void fetch("/api/prepare-ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileHash, text: bookText }),
      signal: controller.signal,
    })
      .catch(() => undefined)
      .finally(() => {
        window.clearTimeout(timer);
        if (!cancelled) {
          setPreparing(false);
        }
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [fileHash, bookText, longBook]);

  async function ask(mode: "short" | "explain") {
    if (askInFlightRef.current || busy || preparing) {
      return;
    }
    const asked = mode === "explain" ? lastQuestion || question.trim() : question.trim();
    if (!asked) {
      return;
    }
    askInFlightRef.current = true;
    const gen = ++askGenRef.current;
    audioRequest.current += 1;
    askAbortRef.current?.abort();
    ttsAbortRef.current?.abort();
    const controller = new AbortController();
    askAbortRef.current = controller;
    setBusy(true);
    setBusyMode(mode);
    setError("");
    setAudio(null);
    const timer = window.setTimeout(
      () => controller.abort(),
      longBook ? LONG_ASK_TIMEOUT_MS : ASK_TIMEOUT_MS,
    );
    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          fileHash,
          question: asked,
          text: bookText,
          mode,
          language,
          previousQuestion: lastQuestion,
          previousAnswer: answer?.found ? answer.answer : undefined,
          previousQuote: answer?.found ? answer.quote : undefined,
        }),
      });
      if (!mountedRef.current || gen !== askGenRef.current) {
        return;
      }
      if (!response.ok) {
        throw new Error(await readError(response, askError, language));
      }
      const data = (await response.json()) as AskResponse;
      if (!mountedRef.current || gen !== askGenRef.current) {
        return;
      }
      if (
        mode === "explain" &&
        data.found &&
        answer?.found &&
        data.answer.trim().length <= answer.answer.trim().length
      ) {
        throw new Error(
          flow.longerExplanationMissing,
        );
      }
      setAnswer(data);
      setLastQuestion(asked);
      if (data.found) {
        onAnswerReady?.();
      }
    } catch (caught) {
      if (!mountedRef.current || gen !== askGenRef.current) {
        return;
      }
      if (caught instanceof Error && caught.name === "AbortError") {
        setError(
          mode === "explain"
            ? flow.explainTimeout
            : flow.answerTimeout,
        );
      } else {
        setError(caught instanceof Error ? caught.message : askError);
      }
    } finally {
      window.clearTimeout(timer);
      if (askAbortRef.current === controller) {
        askAbortRef.current = null;
      }
      askInFlightRef.current = false;
      if (mountedRef.current && gen === askGenRef.current) {
        setBusy(false);
        setBusyMode(null);
      }
    }
  }

  async function playAnswer() {
    if (!answer?.found || !answer.answer || askInFlightRef.current || busy) {
      return;
    }
    askInFlightRef.current = true;
    const gen = audioRequest.current;
    ttsAbortRef.current?.abort();
    const controller = new AbortController();
    ttsAbortRef.current = controller;
    setBusy(true);
    setBusyMode("audio");
    setError("");
    try {
      const response = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          text: answer.answer,
          fileHash,
          title,
          purpose: "answer",
          language,
        }),
      });
      if (!mountedRef.current || gen !== audioRequest.current) {
        return;
      }
      if (!response.ok) {
        throw new Error(await readError(response, speakError, language));
      }
      const data = (await response.json()) as TtsResponse;
      if (!mountedRef.current || gen !== audioRequest.current) {
        return;
      }
      setAudio(data);
    } catch (caught) {
      if (!mountedRef.current || gen !== audioRequest.current) {
        return;
      }
      if (caught instanceof Error && caught.name === "AbortError") {
        return;
      }
      setError(caught instanceof Error ? caught.message : speakError);
    } finally {
      if (ttsAbortRef.current === controller) {
        ttsAbortRef.current = null;
      }
      askInFlightRef.current = false;
      if (mountedRef.current && gen === audioRequest.current) {
        setBusy(false);
        setBusyMode(null);
      }
    }
  }

  const quoteLang = answer?.found && answer.quote ? detectQuoteLang(answer.quote, language) : undefined;

  return (
    <section className="rail-section ask-panel stack">
      <div className="section-head">
        <SparkAskIcon size={17} className="section-icon is-acoustic" />
        <h2>{bilingual(copy.askTheBook, "Ask the book")}</h2>
      </div>

      {preparing ? (
        <p className="status status-working">
          <SpinnerIcon size={14} />
          <span>{flow.preparingAsk}</span>
        </p>
      ) : null}

      <div className="ask-dock">
        <label className="quiz-label sr-only" htmlFor="ask-question">
          {copy.askTheBook}
        </label>
        <div className="ask-input-row">
          <div className="input-capsule">
            <input
              id="ask-question"
              className="capsule-input"
              value={question}
              disabled={busy || preparing}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void ask("short");
                }
              }}
            />
            <MicButton
              disabled={busy || preparing}
              engine="saaras"
              language={language}
              onTranscript={setQuestion}
              onError={setError}
            />
          </div>
          <button
            className="button ask-submit-btn"
            type="button"
            disabled={busy || preparing || !question.trim()}
            onClick={() => void ask("short")}
          >
            {busy && busyMode === "short" ? <SpinnerIcon size={14} /> : null}
            <span>{busy && busyMode === "short" ? copy.asking : copy.ask}</span>
          </button>
        </div>
      </div>

      {error ? <p className="status error">{error}</p> : null}

      {answer ? (
        <div className="ask-thread stack">
          {lastQuestion ? (
            <div className="asked-chip">
              <span>{lastQuestion}</span>
            </div>
          ) : null}

          {answer.found ? (
            <div className="ask-answer-block stack">
              <p className="summary ask-answer-text">{answer.answer}</p>

              {answer.quote.trim() ? (
                <figure className="quote-card">
                  <figcaption className="quote-source">
                    <OpenBookQuoteIcon size={13} />
                    <span className="quote-book-title">{title}</span>
                  </figcaption>
                  <blockquote className="quote" lang={quoteLang}>
                    “{answer.quote}”
                  </blockquote>
                </figure>
              ) : null}

              <div className="actions">
                <button
                  className="button secondary btn-sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void ask("explain")}
                >
                  {busy && busyMode === "explain" ? <SpinnerIcon size={13} /> : null}
                  <span>{busy && busyMode === "explain" ? copy.explaining : copy.explainThis}</span>
                </button>
                <button
                  className="button secondary btn-sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void playAnswer()}
                >
                  {busy && busyMode === "audio" ? <SpinnerIcon size={13} /> : <HeadphonesIcon size={14} />}
                  <span>{copy.playAnswer}</span>
                </button>
              </div>
            </div>
          ) : (
            <p className="status ask-not-found">
              {bilingual(copy.answerNotInBook, "The book does not contain this answer.")}
            </p>
          )}
        </div>
      ) : null}

      {audio ? (
        <AudioPlayer
          key={`${audio.hash}-${audio.parts}`}
          hash={audio.hash}
          parts={audio.parts}
          language={language}
          languageLabel={copy.yourAnswer}
          onPlayingChange={onPlayingChange}
        />
      ) : null}
    </section>
  );
}
