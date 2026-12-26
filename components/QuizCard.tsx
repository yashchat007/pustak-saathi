"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowRightIcon,
  CheckCircleIcon,
  PartialCircleIcon,
  QuizCheckIcon,
  RefreshIcon,
  SparkleBurstIcon,
  SpinnerIcon,
  WrongCircleIcon,
} from "@/components/Icons";
import { MicButton, type MicButtonHandle } from "@/components/MicButton";
import { quizCelebrationLabel, retakeQuizLabel } from "@/components/reading-streak";
import { ShareActions } from "@/components/ShareActions";
import {
  playCelebrationSound,
  playQuizCorrectSound,
  playQuizWrongSound,
} from "@/components/ui-sound";
import { clientFetch, isTimeoutError } from "@/lib/client-http";
import { companionCopy } from "@/lib/companion-copy";
import type { GradeResponse, GradeVerdict, QuizQuestion } from "@/lib/contracts";
import { userFacingError } from "@/lib/flow-copy";
import { bilingual, questionProgress, uiCopy, verdictCopy } from "@/lib/ui-copy";

type QuizCardProps = {
  questions: QuizQuestion[];
  book: string;
  userId: string;
  language?: string;
  onProgressWarning: (message: string) => void;
  onReviewChange?: () => void;
  onQuizDone?: () => void;
};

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

async function readError(response: Response, fallback: string, language = "hi"): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return userFacingError(data.error ?? fallback, language, fallback);
  } catch {
    return fallback;
  }
}

