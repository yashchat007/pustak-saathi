"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AskPanel } from "@/components/AskPanel";
import { AudioPlayer } from "@/components/AudioPlayer";
import {
  ArrowRightIcon,
  BookmarkReviewIcon,
  BookSpineIcon,
  BrandMarkIcon,
  CheckMiniIcon,
  ChevronDownIcon,
  FlameIcon,
  HeadphonesIcon,
  InteractiveBookVisual,
  PlayDemoIcon,
  QuizCheckIcon,
  RefreshIcon,
  SparkAskIcon,
  SparkleBurstIcon,
  SpinnerIcon,
  TranslateIcon,
  VolumeOffIcon,
  VolumeOnIcon,
  htmlLangFor,
} from "@/components/Icons";
import { getDemoFixture } from "@/components/demo-script";
import {
  addReadingMinutes,
  readResolutionState,
  resolutionDateStamp,
  saveLastBookState,
  updateGoalMinutes,
  type GoalMinutes,
  type ResolutionState,
} from "@/components/reading-goal";
import {
  loopCompleteLabel,
  quizCelebrationLabel,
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
import { companionCopy } from "@/lib/companion-copy";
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
  parseDocLanguage,
  parseOutputLanguage,
  type DocLanguageCode,
  type OutputLanguageId,
} from "@/lib/languages";
import { parseQuizValue } from "@/lib/quiz-parse";
import { flowCopy, userFacingError } from "@/lib/flow-copy";
import { bilingual, uiCopy } from "@/lib/ui-copy";
import { getAnonymousUserId } from "@/lib/user-id";

const PAPER_TONE_KEY = "pustak_saathi_paper_tone_v1";
type PaperTone = "day" | "mist" | "night";

function readPaperTone(): PaperTone {
  if (typeof window === "undefined") {
    return "day";
  }
  try {
    const raw = window.localStorage.getItem(PAPER_TONE_KEY);
    if (raw === "mist" || raw === "night" || raw === "day") {
      return raw;
    }
  } catch {
    // Ignore storage errors in private browsing mode.
  }
  return "day";
}

