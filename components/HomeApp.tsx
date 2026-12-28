"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AmbientBackdrop } from "@/components/AmbientBackdrop";
import { AskPanel } from "@/components/AskPanel";
import { AudioPlayer } from "@/components/AudioPlayer";
import { BookReader } from "@/components/BookReader";
import { BottomAudioDeck } from "@/components/BottomAudioDeck";
import { ChapterTocDrawer } from "@/components/ChapterTocDrawer";
import { GoldenScriptHalo } from "@/components/GoldenScriptHalo";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BookmarkReviewIcon,
  BookOpenSmallIcon,
  BrandMarkIcon,
  FlameIcon,
  HeadphonesIcon,
  InteractiveBookVisual,
  PlayDemoIcon,
  RefreshIcon,
  SparkAskIcon,
  SpinnerIcon,
  TranslateIcon,
  VolumeOffIcon,
  VolumeOnIcon,
  XIcon,
  htmlLangFor,
} from "@/components/Icons";
import { getDemoFixture } from "@/components/demo-script";
import {
  addReadingMinutes,
  getBookPosition,
  getCompletedChapters,
  readResolutionState,
  resolutionDateStamp,
  saveBookPosition,
  saveLastBookState,
  toggleChapterCompleted,
  updateGoalMinutes,
  type GoalMinutes,
  type ResolutionState,
} from "@/components/reading-goal";
import {
  readReadingStreak,
  recordReadingSession,
  shouldShowStreakBadge,
  streakBadgeLabel,
  type ReadingStreakState,
} from "@/components/reading-streak";
import { RecallCard } from "@/components/RecallCard";
import { ResolutionCard } from "@/components/ResolutionCard";
import { ShareActions } from "@/components/ShareActions";
import { isSoundMuted, playPageTurnSound, setSoundMuted as persistSoundMuted } from "@/components/ui-sound";
import { QuizCard } from "@/components/QuizCard";
import { ReviewMissed } from "@/components/ReviewMissed";
import { UploadBox } from "@/components/UploadBox";
import {
  localizedChapterTitle,
  parseBookIntoChapters,
  sentenceIndexForAudioRatio,
  splitPageIntoParagraphs,
} from "@/lib/chapters";
import { companionCopy } from "@/lib/companion-copy";
import { readerCopy } from "@/lib/reader-copy";
import type {
  BookCacheResponse,
  QuizQuestion,
  QuizResponse,
  SampleBook,
  DocStartResponse,
  DocStatusResponse,
  SummarizeResponse,
  TranslateResponse,
  TtsResponse,
} from "@/lib/contracts";
import { clientFetch, isTimeoutError } from "@/lib/client-http";
import { sha256PrefixFromText } from "@/lib/hash";
import {
  extractPdfText,
  hashPdfFile,
  pdfFitsSizeLimit,
  scannedPdfFitsLimits,
} from "@/lib/pdf-client";
import {
  canReuseExtractedText,
  fallbackExtractedText,
  groupCombineBatches,
  joinSummaries,
  MAX_BOOK_CHARS,
  MAX_SUMMARIZE_CHARS,
  normalizePageMarkers,
  planSummaryChunks,
} from "@/lib/text-utils";
import {
  DEFAULT_OUTPUT_LANGUAGE,
  OUTPUT_LANGUAGE_IDS,
  OUTPUT_LANGUAGES,
  languageFromQuestionText,
  parseDocLanguage,
  parseOutputLanguage,
  type DocLanguageCode,
  type OutputLanguageId,
} from "@/lib/languages";
import { parseQuizValue } from "@/lib/quiz-parse";
import { flowCopy, userFacingError } from "@/lib/flow-copy";
import { bilingual, uiCopy } from "@/lib/ui-copy";
import { getAnonymousUserId } from "@/lib/user-id";

const PAGE_TRANS_STORAGE_KEY = "pustak_saathi_page_trans_v1";

function readStoredPageTranslations(): Record<string, string> {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(PAGE_TRANS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredPageTranslations(map: Record<string, string>) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const entries = Object.entries(map).slice(-60);
    window.localStorage.setItem(PAGE_TRANS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage quota errors in private mode.
  }
}

function detectPageSourceLanguage(text: string): "en" | OutputLanguageId {
  const sample = text.slice(0, 800);
  const latinCount = (sample.match(/[A-Za-z]/g) ?? []).length;
  const nonLatinCount = (sample.match(/[ऀ-ൿ]/g) ?? []).length;
  if (latinCount > nonLatinCount * 1.5 && latinCount >= 18) {
    return "en";
  }
  return languageFromQuestionText(sample);
}

const OUTPUT_LANG_KEY = "pustak_saathi_lang_v1";

function readStoredOutputLanguage(): OutputLanguageId | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(OUTPUT_LANG_KEY);
    if (raw) {
      return parseOutputLanguage(raw);
    }
  } catch {
    // Ignore storage errors in private mode.
  }
  return null;
}

function writeStoredOutputLanguage(lang: OutputLanguageId) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(OUTPUT_LANG_KEY, lang);
  } catch {
    // Ignore storage errors in private mode.
  }
}

function syncReaderUrl(params: {
  book?: string | null;
  ch?: number;
  p?: number;
  lang?: OutputLanguageId;
}) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const url = new URL(window.location.href);
    if (params.book) {
      url.searchParams.set("book", params.book);
      url.searchParams.set("ch", String(Math.max(0, params.ch ?? 0)));
      url.searchParams.set("p", String(Math.max(0, params.p ?? 0)));
    } else {
      url.searchParams.delete("book");
      url.searchParams.delete("ch");
      url.searchParams.delete("p");
    }
    if (params.lang) {
      url.searchParams.set("lang", params.lang);
    }
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  } catch {
    // Ignore history API errors in restricted contexts.
  }
}

const AUDIO_RATE_KEY = "pustak_saathi_audio_rate_v1";

function readStoredAudioRate(): number {
  if (typeof window === "undefined") {
    return 1;
  }
  try {
    const raw = Number(window.localStorage.getItem(AUDIO_RATE_KEY));
    if (raw === 0.85 || raw === 1 || raw === 1.25 || raw === 1.5) {
      return raw;
    }
  } catch {
    // Ignore storage errors.
  }
  return 1;
}

function writeStoredAudioRate(rate: number) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(AUDIO_RATE_KEY, String(rate));
  } catch {
    // Ignore storage errors.
  }
}

function handleTiltMove(event: ReactPointerEvent<HTMLElement>, maxDeg = 7) {
  const rect = event.currentTarget.getBoundingClientRect();
  const px = (event.clientX - rect.left) / Math.max(1, rect.width);
  const py = (event.clientY - rect.top) / Math.max(1, rect.height);
  event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
  event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
  event.currentTarget.style.setProperty("--rx", `${((0.5 - py) * maxDeg * 2).toFixed(2)}deg`);
  event.currentTarget.style.setProperty("--ry", `${((px - 0.5) * maxDeg * 2).toFixed(2)}deg`);
}

function handleTiltLeave(event: ReactPointerEvent<HTMLElement>) {
  event.currentTarget.style.setProperty("--rx", "0deg");
  event.currentTarget.style.setProperty("--ry", "0deg");
}

type Status = {
  kind: "idle" | "working" | "ok" | "error";
  message: string;
};

async function readError(
  response: Response,
  fallback = "Something went wrong.",
  language = "hi",
): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return userFacingError(data.error ?? fallback, language, fallback);
  } catch {
    return fallback;
  }
}

