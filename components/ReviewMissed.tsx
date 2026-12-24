"use client";

import { useEffect, useState } from "react";
import { MicButton } from "@/components/MicButton";
import type { GradeResponse, MissedQuestion } from "@/lib/contracts";

type ReviewMissedProps = {
  userId: string;
  onProgressWarning: (message: string) => void;
};

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? "Could not load missed questions.";
  } catch {
    return "Could not load missed questions.";
  }
}

export function ReviewMissed({ userId, onProgressWarning }: ReviewMissedProps) {
  const [items, setItems] = useState<MissedQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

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
          setItems(data.items.filter((item) => !item.fixed));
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
  }, [userId, onProgressWarning]);

  async function onCheck(item: MissedQuestion) {
    const answer = answers[item.id]?.trim() ?? "";
    if (!answer) {
      return;
    }
    setBusyId(item.id);
    setError("");
    try {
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
          body: JSON.stringify({ action: "fix", user_id: userId, id: item.id }),
        });
        const fixData = (await fixResponse.json()) as { stored?: boolean };
        if (!fixResponse.ok || fixData.stored === false) {
          onProgressWarning("सुधार इस पृष्ठ पर रखा गया। The fixed mark could not be saved to the database.");
        }
        setItems((current) => current.filter((entry) => entry.id !== item.id));
        setNotes((current) => ({ ...current, [item.id]: "सही" }));
      } else {
        setNotes((current) => ({
          ...current,
          [item.id]: data.verdict === "partly" ? "आंशिक रूप से सही" : "गलत",
        }));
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
      {items.map((item) => (
        <div className="stack review-item" key={item.id}>
          <p className="meta">{item.book}</p>
          <p className="quiz-question">{item.question}</p>
          <div className="answer-row">
            <input
              className="quiz-input"
              value={answers[item.id] ?? ""}
              disabled={busyId === item.id}
              onChange={(event) =>
                setAnswers((current) => ({ ...current, [item.id]: event.target.value }))
              }
            />
            <MicButton
              disabled={busyId === item.id}
              onTranscript={(text) => setAnswers((current) => ({ ...current, [item.id]: text }))}
              onError={setError}
            />
          </div>
          {notes[item.id] ? <p className="status">{notes[item.id]}</p> : null}
          <button
            className="button"
            type="button"
            disabled={busyId === item.id || !(answers[item.id] ?? "").trim()}
            onClick={() => void onCheck(item)}
          >
            Check
          </button>
        </div>
      ))}
    </div>
  );
}
