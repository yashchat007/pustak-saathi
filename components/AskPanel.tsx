"use client";

import { useEffect, useRef, useState } from "react";
import { AudioPlayer } from "@/components/AudioPlayer";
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
};

async function readError(response: Response, fallback: string, language = "hi"): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return userFacingError(data.error ?? fallback, language, fallback);
  } catch {
    return fallback;
  }
}

export function AskPanel({ fileHash, bookText, title, language = "hi" }: AskPanelProps) {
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
    const asked = mode === "explain" ? lastQuestion || question.trim() : question.trim();
    if (!asked || busy || preparing) {
      return;
    }
    audioRequest.current += 1;
    setBusy(true);
    setBusyMode(mode);
    setError("");
    setAudio(null);
    const controller = new AbortController();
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
          previousAnswer: answer?.answer,
          previousQuote: answer?.quote,
        }),
      });
      if (!response.ok) {
        throw new Error(await readError(response, askError, language));
      }
      const data = (await response.json()) as AskResponse;
      if (
        mode === "explain" &&
        answer &&
        data.answer.trim().length <= answer.answer.trim().length
      ) {
        throw new Error(
          flow.longerExplanationMissing,
        );
      }
      setAnswer(data);
      setLastQuestion(asked);
    } catch (caught) {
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
      setBusy(false);
      setBusyMode(null);
    }
  }

  async function playAnswer() {
    if (!answer?.answer || busy) {
      return;
    }
    const gen = audioRequest.current;
    setBusy(true);
    setBusyMode("audio");
    setError("");
    try {
      const response = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: answer.answer,
          fileHash,
          title,
          purpose: "answer",
          language,
        }),
      });
      if (gen !== audioRequest.current) {
        return;
      }
      if (!response.ok) {
        throw new Error(await readError(response, speakError, language));
      }
      const data = (await response.json()) as TtsResponse;
      if (gen !== audioRequest.current) {
        return;
      }
      setAudio(data);
    } catch (caught) {
      if (gen !== audioRequest.current) {
        return;
      }
      setError(caught instanceof Error ? caught.message : speakError);
    } finally {
      if (gen === audioRequest.current) {
        setBusy(false);
        setBusyMode(null);
      }
    }
  }

  return (
    <div className="ask stack">
      <h2>{bilingual(copy.askTheBook, "Ask the book")}</h2>
      {preparing ? <p className="status">{flow.preparingAsk}</p> : null}
      <label className="quiz-label" htmlFor="ask-question">
        {copy.askTheBook}
      </label>
      <div className="answer-row">
        <input
          id="ask-question"
          className="quiz-input"
          value={question}
          disabled={busy || preparing}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <MicButton
          disabled={busy || preparing}
          engine="saaras"
          language={language}
          onTranscript={setQuestion}
          onError={setError}
        />
      </div>
      <div className="actions">
        <button
          className="button"
          type="button"
          disabled={busy || preparing || !question.trim()}
          onClick={() => void ask("short")}
        >
          {busy && busyMode === "short" ? copy.asking : copy.ask}
        </button>
        {answer ? (
          <button className="button secondary" type="button" disabled={busy} onClick={() => void ask("explain")}>
            {busy && busyMode === "explain" ? copy.explaining : copy.explainThis}
          </button>
        ) : null}
        {answer ? (
          <button className="button secondary" type="button" disabled={busy} onClick={() => void playAnswer()}>
            {copy.playAnswer}
          </button>
        ) : null}
      </div>
      {error ? <p className="status error">{error}</p> : null}
      {answer ? (
        <div className="stack">
          <p className="summary">{answer.answer}</p>
          {answer.quote ? <p className="quote">“{answer.quote}”</p> : null}
          {!answer.found ? (
            <p className="status">{bilingual(copy.answerNotInBook, "The book does not contain this answer.")}</p>
          ) : null}
        </div>
      ) : null}
      {audio ? (
        <AudioPlayer
          key={`${audio.hash}-${audio.parts}`}
          hash={audio.hash}
          parts={audio.parts}
          language={language}
          languageLabel={copy.yourAnswer}
        />
      ) : null}
    </div>
  );
}
