"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookmarkReviewIcon,
  CheckCircleIcon,
  FileDocIcon,
  PartialCircleIcon,
  SpinnerIcon,
  WrongCircleIcon,
  XIcon,
  htmlLangFor,
} from "@/components/Icons";
import { MicButton, type MicButtonHandle } from "@/components/MicButton";
import { clientFetch, isTimeoutError } from "@/lib/client-http";
import type { GradeResponse, GradeVerdict, MissedQuestion } from "@/lib/contracts";
import {
  OUTPUT_LANGUAGES,
  isOutputLanguageId,
  languageFromQuestionText,
  parseOutputLanguage,
} from "@/lib/languages";
import { REVIEW_FIXED_DELAY_MS } from "@/lib/review-copy";
import { readerCopy } from "@/lib/reader-copy";
import { flowCopy, userFacingError } from "@/lib/flow-copy";
import { bilingual, uiCopy, verdictCopy } from "@/lib/ui-copy";

type ReviewMissedProps = {
  userId: string;
  refreshKey: number;
  language?: string;
  onProgressWarning: (message: string) => void;
  onClose?: () => void;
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

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? "";
  } catch {
    return "";
  }
}

export function ReviewMissed({
  userId,
  refreshKey,
  language = "hi",
  onProgressWarning,
  onClose,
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
  const copy = uiCopy(language);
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
        const response = await clientFetch(`/api/missed?user_id=${encodeURIComponent(userId)}`);
        if (!response.ok) {
          throw new Error(
            userFacingError(await readError(response), language, flowCopy(language).couldNotLoadMissed),
          );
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
            onProgressWarning(
              bilingual(
                uiCopy(language).reviewMemoryOnly,
                "Review is using in-page memory because the database is unavailable.",
              ),
            );
          }
        }
      } catch (caught) {
        if (!cancelled) {
          setError(
            isTimeoutError(caught)
              ? uiCopy(language).requestTimeout
              : caught instanceof Error
                ? userFacingError(caught.message, language, flowCopy(language).couldNotLoadMissed)
                : flowCopy(language).couldNotLoadMissed,
          );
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
  }, [userId, onProgressWarning, refreshKey, language]);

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
      const response = await clientFetch("/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: item.question,
          expected: item.expected_answer,
          answer,
          language: missedLanguage(item),
        }),
      });
      if (!response.ok) {
        throw new Error(
          userFacingError(await readError(response), language, uiCopy(language).couldNotCheckAnswer),
        );
      }
      const data = (await response.json()) as GradeResponse;
      if (data.verdict === "correct") {
        const fixResponse = await clientFetch("/api/missed", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "fix", user_id: userId, id: Number(id) }),
        });
        const fixData = (await fixResponse.json()) as { stored?: boolean };
        if (!fixResponse.ok || fixData.stored === false) {
          onProgressWarning(bilingual(copy.fixedNotSaved, "The fixed mark could not be saved to the database."));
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
      setError(
        isTimeoutError(caught)
          ? uiCopy(language).requestTimeout
          : caught instanceof Error
            ? userFacingError(caught.message, language, uiCopy(language).couldNotCheckAnswer)
            : uiCopy(language).couldNotCheckAnswer,
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="review-drawer stack">
      <div className="review-drawer-inner stack">
        <div className="section-head is-split">
          <div className="section-head-title">
            <BookmarkReviewIcon size={16} className="section-icon is-acoustic" />
            <h2>{uiCopy(language).reviewMissed}</h2>
          </div>
          <div className="section-head-actions">
            {!loading && items.length > 0 ? (
              <span className="count-pill">{items.length}</span>
            ) : null}
            {onClose ? (
              <button
                type="button"
                className="drawer-close-btn"
                aria-label={readerCopy(language).companionClose}
                onClick={onClose}
              >
                <XIcon size={15} />
              </button>
            ) : null}
          </div>
        </div>

        {loading ? (
          <p className="status status-working">
            <SpinnerIcon size={14} />
            <span>{flowCopy(language).loadingMissed}</span>
          </p>
        ) : null}
        {error ? <p className="status error">{error}</p> : null}
        {!loading && items.length === 0 ? (
          <div className="review-empty-banner" role="status">
            <p className="review-empty">{readerCopy(language).noMissedEmpty}</p>
          </div>
        ) : null}

        {items.length > 0 ? (
          <div className="review-grid">
            {items.map((item) => {
              const id = Number(item.id);
              const itemLang = missedLanguage(item);
              const itemLangMeta = OUTPUT_LANGUAGES[parseOutputLanguage(itemLang)];
              const verdict = notes[id];
              return (
                <div
                  className={`stack review-item${verdict === "correct" ? " is-fixed" : ""}`}
                  key={id}
                  lang={htmlLangFor(itemLang)}
                >
                  <div className="review-item-meta">
                    <span className="review-book-pill">
                      <FileDocIcon size={13} />
                      <span>{item.book}</span>
                    </span>
                    <span className="script-tag">{itemLangMeta.nativeName}</span>
                  </div>

                  <p className="quiz-question">{item.question}</p>

                  <label className="quiz-label" htmlFor={`review-answer-${id}`}>
                    {uiCopy(itemLang).yourAnswer}
                  </label>

                  <div className="input-capsule">
                    <input
                      id={`review-answer-${id}`}
                      className="capsule-input"
                      value={answers[id] ?? ""}
                      disabled={busyId === id || verdict === "correct"}
                      onChange={(event) =>
                        setAnswers((current) => ({ ...current, [id]: event.target.value }))
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          !event.shiftKey &&
                          verdict !== "correct" &&
                          ((answers[id] ?? "").trim() || recordingIds[id])
                        ) {
                          event.preventDefault();
                          void onCheck(item);
                        }
                      }}
                    />
                    <MicButton
                      ref={(handle) => {
                        micRefs.current[id] = handle;
                      }}
                      engine="dictate"
                      language={itemLang}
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
                    <div className={`${verdictClass(verdict)} verdict-banner`}>
                      {verdict === "correct" ? (
                        <CheckCircleIcon size={16} />
                      ) : verdict === "partly" ? (
                        <PartialCircleIcon size={16} />
                      ) : (
                        <WrongCircleIcon size={16} />
                      )}
                      <span>
                        {verdict === "correct"
                          ? uiCopy(itemLang).reviewFixed
                          : verdictCopy(itemLang, verdict)}
                      </span>
                    </div>
                  ) : null}

                  <div className="actions">
                    <button
                      className="button btn-sm"
                      type="button"
                      disabled={
                        busyId === id ||
                        verdict === "correct" ||
                        (!(answers[id] ?? "").trim() && !recordingIds[id])
                      }
                      onClick={() => void onCheck(item)}
                    >
                      {busyId === id ? <SpinnerIcon size={13} /> : null}
                      <span>{uiCopy(itemLang).check}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}
