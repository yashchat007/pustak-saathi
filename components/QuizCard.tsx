"use client";

import { useRef, useState } from "react";
import { MicButton, type MicButtonHandle } from "@/components/MicButton";
import type { GradeResponse, GradeVerdict, QuizQuestion } from "@/lib/contracts";

type QuizCardProps = {
  questions: QuizQuestion[];
  book: string;
  userId: string;
  language?: string;
  onProgressWarning: (message: string) => void;
  onReviewChange?: () => void;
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

function scoreFor(verdict: GradeVerdict): number {
  if (verdict === "correct") {
    return 1;
  }
  if (verdict === "partly") {
    return 0.5;
  }
  return 0;
}

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? "उत्तर जाँचा नहीं जा सका। Could not check the answer.";
  } catch {
    return "उत्तर जाँचा नहीं जा सका। Could not check the answer.";
  }
}

export function QuizCard({
  questions,
  book,
  userId,
  language = "hi",
  onProgressWarning,
  onReviewChange,
}: QuizCardProps) {
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [verdict, setVerdict] = useState<GradeVerdict | null>(null);
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [micStop, setMicStop] = useState(0);
  const [micRecording, setMicRecording] = useState(false);
  const verdictRef = useRef<GradeVerdict | null>(null);
  const micRef = useRef<MicButtonHandle>(null);

  const current = questions[index];

  async function saveProgress(finalScore: number) {
    if (!userId) {
      return;
    }
    try {
      const response = await fetch("/api/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: userId,
          book,
          score: finalScore,
          total: questions.length,
        }),
      });
      const data = (await response.json()) as { stored?: boolean };
      if (!response.ok || data.stored === false) {
        onProgressWarning("प्रगति इस पृष्ठ पर रखी गई है। Progress could not be saved to the database.");
      } else {
        onProgressWarning("");
      }
    } catch {
      onProgressWarning("प्रगति इस पृष्ठ पर रखी गई है। Progress could not be saved to the database.");
    }
  }

  async function saveMissed(question: QuizQuestion, userAnswer: string) {
    if (!userId) {
      return;
    }
    try {
      const response = await fetch("/api/missed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: userId,
          book,
          question: question.question,
          expected_answer: question.expected_answer,
          user_answer: userAnswer,
          language,
        }),
      });
      const data = (await response.json()) as { stored?: boolean };
      if (!response.ok || data.stored === false) {
        onProgressWarning("गलत उत्तर इस पृष्ठ पर रखे गए हैं। Missed questions could not be saved to the database.");
      } else {
        onProgressWarning("");
      }
      onReviewChange?.();
    } catch {
      onProgressWarning("गलत उत्तर इस पृष्ठ पर रखे गए हैं। Missed questions could not be saved to the database.");
      onReviewChange?.();
    }
  }

  async function onCheck() {
    if (!current || busy || verdict) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      let gradedAnswer = answer.trim();
      if (micRef.current?.isRecording() || micRecording) {
        setMicStop((value) => value + 1);
        const transcript = await micRef.current?.stop();
        if (transcript?.trim()) {
          gradedAnswer = transcript.trim();
          setAnswer(transcript);
        }
      }
      if (!gradedAnswer) {
        return;
      }
      const response = await fetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: current.question,
          expected: current.expected_answer,
          answer: gradedAnswer,
        }),
      });
      if (!response.ok) {
        throw new Error(await readError(response));
      }
      const data = (await response.json()) as GradeResponse;
      verdictRef.current = data.verdict;
      setVerdict(data.verdict);
      const nextScore = score + scoreFor(data.verdict);
      setScore(nextScore);
      if (data.verdict === "wrong") {
        await saveMissed(current, gradedAnswer);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "उत्तर जाँचा नहीं जा सका। Could not check the answer.");
    } finally {
      setBusy(false);
    }
  }

  function onNext() {
    if (!verdict) {
      return;
    }
    if (index >= questions.length - 1) {
      setDone(true);
      void saveProgress(score);
      onReviewChange?.();
      return;
    }
    setIndex((value) => value + 1);
    setAnswer("");
    verdictRef.current = null;
    setVerdict(null);
    setError("");
    setMicRecording(false);
  }

  if (questions.length === 0) {
    return null;
  }

  if (done) {
    return (
      <div className="quiz stack">
        <h2>Quiz</h2>
        <p className="quiz-score">
          Score: {score} / {questions.length}
        </p>
      </div>
    );
  }

  return (
    <div className="quiz stack">
      <h2>Quiz</h2>
      <p className="meta">
        Question {index + 1} of {questions.length}
      </p>
      <p className="quiz-question">{current?.question}</p>
      <label className="quiz-label" htmlFor="quiz-answer">
        आपका उत्तर
      </label>
      <div className="answer-row">
        <input
          id="quiz-answer"
          className="quiz-input"
          value={answer}
          disabled={busy || Boolean(verdict)}
          onChange={(event) => setAnswer(event.target.value)}
        />
        <MicButton
          ref={micRef}
          engine="dictate"
          language={language}
          disabled={busy || Boolean(verdict)}
          stopSignal={micStop}
          onRecordingChange={setMicRecording}
          onTranscript={(text) => {
            if (verdictRef.current) {
              return;
            }
            setAnswer(text);
          }}
          onError={setError}
        />
      </div>
      {error ? <p className="status error">{error}</p> : null}
      {verdict ? <p className={verdictClass(verdict)}>{verdictLabel(verdict)}</p> : null}
      {verdict === "wrong" || verdict === "partly" ? (
        <p className="quiz-question">सही उत्तर / Correct answer: {current?.expected_answer}</p>
      ) : null}
      <div className="actions">
        {verdict ? (
          <button className="button" type="button" onClick={onNext}>
            {index >= questions.length - 1 ? "Finish" : "Next"}
          </button>
        ) : (
          <button
            className="button"
            type="button"
            disabled={busy || (!answer.trim() && !micRecording)}
            onClick={() => void onCheck()}
          >
            Check
          </button>
        )}
      </div>
    </div>
  );
}
