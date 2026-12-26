"use client";

import { useEffect, useState } from "react";
import { CheckMiniIcon, ChevronDownIcon } from "@/components/Icons";
import { localizedChapterTitle, type BookChapter } from "@/lib/chapters";
import { readerCopy } from "@/lib/reader-copy";

type ChapterTocDrawerProps = {
  chapters: BookChapter[];
  hasRealChapters: boolean;
  currentChapterIdx: number;
  completedChapters: number[];
  language: string;
  onSelectChapter: (idx: number) => void;
};

export function ChapterTocDrawer({
  chapters,
  hasRealChapters,
  currentChapterIdx,
  completedChapters,
  language,
  onSelectChapter,
}: ChapterTocDrawerProps) {
  const [open, setOpen] = useState(false);
  const copy = readerCopy(language);
  const unitLabel = hasRealChapters ? copy.chapterLabel : copy.sectionLabel;
  const total = Math.max(1, chapters.length);
  const completedSet = new Set(completedChapters);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="toc-control">
      <button
        type="button"
        className={open ? "toc-trigger is-open" : "toc-trigger"}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="toc-trigger-label">
          {unitLabel} {currentChapterIdx + 1} {copy.ofLabel} {total}
        </span>
        <ChevronDownIcon size={14} className={open ? "toc-chevron is-flipped" : "toc-chevron"} />
      </button>

      {open ? (
        <>
          <div className="toc-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="toc-popover" role="dialog" aria-label={copy.contentsLabel}>
            <div className="toc-popover-head">
              <strong>{copy.contentsLabel}</strong>
              <span className="toc-count">
                {completedSet.size}/{total} {copy.chapterDoneStamp}
              </span>
            </div>
            <ul className="toc-list">
              {chapters.map((chapter) => {
                const isActive = chapter.index === currentChapterIdx;
                const isDone = completedSet.has(chapter.index);
                return (
                  <li key={chapter.index}>
                    <button
                      type="button"
                      className={[
                        "toc-item",
                        isActive ? "is-active" : "",
                        isDone ? "is-done" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                      onClick={() => {
                        onSelectChapter(chapter.index);
                        setOpen(false);
                      }}
                    >
                      <span className="toc-item-num">{String(chapter.index + 1).padStart(2, "0")}</span>
                      <span className="toc-item-main">
                        <span className="toc-item-title">{localizedChapterTitle(chapter, copy)}</span>
                        <span className="toc-item-meta">
                          {chapter.estimatedMinutes} {copy.readTimeMin}
                          {chapter.pages.length > 1 ? ` · ${chapter.pages.length} ${copy.pageLabel}` : ""}
                        </span>
                      </span>
                      {isDone ? (
                        <span className="toc-stamp" aria-label={copy.chapterDoneStamp}>
                          <CheckMiniIcon size={11} />
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}
