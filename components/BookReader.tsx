"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckMiniIcon,
  SparkAskIcon,
  SpinnerIcon,
  TranslateIcon,
  XIcon,
  htmlLangFor,
} from "@/components/Icons";
import { localizedChapterTitle, splitPageIntoParagraphs, type BookChapter } from "@/lib/chapters";
import { clientFetch } from "@/lib/client-http";
import type { AskResponse } from "@/lib/contracts";
import { readerCopy } from "@/lib/reader-copy";

type InlineNote = {
  kind: "explain" | "translate";
  loading: boolean;
  text: string;
  error?: string;
};

type BookReaderProps = {
  fileHash: string;
  bookTitle: string;
  fullBookText: string;
  chapter: BookChapter;
  chapterCount: number;
  hasRealChapters: boolean;
  pageIdx: number;
  pageCount: number;
  language: string;
  readingScale: 0 | 1 | 2 | 3;
  activeSentenceIdx: number | null;
  isAudioPlaying: boolean;
  chapterCompleted: boolean;
  glideTick: number;
  glideDir: "forward" | "back";
  demoMode?: boolean;
  displayPageText?: string;
  pageViewMode?: "original" | "translated";
  canTranslatePage?: boolean;
  translatingPage?: boolean;
  translatePageError?: string;
  onTogglePageView?: (mode: "original" | "translated") => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onToggleChapterComplete: () => void;
  onAskPassage: (passage: string) => void;
};

