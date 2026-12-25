"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AskPanel } from "@/components/AskPanel";
import { AudioPlayer } from "@/components/AudioPlayer";
import {
  ArrowRightIcon,
  BookmarkReviewIcon,
  BookSpineIcon,
  BrandMarkIcon,
  HeadphonesIcon,
  RefreshIcon,
  SpinnerIcon,
  TranslateIcon,
  htmlLangFor,
} from "@/components/Icons";
import { QuizCard } from "@/components/QuizCard";
import { ReviewMissed } from "@/components/ReviewMissed";
import { UploadBox } from "@/components/UploadBox";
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
  const requestGen = useRef(0);
  const outputLanguageRef = useRef(outputLanguageId);
  const busy = status.kind === "working" || translateStatus.kind === "working";
  const copy = uiCopy(outputLanguageId);
  const flow = flowCopy(outputLanguageId);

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

  useEffect(() => {
    outputLanguageRef.current = outputLanguageId;
    document.documentElement.lang = htmlLangFor(outputLanguageId);
  }, [outputLanguageId]);

  useEffect(() => {
    let cancelled = false;
    void clientFetch("/samples/manifest.json")
      .then((response) => response.json())
      .then((data: { samples?: SampleBook[] }) => {
        if (!cancelled) {
          setSamples(data.samples ?? []);
          setUserId(getAnonymousUserId());
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSamples([]);
          setUserId(getAnonymousUserId());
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
  }

  async function saveExtractedText(hash: string, text: string, language?: string) {
    try {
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
    } else {
      setSummary("");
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
    resetBookState();
    const gen = beginRequest();
    setFileName(file.name);
    setStatus({ kind: "working", message: flowCopy(outputLanguageRef.current).readingPdf });

    try {
      if (file.size <= 0) {
        setStatus({ kind: "error", message: bilingual(copy.emptyPdf, "This PDF has no readable text.") });
        return;
      }
      if (!pdfFitsSizeLimit(file)) {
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
        setStatus({ kind: "error", message: bilingual(copy.emptyPdf, "This PDF has no readable text.") });
        return;
      }
      if (bookTextValue.length > MAX_BOOK_CHARS) {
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
      const message = isTimeoutError(error)
        ? copy.requestTimeout
        : error instanceof Error && error.message
          ? error.message
          : bilingual(copy.pdfReadError, "Could not read this PDF.");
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
    clearQuiz();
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
      setStatus({
        kind: "working",
        message: uiCopy(language).makingQuiz,
      });
      await finishSummary(finalSummary, hash, title, { language, gen, skipAudio: true });
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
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
    const gen = beginRequest();
    outputLanguageRef.current = next;
    setOutputLanguageId(next);
    setSummary("");
    setEnglishSummary("");
    setShowEnglish(false);
    setTranslateStatus({ kind: "idle", message: "" });
    setAudio(null);
    clearQuiz();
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

  async function onSample(sample: SampleBook) {
    resetBookState();
    const gen = beginRequest();
    setFileName(sample.title);
    setStatus({ kind: "working", message: flow.loadingSample });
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
      const cached = await loadCachedBook(hash);
      if (!requestIsCurrent(gen)) {
        return;
      }
      if (cached?.summary) {
        await continueCachedBook({ ...cached, extractedText: cached.extractedText || text }, hash, sample.title, outputLanguageId, gen);
        return;
      }
      setBookText(text);
      setTextLength(text.length);
      await saveExtractedText(hash, text);
      if (!requestIsCurrent(gen)) {
        return;
      }
      await runSummary(text, hash, sample.title, outputLanguageId, gen);
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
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

  const activeLanguage = OUTPUT_LANGUAGES[outputLanguageId];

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
              <button
                className={showReview ? "review-toggle is-active" : "review-toggle"}
                type="button"
                disabled={busy}
                aria-pressed={showReview}
                onClick={() => setShowReview((value) => !value)}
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
          <section className="language-strip is-compact" aria-label={copy.outputLanguage}>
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
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        <div className={summary ? "compact-upload-wrap" : "landing-stage"}>
          {!summary ? (
            <>
              <div className="hero">
                <p className="eyebrow">
                  <span className="eyebrow-dot" aria-hidden="true" />
                  <span>{flow.eyebrow}</span>
                </p>
                <h1>Pustak Saathi</h1>
                <p className="lede">{flow.lede}</p>
              </div>

              <section className="language-strip" aria-label={copy.outputLanguage}>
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
            </>
          ) : null}

          <section className="book-stage">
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

            {!summary && samples.length > 0 ? (
              <div className="sample-shelf">
                <p className="shelf-heading">{flow.trySample}</p>
                <div className="shelf-books">
                  {samples.map((sample, sampleIdx) => (
                    <button
                      key={sample.id}
                      className="sample-book-card"
                      type="button"
                      disabled={busy}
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

        {summary ? (
          <div className="workspace-split">
            <article className="reading-pane stack">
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
                </div>
              </div>

              {fileName ? <p className="meta">{fileName}</p> : null}
              {chapterNote ? <p className="status">{chapterNote}</p> : null}

              <p className="summary">{summary}</p>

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

              {audio ? (
                <AudioPlayer
                  key={`${audio.hash}-${audio.parts}`}
                  hash={audio.hash}
                  parts={audio.parts}
                  language={outputLanguageId}
                />
              ) : null}
            </article>

            <aside className="companion-rail">
              {summary && bookText && fileHash && fileName ? (
                <AskPanel
                  key={`${fileHash}-${outputLanguageId}`}
                  fileHash={fileHash}
                  bookText={bookText}
                  title={fileName}
                  language={outputLanguageId}
                />
              ) : null}

              {summary && questions && quizLanguage === outputLanguageId && fileName && userId ? (
                <QuizCard
                  key={`${fileHash ?? "quiz"}-${outputLanguageId}`}
                  questions={questions}
                  book={fileName}
                  userId={userId}
                  language={outputLanguageId}
                  onProgressWarning={onProgressWarning}
                  onReviewChange={bumpReview}
                />
              ) : null}
            </aside>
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
