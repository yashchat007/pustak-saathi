"use client";

import { useState } from "react";
import { AudioPlayer } from "@/components/AudioPlayer";
import { QuizCard } from "@/components/QuizCard";
import { UploadBox } from "@/components/UploadBox";
import type {
  BookCacheResponse,
  QuizQuestion,
  QuizResponse,
  SummarizeResponse,
  TtsResponse,
} from "@/lib/contracts";
import { extractPdfText, SCANNED_PDF_TOO_BIG, scannedPdfFitsLimits } from "@/lib/pdf-client";
import { joinSummaries, MAX_BOOK_CHARS, planSummaryChunks } from "@/lib/text-utils";

type Status = {
  kind: "idle" | "working" | "ok" | "error";
  message: string;
};

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? "Something went wrong.";
  } catch {
    return "Something went wrong.";
  }
}

async function summarizeChunk(options: {
  text: string;
  fileHash: string;
  title: string;
  mode: "chunk" | "combine";
  final: boolean;
}): Promise<string> {
  const response = await fetch("/api/summarize", {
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
  const busy = status.kind === "working";

  async function onFile(file: File) {
    setSummary("");
    setAudio(null);
    setQuestions(null);
    setChapterNote("");
    setBookText("");
    setTextLength(undefined);
    setPageCount(undefined);
    setFileHash(undefined);
    setFileName(file.name);
    setStatus({ kind: "working", message: "Reading the PDF in your browser..." });

    try {
      const extracted = await extractPdfText(file);
      setFileHash(extracted.fileHash);
      setPageCount(extracted.pageCount);
      setTextLength(extracted.text.length);

      if (!extracted.usable) {
        if (!scannedPdfFitsLimits(file, extracted.pageCount)) {
          setStatus({ kind: "error", message: SCANNED_PDF_TOO_BIG });
          return;
        }
        setStatus({
          kind: "error",
          message:
            "This PDF looks scanned or has no usable text. Document AI reading is coming soon. Please try a text PDF or a smaller file.",
        });
        return;
      }

      if (extracted.text.length > MAX_BOOK_CHARS) {
        setStatus({
          kind: "error",
          message: "This book is too long for the current limit. Please upload a shorter PDF.",
        });
        return;
      }

      setBookText(extracted.text);
      setStatus({ kind: "idle", message: "" });
    } catch {
      setStatus({ kind: "error", message: "Could not read this PDF. Please try another file." });
    }
  }

  async function onSummarize() {
    if (!bookText || !fileHash || !fileName) {
      return;
    }

    setSummary("");
    setAudio(null);
    setQuestions(null);
    setChapterNote("");
    setStatus({ kind: "working", message: "Checking for a saved summary..." });

    try {
      const cacheResponse = await fetch(`/api/book-cache?hash=${encodeURIComponent(fileHash)}`);
      if (cacheResponse.ok) {
        const cached = (await cacheResponse.json()) as BookCacheResponse;
        if (cached.summary) {
          setSummary(cached.summary);
          if (cached.questions) {
            setQuestions(cached.questions);
          }
          if (cached.audioParts > 0) {
            setAudio({ hash: fileHash, parts: cached.audioParts, cached: true });
          }

          if (cached.questions && cached.audioParts > 0) {
            setStatus({ kind: "ok", message: "Saved summary, audio, and quiz are ready." });
            return;
          }

          setStatus({ kind: "working", message: "Making the Hindi audio and quiz..." });
          await finishSummary(cached.summary, fileHash, fileName, {
            skipQuiz: Boolean(cached.questions),
            skipAudio: cached.audioParts > 0,
          });
          return;
        }
      }

      setStatus({ kind: "working", message: "Writing the Hindi summary..." });
      const plan = planSummaryChunks(bookText);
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
            ? "Writing the Hindi summary..."
            : `Writing the Hindi summary, part ${index + 1} of ${chunks.length}...`,
        });
        const partial = await summarizeChunk({
          text: chunk,
          fileHash,
          title: fileName,
          mode: "chunk",
          final: isOnlyChunk,
        });
        partials.push(partial);
      }

      let finalSummary = partials[0] ?? "";
      if (partials.length > 1) {
        setStatus({ kind: "working", message: "Combining the Hindi summary..." });
        finalSummary = await summarizeChunk({
          text: joinSummaries(partials),
          fileHash,
          title: fileName,
          mode: "combine",
          final: true,
        });
      }

      setSummary(finalSummary);
      setStatus({ kind: "working", message: "Making the Hindi audio and quiz..." });
      await finishSummary(finalSummary, fileHash, fileName);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not write the summary.";
      setStatus({ kind: "error", message });
    }
  }

  async function finishSummary(
    finalSummary: string,
    hash: string,
    title: string,
    options?: { skipQuiz?: boolean; skipAudio?: boolean },
  ) {
    const quizPromise = options?.skipQuiz
      ? null
      : fetch("/api/quiz", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileHash: hash,
            title,
            summary: finalSummary,
          }),
        });

    const ttsResponse = options?.skipAudio
      ? null
      : await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: finalSummary,
            fileHash: hash,
            title,
          }),
        });

    let quizError = "";
    if (quizPromise) {
      try {
        const quizResponse = await quizPromise;
        if (quizResponse.ok) {
          const quiz = (await quizResponse.json()) as QuizResponse;
          setQuestions(quiz.questions);
        } else {
          quizError = await readError(quizResponse);
        }
      } catch {
        quizError = "Could not load the quiz.";
      }
    }

    if (ttsResponse && !ttsResponse.ok) {
      const audioError = await readError(ttsResponse);
      setStatus({
        kind: "ok",
        message: quizError
          ? `Summary is ready. Audio could not be made: ${audioError} Quiz could not be made: ${quizError}`
          : `Summary is ready. Audio could not be made: ${audioError}`,
      });
      return;
    }

    if (ttsResponse) {
      const tts = (await ttsResponse.json()) as TtsResponse;
      setAudio(tts);
    }

    setStatus({
      kind: "ok",
      message: quizError
        ? `Summary and audio are ready. Quiz could not be made: ${quizError}`
        : "Summary, audio, and quiz are ready.",
    });
  }

  return (
    <main className="shell">
      <header className="brand">
        <p className="eyebrow">Read more books</p>
        <h1>Pustak Saathi</h1>
        <p className="lede">
          Upload a PDF, get a short Hindi summary, listen to it, and try a short quiz. Voice answers
          and review come next.
        </p>
      </header>

      <section className="card stack">
        <UploadBox disabled={busy} fileName={fileName} onFile={onFile} />

        {textLength !== undefined ? (
          <p className="meta">
            Extracted text length: {textLength.toLocaleString()} characters
            {pageCount !== undefined ? ` across ${pageCount} ${pageCount === 1 ? "page" : "pages"}` : ""}.
          </p>
        ) : null}

        <div className="actions">
          <button className="button" type="button" disabled={busy || !bookText} onClick={onSummarize}>
            Get Hindi summary
          </button>
        </div>

        {status.message ? (
          <p className={`status ${status.kind === "error" ? "error" : status.kind === "ok" ? "ok" : ""}`}>
            {status.message}
          </p>
        ) : null}

        {summary ? (
          <div className="stack">
            <h2>Hindi summary</h2>
            {chapterNote ? <p className="meta">{chapterNote}</p> : null}
            <p className="summary">{summary}</p>
          </div>
        ) : null}

        {audio ? <AudioPlayer key={`${audio.hash}-${audio.parts}`} hash={audio.hash} parts={audio.parts} /> : null}

        {questions ? <QuizCard key={fileHash ?? "quiz"} questions={questions} /> : null}
      </section>

      <p className="footer-note">
        Summaries use Sarvam 105B. Audio uses Bulbul. The API key stays on the server.
      </p>
    </main>
  );
}