export function QuizCard({
  questions,
  book,
  userId,
  language = "hi",
  onProgressWarning,
  onReviewChange,
  onQuizDone,
}: QuizCardProps) {
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [verdict, setVerdict] = useState<GradeVerdict | null>(null);
  const [verdicts, setVerdicts] = useState<Array<GradeVerdict | null>>(() =>
    questions.map(() => null),
  );
  const [score, setScore] = useState(0);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [micStop, setMicStop] = useState(0);
  const [micRecording, setMicRecording] = useState(false);
  const verdictRef = useRef<GradeVerdict | null>(null);
  const micRef = useRef<MicButtonHandle>(null);
  const mountedRef = useRef(true);
  const checkingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const current = questions[index];
  const copy = uiCopy(language);
  const answerId = useId();
  const checkError = bilingual(copy.couldNotCheckAnswer, "Could not check the answer.");

  async function saveProgress(finalScore: number) {
    if (!userId) {
      return;
    }
    try {
      const response = await clientFetch("/api/progress", {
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
        onProgressWarning(bilingual(copy.progressNotSaved, "Progress could not be saved to the database."));
      } else {
        onProgressWarning("");
      }
    } catch {
      onProgressWarning(bilingual(copy.progressNotSaved, "Progress could not be saved to the database."));
    }
  }

  async function saveMissed(question: QuizQuestion, userAnswer: string) {
    if (!userId) {
      return;
    }
    try {
      const response = await clientFetch("/api/missed", {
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
      if (!mountedRef.current) {
        return;
      }
      if (!response.ok || data.stored === false) {
        onProgressWarning(bilingual(copy.missedNotSaved, "Missed questions could not be saved to the database."));
      } else {
        onProgressWarning("");
      }
      onReviewChange?.();
    } catch {
      if (!mountedRef.current) {
        return;
      }
      onProgressWarning(bilingual(copy.missedNotSaved, "Missed questions could not be saved to the database."));
      onReviewChange?.();
    }
  }

  async function onCheck() {
    if (!current || checkingRef.current || busy || verdict) {
      return;
    }
    checkingRef.current = true;
    setBusy(true);
    setError("");
    try {
      let gradedAnswer = answer.trim();
      if (micRef.current?.isRecording() || micRecording) {
        setMicStop((value) => value + 1);
        const transcript = await micRef.current?.stop();
        if (!mountedRef.current) {
          return;
        }
        if (transcript?.trim()) {
          gradedAnswer = transcript.trim();
          setAnswer(transcript);
        }
      }
      if (!gradedAnswer) {
        return;
      }
      const response = await clientFetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: current.question,
          expected: current.expected_answer,
          answer: gradedAnswer,
          language,
        }),
      });
      if (!mountedRef.current) {
        return;
      }
      if (!response.ok) {
        throw new Error(await readError(response, checkError, language));
      }
      const data = (await response.json()) as GradeResponse;
      if (!mountedRef.current) {
        return;
      }
      verdictRef.current = data.verdict;
      setVerdict(data.verdict);
      setVerdicts((prev) => {
        const next = [...prev];
        next[index] = data.verdict;
        return next;
      });
      const nextScore = score + scoreFor(data.verdict);
      setScore(nextScore);
      if (data.verdict === "correct") {
        playQuizCorrectSound();
      } else {
        playQuizWrongSound();
      }
      if (data.verdict === "wrong") {
        await saveMissed(current, gradedAnswer);
      }
    } catch (caught) {
      if (!mountedRef.current) {
        return;
      }
      setError(
        isTimeoutError(caught)
          ? copy.requestTimeout
          : caught instanceof Error
            ? caught.message
            : checkError,
      );
    } finally {
      checkingRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }

  function onNext() {
    if (!verdict) {
      return;
    }
    if (index >= questions.length - 1) {
      setDone(true);
      playCelebrationSound();
      void saveProgress(score);
      onReviewChange?.();
      onQuizDone?.();
      return;
    }
    setIndex((value) => value + 1);
    setAnswer("");
    verdictRef.current = null;
    setVerdict(null);
    setError("");
    setMicRecording(false);
  }

  function onRetake() {
    setIndex(0);
    setAnswer("");
    verdictRef.current = null;
    setVerdict(null);
    setVerdicts(questions.map(() => null));
    setScore(0);
    setDone(false);
    setBusy(false);
    setError("");
    setMicRecording(false);
  }

  if (questions.length === 0) {
    return null;
  }

  if (done) {
    const ratio = questions.length > 0 ? Math.max(0, Math.min(1, score / questions.length)) : 0;
    const radius = 42;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - ratio);

    return (
      <section className="rail-section quiz stack">
        <div className="section-head">
          <QuizCheckIcon size={17} className="section-icon is-ok" />
          <h2>{copy.quizTitle}</h2>
        </div>

        <div className="quiz-complete is-celebrating">
          <div className="score-ring-wrap">
            <span className="celebration-sparks" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <svg className="score-ring" viewBox="0 0 110 110" aria-hidden="true">
              <circle className="score-ring-track" cx="55" cy="55" r={radius} />
              <circle
                className="score-ring-fill"
                cx="55"
                cy="55"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="score-ring-center">
              <strong>{score}</strong>
              <span>/ {questions.length}</span>
            </div>
          </div>

          <p className="quiz-celebration-pill">
            <SparkleBurstIcon size={14} />
            <span>{quizCelebrationLabel(language)}</span>
          </p>

          <div className="quiz-stepper" aria-hidden="true">
            {questions.map((_, stepIdx) => {
              const stepVerdict = verdicts[stepIdx];
              const cls = stepVerdict ? `quiz-step is-${stepVerdict}` : "quiz-step";
              return <span key={stepIdx} className={cls} />;
            })}
          </div>

          <button className="button secondary btn-sm quiz-retake-btn" type="button" onClick={onRetake}>
            <RefreshIcon size={14} />
            <span>{retakeQuizLabel(language)}</span>
          </button>

          <ShareActions
            message={`${companionCopy(language).shareQuizText} ${book} (${score}/${questions.length})`}
            language={language}
          />
        </div>
      </section>
    );
  }

  return (
    <section className="rail-section quiz stack">
      <div className="section-head is-split">
        <div className="section-head-title">
          <QuizCheckIcon size={17} className="section-icon is-ok" />
          <h2>{copy.quizTitle}</h2>
        </div>
        <span className="count-pill">
          {questionProgress(language, index + 1, questions.length)}
        </span>
      </div>

      <div className="quiz-stepper" aria-hidden="true">
        {questions.map((_, stepIdx) => {
          const stepVerdict = verdicts[stepIdx];
          const isCurrent = stepIdx === index;
          const cls = stepVerdict
            ? `quiz-step is-${stepVerdict}${isCurrent ? " is-current" : ""}`
            : isCurrent
              ? "quiz-step is-current"
              : "quiz-step";
          return <span key={stepIdx} className={cls} />;
        })}
      </div>

      <p className="quiz-question">{current?.question}</p>

      <div className="quiz-answer-dock">
        <label className="quiz-label" htmlFor={answerId}>
          {copy.yourAnswer}
        </label>
        <div className="input-capsule">
          <input
            id={answerId}
            className="capsule-input"
            value={answer}
            disabled={busy || Boolean(verdict)}
            onChange={(event) => setAnswer(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !verdict && (answer.trim() || micRecording)) {
                event.preventDefault();
                void onCheck();
              }
            }}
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
      </div>

      {error ? <p className="status error">{error}</p> : null}

      {verdict ? (
        <div className={`${verdictClass(verdict)} verdict-banner`}>
          {verdict === "correct" ? (
            <CheckCircleIcon size={17} />
          ) : verdict === "partly" ? (
            <PartialCircleIcon size={17} />
          ) : (
            <WrongCircleIcon size={17} />
          )}
          <span>{verdictCopy(language, verdict)}</span>
        </div>
      ) : null}

      {verdict === "wrong" || verdict === "partly" ? (
        <div className="answer-key-box">
          <p className="quiz-question answer-key-text">
            <span className="answer-key-label">{bilingual(copy.correctAnswer, "Correct answer")}:</span>{" "}
            {current?.expected_answer}
          </p>
        </div>
      ) : null}

      <div className="actions">
        {verdict ? (
          <button className="button btn-sm" type="button" onClick={onNext}>
            <span>{index >= questions.length - 1 ? copy.finish : copy.next}</span>
            <ArrowRightIcon size={14} />
          </button>
        ) : (
          <button
            className="button btn-sm"
            type="button"
            disabled={busy || (!answer.trim() && !micRecording)}
            onClick={() => void onCheck()}
          >
            {busy ? <SpinnerIcon size={14} /> : null}
            <span>{copy.check}</span>
          </button>
        )}
      </div>
    </section>
  );
}
