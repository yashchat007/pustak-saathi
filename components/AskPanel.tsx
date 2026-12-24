"use client";

import { useState } from "react";
import { AudioPlayer } from "@/components/AudioPlayer";
import { MicButton } from "@/components/MicButton";
import type { AskResponse, TtsResponse } from "@/lib/contracts";

type AskPanelProps = {
  fileHash: string;
  bookText: string;
  title: string;
};

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? "किताब से उत्तर नहीं मिला। Could not ask the book.";
  } catch {
    return "किताब से उत्तर नहीं मिला। Could not ask the book.";
  }
}

export function AskPanel({ fileHash, bookText, title }: AskPanelProps) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<AskResponse | null>(null);
  const [audio, setAudio] = useState<TtsResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lastQuestion, setLastQuestion] = useState("");

  async function ask(mode: "short" | "explain") {
    const asked = mode === "explain" ? lastQuestion || question.trim() : question.trim();
    if (!asked || busy) {
      return;
    }
    setBusy(true);
    setError("");
    setAudio(null);
    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileHash,
          question: asked,
          text: bookText,
          mode,
          previousQuestion: lastQuestion,
          previousAnswer: answer?.answer,
        }),
      });
      if (!response.ok) {
        throw new Error(await readError(response));
      }
      const data = (await response.json()) as AskResponse;
      setAnswer(data);
      setLastQuestion(asked);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "किताब से उत्तर नहीं मिला। Could not ask the book.");
    } finally {
      setBusy(false);
    }
  }

  async function playAnswer() {
    if (!answer?.answer || busy) {
      return;
    }
    setBusy(true);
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
        }),
      });
      if (!response.ok) {
        throw new Error(await readError(response));
      }
      setAudio((await response.json()) as TtsResponse);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "उत्तर की आवाज़ नहीं बन सकी। Could not speak the answer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ask stack">
      <h2>Ask the book</h2>
      <label className="quiz-label" htmlFor="ask-question">
        किताब से पूछें
      </label>
      <div className="answer-row">
        <input
          id="ask-question"
          className="quiz-input"
          value={question}
          disabled={busy}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <MicButton disabled={busy} onTranscript={setQuestion} onError={setError} />
      </div>
      <div className="actions">
        <button className="button" type="button" disabled={busy || !question.trim()} onClick={() => void ask("short")}>
          {busy ? "Asking..." : "Ask"}
        </button>
        {answer ? (
          <button className="button secondary" type="button" disabled={busy} onClick={() => void ask("explain")}>
            Explain this
          </button>
        ) : null}
        {answer ? (
          <button className="button secondary" type="button" disabled={busy} onClick={() => void playAnswer()}>
            Play answer
          </button>
        ) : null}
      </div>
      {error ? <p className="status error">{error}</p> : null}
      {answer ? (
        <div className="stack">
          <p className="summary">{answer.answer}</p>
          {answer.quote ? <p className="quote">“{answer.quote}”</p> : null}
          {!answer.found ? (
            <p className="status">इस किताब में यह उत्तर नहीं मिला। The book does not contain this answer.</p>
          ) : null}
        </div>
      ) : null}
      {audio ? <AudioPlayer key={`${audio.hash}-${audio.parts}`} hash={audio.hash} parts={audio.parts} /> : null}
    </div>
  );
}
