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
  const [notes, setNotes] = useState<Record<number, InlineNote>>({});
  const [showHint, setShowHint] = useState(true);
  const activeSentenceRef = useRef<HTMLSpanElement | null>(null);
  const pageKey = `${chapter.index}-${pageIdx}`;

  // Clear popover and inline notes cleanly on page/chapter switch.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      setSelectedParaIdx(null);
      setNotes({});
    });
    return () => window.cancelAnimationFrame(id);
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
    setNotes((prev) => ({
      ...prev,
      [paraIdx]: { kind: "explain", loading: true, text: "" },
    }));

    if (demoMode) {
      window.setTimeout(() => {
        setNotes((prev) => ({
          ...prev,
          [paraIdx]: {
            kind: "explain",
            loading: false,
            text: "इस अंश में लेखक हामिद के भीतर की करुणा और समझदारी को सहज ढंग से दिखाते हैं, जो खिलौनों से बढ़कर अपनी दादी की चिंता करता है।",
          },
        }));
      }, 280);
      return;
    }

    try {
      const response = await clientFetch(
        "/api/ask",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileHash,
            question: `Explain this passage simply: "${paraText.slice(0, 420)}"`,
            text: fullBookText,
            mode: "explain",
            language,
          }),
        },
      );
      if (!response.ok) {
        throw new Error(copy.inlineActionError);
      }
      const data = (await response.json()) as AskResponse;
      setNotes((prev) => ({
        ...prev,
        [paraIdx]: {
          kind: "explain",
          loading: false,
          text: data.found ? data.answer : copy.inlineActionError,
        },
      }));
    } catch {
      setNotes((prev) => ({
        ...prev,
        [paraIdx]: {
          kind: "explain",
          loading: false,
          text: "",
          error: copy.inlineActionError,
        },
      }));
    }
  };

  const handleTranslate = async (paraIdx: number, paraText: string) => {
    setShowHint(false);
    setSelectedParaIdx(null);
    setNotes((prev) => ({
      ...prev,
      [paraIdx]: { kind: "translate", loading: true, text: "" },
    }));

    if (demoMode) {
      window.setTimeout(() => {
        setNotes((prev) => ({
          ...prev,
          [paraIdx]: {
            kind: "translate",
            loading: false,
            text: "After thirty full days of fasting in Ramadan, Eid has arrived today, bringing a lovely, serene morning to the village.",
          },
        }));
      }, 260);
      return;
    }

    try {
      const response = await clientFetch(
        "/api/ask",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileHash,
            question: `Translate this passage accurately into ${/^[A-Za-z]/.test(paraText.trim().slice(0, 12)) ? "simple " + language : "simple English"}: "${paraText.slice(0, 600)}"`,
            text: fullBookText,
            mode: "short",
            language,
          }),
        },
      );
      if (!response.ok) {
        throw new Error(copy.inlineActionError);
      }
      const data = (await response.json()) as AskResponse;
      setNotes((prev) => ({
        ...prev,
        [paraIdx]: {
          kind: "translate",
          loading: false,
          text: data.found ? data.answer : copy.inlineActionError,
        },
      }));
    } catch {
      setNotes((prev) => ({
        ...prev,
        [paraIdx]: {
          kind: "translate",
          loading: false,
          text: "",
          error: copy.inlineActionError,
        },
      }));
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
                <h2 className="reader-subhead">{para.text}</h2>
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
                        setNotes((prev) => {
                          const copyNotes = { ...prev };
                          delete copyNotes[para.index];
                          return copyNotes;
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