export function BookReader({
  fileHash,
  bookTitle,
  fullBookText,
  chapter,
  chapterCount,
  hasRealChapters,
  pageIdx,
  pageCount,
  language,
  readingScale,
  activeSentenceIdx,
  isAudioPlaying,
  chapterCompleted,
  glideTick,
  glideDir,
  demoMode = false,
  displayPageText,
  pageViewMode = "original",
  canTranslatePage = false,
  translatingPage = false,
  translatePageError = "",
  onTogglePageView,
  onPrevPage,
  onNextPage,
  onToggleChapterComplete,
  onAskPassage,
}: BookReaderProps) {
  const copy = readerCopy(language);
  const pageText =
    pageViewMode === "translated" && displayPageText
      ? displayPageText
      : (chapter.pages[pageIdx] ?? "");
  const chapterHeading = localizedChapterTitle(chapter, copy);
  const parsed = useMemo(() => splitPageIntoParagraphs(pageText), [pageText]);
  const [selectedParaIdx, setSelectedParaIdx] = useState<number | null>(null);
  const [notesState, setNotesState] = useState<{ key: string; items: Record<number, InlineNote> }>({
    key: "",
    items: {},
  });
  const [showHint, setShowHint] = useState(true);
  const activeSentenceRef = useRef<HTMLSpanElement | null>(null);
  const inlineAbortRef = useRef<AbortController | null>(null);
  const pageKey = `${fileHash}-${chapter.index}-${pageIdx}-${pageViewMode}`;
  const notes = notesState.key === pageKey ? notesState.items : {};

  // Clear popover, abort in-flight inline requests, and snap cleanly to top on chapter/part/page switch.
  useEffect(() => {
    inlineAbortRef.current?.abort();
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    const id = window.requestAnimationFrame(() => {
      setSelectedParaIdx(null);
      setNotesState({ key: pageKey, items: {} });
    });
    return () => {
      window.cancelAnimationFrame(id);
      inlineAbortRef.current?.abort();
    };
  }, [pageKey]);

  // Smoothly keep the actively spoken sentence in view during narration.
  useEffect(() => {
    if (!isAudioPlaying || activeSentenceIdx === null) {
      return;
    }
    activeSentenceRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [isAudioPlaying, activeSentenceIdx]);

  const handleExplain = async (paraIdx: number, paraText: string) => {
    setShowHint(false);
    setSelectedParaIdx(null);
    const reqKey = pageKey;
    const focusedParagraph = paraText.trim().slice(0, 1200);
    inlineAbortRef.current?.abort();
    const controller = new AbortController();
    inlineAbortRef.current = controller;
    setNotesState((prev) => ({
      key: reqKey,
      items: {
        ...(prev.key === reqKey ? prev.items : {}),
        [paraIdx]: { kind: "explain", loading: true, text: "" },
      },
    }));

    if (demoMode) {
      window.setTimeout(() => {
        if (controller.signal.aborted) {
          return;
        }
        setNotesState((prev) =>
          prev.key !== reqKey
            ? prev
            : {
                key: reqKey,
                items: {
                  ...prev.items,
                  [paraIdx]: {
                    kind: "explain",
                    loading: false,
                    text: "इस अंश में लेखक हामिद के भीतर की करुणा और समझदारी को सहज ढंग से दिखाते हैं, जो खिलौनों से बढ़कर अपनी दादी की चिंता करता है।",
                  },
                },
              },
        );
      }, 280);
      return;
    }

    try {
      const response = await clientFetch(
        "/api/ask",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            fileHash,
            question: `Explain only this paragraph simply: "${focusedParagraph.slice(0, 420)}"`,
            text: focusedParagraph,
            mode: "explain",
            language,
          }),
        },
      );
      if (controller.signal.aborted) {
        return;
      }
      if (!response.ok) {
        throw new Error(copy.inlineActionError);
      }
      const data = (await response.json()) as AskResponse;
      if (controller.signal.aborted) {
        return;
      }
      setNotesState((prev) =>
        prev.key !== reqKey
          ? prev
          : {
              key: reqKey,
              items: {
                ...prev.items,
                [paraIdx]: {
                  kind: "explain",
                  loading: false,
                  text: data.found ? data.answer : copy.inlineActionError,
                },
              },
            },
      );
    } catch {
      if (controller.signal.aborted) {
        return;
      }
      setNotesState((prev) =>
        prev.key !== reqKey
          ? prev
          : {
              key: reqKey,
              items: {
                ...prev.items,
                [paraIdx]: {
                  kind: "explain",
                  loading: false,
                  text: "",
                  error: copy.inlineActionError,
                },
              },
            },
      );
    }
  };

  const handleTranslate = async (paraIdx: number, paraText: string) => {
    setShowHint(false);
    setSelectedParaIdx(null);
    const reqKey = pageKey;
    const focusedParagraph = paraText.trim().slice(0, 1200);
    inlineAbortRef.current?.abort();
    const controller = new AbortController();
    inlineAbortRef.current = controller;
    setNotesState((prev) => ({
      key: reqKey,
      items: {
        ...(prev.key === reqKey ? prev.items : {}),
        [paraIdx]: { kind: "translate", loading: true, text: "" },
      },
    }));

    if (demoMode) {
      window.setTimeout(() => {
        if (controller.signal.aborted) {
          return;
        }
        setNotesState((prev) =>
          prev.key !== reqKey
            ? prev
            : {
                key: reqKey,
                items: {
                  ...prev.items,
                  [paraIdx]: {
                    kind: "translate",
                    loading: false,
                    text: "After thirty full days of fasting in Ramadan, Eid has arrived today, bringing a lovely, serene morning to the village.",
                  },
                },
              },
        );
      }, 260);
      return;
    }

    try {
      const response = await clientFetch(
        "/api/ask",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            fileHash,
            question: `Translate this passage accurately into ${/^[A-Za-z]/.test(focusedParagraph.slice(0, 12)) ? "simple " + language : "simple English"}: "${focusedParagraph.slice(0, 600)}"`,
            text: focusedParagraph || fullBookText,
            mode: "short",
            language,
          }),
        },
      );
      if (controller.signal.aborted) {
        return;
      }
      if (!response.ok) {
        throw new Error(copy.inlineActionError);
      }
      const data = (await response.json()) as AskResponse;
      if (controller.signal.aborted) {
        return;
      }
      setNotesState((prev) =>
        prev.key !== reqKey
          ? prev
          : {
              key: reqKey,
              items: {
                ...prev.items,
                [paraIdx]: {
                  kind: "translate",
                  loading: false,
                  text: data.found ? data.answer : copy.inlineActionError,
                },
              },
            },
      );
    } catch {
      if (controller.signal.aborted) {
        return;
      }
      setNotesState((prev) =>
        prev.key !== reqKey
          ? prev
          : {
              key: reqKey,
              items: {
                ...prev.items,
                [paraIdx]: {
                  kind: "translate",
                  loading: false,
                  text: "",
                  error: copy.inlineActionError,
                },
              },
            },
      );
    }
  };

  const unitLabel = hasRealChapters ? copy.chapterLabel : copy.sectionLabel;
  const isFirst = chapter.index === 0 && pageIdx === 0;
  const isLast = chapter.index >= chapterCount - 1 && pageIdx >= pageCount - 1;
  const isLastPageOfChapter = pageIdx >= pageCount - 1;
  const scaleClass = `reader-scale-${readingScale}`;
  const glideClass = glideTick > 0 ? (glideDir === "forward" ? "is-glide-next" : "is-glide-prev") : "";

  return (
    <article className={`book-spread book-unfold ${scaleClass}`}>
      <header className="spread-header">
        <div className="spread-kicker">
          <span>
            {unitLabel} {chapter.index + 1} {copy.ofLabel} {chapterCount}
          </span>
          <span className="spread-dot" aria-hidden="true">·</span>
          <span>
            {chapter.estimatedMinutes} {copy.readTimeMin}
          </span>
          {chapterCompleted ? (
            <span className="chapter-ink-stamp">
              <CheckMiniIcon size={11} />
              <span>{copy.chapterDoneStamp}</span>
            </span>
          ) : null}
        </div>
        <h1 className="spread-title" lang={htmlLangFor(language)}>
          {chapterHeading}
        </h1>
        <p className="spread-book-name">{bookTitle}</p>

        {canTranslatePage && onTogglePageView ? (
          <div className="page-view-toggle-wrap">
            <div className="page-view-toggle" role="group" aria-label={copy.readInLanguage}>
              <button
                type="button"
                className={pageViewMode === "original" ? "page-view-btn is-active" : "page-view-btn"}
                aria-pressed={pageViewMode === "original"}
                disabled={translatingPage}
                onClick={() => onTogglePageView("original")}
              >
                {copy.originalView}
              </button>
              <button
                type="button"
                className={pageViewMode === "translated" ? "page-view-btn is-active" : "page-view-btn"}
                aria-pressed={pageViewMode === "translated"}
                disabled={translatingPage}
                onClick={() => onTogglePageView("translated")}
              >
                {translatingPage ? <SpinnerIcon size={12} /> : null}
                <span>{copy.readInLanguage}</span>
              </button>
            </div>
            {translatingPage ? (
              <p className="page-view-status">{copy.translatingPage}</p>
            ) : translatePageError ? (
              <p className="page-view-status is-error">{translatePageError}</p>
            ) : null}
          </div>
        ) : null}
      </header>

      {showHint ? <p className="spread-hint">{copy.tapParagraphHint}</p> : null}

      <div key={`${pageKey}-${glideTick}`} className={`spread-body ${glideClass}`}>
        {parsed.paragraphs.map((para) => {
          const isSelected = selectedParaIdx === para.index;
          const note = notes[para.index];
          return (
            <div key={para.index} className="para-block">
              {para.isHeading ? (
                <h2 className="reader-subhead">
                  {para.sentences.map((sentence, idx) => {
                    const isActive = isAudioPlaying && activeSentenceIdx === sentence.globalIdx;
                    const isRead =
                      isAudioPlaying &&
                      activeSentenceIdx !== null &&
                      sentence.globalIdx < activeSentenceIdx;
                    return (
                      <span
                        key={sentence.globalIdx}
                        ref={isActive ? activeSentenceRef : undefined}
                        className={[
                          "reader-sentence",
                          isActive ? "is-active" : "",
                          isRead ? "is-read" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {sentence.text}
                        {idx < para.sentences.length - 1 ? " " : ""}
                      </span>
                    );
                  })}
                </h2>
              ) : (
                <p
                  className={[
                    "reader-para",
                    isSelected ? "is-selected" : "",
                    isAudioPlaying ? "is-narrating" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => {
                    setShowHint(false);
                    setSelectedParaIdx((prev) => (prev === para.index ? null : para.index));
                  }}
                >
                  {para.sentences.map((sentence, idx) => {
                    const isActive = isAudioPlaying && activeSentenceIdx === sentence.globalIdx;
                    const isRead =
                      isAudioPlaying &&
                      activeSentenceIdx !== null &&
                      sentence.globalIdx < activeSentenceIdx;
                    return (
                      <span
                        key={sentence.globalIdx}
                        ref={isActive ? activeSentenceRef : undefined}
                        className={[
                          "reader-sentence",
                          isActive ? "is-active" : "",
                          isRead ? "is-read" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {sentence.text}
                        {idx < para.sentences.length - 1 ? " " : ""}
                      </span>
                    );
                  })}
                </p>
              )}

              {isSelected && !para.isHeading ? (
                <div className="inline-popover" role="toolbar" aria-label={copy.explainSimply}>
                  <button
                    type="button"
                    className="popover-action"
                    onClick={() => void handleExplain(para.index, para.text)}
                  >
                    <SparkAskIcon size={13} />
                    <span>{copy.explainSimply}</span>
                  </button>
                  <button
                    type="button"
                    className="popover-action"
                    onClick={() => void handleTranslate(para.index, para.text)}
                  >
                    <TranslateIcon size={13} />
                    <span>{copy.translateAction}</span>
                  </button>
                  <button
                    type="button"
                    className="popover-action is-primary"
                    onClick={() => {
                      setSelectedParaIdx(null);
                      onAskPassage(para.text);
                    }}
                  >
                    <span>{copy.askAction}</span>
                    <ArrowRightIcon size={12} />
                  </button>
                </div>
              ) : null}

              {note ? (
                <div className="inline-note">
                  <div className="inline-note-head">
                    <span>
                      {note.kind === "explain" ? copy.explainSimply : copy.translateAction}
                    </span>
                    <button
                      type="button"
                      className="inline-note-close"
                      aria-label={copy.dismissNote}
                      onClick={() =>
                        setNotesState((prev) => {
                          const copyNotes = { ...prev.items };
                          delete copyNotes[para.index];
                          return { key: prev.key, items: copyNotes };
                        })
                      }
                    >
                      <XIcon size={13} />
                    </button>
                  </div>
                  {note.loading ? (
                    <p className="inline-note-loading">
                      <SpinnerIcon size={13} />
                      <span>{note.kind === "explain" ? copy.explainingText : copy.translatingText}</span>
                    </p>
                  ) : note.error ? (
                    <p className="inline-note-error">{note.error}</p>
                  ) : (
                    <p className="inline-note-text">{note.text}</p>
                  )}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <footer className="spread-footer">
        <div className="spread-nav-row">
          <button
            type="button"
            className="spread-nav-btn"
            disabled={isFirst}
            onClick={onPrevPage}
          >
            <ArrowLeftIcon size={15} />
            <span>{copy.prevPage}</span>
          </button>

          <span className="spread-page-indicator">
            {copy.pageLabel} {pageIdx + 1} / {pageCount}
          </span>

          <button
            type="button"
            className="spread-nav-btn"
            disabled={isLast}
            onClick={onNextPage}
          >
            <span>{copy.nextPage}</span>
            <ArrowRightIcon size={15} />
          </button>
        </div>

        {isLastPageOfChapter ? (
          <button
            type="button"
            className={chapterCompleted ? "stamp-toggle-btn is-stamped" : "stamp-toggle-btn"}
            onClick={onToggleChapterComplete}
          >
            <CheckMiniIcon size={14} />
            <span>{chapterCompleted ? copy.chapterDoneStamp : copy.markChapterDone}</span>
          </button>
        ) : null}
      </footer>
    </article>
  );
}