async function summarizeChunk(options: {
  text: string;
  fileHash: string;
  title: string;
  mode: "chunk" | "combine";
  final: boolean;
  language: OutputLanguageId;
}): Promise<string> {
  const response = await clientFetch("/api/summarize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
  if (!response.ok) {
    throw new Error(await readError(response, uiCopy(options.language).couldNotWriteSummary, options.language));
  }
  const data = (await response.json()) as SummarizeResponse;
  return data.summary;
}

export function HomeApp() {
  const [fileName, setFileName] = useState<string>();
  const [fileHash, setFileHash] = useState<string>();
  const [, setPageCount] = useState<number>();
  const [, setTextLength] = useState<number>();
  const [bookText, setBookText] = useState("");
  const [summary, setSummary] = useState("");
  const [audio, setAudio] = useState<TtsResponse | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[] | null>(null);
  const [, setChapterNote] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle", message: "" });
  const [samples, setSamples] = useState<SampleBook[]>([]);
  const [userId, setUserId] = useState("");
  const [progressWarning, setProgressWarning] = useState("");
  const [showReview, setShowReview] = useState(false);
  const [englishSummary, setEnglishSummary] = useState("");
  const [showEnglish, setShowEnglish] = useState(false);
  const [translateStatus, setTranslateStatus] = useState<Status>({ kind: "idle", message: "" });
  const [reviewTick, setReviewTick] = useState(0);
  const [bookLanguage, setBookLanguage] = useState<DocLanguageCode>("hi-IN");
  const [quizLanguage, setQuizLanguage] = useState<OutputLanguageId | null>(null);
  const [outputLanguageId, setOutputLanguageId] = useState<OutputLanguageId>(DEFAULT_OUTPUT_LANGUAGE);
  const [audioFailed, setAudioFailed] = useState(false);
  const [quizFailed, setQuizFailed] = useState(false);
  const [, setPickerExpanded] = useState(true);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [heroWavePreview, setHeroWavePreview] = useState(false);
  const [heroPageFlipped, setHeroPageFlipped] = useState(false);
  const [langPulse, setLangPulse] = useState(false);
  const [readingScale, setReadingScale] = useState<0 | 1 | 2 | 3>(1);
  const [, setActiveSection] = useState<"summary" | "audio" | "ask" | "quiz">("summary");
  const [, setBookFocus] = useState<"summary" | "quiz">("summary");


  const [, setSummaryRead] = useState(false);
  const [, setAudioListened] = useState(false);
  const [, setAskedOnce] = useState(false);
  const [, setQuizDone] = useState(false);
  const [, setReadProgress] = useState(0);
  const [, setCelebrationKind] = useState<"none" | "quiz" | "loop">("none");
  const [, setCelebrationDismissed] = useState(false);
  const [streakCelebrateTick, setStreakCelebrateTick] = useState(0);
  const [streak, setStreak] = useState<ReadingStreakState>({
    totalSessions: 0,
    streakDays: 0,
    lastActiveDate: "",
    recentBookKeys: [],
  });
  const [soundMuted, setSoundMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [resolution, setResolution] = useState<ResolutionState>({
    goalMinutes: 10,
    dailyMinutes: {},
    lastBook: null,
    completedChapters: {},
    bookPositions: {},
  });
  const [todayStamp, setTodayStamp] = useState("");
  const [currentChapterIdx, setCurrentChapterIdx] = useState(0);
  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const [glideTick, setGlideTick] = useState(0);
  const [glideDir, setGlideDir] = useState<"forward" | "back">("forward");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"ask" | "recall" | "quiz" | "recap">("ask");
  const [seededPassage, setSeededPassage] = useState<{ id: number; text: string } | null>(null);
  const [deckRatio, setDeckRatio] = useState(0);
  const [deckPlaying, setDeckPlaying] = useState(false);
  const [pageViewMode, setPageViewMode] = useState<"original" | "translated">("original");
  const [pageTranslations, setPageTranslations] = useState<Record<string, string>>({});
  const [translatingPage, setTranslatingPage] = useState(false);
  const [translatePageError, setTranslatePageError] = useState("");
  const pageTransAbortRef = useRef<AbortController | null>(null);
  const [, setPlaybackState] = useState({
    playing: false,
    part: 0,
    parts: 1,
    currentTime: 0,
    duration: 0,
  });
  const [demoActive, setDemoActive] = useState(false);
  const [demoStep, setDemoStep] = useState<0 | 1 | 2 | 3>(0);
  const [demoPaused, setDemoPaused] = useState(false);
  const [, setDemoNarrationIdx] = useState(0);
  const requestGen = useRef(0);
  const outputLanguageRef = useRef(outputLanguageId);








  const langPulseTimerRef = useRef<number | null>(null);
  const summaryReadRef = useRef(false);
  const audioListenedRef = useRef(false);
  const askedOnceRef = useRef(false);
  const quizDoneRef = useRef(false);
  const isAudioPlayingRef = useRef(false);
  const uploadedFileRef = useRef<File | null>(null);
  const fileHashRef = useRef<string | undefined>(fileHash);
  const activeSampleIdRef = useRef<string | undefined>(undefined);
  const urlRestoredRef = useRef(false);
  const busy = status.kind === "working" || translateStatus.kind === "working";
  const copy = uiCopy(outputLanguageId);
  const flow = flowCopy(outputLanguageId);
  const companion = companionCopy(outputLanguageId);
  const rCopy = readerCopy(outputLanguageId);
  const parsedBook = useMemo(() => parseBookIntoChapters(bookText), [bookText]);
  const safeChapterIdx = Math.min(currentChapterIdx, Math.max(0, parsedBook.chapters.length - 1));
  const activeChapter = parsedBook.chapters[safeChapterIdx] ?? null;
  const safePageIdx = activeChapter
    ? Math.min(currentPageIdx, Math.max(0, activeChapter.pages.length - 1))
    : 0;
  const activePageText = activeChapter?.pages[safePageIdx] ?? "";
  const pageCacheKey = fileHash
    ? `${fileHash}:${safeChapterIdx}:${safePageIdx}:${outputLanguageId}`
    : "";
  const translatedPageText = pageCacheKey ? pageTranslations[pageCacheKey] ?? "" : "";
  const pageSourceLang = useMemo(() => detectPageSourceLanguage(activePageText || bookText), [activePageText, bookText]);
  const canTranslatePage = Boolean(activePageText.trim()) && pageSourceLang !== outputLanguageId;
  const effectivePageText =
    pageViewMode === "translated" && translatedPageText ? translatedPageText : activePageText;
  const activeChapterDisplayTitle = activeChapter
    ? localizedChapterTitle(activeChapter, rCopy)
    : "";
  const activePageInfo = useMemo(() => splitPageIntoParagraphs(effectivePageText), [effectivePageText]);
  const readerSentenceIdx = useMemo(() => {
    if (!deckPlaying || activePageInfo.totalSentences <= 0) {
      return null;
    }
    return sentenceIndexForAudioRatio(activePageInfo, deckRatio);
  }, [deckPlaying, deckRatio, activePageInfo]);
  const completedChapterList = useMemo(
    () => getCompletedChapters(resolution, fileHash),
    [resolution, fileHash],
  );
  const activeChapterCompleted = completedChapterList.includes(safeChapterIdx);
  const chapterProgressPct = useMemo(() => {
    if (parsedBook.totalPages <= 0) {
      return 0;
    }
    let pagesBefore = 0;
    for (let i = 0; i < safeChapterIdx; i += 1) {
      pagesBefore += parsedBook.chapters[i]?.pages.length ?? 0;
    }
    return Math.min(100, Math.round(((pagesBefore + safePageIdx + 1) / parsedBook.totalPages) * 100));
  }, [parsedBook, safeChapterIdx, safePageIdx]);
  const demoFixture = useMemo(
    () => (demoActive ? getDemoFixture(outputLanguageId) : null),
    [demoActive, outputLanguageId],
  );

  function clearQuiz() {
    setQuestions(null);
    setQuizLanguage(null);
  }

  function replaceQuiz(next: QuizQuestion[] | null | undefined, language: OutputLanguageId) {
    if (language !== outputLanguageRef.current) {
      return;
    }
    const parsed = parseQuizValue(next ?? null, language);
    if (parsed) {
      setQuestions(parsed);
      setQuizLanguage(language);
      return;
    }
    clearQuiz();
  }

  function beginRequest(): number {
    requestGen.current += 1;
    return requestGen.current;
  }

  function requestIsCurrent(gen: number): boolean {
    return requestGen.current === gen;
  }

  const bumpReview = useCallback(() => {
    setReviewTick((value) => value + 1);
  }, []);

  const onProgressWarning = useCallback((message: string) => {
    setProgressWarning(message);
  }, []);

  const triggerLoopIfComplete = useCallback((overrides?: Partial<{
    summaryRead: boolean;
    audioListened: boolean;
    askedOnce: boolean;
    quizDone: boolean;
  }>) => {
    const doneSummary = overrides?.summaryRead ?? summaryReadRef.current;
    const doneAudio = overrides?.audioListened ?? audioListenedRef.current;
    const doneAsk = overrides?.askedOnce ?? askedOnceRef.current;
    const doneQuiz = overrides?.quizDone ?? quizDoneRef.current;
    if (doneSummary && doneAudio && doneAsk && doneQuiz) {
      setCelebrationKind("loop");
      setCelebrationDismissed(false);
      setStreakCelebrateTick((value) => value + 1);
      if (fileHashRef.current) {
        setStreak(recordReadingSession(fileHashRef.current));
      }
      return true;
    }
    return false;
  }, []);

  const markSummaryRead = useCallback(() => {
    if (summaryReadRef.current) {
      return;
    }
    summaryReadRef.current = true;
    setSummaryRead(true);
    triggerLoopIfComplete({ summaryRead: true });
  }, [triggerLoopIfComplete]);

  const handlePlayingChange = useCallback((playing: boolean) => {
    isAudioPlayingRef.current = playing;
    setIsAudioPlaying(playing);
    if (playing) {
      const wasDone = audioListenedRef.current;
      audioListenedRef.current = true;
      setAudioListened(true);
      setActiveSection("audio");
      if (!wasDone) {
        triggerLoopIfComplete({ audioListened: true });
      }
    }
  }, [triggerLoopIfComplete]);

  const handleAnswerReady = useCallback(() => {
    const wasDone = askedOnceRef.current;
    askedOnceRef.current = true;
    setAskedOnce(true);
    setActiveSection("ask");
    if (!wasDone) {
      triggerLoopIfComplete({ askedOnce: true });
    }
  }, [triggerLoopIfComplete]);

  const handlePlaybackProgress = useCallback(
    (state: { playing: boolean; part: number; parts: number; currentTime: number; duration: number }) => {
      setPlaybackState(state);
    },
    [],
  );

  const handleRecallComplete = useCallback(() => {
    setResolution(addReadingMinutes(3));
    setStreakCelebrateTick((value) => value + 1);
    if (fileHashRef.current) {
      setStreak(recordReadingSession(fileHashRef.current));
    }
  }, []);

  const handleQuizDone = useCallback(() => {
    quizDoneRef.current = true;
    setQuizDone(true);
    setActiveSection("quiz");
    setStreakCelebrateTick((value) => value + 1);
    setResolution(addReadingMinutes(5));
    if (fileHashRef.current) {
      setStreak(recordReadingSession(fileHashRef.current));
    }
    const isFullLoop = triggerLoopIfComplete({ quizDone: true });
    if (!isFullLoop) {
      setCelebrationKind("quiz");
      setCelebrationDismissed(false);
    }
  }, [triggerLoopIfComplete]);

  function handlePlaybackRateChange(nextRate: number) {
    setPlaybackRate(nextRate);
    writeStoredAudioRate(nextRate);
  }

  function toggleSoundMute() {
    const next = !soundMuted;
    setSoundMuted(next);
    persistSoundMuted(next);
    if (!next) {
      playPageTurnSound();
    }
  }

  function handleChangeGoal(mins: GoalMinutes) {
    playPageTurnSound();
    setResolution(updateGoalMinutes(mins));
  }

  function startDemo() {
    playPageTurnSound();
    beginRequest();
    resetBookState();
    const fixture = getDemoFixture(outputLanguageRef.current);
    setDemoActive(true);
    setDemoStep(0);
    setDemoPaused(false);
    setDemoNarrationIdx(0);
    setFileName(fixture.bookTitle);
    setFileHash(fixture.fileHash);
    setBookText(fixture.bookText);
    setSummary(fixture.summary);
    setCurrentChapterIdx(0);
    setCurrentPageIdx(0);
    setDrawerOpen(false);
    setDrawerTab("ask");
    setDeckPlaying(true);
    setDeckRatio(0.08);
    setPickerExpanded(false);
    setActiveSection("summary");
    setBookFocus("summary");
    setReadProgress(35);
    setStatus({ kind: "idle", message: "" });
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }

  function exitDemo() {
    playPageTurnSound();
    setDemoActive(false);
    setDemoPaused(false);
    setDemoStep(0);
    setDemoNarrationIdx(0);
    setDeckPlaying(false);
    setDeckRatio(0);
    setDrawerOpen(false);
    resetBookState();
    setFileName(undefined);
    setStatus({ kind: "idle", message: "" });
  }

  function goToDemoStep(next: 0 | 1 | 2 | 3) {
    playPageTurnSound();
    setDemoStep(next);
    if (next === 0) {
      setDrawerOpen(false);
      setDemoNarrationIdx(0);
      setDeckPlaying(true);
      setDeckRatio(0.12);
    } else if (next === 1 || next === 2) {
      setDeckPlaying(false);
      setDrawerTab("ask");
      setDrawerOpen(true);
    } else {
      setDeckPlaying(false);
      setDrawerTab("recall");
      setDrawerOpen(true);
    }
  }

  function backToLibrary() {
    activeSampleIdRef.current = undefined;
    syncReaderUrl({ book: null, lang: outputLanguageRef.current });
    playPageTurnSound();
    setDemoActive(false);
    setDeckPlaying(false);
    setDeckRatio(0);
    setDrawerOpen(false);
    resetBookState();
    setFileName(undefined);
    setStatus({ kind: "idle", message: "" });
  }

  const handleDeckPlaying = useCallback((playing: boolean) => {
    setDeckPlaying(playing);
    isAudioPlayingRef.current = playing;
    setIsAudioPlaying(playing);
    if (playing) {
      audioListenedRef.current = true;
      setAudioListened(true);
    }
  }, []);

  const handleDeckProgress = useCallback((ratio: number, playing: boolean) => {
    setDeckRatio(ratio);
    setDeckPlaying(playing);
  }, []);

  function navigateChapter(nextIdx: number, nextPage = 0, dir: "forward" | "back" = "forward") {
    const maxCh = Math.max(0, parsedBook.chapters.length - 1);
    const clampedCh = Math.max(0, Math.min(maxCh, nextIdx));
    const targetPages = parsedBook.chapters[clampedCh]?.pages.length ?? 1;
    const clampedPg = Math.max(0, Math.min(targetPages - 1, nextPage));
    playPageTurnSound();
    setGlideDir(dir);
    setGlideTick((v) => v + 1);
    setCurrentChapterIdx(clampedCh);
    setCurrentPageIdx(clampedPg);
    setDeckPlaying(false);
    setDeckRatio(0);
    pageTransAbortRef.current?.abort();
    setTranslatingPage(false);
    setTranslatePageError("");
    setPageViewMode("original");
    if (fileHash) {
      const nextState = saveBookPosition(fileHash, clampedCh, clampedPg);
      setResolution(nextState);
      if (fileName) {
        const pct = Math.min(100, Math.round(((clampedCh + 1) / Math.max(1, parsedBook.chapters.length)) * 100));
        setResolution(
          saveLastBookState({
            title: fileName,
            sampleId: activeSampleIdRef.current,
            fileHash,
            chapterIdx: clampedCh,
            pageIdx: clampedPg,
            language: outputLanguageId,
            readProgress: pct,
          }),
        );
      }
    }
    if (activeSampleIdRef.current) {
      syncReaderUrl({ book: activeSampleIdRef.current, ch: clampedCh, p: clampedPg, lang: outputLanguageRef.current });
    }
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }

  function handlePrevPage() {
    if (safePageIdx > 0) {
      navigateChapter(safeChapterIdx, safePageIdx - 1, "back");
    } else if (safeChapterIdx > 0) {
      const prevPages = parsedBook.chapters[safeChapterIdx - 1]?.pages.length ?? 1;
      navigateChapter(safeChapterIdx - 1, Math.max(0, prevPages - 1), "back");
    }
  }

  function handleNextPage() {
    const pageCountInChapter = activeChapter?.pages.length ?? 1;
    if (safePageIdx + 1 < pageCountInChapter) {
      navigateChapter(safeChapterIdx, safePageIdx + 1, "forward");
    } else if (safeChapterIdx + 1 < parsedBook.chapters.length) {
      navigateChapter(safeChapterIdx + 1, 0, "forward");
    }
  }

  function handleToggleChapterComplete() {
    if (!fileHash) {
      return;
    }
    playPageTurnSound();
    const next = toggleChapterCompleted(fileHash, safeChapterIdx);
    setResolution(next);
    if (next.completedChapters?.[fileHash]?.includes(safeChapterIdx)) {
      setStreakCelebrateTick((v) => v + 1);
      setStreak(recordReadingSession(fileHash));
    }
  }

  function handleAskPassage(passage: string) {
    playPageTurnSound();
    setSeededPassage({ id: Date.now(), text: passage });
    setDrawerTab("ask");
    setDrawerOpen(true);
    setActiveSection("ask");
  }

  async function handleTogglePageView(nextMode: "original" | "translated") {
    if (nextMode === "original") {
      pageTransAbortRef.current?.abort();
      setTranslatingPage(false);
      setTranslatePageError("");
      setPageViewMode("original");
      setDeckPlaying(false);
      setDeckRatio(0);
      return;
    }
    if (!canTranslatePage || !activePageText.trim() || !pageCacheKey) {
      return;
    }
    if (pageTranslations[pageCacheKey]) {
      playPageTurnSound();
      setTranslatePageError("");
      setPageViewMode("translated");
      setDeckPlaying(false);
      setDeckRatio(0);
      return;
    }

    pageTransAbortRef.current?.abort();
    const controller = new AbortController();
    pageTransAbortRef.current = controller;
    setTranslatingPage(true);
    setTranslatePageError("");
    try {
      const response = await clientFetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          text: activePageText.slice(0, 2_100),
          fileHash,
          purpose: "page",
          sourceLanguage: pageSourceLang === "en" ? "en-IN" : pageSourceLang,
          targetLanguage: outputLanguageId,
          language: outputLanguageId,
        }),
      });
      if (controller.signal.aborted) {
        return;
      }
      if (!response.ok) {
        throw new Error(await readError(response, rCopy.inlineActionError, outputLanguageId));
      }
      const data = (await response.json()) as TranslateResponse;
      if (controller.signal.aborted) {
        return;
      }
      const translated = data.translated_text?.trim() ?? "";
      if (!translated) {
        throw new Error(rCopy.inlineActionError);
      }
      setPageTranslations((prev) => {
        const nextMap = { ...prev, [pageCacheKey]: translated };
        writeStoredPageTranslations(nextMap);
        return nextMap;
      });
      playPageTurnSound();
      setPageViewMode("translated");
      setDeckPlaying(false);
      setDeckRatio(0);
    } catch (caught) {
      if (controller.signal.aborted) {
        return;
      }
      setTranslatePageError(caught instanceof Error ? caught.message : rCopy.inlineActionError);
    } finally {
      if (pageTransAbortRef.current === controller) {
        setTranslatingPage(false);
      }
    }
  }

  useEffect(() => {
    fileHashRef.current = fileHash;
  }, [fileHash]);

  useEffect(() => {
    outputLanguageRef.current = outputLanguageId;
    document.documentElement.setAttribute("lang", htmlLangFor(outputLanguageId));
  }, [outputLanguageId]);

  useEffect(() => {
    return () => {
      if (langPulseTimerRef.current !== null) {
        window.clearTimeout(langPulseTimerRef.current);
      }
      pageTransAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!bookText || demoActive) {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        setResolution(addReadingMinutes(0.5));
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [bookText, demoActive]);

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  useEffect(() => {
    if (!demoActive || demoPaused) {
      return;
    }
    let ticks = 0;
    const id = window.setInterval(() => {
      ticks += 1;
      setDemoNarrationIdx((prev) => prev + 1);
      if (ticks % 3 === 0) {
        setDemoStep((prev) => {
          if (prev >= 3) {
            return 3;
          }
          const next = (prev + 1) as 0 | 1 | 2 | 3;
          window.requestAnimationFrame(() => {
            if (next === 1 || next === 2) {
              setDeckPlaying(false);
              setDrawerTab("ask");
              setDrawerOpen(true);
            } else if (next === 3) {
              setDeckPlaying(false);
              setDrawerTab("recall");
              setDrawerOpen(true);
            }
          });
          return next;
        });
      }
    }, 2200);
    return () => {
      window.clearInterval(id);
    };
  }, [demoActive, demoPaused, demoStep]);

  useEffect(() => {
    let cancelled = false;
    void clientFetch("/samples/manifest.json")
      .then((response) => response.json())
      .then((data: { samples?: SampleBook[] }) => {
        if (!cancelled) {
          setSamples(data.samples ?? []);
          setUserId(getAnonymousUserId());
          setStreak(readReadingStreak());
          setSoundMuted(isSoundMuted());
          setPlaybackRate(readStoredAudioRate());
          setResolution(readResolutionState());
          setTodayStamp(resolutionDateStamp());
          setPageTranslations(readStoredPageTranslations());
          const urlParams = new URLSearchParams(window.location.search);
          const urlLang = urlParams.get("lang");
          const storedLang = readStoredOutputLanguage();
          const hydratedLang = urlLang ? parseOutputLanguage(urlLang) : storedLang;
          if (hydratedLang && hydratedLang !== outputLanguageRef.current) {
            outputLanguageRef.current = hydratedLang;
            setOutputLanguageId(hydratedLang);
          }

        }
      })
      .catch(() => {
        if (!cancelled) {
          setSamples([]);
          setUserId(getAnonymousUserId());
          setStreak(readReadingStreak());
          setSoundMuted(isSoundMuted());
          setResolution(readResolutionState());
          setTodayStamp(resolutionDateStamp());
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function resetBookState() {
    setSummary("");
    setAudio(null);
    clearQuiz();
    setChapterNote("");
    setBookText("");
    setTextLength(undefined);
    setPageCount(undefined);
    setFileHash(undefined);
    setShowReview(false);
    setEnglishSummary("");
    setShowEnglish(false);
    setTranslateStatus({ kind: "idle", message: "" });
    setProgressWarning("");
    setAudioFailed(false);
    setQuizFailed(false);
    setPickerExpanded(true);
    isAudioPlayingRef.current = false;
    setIsAudioPlaying(false);
    summaryReadRef.current = false;
    audioListenedRef.current = false;
    askedOnceRef.current = false;
    quizDoneRef.current = false;
    setSummaryRead(false);
    setAudioListened(false);
    setAskedOnce(false);
    setQuizDone(false);
    setReadProgress(0);
    setCelebrationKind("none");
    setCelebrationDismissed(false);
    setBookFocus("summary");
    setActiveSection("summary");
    setCurrentChapterIdx(0);
    setCurrentPageIdx(0);
    setDeckPlaying(false);
    setDeckRatio(0);
    setDrawerOpen(false);
    setSeededPassage(null);
    pageTransAbortRef.current?.abort();
    setTranslatingPage(false);
    setTranslatePageError("");
    setPageViewMode("original");
  }

  async function saveExtractedText(hash: string, text: string, language?: string) {
    try {
      const file = uploadedFileRef.current;
      if (file) {
        const form = new FormData();
        form.append("file", file, file.name || "book.pdf");
        form.append("hash", hash);
        form.append("extractedText", text);
        if (language) {
          form.append("language", language);
        }
        await clientFetch("/api/book-cache", { method: "POST", body: form });
        return;
      }
      await clientFetch("/api/book-cache", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hash, extractedText: text, language }),
      });
    } catch {
      // Extraction still works if the cache write fails.
    }
  }

  async function loadCachedBook(
    hash: string,
    language: OutputLanguageId = outputLanguageId,
  ): Promise<BookCacheResponse | null> {
    try {
      const cacheResponse = await clientFetch(
        `/api/book-cache?hash=${encodeURIComponent(hash)}&lang=${encodeURIComponent(language)}`,
      );
      if (!cacheResponse.ok) {
        return null;
      }
      return (await cacheResponse.json()) as BookCacheResponse;
    } catch {
      return null;
    }
  }

  function applyCachedBook(cached: BookCacheResponse, language: OutputLanguageId = outputLanguageId) {
    if (cached.extractedText) {
      const normalizedCached = normalizePageMarkers(cached.extractedText);
      setBookText((prev) => (prev && prev.length >= normalizedCached.length ? prev : normalizedCached));
      setTextLength(cached.extractedText.length);
    }
    if (cached.summary) {
      setSummary(cached.summary);
      setPickerExpanded(false);
    } else {
      setSummary("");
      setPickerExpanded(true);
      isAudioPlayingRef.current = false;
      setIsAudioPlaying(false);
    }
    if (cached.summaryEn) {
      setEnglishSummary(cached.summaryEn);
    } else {
      setEnglishSummary("");
    }
    replaceQuiz(cached.questions, language);
    if (cached.audioParts > 0 && cached.audioHash) {
      setAudio({ hash: cached.audioHash, parts: cached.audioParts, cached: true });
    } else {
      setAudio(null);
    }
  }

  async function continueCachedBook(
    cached: BookCacheResponse,
    hash: string,
    title: string,
    language: OutputLanguageId = outputLanguageId,
    gen: number = requestGen.current,
  ) {
    if (!requestIsCurrent(gen)) {
      return;
    }
    applyCachedBook(cached, language);
    if (!cached.summary) {
      return;
    }
    setStreak(recordReadingSession(hash));
    setResolution(
      saveLastBookState({
        title,
        sampleId: activeSampleIdRef.current,
        language,
        readProgress: 20,
      }),
    );
    if (cached.questions) {
      setAudioFailed(false);
      setQuizFailed(false);
      setStatus({
        kind: "ok",
        message:
          cached.audioParts > 0
            ? uiCopy(language).savedSummaryAudioAndQuizReady
            : `${uiCopy(language).savedSummaryAndQuizReady} ${uiCopy(language).pressListenHint}`,
      });
      return;
    }
    setStatus({
      kind: "working",
      message: uiCopy(language).makingQuiz,
    });
    await finishSummary(cached.summary, hash, title, {
      skipQuiz: false,
      skipAudio: true,
      audioReady: cached.audioParts > 0,
      language,
      gen,
    });
  }

  async function readScannedPdf(file: File, pageCount: number, hash: string, gen: number): Promise<string> {
    const form = new FormData();
    form.append("file", file, file.name || "book.pdf");
    form.append("pageCount", String(pageCount));
    form.append("language", bookLanguage);
    const startResponse = await clientFetch("/api/doc", { method: "POST", body: form });
    if (!startResponse.ok) {
      throw new Error(await readError(startResponse, flowCopy(outputLanguageRef.current).couldNotReadScanned, outputLanguageRef.current));
    }
    const started = (await startResponse.json()) as DocStartResponse;
    if (started.text?.trim()) {
      return started.text.trim();
    }
    if (!started.job_id) {
      throw new Error(flowCopy(outputLanguageRef.current).couldNotReadScanned);
    }

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      if (!requestIsCurrent(gen)) {
        throw new Error(flowCopy(outputLanguageRef.current).couldNotReadScanned);
      }
      const statusResponse = await clientFetch(
        `/api/doc/status?job_id=${encodeURIComponent(started.job_id)}&hash=${encodeURIComponent(hash)}&language=${encodeURIComponent(bookLanguage)}`,
      );
      const statusBody = (await statusResponse.json()) as DocStatusResponse & { error?: string };
      if (!statusResponse.ok) {
        throw new Error(
          userFacingError(
            statusBody.error ?? flowCopy(outputLanguageRef.current).couldNotReadScanned,
            outputLanguageRef.current,
            flowCopy(outputLanguageRef.current).couldNotReadScanned,
          ),
        );
      }
      if (statusBody.text?.trim()) {
        return statusBody.text.trim();
      }
      const jobStatus = statusBody.status.trim().toLowerCase();
      if (jobStatus === "failed" || jobStatus === "rejected") {
        throw new Error(
          userFacingError(
            statusBody.error ?? flowCopy(outputLanguageRef.current).couldNotReadScanned,
            outputLanguageRef.current,
            flowCopy(outputLanguageRef.current).couldNotReadScanned,
          ),
        );
      }
    }

    throw new Error(flowCopy(outputLanguageRef.current).scannedTimeout);
  }

  async function onFile(file: File) {
    activeSampleIdRef.current = undefined;
    setDemoActive(false);
    resetBookState();
    uploadedFileRef.current = file;
    const gen = beginRequest();
    setFileName(file.name);
    setStatus({ kind: "working", message: flowCopy(outputLanguageRef.current).readingPdf });

    try {
      if (file.size <= 0) {
        setFileName(undefined);
        setStatus({ kind: "error", message: bilingual(copy.emptyPdf, "This PDF has no readable text.") });
        return;
      }
      if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
        setFileName(undefined);
        setStatus({ kind: "error", message: uiCopy(outputLanguageRef.current).pdfReadError });
        return;
      }
      if (!pdfFitsSizeLimit(file)) {
        setFileName(undefined);
        setStatus({
          kind: "error",
          message: bilingual(copy.pdfTooBig, "This PDF is too big to read (limit about 25 MB). Please upload a smaller part of the book, or try a sample book."),
        });
        return;
      }
      const hashed = await hashPdfFile(file);
      if (!requestIsCurrent(gen)) {
        return;
      }
      setFileHash(hashed.fileHash);

      const cached = await loadCachedBook(hashed.fileHash);
      if (!requestIsCurrent(gen)) {
        return;
      }
      const browserExtract = cached?.summary || cached?.extractedText ? await extractPdfText(file, hashed) : null;
      if (browserExtract && !requestIsCurrent(gen)) {
        return;
      }
      const reuseCachedText =
        Boolean(browserExtract?.usable) || canReuseExtractedText(cached?.extractedLanguage, bookLanguage);
      if (cached?.summary && reuseCachedText) {
        applyCachedBook(
          cached.extractedText
            ? { ...cached, extractedText: normalizePageMarkers(cached.extractedText) }
            : cached,
          outputLanguageId,
        );
        if (!cached.extractedText) {
          const extracted = browserExtract ?? (await extractPdfText(file, hashed));
          if (!requestIsCurrent(gen)) {
            return;
          }
          setPageCount(extracted.pageCount);
          let bookTextValue = extracted.text;
          let scanned = false;
          if (!extracted.usable && scannedPdfFitsLimits(file, extracted.pageCount)) {
            try {
              bookTextValue = await readScannedPdf(file, extracted.pageCount, hashed.fileHash, gen);
              scanned = true;
            } catch (error) {
              const fallback = fallbackExtractedText(extracted.text);
              if (!fallback) {
                throw error;
              }
              bookTextValue = fallback;
            }
          }
          if (!requestIsCurrent(gen)) {
            return;
          }
          if (!bookTextValue.trim()) {
            setFileName(undefined);
            setStatus({ kind: "error", message: bilingual(copy.emptyPdf, "This PDF has no readable text.") });
            return;
          }
          if (bookTextValue) {
            setBookText(bookTextValue);
            setTextLength(bookTextValue.length);
            await saveExtractedText(
              hashed.fileHash,
              bookTextValue,
              scanned || !extracted.usable ? bookLanguage : undefined,
            );
          }
        }
        await continueCachedBook(cached, hashed.fileHash, file.name, outputLanguageId, gen);
        return;
      }

      if (cached?.extractedText && reuseCachedText) {
        const savedText = normalizePageMarkers(cached.extractedText);
        if (savedText.length > MAX_BOOK_CHARS) {
          setFileName(undefined);
          setStatus({
            kind: "error",
            message: bilingual(copy.bookTooLong, "This book is too long for the current limit. Please upload a shorter PDF."),
          });
          return;
        }
        setBookText(savedText);
        setTextLength(savedText.length);
        setStatus({ kind: "idle", message: "" });
        return;
      }

      const extracted = await extractPdfText(file, hashed);
      if (!requestIsCurrent(gen)) {
        return;
      }
      setPageCount(extracted.pageCount);
      setTextLength(extracted.text.length);

      let bookTextValue = extracted.text;
      let scanned = false;
      if (!extracted.usable) {
        if (!scannedPdfFitsLimits(file, extracted.pageCount)) {
          const fallback = fallbackExtractedText(extracted.text);
          if (!fallback) {
            setFileName(undefined);
            setStatus({
              kind: "error",
              message: bilingual(
                copy.scannedPdfTooBig,
                "This scanned PDF is too big to read (limit about 4 MB and 20 pages). Please upload a smaller part of the book, or try a sample book.",
              ),
            });
            return;
          }
          bookTextValue = fallback;
        } else {
          setStatus({ kind: "working", message: flow.readingPdf });
          try {
            bookTextValue = await readScannedPdf(file, extracted.pageCount, hashed.fileHash, gen);
            scanned = true;
          } catch (error) {
            const fallback = fallbackExtractedText(extracted.text);
            if (!fallback) {
              throw error;
            }
            bookTextValue = fallback;
          }
          setTextLength(bookTextValue.length);
        }
      }

      if (!requestIsCurrent(gen)) {
        return;
      }
      if (!bookTextValue.trim()) {
        setFileName(undefined);
        setStatus({ kind: "error", message: bilingual(copy.emptyPdf, "This PDF has no readable text.") });
        return;
      }
      if (bookTextValue.length > MAX_BOOK_CHARS) {
        setFileName(undefined);
        setStatus({
          kind: "error",
          message: bilingual(copy.bookTooLong, "This book is too long for the current limit. Please upload a shorter PDF."),
        });
        return;
      }

      setBookText(bookTextValue);
      await saveExtractedText(
        hashed.fileHash,
        bookTextValue,
        scanned || !extracted.usable ? bookLanguage : undefined,
      );
      if (!requestIsCurrent(gen)) {
        return;
      }
      setStatus({ kind: "idle", message: "" });
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
      setFileName(undefined);
      const lang = outputLanguageRef.current;
      const fallback = uiCopy(lang).pdfReadError;
      const message = isTimeoutError(error)
        ? uiCopy(lang).requestTimeout
        : error instanceof Error && error.message
          ? error.message.includes("Could not read this PDF")
            ? fallback
            : userFacingError(error.message, lang, fallback)
          : fallback;
      setStatus({ kind: "error", message });
    }
  }

  async function runSummary(
    text: string,
    hash: string,
    title: string,
    language: OutputLanguageId = outputLanguageId,
    gen: number = requestGen.current,
  ) {
    setSummary("");
    setEnglishSummary("");
    setShowEnglish(false);
    setTranslateStatus({ kind: "idle", message: "" });
    setAudio(null);
    isAudioPlayingRef.current = false;
    setIsAudioPlaying(false);
    clearQuiz();
    summaryReadRef.current = false;
    audioListenedRef.current = false;
    askedOnceRef.current = false;
    quizDoneRef.current = false;
    setSummaryRead(false);
    setAudioListened(false);
    setAskedOnce(false);
    setQuizDone(false);
    setReadProgress(0);
    setCelebrationKind("none");
    setCelebrationDismissed(false);
    setBookFocus("summary");
    setActiveSection("summary");
    setChapterNote("");
    setAudioFailed(false);
    setQuizFailed(false);
    setStatus({ kind: "working", message: flowCopy(language).checkingSaved });

    try {
      const cached = await loadCachedBook(hash, language);
      if (!requestIsCurrent(gen)) {
        return;
      }
      if (cached) {
        if (cached.summary) {
          applyCachedBook(cached, language);
          setStreak(recordReadingSession(hash));

          if (cached.questions) {
            setStatus({
              kind: "ok",
              message:
                cached.audioParts > 0
                  ? uiCopy(language).savedSummaryAudioAndQuizReady
                  : `${uiCopy(language).savedSummaryAndQuizReady} ${uiCopy(language).pressListenHint}`,
            });
            return;
          }

          setStatus({
            kind: "working",
            message: uiCopy(language).makingQuiz,
          });
          await finishSummary(cached.summary, hash, title, {
            skipQuiz: false,
            skipAudio: true,
            audioReady: cached.audioParts > 0,
            language,
            gen,
          });
          return;
        }
      }

      setStatus({ kind: "working", message: uiCopy(language).writingSummary });
      const plan = planSummaryChunks(text);
      if (plan.longChapter) {
        setChapterNote(flowCopy(language).longChapter);
      }
      const chunks = plan.chunks;
      const partials: string[] = [];

      for (const [index, chunk] of chunks.entries()) {
        const isOnlyChunk = chunks.length === 1;
        setStatus({
          kind: "working",
          message: isOnlyChunk
            ? uiCopy(language).writingSummary
            : `${uiCopy(language).writingSummary} ${index + 1}/${chunks.length}`,
        });
        const partial = await summarizeChunk({
          text: chunk,
          fileHash: hash,
          title,
          mode: "chunk",
          final: isOnlyChunk,
          language,
        });
        if (!requestIsCurrent(gen)) {
          return;
        }
        partials.push(partial);
      }

      let finalSummary = partials[0] ?? "";
      if (partials.length > 1) {
        setStatus({ kind: "working", message: uiCopy(language).writingSummary });
        let level = partials;
        while (level.length > 1) {
          const joined = joinSummaries(level);
          if (joined.length <= MAX_SUMMARIZE_CHARS) {
            finalSummary = await summarizeChunk({
              text: joined,
              fileHash: hash,
              title,
              mode: "combine",
              final: true,
              language,
            });
            if (!requestIsCurrent(gen)) {
              return;
            }
            break;
          }

          const nextLevel: string[] = [];
          for (const batch of groupCombineBatches(level, MAX_SUMMARIZE_CHARS)) {
            if (batch.length === 1) {
              nextLevel.push(batch[0] ?? "");
              continue;
            }
            nextLevel.push(
              await summarizeChunk({
                text: joinSummaries(batch),
                fileHash: hash,
                title,
                mode: "combine",
                final: false,
                language,
              }),
            );
            if (!requestIsCurrent(gen)) {
              return;
            }
          }
          if (nextLevel.length >= level.length) {
            throw new Error(uiCopy(language).couldNotWriteSummary);
          }
          level = nextLevel.filter((part) => part.trim().length > 0);
        }
        if (level.length === 1) {
          finalSummary = level[0] ?? finalSummary;
        }
      }

      if (!requestIsCurrent(gen)) {
        return;
      }
      setSummary(finalSummary);
      setPickerExpanded(false);
      setStreak(recordReadingSession(hash));
      setResolution(
        saveLastBookState({
          title,
          sampleId: activeSampleIdRef.current,
          language,
          readProgress: 20,
        }),
      );
      setStatus({
        kind: "working",
        message: uiCopy(language).makingQuiz,
      });
      await finishSummary(finalSummary, hash, title, { language, gen, skipAudio: true });
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
      setFileName(undefined);
      const message = isTimeoutError(error)
        ? uiCopy(language).requestTimeout
        : error instanceof Error
          ? error.message
          : uiCopy(language).couldNotWriteSummary;
      setStatus({ kind: "error", message });
    }
  }

  async function onShowEnglish() {
    if (!summary || !fileHash) {
      return;
    }
    markSummaryRead();
    if (showEnglish) {
      setShowEnglish(false);
      setTranslateStatus({ kind: "idle", message: "" });
      return;
    }
    if (englishSummary) {
      setShowEnglish(true);
      setTranslateStatus({ kind: "idle", message: "" });
      return;
    }

    const gen = requestGen.current;
    setTranslateStatus({ kind: "working", message: copy.translatingEnglish });
    try {
      const response = await clientFetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: summary, fileHash, language: outputLanguageId }),
      });
      if (!requestIsCurrent(gen)) {
        return;
      }
      if (!response.ok) {
        throw new Error(await readError(response, copy.couldNotTranslate, outputLanguageId));
      }
      const data = (await response.json()) as TranslateResponse;
      if (!requestIsCurrent(gen)) {
        return;
      }
      setEnglishSummary(data.translated_text);
      setShowEnglish(true);
      setTranslateStatus({ kind: "idle", message: "" });
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
      setFileName(undefined);
      const message = isTimeoutError(error)
        ? copy.requestTimeout
        : error instanceof Error
          ? error.message
          : copy.couldNotTranslate;
      setTranslateStatus({ kind: "error", message });
    }
  }

  async function onSummarize() {
    if (!bookText || !fileHash || !fileName) {
      return;
    }
    const gen = beginRequest();
    await runSummary(bookText, fileHash, fileName, outputLanguageId, gen);
  }

  async function onOutputLanguage(next: OutputLanguageId) {
    if (demoActive) {
      outputLanguageRef.current = next;
      setOutputLanguageId(next);
      const fixture = getDemoFixture(next);
      setFileName(fixture.bookTitle);
      setFileHash(fixture.fileHash);
      setBookText(fixture.bookText);
      setSummary(fixture.summary);
      setDemoNarrationIdx(0);
      return;
    }
    const gen = beginRequest();
    outputLanguageRef.current = next;
    setOutputLanguageId(next);
    writeStoredOutputLanguage(next);
    syncReaderUrl({ book: activeSampleIdRef.current ?? null, ch: currentChapterIdx, p: currentPageIdx, lang: next });
    setLangPulse(true);
    if (langPulseTimerRef.current !== null) {
      window.clearTimeout(langPulseTimerRef.current);
    }
    langPulseTimerRef.current = window.setTimeout(() => {
      setLangPulse(false);
      langPulseTimerRef.current = null;
    }, 720);
    setSummary("");
    setEnglishSummary("");
    setShowEnglish(false);
    setTranslateStatus({ kind: "idle", message: "" });
    setAudio(null);
    isAudioPlayingRef.current = false;
    setIsAudioPlaying(false);
    clearQuiz();
    summaryReadRef.current = false;
    audioListenedRef.current = false;
    askedOnceRef.current = false;
    quizDoneRef.current = false;
    setSummaryRead(false);
    setAudioListened(false);
    setAskedOnce(false);
    setQuizDone(false);
    setReadProgress(0);
    setCelebrationKind("none");
    setCelebrationDismissed(false);
    setBookFocus("summary");
    setActiveSection("summary");
    setChapterNote("");
    setAudioFailed(false);
    setQuizFailed(false);
    pageTransAbortRef.current?.abort();
    setTranslatingPage(false);
    setTranslatePageError("");
    setPageViewMode("original");
    if (!fileHash || !bookText || !fileName) {
      setStatus({ kind: "idle", message: "" });
      return;
    }
    const hadSummary = Boolean(summary);
    const shouldFetchSummary =
      hadSummary && drawerOpen && (drawerTab === "recap" || drawerTab === "quiz");
    if (shouldFetchSummary) {
      setStatus({
        kind: "working",
        message: uiCopy(next).loadingSummary,
      });
    }
    const cached = await loadCachedBook(fileHash, next);
    if (!requestIsCurrent(gen)) {
      return;
    }
    if (cached?.summary) {
      applyCachedBook(cached, next);
      setStatus({ kind: "idle", message: "" });
      return;
    }
    if (!shouldFetchSummary) {
      setStatus({ kind: "idle", message: "" });
      return;
    }
    await runSummary(bookText, fileHash, fileName, next, gen);
  }

  async function onListen() {
    if (!summary || !fileHash || !fileName || busy || audio) {
      return;
    }
    const gen = requestGen.current;
    setAudioFailed(false);
    setStatus({
      kind: "working",
      message: copy.makingAudio,
    });
    try {
      const response = await clientFetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: summary,
          fileHash,
          title: fileName,
          language: outputLanguageId,
        }),
      });
      if (!requestIsCurrent(gen)) {
        return;
      }
      if (!response.ok) {
        throw new Error(await readError(response, copy.couldNotMakeAudio, outputLanguageId));
      }
      const tts = (await response.json()) as TtsResponse;
      if (!requestIsCurrent(gen)) {
        return;
      }
      setAudio(tts);
      setAudioFailed(false);
      setStatus({
        kind: "ok",
        message: questions && quizLanguage === outputLanguageId
          ? copy.summaryAudioAndQuizReady
          : copy.summaryAndAudioReady,
      });
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
      setAudioFailed(true);
      const audioError = isTimeoutError(error)
        ? copy.requestTimeout
        : error instanceof Error
          ? error.message
          : bilingual(copy.couldNotMakeAudio, "Could not make the audio.");
      setStatus({
        kind: "ok",
        message: `${copy.summaryReady} ${copy.couldNotMakeAudio} ${audioError}`,
      });
    }
  }

  async function onRetryAudio() {
    await onListen();
  }

  async function onRetryQuiz() {
    if (!summary || !fileHash || !fileName || busy) {
      return;
    }
    const gen = requestGen.current;
    setQuizFailed(false);
    setStatus({
      kind: "working",
      message: copy.makingQuiz,
    });
    await finishSummary(summary, fileHash, fileName, {
      skipQuiz: false,
      skipAudio: true,
      language: outputLanguageId,
      gen,
    });
  }

  async function onSample(sample: SampleBook, overrideLang?: OutputLanguageId, overridePos?: { ch?: number; p?: number }) {
    activeSampleIdRef.current = sample.id;
    setDemoActive(false);
    resetBookState();
    const targetLang = overrideLang ?? outputLanguageId;
    if (overrideLang && overrideLang !== outputLanguageId) {
      outputLanguageRef.current = overrideLang;
      setOutputLanguageId(overrideLang);
    }
    const gen = beginRequest();
    uploadedFileRef.current = null;
    setFileName(sample.title);
    setStatus({ kind: "working", message: flowCopy(targetLang).loadingSample });
    try {
      const response = await clientFetch(sample.file);
      if (!requestIsCurrent(gen)) {
        return;
      }
      if (!response.ok) {
        throw new Error(bilingual(copy.couldNotLoadSample, "Could not load the sample book."));
      }
      const rawSample = await response.text();
      const text = normalizePageMarkers(rawSample.trim().replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
      if (!requestIsCurrent(gen)) {
        return;
      }
      if (!text) {
        throw new Error(bilingual(copy.sampleEmpty, "The sample book is empty."));
      }
      if (text.length > MAX_BOOK_CHARS) {
        throw new Error(bilingual(copy.bookTooLong, "This book is too long for the current limit. Please upload a shorter PDF."));
      }
      const hash = await sha256PrefixFromText(text);
      if (!requestIsCurrent(gen)) {
        return;
      }
      setFileHash(hash);
      setBookText(text);
      setTextLength(text.length);
      const savedPos = getBookPosition(readResolutionState(), hash);
      const initialCh = typeof overridePos?.ch === "number" && overridePos.ch >= 0 ? overridePos.ch : (savedPos?.chapterIdx ?? 0);
      const initialPg = typeof overridePos?.p === "number" && overridePos.p >= 0 ? overridePos.p : (savedPos?.pageIdx ?? 0);
      syncReaderUrl({ book: sample.id, ch: initialCh, p: initialPg, lang: targetLang });
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      setCurrentChapterIdx(initialCh);
      setCurrentPageIdx(initialPg);
      setPickerExpanded(false);
      setStreak(recordReadingSession(hash));
      setResolution(
        saveLastBookState({
          title: sample.title,
          sampleId: sample.id,
          fileHash: hash,
          chapterIdx: initialCh,
          pageIdx: initialPg,
          language: targetLang,
          readProgress: 0,
        }),
      );
      setStatus({ kind: "idle", message: "" });

      // Free read-only cache check (zero background AI burn).
      const cached = await loadCachedBook(hash, targetLang);
      if (!requestIsCurrent(gen)) {
        return;
      }
      if (cached?.summary) {
        applyCachedBook({ ...cached, extractedText: cached.extractedText || text }, targetLang);
      } else {
        void saveExtractedText(hash, text);
      }
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
      setFileName(undefined);
      const message = isTimeoutError(error)
        ? copy.requestTimeout
        : error instanceof Error
          ? error.message
          : bilingual(copy.couldNotStartSample, "Could not start the sample book.");
      setStatus({ kind: "error", message });
    }
  }

  useEffect(() => {
    if (urlRestoredRef.current || samples.length === 0) {
      return;
    }
    urlRestoredRef.current = true;
    const urlParams = new URLSearchParams(window.location.search);
    const urlBook = urlParams.get("book");
    if (!urlBook) {
      return;
    }
    const match = samples.find((item) => item.id === urlBook);
    if (!match) {
      return;
    }
    const urlLang = urlParams.get("lang");
    const targetLang = urlLang ? parseOutputLanguage(urlLang) : outputLanguageRef.current;
    const chParam = Number(urlParams.get("ch"));
    const pParam = Number(urlParams.get("p"));
    const timer = window.setTimeout(() => {
      void onSample(match, targetLang, {
        ch: Number.isInteger(chParam) && chParam >= 0 ? chParam : undefined,
        p: Number.isInteger(pParam) && pParam >= 0 ? pParam : undefined,
      });
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [samples]);

  async function finishSummary(
    finalSummary: string,
    hash: string,
    title: string,
    options?: {
      skipQuiz?: boolean;
      skipAudio?: boolean;
      audioReady?: boolean;
      language?: OutputLanguageId;
      gen?: number;
    },
  ) {
    const language = options?.language ?? outputLanguageId;
    const copy = uiCopy(language);
    const gen = options?.gen ?? requestGen.current;
    const skipAudio = options?.skipAudio !== false;
    const quizPromise = options?.skipQuiz
      ? Promise.resolve(null)
      : clientFetch("/api/quiz", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileHash: hash,
            title,
            summary: finalSummary,
            language,
          }),
        });

    const ttsPromise = skipAudio
      ? Promise.resolve(null)
      : clientFetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: finalSummary,
            fileHash: hash,
            title,
            language,
          }),
        });

    const [quizSettled, ttsSettled] = await Promise.allSettled([quizPromise, ttsPromise]);
    if (!requestIsCurrent(gen)) {
      return;
    }

    let quizError = "";
    if (!options?.skipQuiz) {
      if (quizSettled.status === "fulfilled" && quizSettled.value) {
        try {
          const quizResponse = quizSettled.value;
          if (quizResponse.ok) {
            const quiz = (await quizResponse.json()) as QuizResponse;
            if (!requestIsCurrent(gen) || language !== outputLanguageRef.current) {
              return;
            }
            replaceQuiz(parseQuizValue(quiz, language), language);
            setQuizFailed(false);
          } else {
            quizError = await readError(quizResponse, copy.couldNotLoadQuiz, language);
          }
        } catch {
          quizError = bilingual(copy.couldNotLoadQuiz, "Could not load the quiz.");
        }
      } else {
        quizError = bilingual(copy.couldNotLoadQuiz, "Could not load the quiz.");
      }
      if (!requestIsCurrent(gen)) {
        return;
      }
      setQuizFailed(Boolean(quizError));
    }

    let audioError = "";
    if (!skipAudio) {
      if (ttsSettled.status === "fulfilled" && ttsSettled.value) {
        try {
          const ttsResponse = ttsSettled.value;
          if (!ttsResponse.ok) {
            audioError = await readError(ttsResponse, copy.couldNotMakeAudio, language);
          } else {
            const tts = (await ttsResponse.json()) as TtsResponse;
            if (!requestIsCurrent(gen)) {
              return;
            }
            setAudio(tts);
            setAudioFailed(false);
          }
        } catch {
          audioError = bilingual(copy.couldNotMakeAudio, "Could not make the audio.");
        }
      } else {
        audioError = bilingual(copy.couldNotMakeAudio, "Could not make the audio.");
      }
      if (!requestIsCurrent(gen)) {
        return;
      }
      setAudioFailed(Boolean(audioError));
    }

    const quizStillMissing = Boolean(quizError) || (Boolean(options?.skipQuiz) && quizFailed);
    const audioStillMissing = Boolean(audioError);
    const audioReady = Boolean(options?.audioReady) || Boolean(audio);

    if (skipAudio && audioFailed && !audioError) {
      setStatus({
        kind: "ok",
        message: quizStillMissing
          ? `${copy.summaryReady} ${copy.couldNotMakeAudio} ${copy.retryAudioHint} ${copy.couldNotLoadQuiz} ${quizError || copy.retryQuizHint}`
          : `${copy.summaryReady} ${copy.couldNotMakeAudio} ${copy.retryAudioHint}`,
      });
      return;
    }

    if (audioStillMissing) {
      setStatus({
        kind: "ok",
        message: quizStillMissing
          ? `${copy.summaryReady} ${copy.couldNotMakeAudio} ${audioError || copy.retryAudioHint} ${copy.couldNotLoadQuiz} ${quizError || copy.retryQuizHint}`
          : `${copy.summaryReady} ${copy.couldNotMakeAudio} ${audioError || copy.retryAudioHint}`,
      });
      return;
    }

    if (!skipAudio) {
      setStatus({
        kind: "ok",
        message: quizStillMissing
          ? `${copy.summaryAndAudioReady} ${copy.couldNotLoadQuiz} ${quizError || copy.retryQuizHint}`
          : copy.summaryAudioAndQuizReady,
      });
      return;
    }

    setStatus({
      kind: "ok",
      message: quizStillMissing
        ? `${copy.summaryReady} ${copy.couldNotLoadQuiz} ${quizError || copy.retryQuizHint}`
        : audioReady
          ? copy.summaryAudioAndQuizReady
          : `${copy.summaryAndQuizReady} ${copy.pressListenHint}`,
    });
  }

  function handleContinueReading() {
    playPageTurnSound();
    const last = resolution.lastBook;
    if (!last) {
      return;
    }
    if (last.sampleId) {
      const match = samples.find((item) => item.id === last.sampleId);
      if (match) {
        void onSample(match, last.language);
        return;
      }
    }
    document.querySelector(".book-stage")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const activeLanguage = OUTPUT_LANGUAGES[outputLanguageId];
  const showStreak = shouldShowStreakBadge(streak);
  const bookOpen = Boolean(bookText && activeChapter && fileHash);
  const quizAvailable = Boolean(summary && questions && quizLanguage === outputLanguageId && fileName && userId);
  const askAvailable = Boolean(bookText && fileHash && fileName);
  const isDemoStepAsk = demoActive && (demoStep === 1 || demoStep === 2);
  const isDemoStepRecall = demoActive && demoStep === 3;
  const pageDisplayLabel = `${rCopy.pageLabel} ${safePageIdx + 1}/${activeChapter?.pages.length ?? 1}`;

  return (
    <main className="shell">
      <div
        className={bookOpen ? "studio is-reading" : "studio is-library"}
        data-lang={outputLanguageId}
      >
        <AmbientBackdrop subtle={bookOpen} />

        <header className={bookOpen ? "topbar is-reader-bar" : "topbar"}>
          <div className="topbar-inner">
            <div className="topbar-left">
              {bookOpen ? (
                <button
                  type="button"
                  className="topbar-back-btn"
                  onClick={backToLibrary}
                  aria-label={rCopy.backToLibrary}
                >
                  <ArrowLeftIcon size={16} />
                  <span className="topbar-back-label">{rCopy.backToLibrary}</span>
                </button>
              ) : (
                <div className="brand-lockup">
                  <BrandMarkIcon size={28} />
                  <span className="brand-wordmark">Pustak Saathi</span>
                </div>
              )}

              {bookOpen && fileName ? (
                <span className="topbar-book-title" title={fileName}>
                  {fileName}
                </span>
              ) : null}
            </div>

            {bookOpen && activeChapter ? (
              <div className="topbar-center">
                <ChapterTocDrawer
                  chapters={parsedBook.chapters}
                  hasRealChapters={parsedBook.hasRealChapters}
                  currentChapterIdx={safeChapterIdx}
                  completedChapters={completedChapterList}
                  language={outputLanguageId}
                  onSelectChapter={(targetIdx) =>
                    navigateChapter(targetIdx, 0, targetIdx >= safeChapterIdx ? "forward" : "back")
                  }
                />
              </div>
            ) : null}

            <div className="topbar-actions">
              {bookOpen ? (
                <>
                  <div className="read-scale-group is-bar" role="group" aria-label={rCopy.fontSizeLabel}>
                    <button
                      type="button"
                      className="read-scale-btn"
                      disabled={readingScale === 0}
                      aria-label="A-"
                      onClick={() => setReadingScale((c) => Math.max(0, c - 1) as 0 | 1 | 2 | 3)}
                    >
                      A-
                    </button>
                    <button
                      type="button"
                      className="read-scale-btn"
                      disabled={readingScale === 3}
                      aria-label="A+"
                      onClick={() => setReadingScale((c) => Math.min(3, c + 1) as 0 | 1 | 2 | 3)}
                    >
                      A+
                    </button>
                  </div>

                  <button
                    type="button"
                    className={drawerOpen ? "companion-trigger is-open" : "companion-trigger"}
                    aria-expanded={drawerOpen}
                    onClick={() => {
                      playPageTurnSound();
                      setDrawerOpen((open) => !open);
                    }}
                  >
                    <SparkAskIcon size={15} />
                    <span>{rCopy.companionOpen}</span>
                  </button>
                </>
              ) : (
                <>
                  {showStreak ? (
                    <span
                      key={streakCelebrateTick}
                      className={streakCelebrateTick > 0 ? "streak-badge is-celebrating" : "streak-badge"}
                      aria-label={streakBadgeLabel(outputLanguageId, streak)}
                    >
                      <FlameIcon size={13} />
                      <span>{streakBadgeLabel(outputLanguageId, streak)}</span>
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className={soundMuted ? "sound-toggle is-muted" : "sound-toggle"}
                    aria-pressed={!soundMuted}
                    aria-label={soundMuted ? companion.soundOff : companion.soundOn}
                    title={soundMuted ? companion.soundOff : companion.soundOn}
                    onClick={toggleSoundMute}
                  >
                    {soundMuted ? <VolumeOffIcon size={15} /> : <VolumeOnIcon size={15} />}
                  </button>
                  <button
                    className={showReview ? "review-toggle is-active" : "review-toggle"}
                    type="button"
                    disabled={busy}
                    aria-pressed={showReview}
                    onClick={() => {
                      playPageTurnSound();
                      setShowReview((value) => !value);
                    }}
                  >
                    <BookmarkReviewIcon size={15} />
                    <span>{copy.reviewMissed}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {bookOpen ? (
            <div
              className="reader-hairline-progress"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={chapterProgressPct}
              aria-label={rCopy.readWhileHearing}
            >
              <span
                className="reader-hairline-fill"
                style={{ transform: `scaleX(${Math.max(0.02, chapterProgressPct / 100)})` }}
              />
            </div>
          ) : null}
        </header>

        {showReview && !bookOpen ? (
          <div className="review-drawer-inline">
            <ReviewMissed
              userId={userId || "local"}
              refreshKey={reviewTick}
              language={outputLanguageId}
              onProgressWarning={onProgressWarning}
              onClose={() => setShowReview(false)}
            />
          </div>
        ) : null}

        {!bookOpen ? (
          <div className="library-stage">
            <section className="hero stagger-1">
              <div
                className="hero-book-stage"
                onPointerMove={(event) => handleTiltMove(event, 8)}
                onPointerLeave={handleTiltLeave}
              >
                <GoldenScriptHalo language={outputLanguageId} />
                <InteractiveBookVisual
                  playing={isAudioPlaying}
                  active={heroWavePreview}
                  flipped={heroPageFlipped}
                  langPulse={langPulse}
                  language={outputLanguageId}
                  onClick={() => {
                    playPageTurnSound();
                    setHeroPageFlipped((value) => !value);
                    setHeroWavePreview((value) => !value);
                  }}
                  ariaLabel={copy.listen}
                />
              </div>

              <p className="eyebrow">
                <span className="eyebrow-dot" aria-hidden="true" />
                <span>{rCopy.heroEyebrow}</span>
              </p>

              <h1 className="hero-display">Pustak Saathi</h1>
              <p className="lede">{rCopy.heroSubtitle}</p>

              <div className="hero-actions">
                {samples[0] ? (
                  <button
                    type="button"
                    className="button hero-primary-btn"
                    disabled={busy}
                    onClick={() => void onSample(samples[0])}
                  >
                    <BookOpenSmallIcon size={16} />
                    <span>{rCopy.openBookCta}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="demo-launch-btn"
                  disabled={busy}
                  onClick={startDemo}
                >
                  <PlayDemoIcon size={15} />
                  <span>{companion.watchDemo}</span>
                </button>
              </div>
            </section>

            <section className="language-strip stagger-2" aria-label={copy.outputLanguage}>
              <div className="language-rail" role="group" aria-label={copy.outputLanguage}>
                {OUTPUT_LANGUAGE_IDS.map((id) => {
                  const meta = OUTPUT_LANGUAGES[id];
                  const isSelected = outputLanguageId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={isSelected ? "lang-pill is-active" : "lang-pill"}
                      aria-pressed={isSelected}
                      disabled={busy}
                      onClick={() => void onOutputLanguage(parseOutputLanguage(id))}
                    >
                      <span className="lang-native" lang={htmlLangFor(id)}>
                        {isSelected ? <span className="lang-active-dot" aria-hidden="true" /> : null}
                        {meta.nativeName}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <ResolutionCard
              state={resolution}
              todayStamp={todayStamp}
              language={outputLanguageId}
              busy={busy}
              onChangeGoal={handleChangeGoal}
              onContinue={handleContinueReading}
            />

            <section className="shelf-section stagger-3" aria-label={rCopy.shelfHeading}>
              <div className="shelf-header">
                <h2 className="shelf-title">{rCopy.shelfHeading}</h2>
              </div>

              <div className="shelf-grid">
                {samples.map((sample) => {
                  const isHindi = sample.language !== "en";
                  const badge = isHindi ? rCopy.sampleBadgeHindi : rCopy.sampleBadgeEnglish;
                  const authorLine = isHindi ? "प्रेमचंद" : "Jane Austen";
                  return (
                    <button
                      key={sample.id}
                      type="button"
                      className={isHindi ? "cover-card is-sage" : "cover-card is-slate"}
                      disabled={busy}
                      onPointerMove={(event) => handleTiltMove(event, 7)}
                      onPointerLeave={handleTiltLeave}
                      onClick={() => void onSample(sample)}
                    >
                      <span className="cover-sheen" aria-hidden="true" />
                      <span className="cover-spine" aria-hidden="true" />
                      <span className="cover-body">
                        <span className="cover-meta-top">{badge}</span>
                        <span
                          className={isHindi ? "cover-title" : "cover-title is-latin"}
                          lang={sample.language === "en" ? "en" : "hi"}
                        >
                          {sample.title}
                        </span>
                        <span className="cover-author">{authorLine}</span>
                        <span className="cover-meta-line">
                          {isHindi ? rCopy.shelfMetaHindi : rCopy.shelfMetaEnglish}
                        </span>
                        <span className="cover-open-row">
                          <span>{rCopy.openBookCta}</span>
                          <ArrowRightIcon size={14} />
                        </span>
                      </span>
                    </button>
                  );
                })}

                <div className="shelf-upload-card">
                  <div className="shelf-upload-head">
                    <strong>{rCopy.uploadHeading}</strong>
                    <span>{rCopy.uploadSubhint}</span>
                  </div>
                  <label className="language-choice is-quiet">
                    <span>{copy.scannedPdfLanguage}</span>
                    <select
                      value={bookLanguage}
                      disabled={busy}
                      onChange={(event) => setBookLanguage(parseDocLanguage(event.target.value))}
                    >
                      <option value="en-IN">English</option>
                      {OUTPUT_LANGUAGE_IDS.map((id) => (
                        <option key={id} value={OUTPUT_LANGUAGES[id].docCode}>
                          {OUTPUT_LANGUAGES[id].englishName} ({OUTPUT_LANGUAGES[id].nativeName})
                        </option>
                      ))}
                    </select>
                  </label>
                  <UploadBox disabled={busy} fileName={fileName} language={outputLanguageId} onFile={onFile} />
                  {status.message || progressWarning ? (
                    <div className="stage-status-stack">
                      {status.message ? (
                        <p
                          className={`status ${
                            status.kind === "error"
                              ? "error"
                              : status.kind === "ok"
                                ? "ok"
                                : status.kind === "working"
                                  ? "status-working"
                                  : ""
                          }`}
                        >
                          {status.kind === "working" ? <SpinnerIcon size={14} /> : null}
                          <span>{status.message}</span>
                        </p>
                      ) : null}
                      {progressWarning ? <p className="status partly">{progressWarning}</p> : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          </div>
        ) : (
          <div className={demoActive ? "reader-shell has-demo-bar" : "reader-shell"}>
            <div className="reader-lang-row" role="group" aria-label={copy.outputLanguage}>
              {OUTPUT_LANGUAGE_IDS.map((id) => {
                const meta = OUTPUT_LANGUAGES[id];
                const isSelected = outputLanguageId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className={isSelected ? "reader-lang-chip is-active" : "reader-lang-chip"}
                    aria-pressed={isSelected}
                    disabled={busy}
                    onClick={() => void onOutputLanguage(parseOutputLanguage(id))}
                  >
                    <span lang={htmlLangFor(id)}>{meta.nativeName}</span>
                  </button>
                );
              })}
            </div>

            {activeChapter && fileHash ? (
              <BookReader
                fileHash={fileHash}
                bookTitle={fileName ?? ""}
                fullBookText={bookText}
                chapter={activeChapter}
                chapterCount={parsedBook.chapters.length}
                hasRealChapters={parsedBook.hasRealChapters}
                pageIdx={safePageIdx}
                pageCount={activeChapter.pages.length}
                language={outputLanguageId}
                readingScale={readingScale}
                activeSentenceIdx={readerSentenceIdx}
                isAudioPlaying={deckPlaying}
                chapterCompleted={activeChapterCompleted}
                glideTick={glideTick}
                glideDir={glideDir}
                demoMode={demoActive}
                displayPageText={translatedPageText}
                pageViewMode={pageViewMode}
                canTranslatePage={canTranslatePage}
                translatingPage={translatingPage}
                translatePageError={translatePageError}
                onTogglePageView={(mode) => void handleTogglePageView(mode)}
                onPrevPage={handlePrevPage}
                onNextPage={handleNextPage}
                onToggleChapterComplete={handleToggleChapterComplete}
                onAskPassage={handleAskPassage}
              />
            ) : null}


          </div>
        )}

        {bookOpen ? (
          <>
          {activeChapter && fileHash ? (
            <div className={demoActive ? "audio-deck-portal has-demo-bar" : "audio-deck-portal"}>
              <BottomAudioDeck
              fileHash={fileHash}
              pageKey={`${fileHash}-${safeChapterIdx}-${safePageIdx}-${outputLanguageId}-${pageViewMode}`}
              pageText={effectivePageText}
              chapterTitle={activeChapterDisplayTitle}
              pageLabel={pageDisplayLabel}
              language={outputLanguageId}
              demoMode={demoActive}
              playbackRate={playbackRate}
              onChangePlaybackRate={handlePlaybackRateChange}
              onPlayingChange={handleDeckPlaying}
              onPlaybackProgress={handleDeckProgress}
              />
              </div>
          ) : null}

          {drawerOpen ? (
            <div
              className="companion-backdrop"
              aria-hidden="true"
              onClick={() => setDrawerOpen(false)}
            />
          ) : null}

          <aside
            className={drawerOpen ? "companion-drawer is-open" : "companion-drawer"}
            aria-label={rCopy.companionTitle}
            aria-hidden={!drawerOpen}
          >
            <div className="drawer-head">
              <div className="drawer-title-group">
                <strong>{rCopy.companionTitle}</strong>
                <span className="script-tag" lang={htmlLangFor(outputLanguageId)}>
                  {activeLanguage.nativeName}
                </span>
              </div>
              <button
                type="button"
                className="drawer-close-btn"
                aria-label={rCopy.companionClose}
                onClick={() => setDrawerOpen(false)}
              >
                <XIcon size={16} />
              </button>
            </div>

            <div className="drawer-tabs" role="tablist" aria-label={rCopy.companionTitle}>
              {(
                [
                  { id: "ask", label: rCopy.tabAsk },
                  { id: "recall", label: rCopy.tabRecall },
                  { id: "quiz", label: rCopy.tabQuiz },
                  { id: "recap", label: rCopy.tabRecap },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === tab.id}
                  className={drawerTab === tab.id ? "drawer-tab is-active" : "drawer-tab"}
                  onClick={() => {
                    playPageTurnSound();
                    setDrawerTab(tab.id);
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="drawer-content">
              <div className={drawerTab === "ask" ? "drawer-pane is-active" : "drawer-pane"}>
                {askAvailable && fileHash && fileName ? (
                  <AskPanel
                    key={`${fileHash}-${outputLanguageId}`}
                    fileHash={fileHash}
                    bookText={bookText}
                    title={fileName}
                    language={outputLanguageId}
                    readingProgress={chapterProgressPct || 100}
                    seededPassage={seededPassage}
                    demoMode={
                      isDemoStepAsk && demoStep === 1
                        ? "study"
                        : isDemoStepAsk && demoStep === 2
                          ? "character"
                          : null
                    }
                    demoQuestion={
                      demoFixture && demoStep === 1
                        ? demoFixture.studyQuestion
                        : demoFixture && demoStep === 2
                          ? demoFixture.characterQuestion
                          : undefined
                    }
                    demoAnswer={
                      demoFixture && demoStep === 1
                        ? demoFixture.studyAnswer
                        : demoFixture && demoStep === 2
                          ? demoFixture.characterAnswer
                          : null
                    }
                    demoCharacterName={
                      demoFixture && demoStep === 2 ? demoFixture.characterName : undefined
                    }
                    onAnswerReady={handleAnswerReady}
                    onPlayingChange={handlePlayingChange}
                  />
                ) : null}
              </div>

              <div className={drawerTab === "recall" ? "drawer-pane is-active" : "drawer-pane"}>
                {activeChapter && fileHash && fileName && (userId || demoActive) ? (
                  <RecallCard
                    key={`recall-${fileHash}-${safeChapterIdx}-${outputLanguageId}-${demoActive ? "demo" : "live"}`}
                    fileHash={fileHash}
                    bookText={activeChapter.displayText || bookText}
                    bookTitle={`${fileName} · ${activeChapterDisplayTitle}`}
                    userId={userId || "demo"}
                    language={outputLanguageId}
                    scopeHint={rCopy.recallScopeHint}
                    demoInput={demoFixture && isDemoStepRecall ? demoFixture.recallInput : undefined}
                    demoResult={demoFixture && isDemoStepRecall ? demoFixture.recallResult : null}
                    onReviewChange={bumpReview}
                    onRecallComplete={handleRecallComplete}
                  />
                ) : null}
              </div>

              <div className={drawerTab === "recap" ? "drawer-pane is-active" : "drawer-pane"}>
                <div className="recap-pane stack">
                  <div className="folio-head">
                    <div className="folio-title-group">
                      <h2>{copy.summaryHeading}</h2>
                      <span className="script-tag" lang={htmlLangFor(outputLanguageId)}>
                        {activeLanguage.nativeName}
                      </span>
                    </div>
                    <ShareActions
                      compact
                      message={`${companion.shareBookText} ${fileName ?? "Pustak Saathi"}`}
                      language={outputLanguageId}
                    />
                  </div>

                  {!summary ? (
                    <div className="recap-empty stack">
                      <p className="recap-hint">{rCopy.recapOnDemandHint}</p>
                      <button
                        className="button"
                        type="button"
                        disabled={busy || !bookText || Boolean(summary)}
                        onClick={() => void onSummarize()}
                      >
                        {status.kind === "working" ? <SpinnerIcon size={15} /> : null}
                        <span>{rCopy.recapGenerate}</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="actions">
                        {summary && !audio && !audioFailed ? (
                          <button
                            className="button is-acoustic btn-sm"
                            type="button"
                            disabled={busy}
                            onClick={() => void onListen()}
                          >
                            <HeadphonesIcon size={15} />
                            <span>{copy.listen}</span>
                          </button>
                        ) : null}
                        {audioFailed ? (
                          <button
                            className="button secondary btn-sm"
                            type="button"
                            disabled={busy}
                            onClick={() => void onRetryAudio()}
                          >
                            <RefreshIcon size={14} />
                            <span>{copy.retryAudio}</span>
                          </button>
                        ) : null}
                        <button
                          className="button secondary btn-sm"
                          type="button"
                          disabled={translateStatus.kind === "working"}
                          onClick={() => void onShowEnglish()}
                        >
                          <TranslateIcon size={14} />
                          <span>{showEnglish ? copy.hideEnglish : copy.showInEnglish}</span>
                        </button>
                      </div>

                      {drawerOpen && drawerTab === "recap" && audio ? (
                        <AudioPlayer
                          key={`${audio.hash}-${audio.parts}`}
                          hash={audio.hash}
                          parts={audio.parts}
                          language={outputLanguageId}
                          playbackRate={playbackRate}
                          onChangePlaybackRate={handlePlaybackRateChange}
                          onPlayingChange={handlePlayingChange}
                          onPlaybackProgress={handlePlaybackProgress}
                        />
                      ) : null}

                      <p className="recap-body-text">{summary}</p>

                      {translateStatus.message ? (
                        <p className={translateStatus.kind === "error" ? "status error" : "status"}>
                          {translateStatus.message}
                        </p>
                      ) : null}

                      {showEnglish && englishSummary ? (
                        <div className="english-folio stack" lang="en">
                          <p className="summary english-folio-body">{englishSummary}</p>
                        </div>
                      ) : null}
                    </>
                  )}

                  {status.message ? (
                    <p className={status.kind === "error" ? "status error" : "status"}>
                      {status.kind === "working" ? <SpinnerIcon size={14} /> : null}
                      <span>{status.message}</span>
                    </p>
                  ) : null}
                </div>
              </div>

              <div className={drawerTab === "quiz" ? "drawer-pane is-active" : "drawer-pane"}>
                {quizAvailable && questions && fileName && userId ? (
                  <QuizCard
                    key={`${fileHash ?? "quiz"}-${outputLanguageId}`}
                    questions={questions}
                    book={fileName}
                    userId={userId}
                    language={outputLanguageId}
                    onProgressWarning={onProgressWarning}
                    onReviewChange={bumpReview}
                    onQuizDone={handleQuizDone}
                  />
                ) : (
                  <div className="recap-empty stack">
                    <p className="recap-hint">{rCopy.recapOnDemandHint}</p>
                    {quizFailed ? (
                      <button
                        className="button secondary btn-sm"
                        type="button"
                        disabled={busy}
                        onClick={() => void onRetryQuiz()}
                      >
                        <RefreshIcon size={14} />
                        <span>{copy.retryQuiz}</span>
                      </button>
                    ) : !summary ? (
                      <button
                        className="button secondary btn-sm"
                        type="button"
                        disabled={busy || !bookText}
                        onClick={() => {
                          setDrawerTab("recap");
                          void onSummarize();
                        }}
                      >
                        <span>{rCopy.recapGenerate}</span>
                      </button>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
          </aside>
          </>
        ) : null}

        {demoActive ? (
          <div className="demo-bar" role="region" aria-label={companion.demoBadge}>
            <div className="demo-bar-meta">
              <span className="demo-bar-badge">{companion.demoBadge}</span>
              <span className="demo-bar-count">{demoStep + 1}/4</span>
              <strong className="demo-bar-title">{companion.demoSteps[demoStep].title}</strong>
              <span className="demo-bar-body">{companion.demoSteps[demoStep].body}</span>
            </div>
            <div className="demo-bar-controls">
              <button
                type="button"
                className="demo-bar-btn"
                disabled={demoStep === 0}
                onClick={() => goToDemoStep(Math.max(0, demoStep - 1) as 0 | 1 | 2 | 3)}
              >
                {companion.demoPrev}
              </button>
              <button
                type="button"
                className="demo-bar-btn"
                onClick={() => setDemoPaused((value) => !value)}
              >
                {demoPaused ? companion.demoResume : companion.demoPause}
              </button>
              <button
                type="button"
                className="demo-bar-btn is-primary"
                disabled={demoStep === 3}
                onClick={() => goToDemoStep(Math.min(3, demoStep + 1) as 0 | 1 | 2 | 3)}
              >
                {companion.demoNext}
              </button>
              <button
                type="button"
                className="demo-bar-btn is-exit"
                onClick={exitDemo}
              >
                {companion.demoExit}
              </button>
            </div>
          </div>
        ) : null}

        <footer className={bookOpen ? "colophon is-reader-footer" : "colophon"}>
          <div className="colophon-inner">
            <p className="footer-note">{copy.summaryHeading}</p>
            <p className="powered-by">Powered by Sarvam AI</p>
          </div>
        </footer>
      </div>
    </main>
  );
}
