"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AskPanel } from "@/components/AskPanel";
import { AudioPlayer } from "@/components/AudioPlayer";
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
  outputLanguage,
  parseDocLanguage,
  parseOutputLanguage,
  summaryButtonLabel,
  summaryHeading,
  type DocLanguageCode,
  type OutputLanguageId,
} from "@/lib/languages";
import { bilingual, uiCopy } from "@/lib/ui-copy";
import { getAnonymousUserId } from "@/lib/user-id";

type Status = {
  kind: "idle" | "working" | "ok" | "error";
  message: string;
};

async function readError(response: Response, fallback = "Something went wrong."): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? fallback;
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
    throw new Error(await readError(response));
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
  const busy = status.kind === "working" || translateStatus.kind === "working";
  const chosenLanguage = outputLanguage(outputLanguageId);
  const copy = uiCopy(outputLanguageId);

  function clearQuiz() {
    setQuestions(null);
    setQuizLanguage(null);
  }

  function replaceQuiz(next: QuizQuestion[] | null | undefined, language: OutputLanguageId) {
    if (next && next.length > 0) {
      setQuestions(next);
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
            ? "Saved summary, audio, and quiz are ready."
            : "Saved summary and quiz are ready. Press Listen to hear the summary.",
      });
      return;
    }
    setStatus({
      kind: "working",
      message: `Making the ${outputLanguage(language).englishName} quiz...`,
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
      throw new Error(await readError(startResponse));
    }
    const started = (await startResponse.json()) as DocStartResponse;
    if (started.text?.trim()) {
      return started.text.trim();
    }
    if (!started.job_id) {
      throw new Error("Could not start reading the scanned PDF.");
    }

    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      if (!requestIsCurrent(gen)) {
        throw new Error("Could not read the scanned PDF.");
      }
      const statusResponse = await clientFetch(
        `/api/doc/status?job_id=${encodeURIComponent(started.job_id)}&hash=${encodeURIComponent(hash)}&language=${encodeURIComponent(bookLanguage)}`,
      );
      const statusBody = (await statusResponse.json()) as DocStatusResponse & { error?: string };
      if (!statusResponse.ok) {
        throw new Error(statusBody.error ?? "Could not read the scanned PDF.");
      }
      if (statusBody.text?.trim()) {
        return statusBody.text.trim();
      }
      const jobStatus = statusBody.status.trim().toLowerCase();
      if (jobStatus === "failed" || jobStatus === "rejected") {
        throw new Error(statusBody.error ?? "Could not read the scanned PDF.");
      }
    }

    throw new Error("Reading the scanned PDF took too long. Please try a smaller file or a sample book.");
  }

  async function onFile(file: File) {
    resetBookState();
    const gen = beginRequest();
    setFileName(file.name);
    setStatus({ kind: "working", message: "Reading the PDF in your browser..." });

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
      const reuseCachedText = canReuseExtractedText(cached?.extractedLanguage, bookLanguage);
      if (cached?.summary && reuseCachedText) {
        applyCachedBook(
          cached.extractedText
            ? { ...cached, extractedText: normalizePageMarkers(cached.extractedText) }
            : cached,
          outputLanguageId,
        );
        if (!cached.extractedText) {
          const extracted = await extractPdfText(file, hashed);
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
            await saveExtractedText(hashed.fileHash, bookTextValue, scanned ? bookLanguage : undefined);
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
          setStatus({ kind: "working", message: "Reading the scanned PDF..." });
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
      await saveExtractedText(hashed.fileHash, bookTextValue, scanned ? bookLanguage : undefined);
      if (!requestIsCurrent(gen)) {
        return;
      }
      setStatus({ kind: "idle", message: "" });
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
      const message = isTimeoutError(error)
        ? "The request took too long. Please try again."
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
    setStatus({ kind: "working", message: "Checking for a saved summary..." });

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
                  ? "Saved summary, audio, and quiz are ready."
                  : "Saved summary and quiz are ready. Press Listen to hear the summary.",
            });
            return;
          }

          setStatus({
            kind: "working",
            message: `Making the ${outputLanguage(language).englishName} quiz...`,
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

      setStatus({ kind: "working", message: `Writing the ${outputLanguage(language).englishName} summary...` });
      const plan = planSummaryChunks(text);
      if (plan.longChapter) {
        setChapterNote("This chapter is long, so it was summarized in parts.");
      }
      const chunks = plan.chunks;
      const partials: string[] = [];

      for (const [index, chunk] of chunks.entries()) {
        const isOnlyChunk = chunks.length === 1;
        setStatus({
          kind: "working",
          message: isOnlyChunk
            ? `Writing the ${outputLanguage(language).englishName} summary...`
            : `Writing the ${outputLanguage(language).englishName} summary, part ${index + 1} of ${chunks.length}...`,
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
        setStatus({ kind: "working", message: `Combining the ${outputLanguage(language).englishName} summary...` });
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
            throw new Error(bilingual(copy.couldNotWriteSummary, "Could not write the summary."));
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
        message: `Making the ${outputLanguage(language).englishName} quiz...`,
      });
      await finishSummary(finalSummary, hash, title, { language, gen, skipAudio: true });
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
      const message = isTimeoutError(error)
        ? "The request took too long. Please try again."
        : error instanceof Error
          ? error.message
          : bilingual(copy.couldNotWriteSummary, "Could not write the summary.");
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
    setTranslateStatus({ kind: "working", message: "Translating the summary into English..." });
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
        throw new Error(await readError(response));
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
        ? "The request took too long. Please try again."
        : error instanceof Error
          ? error.message
          : "Could not translate the summary into English.";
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
      message: `Loading the ${outputLanguage(next).englishName} summary...`,
    });
    const cached = await loadCachedBook(fileHash, next);
    if (!requestIsCurrent(gen)) {
      return;
    }
    if (cached?.summary) {
      await continueCachedBook(cached, fileHash, fileName, next, gen);
      return;
    }
    setStatus({ kind: "idle", message: "" });
  }

  async function onListen() {
    if (!summary || !fileHash || !fileName || busy || audio) {
      return;
    }
    const gen = requestGen.current;
    setAudioFailed(false);
    setStatus({
      kind: "working",
      message: `Making the ${chosenLanguage.englishName} audio...`,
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
        throw new Error(await readError(response, bilingual(copy.couldNotMakeAudio, "Could not make the audio.")));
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
          ? "Summary, audio, and quiz are ready."
          : "Summary and audio are ready.",
      });
    } catch (error) {
      if (!requestIsCurrent(gen)) {
        return;
      }
      setAudioFailed(true);
      const audioError = isTimeoutError(error)
        ? "The request took too long. Please try again."
        : error instanceof Error
          ? error.message
          : bilingual(copy.couldNotMakeAudio, "Could not make the audio.");
      setStatus({
        kind: "ok",
        message: `${copy.summaryReady} Audio could not be made: ${audioError}`,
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
      message: `Making the ${chosenLanguage.englishName} quiz...`,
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
    setStatus({ kind: "working", message: "Loading the sample book..." });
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
        ? "The request took too long. Please try again."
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
            if (!requestIsCurrent(gen)) {
              return;
            }
            replaceQuiz(quiz.questions, language);
            setQuizFailed(false);
          } else {
            quizError = await readError(quizResponse);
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
            audioError = await readError(ttsResponse);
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
          ? `${copy.summaryReady} Audio could not be made: Please retry audio. Quiz could not be made: ${quizError || "Please retry quiz."}`
          : `${copy.summaryReady} Audio could not be made: Please retry audio.`,
      });
      return;
    }

    if (audioStillMissing) {
      setStatus({
        kind: "ok",
        message: quizStillMissing
          ? `${copy.summaryReady} Audio could not be made: ${audioError || "Please retry audio."} Quiz could not be made: ${quizError || "Please retry quiz."}`
          : `${copy.summaryReady} Audio could not be made: ${audioError || "Please retry audio."}`,
      });
      return;
    }

    if (!skipAudio) {
      setStatus({
        kind: "ok",
        message: quizStillMissing
          ? `${copy.summaryAndAudioReady} Quiz could not be made: ${quizError || "Please retry quiz."}`
          : "Summary, audio, and quiz are ready.",
      });
      return;
    }

    setStatus({
      kind: "ok",
      message: quizStillMissing
        ? `${copy.summaryReady} Quiz could not be made: ${quizError || "Please retry quiz."}`
        : audioReady
          ? "Summary, audio, and quiz are ready."
          : "Summary and quiz are ready. Press Listen to hear the summary.",
    });
  }

  return (
    <main className="shell">
      <header className="brand">
        <p className="eyebrow">Read more books</p>
        <h1>Pustak Saathi</h1>
        <p className="lede">
          Upload a PDF or try a sample book, get a short summary in an Indian language, listen to it,
          take a quiz, and ask the book a question.
        </p>
      </header>

      <section className="card stack">
        <label className="language-choice">
          {copy.outputLanguage}
          <span>Summary, audio, quiz, and answers</span>
          <select
            value={outputLanguageId}
            disabled={busy}
            onChange={(event) => void onOutputLanguage(parseOutputLanguage(event.target.value))}
          >
            {OUTPUT_LANGUAGE_IDS.map((id) => (
              <option key={id} value={id}>
                {OUTPUT_LANGUAGES[id].englishName} ({OUTPUT_LANGUAGES[id].nativeName})
              </option>
            ))}
          </select>
        </label>

        <label className="language-choice">
          {copy.scannedPdfLanguage}
          <span>Scanned PDF language</span>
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

        <UploadBox disabled={busy} fileName={fileName} onFile={onFile} />

        <div className="actions">
          {samples.map((sample) => (
            <button
              key={sample.id}
              className="button secondary"
              type="button"
              disabled={busy}
              onClick={() => void onSample(sample)}
            >
              Try a sample book: {sample.title}
            </button>
          ))}
          <button className="button secondary" type="button" disabled={busy} onClick={() => setShowReview((value) => !value)}>
            Review Missed Questions
          </button>
        </div>

        {textLength !== undefined ? (
          <p className="meta">
            Extracted text length: {textLength.toLocaleString()} characters
            {pageCount !== undefined ? ` across ${pageCount} ${pageCount === 1 ? "page" : "pages"}` : ""}.
          </p>
        ) : null}

        <div className="actions">
          <button
            className="button"
            type="button"
            disabled={busy || !bookText || Boolean(summary)}
            onClick={() => void onSummarize()}
          >
            {summary ? "Summary ready" : summaryButtonLabel(outputLanguageId)}
          </button>
        </div>

        {status.message ? (
          <p className={`status ${status.kind === "error" ? "error" : status.kind === "ok" ? "ok" : ""}`}>
            {status.message}
          </p>
        ) : null}

        {summary && (!audio || audioFailed || quizFailed) ? (
          <div className="actions">
            {summary && !audio && !audioFailed ? (
              <button className="button secondary" type="button" disabled={busy} onClick={() => void onListen()}>
                Listen
              </button>
            ) : null}
            {audioFailed ? (
              <button className="button secondary" type="button" disabled={busy} onClick={() => void onRetryAudio()}>
                Retry audio
              </button>
            ) : null}
            {quizFailed ? (
              <button className="button secondary" type="button" disabled={busy} onClick={() => void onRetryQuiz()}>
                Retry quiz
              </button>
            ) : null}
          </div>
        ) : null}

        {progressWarning ? <p className="status">{progressWarning}</p> : null}

        {showReview && userId ? (
          <ReviewMissed
            userId={userId}
            refreshKey={reviewTick}
            language={outputLanguageId}
            onProgressWarning={onProgressWarning}
          />
        ) : null}

        {summary ? (
          <div className="stack">
            <h2>{summaryHeading(outputLanguageId)}</h2>
            {chapterNote ? <p className="meta">{chapterNote}</p> : null}
            <p className="summary">{summary}</p>
            <div className="actions">
              <button
                className="button secondary"
                type="button"
                disabled={translateStatus.kind === "working"}
                onClick={() => void onShowEnglish()}
              >
                {showEnglish ? "Hide English" : "Show in English"}
              </button>
            </div>
            {translateStatus.message ? (
              <p className={`status ${translateStatus.kind === "error" ? "error" : ""}`}>
                {translateStatus.message}
              </p>
            ) : null}
            {showEnglish && englishSummary ? <p className="summary">{englishSummary}</p> : null}
          </div>
        ) : null}

        {audio ? (
          <AudioPlayer
            key={`${audio.hash}-${audio.parts}`}
            hash={audio.hash}
            parts={audio.parts}
            languageLabel={chosenLanguage.englishName}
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

        {summary && bookText && fileHash && fileName ? (
          <AskPanel
            key={`${fileHash}-${outputLanguageId}`}
            fileHash={fileHash}
            bookText={bookText}
            title={fileName}
            language={outputLanguageId}
          />
        ) : null}
      </section>

      <p className="footer-note">
        Summaries use Sarvam 105B. Audio uses Bulbul. Ask the book uses Saaras. Quiz voice uses Dictate.
        Long books use EmbeddingGemma. The API key stays on the server.
      </p>
      <p className="powered-by">Powered by Sarvam AI</p>
    </main>
  );
}