function writePaperTone(tone: PaperTone) {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(PAPER_TONE_KEY, tone);
  } catch {
    // Ignore storage errors in private browsing mode.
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

type NarrationParagraph = Array<{ text: string; globalIdx: number }>;

function splitNarrationParagraphs(text: string): {
  paragraphs: NarrationParagraph[];
  total: number;
} {
  const rawParas = text
    .split(/\n{2,}/)
    .map((para) => para.trim())
    .filter(Boolean);
  const paragraphs: NarrationParagraph[] = [];
  let globalIdx = 0;
  for (const para of rawParas) {
    const pieces = para
      .split(/(?<=[।.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const items: NarrationParagraph = [];
    for (const piece of pieces.length > 0 ? pieces : [para]) {
      items.push({ text: piece, globalIdx });
      globalIdx += 1;
    }
    paragraphs.push(items);
  }
  return { paragraphs, total: globalIdx };
}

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
  const [pageCount, setPageCount] = useState<number>();
  const [textLength, setTextLength] = useState<number>();
  const [bookText, setBookText] = useState("");
  const [summary, setSummary] = useState("");
  const [audio, setAudio] = useState<TtsResponse | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[] | null>(null);
  const [chapterNote, setChapterNote] = useState("");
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
  const [pickerExpanded, setPickerExpanded] = useState(true);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [heroWavePreview, setHeroWavePreview] = useState(false);
  const [heroPageFlipped, setHeroPageFlipped] = useState(false);
  const [langPulse, setLangPulse] = useState(false);
  const [readingScale, setReadingScale] = useState<0 | 1 | 2 | 3>(1);
  const [activeSection, setActiveSection] = useState<"summary" | "audio" | "ask" | "quiz">("summary");
  const [bookFocus, setBookFocus] = useState<"summary" | "quiz">("summary");
  const [flipDir, setFlipDir] = useState<"forward" | "back">("forward");
  const [flipTick, setFlipTick] = useState(0);
  const [summaryRead, setSummaryRead] = useState(false);
  const [audioListened, setAudioListened] = useState(false);
  const [askedOnce, setAskedOnce] = useState(false);
  const [quizDone, setQuizDone] = useState(false);
  const [readProgress, setReadProgress] = useState(0);
  const [celebrationKind, setCelebrationKind] = useState<"none" | "quiz" | "loop">("none");
  const [celebrationDismissed, setCelebrationDismissed] = useState(false);
  const [streakCelebrateTick, setStreakCelebrateTick] = useState(0);
  const [streak, setStreak] = useState<ReadingStreakState>({
    totalSessions: 0,
    streakDays: 0,
    lastActiveDate: "",
    recentBookKeys: [],
  });
  const [soundMuted, setSoundMuted] = useState(false);
  const [paperTone, setPaperTone] = useState<PaperTone>("day");
  const [resolution, setResolution] = useState<ResolutionState>({
    goalMinutes: 15,
    dailyMinutes: {},
    lastBook: null,
  });
  const [todayStamp, setTodayStamp] = useState("");
  const [playbackState, setPlaybackState] = useState({
    playing: false,
    part: 0,
    parts: 1,
    currentTime: 0,
    duration: 0,
  });
  const [demoActive, setDemoActive] = useState(false);
  const [demoStep, setDemoStep] = useState<0 | 1 | 2 | 3>(0);
  const [demoPaused, setDemoPaused] = useState(false);
  const [demoNarrationIdx, setDemoNarrationIdx] = useState(0);
  const requestGen = useRef(0);
  const outputLanguageRef = useRef(outputLanguageId);
  const summarySectionRef = useRef<HTMLDivElement | null>(null);
  const summaryTextRef = useRef<HTMLDivElement | null>(null);
  const sentenceRefs = useRef<Map<number, HTMLSpanElement>>(new Map());
  const audioSectionRef = useRef<HTMLDivElement | null>(null);
  const askSectionRef = useRef<HTMLDivElement | null>(null);
  const recallSectionRef = useRef<HTMLDivElement | null>(null);
  const quizSectionRef = useRef<HTMLDivElement | null>(null);
  const scrollLockUntilRef = useRef(0);
  const langPulseTimerRef = useRef<number | null>(null);
  const summaryReadRef = useRef(false);
  const audioListenedRef = useRef(false);
  const askedOnceRef = useRef(false);
  const quizDoneRef = useRef(false);
  const isAudioPlayingRef = useRef(false);
  const uploadedFileRef = useRef<File | null>(null);
  const fileHashRef = useRef<string | undefined>(fileHash);
  const activeSampleIdRef = useRef<string | undefined>(undefined);
  const busy = status.kind === "working" || translateStatus.kind === "working";
  const copy = uiCopy(outputLanguageId);
  const flow = flowCopy(outputLanguageId);
  const companion = companionCopy(outputLanguageId);
  const demoFixture = useMemo(
    () => (demoActive ? getDemoFixture(outputLanguageId) : null),
    [demoActive, outputLanguageId],
  );
  const narration = useMemo(() => splitNarrationParagraphs(summary), [summary]);
  const listeningPct = useMemo(() => {
    if (demoActive && demoStep === 0 && narration.total > 0) {
      return Math.round((((demoNarrationIdx % narration.total) + 1) / narration.total) * 100);
    }
    if (playbackState.playing && playbackState.duration > 0) {
      const partRatio = Math.max(0, Math.min(1, playbackState.currentTime / playbackState.duration));
      const overall = (playbackState.part + partRatio) / Math.max(1, playbackState.parts);
      return Math.max(0, Math.min(100, Math.round(overall * 100)));
    }
    return 0;
  }, [demoActive, demoStep, demoNarrationIdx, narration.total, playbackState]);
  const activeSentenceIdx = useMemo(() => {
    if (narration.total <= 0) {
      return -1;
    }
    if (demoActive && demoStep === 0) {
      return demoNarrationIdx % narration.total;
    }
    if (playbackState.playing && playbackState.duration > 0) {
      const partRatio = Math.max(0, Math.min(1, playbackState.currentTime / playbackState.duration));
      const overall = (playbackState.part + partRatio) / Math.max(1, playbackState.parts);
      return Math.min(narration.total - 1, Math.max(0, Math.floor(overall * narration.total)));
    }
    return -1;
  }, [demoActive, demoStep, demoNarrationIdx, narration.total, playbackState]);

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

  function selectPaperTone(next: PaperTone) {
    playPageTurnSound();
    setPaperTone(next);
    writePaperTone(next);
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
    setPickerExpanded(false);
    setActiveSection("summary");
    setBookFocus("summary");
    setReadProgress(35);
    setStatus({ kind: "idle", message: "" });
  }

  function exitDemo() {
    playPageTurnSound();
    setDemoActive(false);
    setDemoPaused(false);
    setDemoStep(0);
    setDemoNarrationIdx(0);
    resetBookState();
    setFileName(undefined);
    setStatus({ kind: "idle", message: "" });
  }

  function goToDemoStep(next: 0 | 1 | 2 | 3) {
    playPageTurnSound();
    setDemoStep(next);
    if (next === 0) {
      setDemoNarrationIdx(0);
      setActiveSection("summary");
      setBookFocus("summary");
      window.requestAnimationFrame(() => {
        summarySectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    } else if (next === 1 || next === 2) {
      setActiveSection("ask");
      window.requestAnimationFrame(() => {
        askSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    } else {
      window.requestAnimationFrame(() => {
        recallSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }

  function jumpToSection(target: "summary" | "audio" | "ask" | "quiz") {
    scrollLockUntilRef.current = Date.now() + 650;
    setActiveSection(target);
    if (target === "quiz" && bookFocus !== "quiz") {
      playPageTurnSound();
      setFlipDir("forward");
      setBookFocus("quiz");
      setFlipTick((value) => value + 1);
    } else if ((target === "summary" || target === "audio") && bookFocus !== "summary") {
      playPageTurnSound();
      setFlipDir("back");
      setBookFocus("summary");
      setFlipTick((value) => value + 1);
    }
    window.requestAnimationFrame(() => {
      const refMap = {
        summary: summarySectionRef.current,
        audio: audioSectionRef.current,
        ask: askSectionRef.current,
        quiz: quizSectionRef.current,
      };
      refMap[target]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }

  useEffect(() => {
    fileHashRef.current = fileHash;
  }, [fileHash]);

  useEffect(() => {
    outputLanguageRef.current = outputLanguageId;
    document.documentElement.lang = htmlLangFor(outputLanguageId);
  }, [outputLanguageId]);

  useEffect(() => {
    return () => {
      if (langPulseTimerRef.current !== null) {
        window.clearTimeout(langPulseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!summary) {
      return;
    }
    let shortTimer: number | null = null;
    const measure = () => {
      const el = summaryTextRef.current;
      if (!el) {
        return;
      }
      const rect = el.getBoundingClientRect();
      const docTop = rect.top + window.scrollY;
      const docBottom = docTop + rect.height;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

      if (maxScroll <= 16) {
        setReadProgress(100);
        if (!summaryReadRef.current && shortTimer === null) {
          shortTimer = window.setTimeout(() => {
            shortTimer = null;
            const currentMax = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
            if (currentMax <= 16) {
              markSummaryRead();
            }
          }, 3500);
        }
      } else {
        if (shortTimer !== null) {
          window.clearTimeout(shortTimer);
          shortTimer = null;
        }
        const readStart = Math.max(0, docTop - 120);
        const readEnd = Math.min(maxScroll, Math.max(readStart + 180, docBottom - window.innerHeight * 0.72));
        const span = Math.max(1, readEnd - readStart);
        const pct = Math.max(0, Math.min(100, Math.round(((window.scrollY - readStart) / span) * 100)));
        setReadProgress(pct);
        if (pct >= 72) {
          markSummaryRead();
        }
      }

      if (window.innerWidth > 980 && Date.now() > scrollLockUntilRef.current && !isAudioPlayingRef.current) {
        const textTop = summaryTextRef.current?.getBoundingClientRect().top;
        if (textTop !== undefined && textTop <= 180) {
          setActiveSection((current) => (current === "audio" ? "summary" : current));
        }
      }
    };

    const rafId = window.requestAnimationFrame(measure);
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    return () => {
      window.cancelAnimationFrame(rafId);
      if (shortTimer !== null) {
        window.clearTimeout(shortTimer);
      }
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [summary, outputLanguageId, readingScale, markSummaryRead]);

  useEffect(() => {
    if (activeSentenceIdx < 0) {
      return;
    }
    if (!playbackState.playing && !(demoActive && demoStep === 0)) {
      return;
    }
    const el = sentenceRefs.current.get(activeSentenceIdx);
    if (!el) {
      return;
    }
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "center",
    });
  }, [activeSentenceIdx, playbackState.playing, demoActive, demoStep]);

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
              setActiveSection("ask");
              askSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            } else if (next === 3) {
              recallSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
          setPaperTone(readPaperTone());
          setResolution(readResolutionState());
          setTodayStamp(resolutionDateStamp());
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSamples([]);
          setUserId(getAnonymousUserId());
          setStreak(readReadingStreak());
          setSoundMuted(isSoundMuted());
          setPaperTone(readPaperTone());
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
      setBookText(cached.extractedText);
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
    if (!fileHash || !bookText || !fileName) {
      setStatus({ kind: "idle", message: "" });
      return;
    }
    setStatus({
      kind: "working",
      message: uiCopy(next).loadingSummary,
    });
    const cached = await loadCachedBook(fileHash, next);
    if (!requestIsCurrent(gen)) {
      return;
    }
    if (cached?.summary) {
      await continueCachedBook(cached, fileHash, fileName, next, gen);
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

  async function onSample(sample: SampleBook, overrideLang?: OutputLanguageId) {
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
      const text = normalizePageMarkers((await response.text()).trim());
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
      const cached = await loadCachedBook(hash, targetLang);
      if (!requestIsCurrent(gen)) {
        return;
      }
      if (cached?.summary) {
        await continueCachedBook({ ...cached, extractedText: cached.extractedText || text }, hash, sample.title, targetLang, gen);
        return;
      }
      setBookText(text);
      setTextLength(text.length);
      await saveExtractedText(hash, text);
      if (!requestIsCurrent(gen)) {
        return;
      }
      await runSummary(text, hash, sample.title, targetLang, gen);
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
  const quizAvailable = Boolean(summary && questions && quizLanguage === outputLanguageId && fileName && userId);
  const askAvailable = Boolean(summary && bookText && fileHash && fileName);
  const constellationSteps = [
    {
      id: "summary" as const,
      label: copy.summaryHeading,
      done: summaryRead,
      ready: Boolean(summary),
      available: Boolean(summary),
      Icon: BookSpineIcon,
    },
    {
      id: "audio" as const,
      label: copy.listen,
      done: audioListened,
      ready: Boolean(audio),
      available: Boolean(summary),
      Icon: HeadphonesIcon,
    },
    {
      id: "ask" as const,
      label: copy.ask,
      done: askedOnce,
      ready: askAvailable,
      available: askAvailable,
      Icon: SparkAskIcon,
    },
    {
      id: "quiz" as const,
      label: copy.quizTitle,
      done: quizDone,
      ready: quizAvailable,
      available: quizAvailable,
      Icon: QuizCheckIcon,
    },
  ];
  const completedCount = constellationSteps.filter((step) => step.done).length;
  const nextStepId = constellationSteps.find((step) => step.available && !step.done)?.id ?? null;

  return (
    <main className="shell">
      <div className="studio" data-lang={outputLanguageId}>
        <header className="topbar">
          <div className="topbar-inner">
            <div className="brand-lockup">
              <BrandMarkIcon size={30} />
              <span className="brand-wordmark">Pustak Saathi</span>
            </div>
            <div className="topbar-actions">
              {showStreak ? (
                <span
                  key={streakCelebrateTick}
                  className={streakCelebrateTick > 0 ? "streak-badge is-celebrating" : "streak-badge"}
                  aria-label={streakBadgeLabel(outputLanguageId, streak)}
                >
                  <FlameIcon size={14} />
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
            </div>
          </div>
        </header>

        {showReview && userId ? (
          <ReviewMissed
            userId={userId}
            refreshKey={reviewTick}
            language={outputLanguageId}
            onProgressWarning={onProgressWarning}
          />
        ) : null}

        {summary ? (
          <>
            <section className="language-strip is-compact" aria-label={copy.outputLanguage}>
              <div className="language-strip-head">
                <span className="language-strip-label">{copy.outputLanguage}</span>
              </div>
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

            <div className="active-book-bar">
              <div className="active-book-left">
                <InteractiveBookVisual
                  compact
                  playing={isAudioPlaying}
                  language={outputLanguageId}
                  onClick={() => jumpToSection("summary")}
                  ariaLabel={copy.summaryHeading}
                />
                {fileName ? <span className="active-book-title">{fileName}</span> : null}
                {status.kind === "ok" && status.message && !pickerExpanded ? (
                  <span
                    className="book-ready-dot"
                    title={status.message}
                    aria-label={status.message}
                  />
                ) : null}
              </div>

              <nav className="constellation" aria-label={copy.summaryHeading}>
                {constellationSteps.map((step, idx) => {
                  const isActive = activeSection === step.id;
                  const isNext = nextStepId === step.id;
                  const StepIcon = step.Icon;
                  return (
                    <span key={step.id} className="constellation-item">
                      <button
                        type="button"
                        className={[
                          "constellation-node",
                          step.done ? "is-done" : "",
                          step.ready && !step.done ? "is-ready" : "",
                          isActive ? "is-active" : "",
                          isNext ? "is-next" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        disabled={!step.available}
                        aria-current={isActive ? "step" : undefined}
                        aria-label={step.label}
                        onClick={() => jumpToSection(step.id)}
                      >
                        <span className="constellation-badge" aria-hidden="true">
                          {step.done ? <CheckMiniIcon size={11} /> : <StepIcon size={12} />}
                        </span>
                        <span className="constellation-label">{step.label}</span>
                      </button>
                      {idx < constellationSteps.length - 1 ? (
                        <span
                          className={step.done ? "constellation-line is-done" : "constellation-line"}
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                  );
                })}
                <span
                  className={completedCount === 4 ? "constellation-count is-complete" : "constellation-count"}
                  aria-hidden="true"
                >
                  {completedCount}/4
                </span>
              </nav>

              <div className="active-book-right">
                {(status.kind === "working" || status.kind === "error") && status.message && !pickerExpanded ? (
                  <span
                    className={
                      status.kind === "error"
                        ? "book-inline-status is-error"
                        : "book-inline-status"
                    }
                  >
                    {status.kind === "working" ? <SpinnerIcon size={12} /> : null}
                    <span>{status.message}</span>
                  </span>
                ) : null}
                <button
                  type="button"
                  className={pickerExpanded ? "picker-toggle-btn is-expanded" : "picker-toggle-btn"}
                  aria-expanded={pickerExpanded}
                  onClick={() => setPickerExpanded((value) => !value)}
                >
                  <span>{flow.chooseAnotherPdf}</span>
                  <ChevronDownIcon size={15} className="picker-toggle-chevron" />
                </button>
              </div>
            </div>
          </>
        ) : null}

        <div className={summary ? "compact-upload-wrap" : "landing-stage"}>
          {!summary ? (
            <>
              <div className="hero stagger-1">
                <div
                  className="hero-book-stage"
                  onPointerMove={(event) => handleTiltMove(event, 9)}
                  onPointerLeave={handleTiltLeave}
                >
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
                  <span>{flow.eyebrow}</span>
                </p>
                <h1>Pustak Saathi</h1>
                <p className="lede">{flow.lede}</p>
                <div className="hero-actions">
                  <button
                    type="button"
                    className="demo-launch-btn"
                    disabled={busy}
                    onClick={startDemo}
                  >
                    <PlayDemoIcon size={16} />
                    <span>{companion.watchDemo}</span>
                  </button>
                </div>
              </div>

              <section className="language-strip stagger-2" aria-label={copy.outputLanguage}>
                <div className="language-strip-head">
                  <span className="language-strip-label">{copy.outputLanguage}</span>
                  <span className="language-strip-scope">{flow.languageScope}</span>
                </div>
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
                        <span className="lang-en">{meta.englishName}</span>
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
            </>
          ) : null}

          <div
            className={
              summary && !pickerExpanded
                ? "intake-collapsible is-collapsed"
                : "intake-collapsible is-expanded"
            }
            aria-hidden={Boolean(summary && !pickerExpanded)}
          >
            <div className="intake-collapsible-inner">
              <section className="book-stage stagger-3">
                <div className="book-stage-meta">
                  <label className="language-choice">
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

                  {textLength !== undefined ? (
                    <p className="extracted-pill">
                      {flow.extractedPrefix}: {textLength.toLocaleString()} {flow.characters}
                      {pageCount !== undefined ? `, ${pageCount} ${pageCount === 1 ? flow.page : flow.pages}` : ""}.
                    </p>
                  ) : null}
                </div>

                <UploadBox disabled={busy} fileName={fileName} language={outputLanguageId} onFile={onFile} />

                {samples.length > 0 ? (
                  <div className="sample-shelf">
                    <p className="shelf-heading">{flow.trySample}</p>
                    <div className="shelf-books">
                      {samples.map((sample, sampleIdx) => (
                        <button
                          key={sample.id}
                          className="sample-book-card"
                          type="button"
                          disabled={busy}
                          onPointerMove={(event) => handleTiltMove(event, 4.5)}
                          onPointerLeave={handleTiltLeave}
                          onClick={() => void onSample(sample)}
                        >
                          <span className="book-left">
                            <span className={`book-cover-swatch is-${sampleIdx % 2}`} aria-hidden="true">
                              <BookSpineIcon size={16} />
                            </span>
                            <span
                              className={sample.language === "en" ? "book-cover-title is-latin" : "book-cover-title"}
                            >
                              {sample.title}
                            </span>
                          </span>
                          <ArrowRightIcon size={16} className="book-arrow" />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {bookText ? (
                  <div className="stage-cta-row">
                    <button
                      className="button"
                      type="button"
                      disabled={busy || !bookText || Boolean(summary)}
                      onClick={() => void onSummarize()}
                    >
                      {status.kind === "working" ? <SpinnerIcon size={15} /> : null}
                      <span>{summary ? copy.summaryReadyButton : copy.getSummary}</span>
                    </button>
                  </div>
                ) : null}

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
              </section>
            </div>
          </div>
        </div>

        {summary ? (
          <div className="workspace-outer">
            <div className="workspace-mode-bar">
              <div className="page-turn-tabs" role="tablist" aria-label={copy.summaryHeading}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={bookFocus === "summary"}
                  className={bookFocus === "summary" ? "page-turn-tab is-active" : "page-turn-tab"}
                  onClick={() => jumpToSection("summary")}
                >
                  {copy.summaryHeading}
                </button>
                {quizAvailable ? (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bookFocus === "quiz"}
                    className={bookFocus === "quiz" ? "page-turn-tab is-active" : "page-turn-tab"}
                    onClick={() => jumpToSection("quiz")}
                  >
                    {copy.quizTitle}
                  </button>
                ) : null}
              </div>
            </div>

            {celebrationKind !== "none" && !celebrationDismissed ? (
              <div
                className={
                  celebrationKind === "loop"
                    ? "loop-celebration-banner is-loop"
                    : "loop-celebration-banner"
                }
                role="status"
                aria-live="polite"
              >
                <SparkleBurstIcon size={16} className="celebration-icon" />
                <span className="celebration-text">
                  {celebrationKind === "loop"
                    ? loopCompleteLabel(outputLanguageId)
                    : quizCelebrationLabel(outputLanguageId)}
                </span>
                <span className="celebration-progress-chip">{completedCount}/4</span>
                <button
                  type="button"
                  className="celebration-close"
                  aria-label="×"
                  onClick={() => setCelebrationDismissed(true)}
                >
                  ×
                </button>
              </div>
            ) : null}

            <div
              className="workspace-split page-flip-stage"
              data-focus={bookFocus}
            >
              <article
                data-paper={paperTone}
                className={[
                  "reading-pane stack page-sheet",
                  bookFocus === "summary" && flipTick > 0 ? `is-flip-${flipDir}` : "",
                  bookFocus === "summary" && flipTick > 0 ? "is-focused-pane" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => setActiveSection("summary")}
              >
                <div
                  className="reading-progress-bar"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={readProgress}
                  aria-label={copy.summaryHeading}
                >
                  <span
                    className={
                      readProgress >= 100
                        ? "reading-progress-fill is-complete"
                        : "reading-progress-fill"
                    }
                    style={{ transform: `scaleX(${Math.max(0.04, readProgress / 100)})` }}
                  />
                  {listeningPct > 0 ? (
                    <span
                      className="listening-progress-fill"
                      style={{ transform: `scaleX(${Math.max(0.02, listeningPct / 100)})` }}
                      aria-hidden="true"
                    />
                  ) : null}
                </div>
                <div ref={summarySectionRef} className="workspace-anchor stack">
                  <div className="folio-head">
                    <div className="folio-title-group">
                      <h2>{copy.summaryHeading}</h2>
                      <span className="script-tag" lang={htmlLangFor(outputLanguageId)}>
                        {activeLanguage.nativeName}
                      </span>
                    </div>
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
                      <div className="read-scale-group" role="group" aria-label={copy.summaryHeading}>
                        <button
                          type="button"
                          className="read-scale-btn"
                          disabled={readingScale === 0}
                          aria-label="A-"
                          onClick={() => {
                            markSummaryRead();
                            setReadingScale((current) => (Math.max(0, current - 1) as 0 | 1 | 2 | 3));
                          }}
                        >
                          A-
                        </button>
                        <button
                          type="button"
                          className="read-scale-btn"
                          disabled={readingScale === 3}
                          aria-label="A+"
                          onClick={() => {
                            markSummaryRead();
                            setReadingScale((current) => (Math.min(3, current + 1) as 0 | 1 | 2 | 3));
                          }}
                        >
                          A+
                        </button>
                      </div>
                      <div className="paper-tone-group" role="group" aria-label="Paper tone">
                        {(["day", "mist", "night"] as const).map((tone) => (
                          <button
                            key={tone}
                            type="button"
                            className={paperTone === tone ? `paper-tone-dot is-${tone} is-active` : `paper-tone-dot is-${tone}`}
                            aria-pressed={paperTone === tone}
                            aria-label={tone}
                            onClick={(event) => {
                              event.stopPropagation();
                              selectPaperTone(tone);
                            }}
                          />
                        ))}
                      </div>
                      <ShareActions
                        compact
                        message={`${companion.shareBookText} ${fileName ?? "Pustak Saathi"}`}
                        language={outputLanguageId}
                      />
                    </div>
                  </div>

                  {fileName ? <p className="meta">{fileName}</p> : null}
                  {chapterNote ? <p className="status">{chapterNote}</p> : null}

                  <div
                    ref={audioSectionRef}
                    className="workspace-anchor audio-top-anchor"
                    onFocusCapture={() => setActiveSection("audio")}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveSection("audio");
                    }}
                  >
                    {audio ? (
                      <AudioPlayer
                        key={`${audio.hash}-${audio.parts}`}
                        hash={audio.hash}
                        parts={audio.parts}
                        language={outputLanguageId}
                        onPlayingChange={handlePlayingChange}
                        onPlaybackProgress={handlePlaybackProgress}
                      />
                    ) : null}
                  </div>

                  {activeSentenceIdx >= 0 ? (
                    <div className="narration-live-chip" aria-live="polite">
                      <span className="narration-live-dot" aria-hidden="true" />
                      <span>{companion.liveNarration}</span>
                    </div>
                  ) : null}

                  <div ref={summaryTextRef} className="summary folio-summary" data-read-size={readingScale}>
                    {narration.paragraphs.map((para, pIdx) => (
                      <p key={pIdx} className="narration-para">
                        {para.map((sentence) => {
                          const isActive = sentence.globalIdx === activeSentenceIdx;
                          return (
                            <span
                              key={sentence.globalIdx}
                              ref={(node) => {
                                if (node) {
                                  sentenceRefs.current.set(sentence.globalIdx, node);
                                } else {
                                  sentenceRefs.current.delete(sentence.globalIdx);
                                }
                              }}
                              className={isActive ? "narration-sentence is-active" : "narration-sentence"}
                            >
                              {sentence.text}{" "}
                            </span>
                          );
                        })}
                      </p>
                    ))}
                  </div>

                  {translateStatus.message ? (
                    <p
                      className={`status ${
                        translateStatus.kind === "error"
                          ? "error"
                          : translateStatus.kind === "working"
                            ? "status-working"
                            : ""
                      }`}
                    >
                      {translateStatus.kind === "working" ? <SpinnerIcon size={14} /> : null}
                      <span>{translateStatus.message}</span>
                    </p>
                  ) : null}

                  {showEnglish && englishSummary ? (
                    <div className="english-folio stack" lang="en">
                      <div className="english-folio-head">
                        <TranslateIcon size={14} />
                      </div>
                      <p className="summary english-folio-body">{englishSummary}</p>
                    </div>
                  ) : null}
                </div>
              </article>

              <aside className="companion-rail">
                <div
                  ref={askSectionRef}
                  className="workspace-anchor ask-anchor"
                  onFocusCapture={() => setActiveSection("ask")}
                  onClick={() => setActiveSection("ask")}
                >
                  {summary && bookText && fileHash && fileName ? (
                    <AskPanel
                      key={`${fileHash}-${outputLanguageId}`}
                      fileHash={fileHash}
                      bookText={bookText}
                      title={fileName}
                      language={outputLanguageId}
                      readingProgress={readProgress}
                      demoMode={
                        demoActive && demoStep === 1
                          ? "study"
                          : demoActive && demoStep === 2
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
                      demoCharacterName={demoFixture && demoStep === 2 ? demoFixture.characterName : undefined}
                      onAnswerReady={handleAnswerReady}
                      onPlayingChange={handlePlayingChange}
                    />
                  ) : null}
                </div>

                <div ref={recallSectionRef} className="workspace-anchor recall-anchor">
                  {summary && bookText && fileHash && fileName && (userId || demoActive) ? (
                    <RecallCard
                      key={`recall-${fileHash}-${outputLanguageId}-${demoActive ? "demo" : "live"}`}
                      fileHash={fileHash}
                      bookText={bookText}
                      bookTitle={fileName}
                      userId={userId || "demo"}
                      language={outputLanguageId}
                      demoInput={demoFixture && demoStep === 3 ? demoFixture.recallInput : undefined}
                      demoResult={demoFixture && demoStep === 3 ? demoFixture.recallResult : null}
                      onReviewChange={bumpReview}
                      onRecallComplete={handleRecallComplete}
                    />
                  ) : null}
                </div>

                <div
                  ref={quizSectionRef}
                  className={[
                    "workspace-anchor quiz-anchor page-sheet",
                    bookFocus === "quiz" && flipTick > 0 ? `is-flip-${flipDir}` : "",
                    bookFocus === "quiz" && flipTick > 0 ? "is-focused-pane" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onFocusCapture={() => setActiveSection("quiz")}
                  onClick={() => setActiveSection("quiz")}
                >
                  {summary && questions && quizLanguage === outputLanguageId && fileName && userId ? (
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
                  ) : null}
                </div>
              </aside>
            </div>
          </div>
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

        <footer className="colophon">
          <div className="colophon-inner">
            <p className="footer-note">{copy.summaryHeading}</p>
            <p className="powered-by">Powered by Sarvam AI</p>
          </div>
        </footer>
      </div>
    </main>
  );
}
