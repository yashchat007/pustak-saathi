"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  BrainRecallIcon,
  CheckCircleIcon,
  PartialCircleIcon,
  RefreshIcon,
  SpinnerIcon,
} from "@/components/Icons";
import { MicButton } from "@/components/MicButton";
import { ShareActions } from "@/components/ShareActions";
import { playCelebrationSound } from "@/components/ui-sound";
import { clientFetch, isTimeoutError } from "@/lib/client-http";
import { bookAwarePlaceholders, companionCopy } from "@/lib/companion-copy";
import type { RecallResponse } from "@/lib/contracts";
import { userFacingError } from "@/lib/flow-copy";
import { uiCopy } from "@/lib/ui-copy";

type RecallCardProps = {
  fileHash: string;
  bookText: string;
  bookTitle: string;
  userId: string;
  language?: string;
  demoInput?: string;
  demoResult?: RecallResponse | null;
  scopeHint?: string;
  onReviewChange?: () => void;
  onRecallComplete?: (score: number) => void;
};

export function RecallCard({
  fileHash,
  bookText,
  bookTitle,
  userId,
  language = "hi",
  demoInput,
  demoResult = null,
  scopeHint,
  onReviewChange,
  onRecallComplete,
}: RecallCardProps) {
  const copy = companionCopy(language);
  const placeholders = bookAwarePlaceholders(language, bookTitle);
  const ui = uiCopy(language);
  const inputId = useId();
  const [text, setText] = useState(demoInput ?? "");
  const [result, setResult] = useState<RecallResponse | null>(demoResult);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [addedMissed, setAddedMissed] = useState(false);
  const [addingMissed, setAddingMissed] = useState(false);
  const [displayPct, setDisplayPct] = useState(demoResult ? demoResult.score : 0);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  const activeResult = demoResult ?? result;
  const shownText = demoResult && demoInput ? demoInput : text;
  const targetPct = activeResult ? Math.max(0, Math.min(100, activeResult.score)) : 0;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!activeResult) {
      return;
    }
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const duration = reduced ? 0 : 680;
    const start = performance.now();
    let rafId = 0;
    const tick = (now: number) => {
      if (duration === 0) {
        setDisplayPct(targetPct);
        return;
      }
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayPct(Math.round(eased * targetPct));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeResult, targetPct]);

  async function onSubmit() {
    if (demoResult || inFlightRef.current || busy) {
      return;
    }
    const recallText = text.trim();
    if (!recallText) {
      return;
    }
    inFlightRef.current = true;
    setBusy(true);
    setError("");
    setAddedMissed(false);
    try {
      const response = await clientFetch("/api/recall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileHash,
          text: bookText,
          recall: recallText,
          title: bookTitle,
          language,
        }),
      });
      if (!mountedRef.current) {
        return;
      }
      if (!response.ok) {
        let message = copy.recallError;
        try {
          const data = (await response.json()) as { error?: string };
          message = userFacingError(data.error ?? copy.recallError, language, copy.recallError);
        } catch {
          message = copy.recallError;
        }
        throw new Error(message);
      }
      const data = (await response.json()) as RecallResponse;
      if (!mountedRef.current) {
        return;
      }
      setResult(data);
      if (data.score >= 60) {
        playCelebrationSound();
      }
      onRecallComplete?.(data.score);
    } catch (caught) {
      if (!mountedRef.current) {
        return;
      }
      setError(
        isTimeoutError(caught)
          ? ui.requestTimeout
          : caught instanceof Error
            ? caught.message
            : copy.recallError,
      );
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  }

  async function onAddMissedToReview() {
    if (!activeResult || activeResult.missed.length === 0 || !userId || addedMissed || addingMissed) {
      return;
    }
    if (demoResult) {
      setAddedMissed(true);
      playCelebrationSound();
      return;
    }
    setAddingMissed(true);
    try {
      for (const item of activeResult.missed) {
        await clientFetch("/api/missed", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_id: userId,
            book: bookTitle,
            question: item.question,
            expected_answer: item.expected_answer,
            user_answer: "",
            language,
          }),
        });
      }
      if (!mountedRef.current) {
        return;
      }
      setAddedMissed(true);
      playCelebrationSound();
      onReviewChange?.();
    } catch {
      if (mountedRef.current) {
        setError(copy.recallError);
      }
    } finally {
      if (mountedRef.current) {
        setAddingMissed(false);
      }
    }
  }

  function onReset() {
    setResult(null);
    setError("");
    setAddedMissed(false);
  }

  if (activeResult) {
    const pct = Math.max(0, Math.min(100, activeResult.score));
    const radius = 36;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - pct / 100);
    const shareMessage = `${copy.shareRecallText} ${bookTitle} (${pct}%)`;

    return (
      <section className="rail-section recall-card stack">
        <div className="section-head is-split">
          <div className="section-head-title">
            <BrainRecallIcon size={17} className="section-icon is-lavender" />
            <h2>{copy.recallTitle}</h2>
          </div>
          <span className="count-pill is-mastery">
            {copy.masteryHeading}: {pct}%
          </span>
        </div>

        <div className={pct >= 60 ? "recall-mastery is-celebrating" : "recall-mastery"}>
          <div className="score-ring-wrap is-compact">
            {pct >= 60 ? (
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
            ) : null}
            <svg className="score-ring" viewBox="0 0 96 96" aria-hidden="true">
              <circle className="score-ring-track" cx="48" cy="48" r={radius} />
              <circle
                className="score-ring-fill is-recall"
                cx="48"
                cy="48"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <div className="score-ring-center">
              <strong>{displayPct}%</strong>
            </div>
          </div>
          {activeResult.encouragement ? (
            <p className="recall-encouragement">{activeResult.encouragement}</p>
          ) : null}
        </div>

        <div className="recall-breakdown stack">
          {activeResult.remembered.length > 0 ? (
            <div className="recall-box is-remembered">
              <div className="recall-box-head">
                <CheckCircleIcon size={15} />
                <h3>{copy.rememberedHeading}</h3>
              </div>
              <ul>
                {activeResult.remembered.map((point, idx) => (
                  <li key={idx}>{point}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {activeResult.missed.length > 0 ? (
            <div className="recall-box is-missed">
              <div className="recall-box-head">
                <PartialCircleIcon size={15} />
                <h3>{copy.missedHeading}</h3>
              </div>
              <ul>
                {activeResult.missed.map((item, idx) => (
                  <li key={idx}>{item.point}</li>
                ))}
              </ul>
              <button
                type="button"
                className={addedMissed ? "button secondary btn-sm is-added" : "button secondary btn-sm"}
                disabled={addedMissed || addingMissed}
                onClick={() => void onAddMissedToReview()}
              >
                {addingMissed ? <SpinnerIcon size={13} /> : null}
                <span>{addedMissed ? copy.addedToReview : copy.addMissedToReview}</span>
              </button>
            </div>
          ) : (
            <p className="status ok">{copy.recallNothingMissed}</p>
          )}
        </div>

        <div className="recall-footer">
          <ShareActions message={shareMessage} language={language} compact />
          {!demoResult ? (
            <button type="button" className="button secondary btn-sm" onClick={onReset}>
              <RefreshIcon size={13} />
              <span>{copy.recallRetry}</span>
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="rail-section recall-card stack">
      <div className="section-head">
        <BrainRecallIcon size={17} className="section-icon is-lavender" />
        <h2>{copy.recallTitle}</h2>
      </div>
      <p className="recall-subtitle">
        {copy.recallSubtitle}
        {scopeHint ? <span className="recall-scope-hint"> · {scopeHint}</span> : null}
      </p>

      <div className="recall-dock">
        <label className="quiz-label sr-only" htmlFor={inputId}>
          {copy.recallInputLabel}
        </label>
        <textarea
          id={inputId}
          className="recall-textarea"
          rows={3}
          value={shownText}
          placeholder={placeholders.recallPlaceholder}
          disabled={busy}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="recall-actions">
          <MicButton
            engine="saaras"
            language={language}
            disabled={busy}
            onTranscript={(transcript) =>
              setText((current) => (current.trim() ? `${current.trim()} ${transcript}` : transcript))
            }
            onError={setError}
          />
          <button
            type="button"
            className="button btn-sm"
            disabled={busy || !shownText.trim()}
            onClick={() => void onSubmit()}
          >
            {busy ? <SpinnerIcon size={14} /> : null}
            <span>{busy ? copy.recallGrading : copy.recallSubmit}</span>
          </button>
        </div>
      </div>

      {error ? <p className="status error">{error}</p> : null}
    </section>
  );
}
