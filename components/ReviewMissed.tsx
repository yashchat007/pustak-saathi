"use client";

import { useEffect, useRef, useState } from "react";
import { MicButton, type MicButtonHandle } from "@/components/MicButton";
import type { GradeResponse, GradeVerdict, MissedQuestion } from "@/lib/contracts";
import { isOutputLanguageId, languageFromQuestionText } from "@/lib/languages";
import { REVIEW_FIXED_DELAY_MS, REVIEW_FIXED_MESSAGE } from "@/lib/review-copy";

type ReviewMissedProps = {
  userId: string;
  refreshKey: number;
  language?: string;
  onProgressWarning: (message: string) => void;
};

function verdictLabel(verdict: GradeVerdict): string {
  if (verdict === "correct") {
    return "सही / Correct";
  }
  if (verdict === "partly") {
    return "आंशिक रूप से सही / Partly correct";
  }
  return "गलत / Wrong";
}

function verdictClass(verdict: GradeVerdict): string {
  if (verdict === "correct") {
    return "status ok";
  }
  if (verdict === "partly") {
    return "status partly";
  }
  return "status error";
}

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? "Could not load missed questions.";
  } catch {
    return "Could not load missed questions.";
  }
}

export function ReviewMissed({
  userId,
  refreshKey,
  language = "hi",
  onProgressWarning,
}: ReviewMissedProps) {
  function missedLanguage(item: MissedQuestion): string {
    if (isOutputLanguageId(item.language)) {
      return item.language;
    }
    const detected = languageFromQuestionText(`${item.question} ${item.expected_answer}`);
    if (detected === "hi" && language === "mr") {
      return "mr";
    }
    return detected;
  }
  const [items, setItems] = useState<MissedQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState<Record<number, GradeVerdict>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [micStops, setMicStops] = useState<Record<number, number>>({});
  const [recordingIds, setRecordingIds] = useState<Record<number, boolean>>({});
  const notesRef = useRef<Record<number, GradeVerdict>>({});
  const timersRef = useRef<number[]>([]);
  const micRefs = useRef<Record<number, MicButtonHandle | null>>({});

  useEffect(() => {
    return () => {
      for (const timer of timersRef.current) {
        window.clearTimeout(timer);
      }
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    const fixedIds = Object.entries(notes)
      .filter(([, verdict]) => verdict === "correct")
      .map(([id]) => Number(id));
    if (fixedIds.length === 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      setItems((current) => current.filter((entry) => !fixedIds.includes(Number(entry.id))));
    }, REVIEW_FIXED_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [notes]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const response = await fetch(`/api/missed?user_id=${encodeURIComponent(userId)}`);
        if (!response.ok) {
          throw new Error(await readError(response));
        }
        const data = (await response.json()) as { items: MissedQuestion[]; stored: boolean };
        if (!cancelled) {
          const seen = new Set<string>();
          setItems(
            data.items
              .filter((item) => !item.fixed)
              .map((item) => ({ ...item, id: Number(item.id) }))
              .filter((item) => {
                const key = `${item.book}::${item.question}`;
                if (seen.has(key)) {
                  return false;
                }
                seen.add(key);
                return true;
              }),
          );
          if (!data.stored) {
            onProgressWarning("समीक्षा इस सत्र की याद से चल रही है। Review is using in-page memory because the database is unavailable.");
          }
        }
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Could not load missed questions.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [userId, onProgressWarning, refreshKey]);

  async function onCheck(item: MissedQuestion) {
    const id = Number(item.id);
    if (busyId === id) {
      return;
    }
    setBusyId(id);
    setError("");
    try {
      let answer = answers[id]?.trim() ?? "";
      if (micRefs.current[id]?.isRecording() || recordingIds[id]) {
        setMicStops((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
        const transcript = await micRefs.current[id]?.stop();
        if (transcript?.trim()) {
          answer = transcript.trim();
          setAnswers((current) => ({ ...current, [id]: transcript }));
        }
      }
      if (!answer) {
        return;
      }
      const response = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: item.question,
          expected: item.expected_answer,
          answer,
        }),
      });
      if (!response.ok) {
        throw new Error(await readError(response));
      }
      const data = (await response.json()) as GradeResponse;
      if (data.verdict === "correct") {
        const fixResponse = await fetch("/api/missed", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "fix", user_id: userId, id: Number(id) }),
        });
        const fixData = (await fixResponse.json()) as { stored?: boolean };
        if (!fixResponse.ok || fixData.stored === false) {
          onProgressWarning("सुधार इस पृष्ठ पर रखा गया। The fixed mark could not be saved to the database.");
        } else {
          onProgressWarning("");
        }
        notesRef.current = { ...notesRef.current, [id]: "correct" };
        setNotes((current) => ({ ...current, [id]: "correct" }));
        const timer = window.setTimeout(() => {
          setItems((current) => current.filter((entry) => Number(entry.id) !== id));
          timersRef.current = timersRef.current.filter((entry) => entry !== timer);
        }, REVIEW_FIXED_DELAY_MS);
        timersRef.current.push(timer);
      } else {
        notesRef.current = { ...notesRef.current, [id]: data.verdict };
        setNotes((current) => ({ ...current, [id]: data.verdict }));
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not check the answer.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="stack">
      <h2>Review Missed Questions</h2>
      {loading ? <p className="status">Loading missed questions...</p> : null}
      {error ? <p className="status error">{error}</p> : null}
      {!loading && items.length === 0 ? <p className="meta">No missed questions to review.</p> : null}
      {items.map((item) => {
        const id = Number(item.id);
        const verdict = notes[id];
        return (
          <div className="stack review-item" key={id}>
            <p className="meta">{item.book}</p>
            <p className="quiz-question">{item.question}</p>
            <label className="quiz-label" htmlFor={`review-answer-${id}`}>
              आपका उत्तर
            </label>
            <div className="answer-row">
              <input
                id={`review-answer-${id}`}
                className="quiz-input"
                value={answers[id] ?? ""}
                disabled={busyId === id}
                onChange={(event) =>
                  setAnswers((current) => ({ ...current, [id]: event.target.value }))
                }
              />
              <MicButton
                ref={(handle) => {
                  micRefs.current[id] = handle;
                }}
                engine="dictate"
                language={missedLanguage(item)}
                disabled={busyId === id || verdict === "correct"}
                stopSignal={micStops[id] ?? 0}
                onRecordingChange={(recording) => {
                  setRecordingIds((current) => ({ ...current, [id]: recording }));
                }}
                onTranscript={(text) => {
                  if (notesRef.current[id] === "correct") {
                    return;
                  }
                  setAnswers((current) => ({ ...current, [id]: text }));
                }}
                onError={setError}
              />
            </div>
            {verdict ? (
              <p className={verdictClass(verdict)}>
                {verdict === "correct" ? REVIEW_FIXED_MESSAGE : verdictLabel(verdict)}
              </p>
            ) : null}
            <button
              className="button"
              type="button"
              disabled={
                busyId === id ||
                verdict === "correct" ||
                (!(answers[id] ?? "").trim() && !recordingIds[id])
              }
              onClick={() => void onCheck(item)}
            >
              Check
            </button>
          </div>
        );
      })}
    </div>
  );
}
