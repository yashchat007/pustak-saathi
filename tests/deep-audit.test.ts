import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { lookupBookCache, lookupExtractedText, rememberExtractedText } from "../lib/book-cache";
import { getCachedBook, saveAudioParts, saveEnglishSummary, saveQuiz, saveSummary } from "../lib/cache";
import { resetDbForTests, setDbClientForTests } from "../lib/db";
import { saveMemoryAudio, getMemoryAudioPartCount, resetMemoryAudioForTests } from "../lib/audio-store";
import {
  getMemoryChunkSummary,
  resetMemoryCacheForTests,
  saveMemoryChunkSummary,
  saveMemoryEnglishSummary,
  saveMemoryQuiz,
  saveMemorySummary,
} from "../lib/memory-cache";
import { canReuseExtractedText, safeJsonParse } from "../lib/text-utils";

type BookRow = {
  file_hash: string;
  title: string | null;
  summary_hi: string | null;
  summary_en: string | null;
  quiz_json: unknown;
  audio_parts: number;
  extracted_text: string | null;
  extracted_language: string | null;
};

function createMockPg() {
  const books = new Map<string, BookRow>();
  const audio = new Map<string, Buffer>();

  function row(hash: string): BookRow {
    const current = books.get(hash) ?? {
      file_hash: hash,
      title: null,
      summary_hi: null,
      summary_en: null,
      quiz_json: null,
      audio_parts: 0,
      extracted_text: null,
      extracted_language: null,
    };
    books.set(hash, current);
    return current;
  }

  return {
    books,
    audio,
    client: {
      async query(text: string, params: unknown[] = []) {
        const sql = text.replace(/\s+/g, " ").trim();
        if (
          sql.startsWith("CREATE TABLE") ||
          sql.startsWith("ALTER TABLE") ||
          sql.startsWith("DELETE FROM missed_questions") ||
          sql.startsWith("CREATE UNIQUE INDEX")
        ) {
          return { rows: [] };
        }
        if (sql.includes("FROM books_cache WHERE file_hash")) {
          const found = books.get(String(params[0] ?? ""));
          return { rows: found ? [found] : [] };
        }
        if (sql.startsWith("INSERT INTO books_cache") && sql.includes("extracted_text")) {
          const current = row(String(params[0] ?? ""));
          if (sql.includes("extracted_language") && typeof params[1] === "string") {
            current.extracted_text = params[1];
            current.extracted_language = typeof params[2] === "string" ? params[2] : current.extracted_language;
          } else if (typeof params[1] === "string" && !current.extracted_text) {
            current.extracted_text = params[1];
          }
          return { rows: [] };
        }
        if (sql.startsWith("INSERT INTO books_cache") && sql.includes("summary_hi") && sql.includes("audio_parts")) {
          const current = row(String(params[0] ?? ""));
          current.title = current.title ?? (typeof params[1] === "string" ? params[1] : current.title);
          if (typeof params[2] === "string" && !current.summary_hi) {
            current.summary_hi = params[2];
          }
          return { rows: [{ file_hash: current.file_hash }] };
        }
        if (sql.startsWith("INSERT INTO books_cache") && sql.includes("summary_hi")) {
          const current = row(String(params[0] ?? ""));
          current.title = current.title ?? (typeof params[1] === "string" ? params[1] : current.title);
          if (typeof params[2] === "string" && !current.summary_hi) {
            current.summary_hi = params[2];
          }
          return { rows: [{ file_hash: current.file_hash }] };
        }
        if (sql.startsWith("INSERT INTO books_cache") && sql.includes("quiz_json")) {
          const current = row(String(params[0] ?? ""));
          if (!current.quiz_json) {
            current.quiz_json = typeof params[1] === "string" ? JSON.parse(params[1]) : params[1];
          }
          return { rows: [] };
        }
        if (sql.startsWith("INSERT INTO books_cache") && sql.includes("summary_en")) {
          const current = row(String(params[0] ?? ""));
          if (typeof params[1] === "string" && !current.summary_en) {
            current.summary_en = params[1];
          }
          return { rows: [] };
        }
        if (sql.startsWith("INSERT INTO audio_parts")) {
          audio.set(`${params[0]}:${params[1]}`, params[2] as Buffer);
          return { rows: [] };
        }
        if (sql.startsWith("UPDATE books_cache") && sql.includes("summary_hi=NULL")) {
          const current = books.get(String(params[0] ?? ""));
          if (current) {
            current.summary_hi = null;
            current.summary_en = null;
            current.quiz_json = null;
            current.audio_parts = 0;
          }
          return { rows: [] };
        }
        if (sql.startsWith("DELETE FROM audio_parts")) {
          const hash = String(params[0] ?? "");
          for (const key of [...audio.keys()]) {
            if (key.startsWith(`${hash}:`)) {
              audio.delete(key);
            }
          }
          return { rows: [] };
        }
        if (sql.startsWith("UPDATE books_cache") && sql.includes("audio_parts")) {
          const current = books.get(String(params[0] ?? ""));
          if (current && current.audio_parts === 0) {
            current.audio_parts = Number(params[1] ?? 0);
          }
          return { rows: current ? [{ file_hash: current.file_hash }] : [] };
        }
        if (sql.includes("FROM audio_parts")) {
          const mp3 = audio.get(`${params[0]}:${params[1]}`);
          return { rows: mp3 ? [{ mp3 }] : [] };
        }
        return { rows: [] };
      },
    },
  };
}

const quizQuestions = [
  { question: "पुस्तक का मुख्य विषय क्या है?", expected_answer: "एक गाँव का पुस्तकालय" },
  { question: "नायक कौन है?", expected_answer: "राम" },
  { question: "कहानी कहाँ घटती है?", expected_answer: "गाँव में" },
  { question: "अंत में क्या होता है?", expected_answer: "पुस्तकालय खुलता है" },
  { question: "लेखक क्या सिखाना चाहता है?", expected_answer: "पढ़ने की आदत" },
];

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetMemoryAudioForTests();
  delete process.env.DATABASE_URL;
});

afterEach(() => {
  resetDbForTests();
});

describe("derived cache invalidation", () => {
  it("clears summary, quiz, and audio when a scan is re-read in another language", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    const hash = "abc123def456";

    await rememberExtractedText(hash, "[Page 1]\nहिंदी पाठ", "hi-IN");
    await saveSummary({ fileHash: hash, title: "scan", summary: "पुराना सारांश" });
    await saveEnglishSummary(hash, "Old summary");
    await saveQuiz(hash, { questions: quizQuestions });
    await saveAudioParts({
      fileHash: hash,
      title: "scan",
      summary: "पुराना सारांश",
      parts: [Buffer.from("a"), Buffer.from("b")],
    });
    saveMemorySummary(hash, "पुराना सारांश");
    saveMemoryEnglishSummary(hash, "Old summary");
    saveMemoryQuiz(hash, quizQuestions);
    saveMemoryAudio(hash, [Buffer.from("a"), Buffer.from("b")]);
    saveMemoryChunkSummary("chunk-keep", "टुकड़ा सारांश");

    const before = await lookupBookCache(hash);
    assert.equal(before.summary, "पुराना सारांश");
    assert.equal(before.summaryEn, "Old summary");
    assert.equal(before.questions?.length, 5);
    assert.equal(before.audioParts, 2);

    await rememberExtractedText(hash, "[Page 1]\nEnglish scan text", "en-IN");

    const after = await lookupBookCache(hash);
    const stored = await getCachedBook(hash);
    assert.equal(after.extractedText, "[Page 1]\nEnglish scan text");
    assert.equal(after.extractedLanguage, "en-IN");
    assert.equal(after.summary, null);
    assert.equal(after.summaryEn, null);
    assert.equal(after.questions, null);
    assert.equal(after.audioParts, 0);
    assert.equal(stored?.summary_hi, null);
    assert.equal(stored?.summary_en, null);
    assert.equal(stored?.quiz_json, null);
    assert.equal(stored?.audio_parts, 0);
    assert.equal(getMemoryAudioPartCount(hash), null);
    assert.equal(getMemoryChunkSummary("chunk-keep"), "टुकड़ा सारांश");
    assert.equal(mock.audio.size, 0);
  });

  it("keeps derived cache when a text PDF is saved again with the same text", async () => {
    const hash = "bbb111ccc222";
    await rememberExtractedText(hash, "Chapter 1\nThe library opened.");
    saveMemorySummary(hash, "सारांश");
    saveMemoryQuiz(hash, quizQuestions);
    saveMemoryAudio(hash, [Buffer.from("mp3")]);

    await rememberExtractedText(hash, "Chapter 1\nThe library opened.");

    const cached = await lookupBookCache(hash);
    assert.equal(cached.summary, "सारांश");
    assert.equal(cached.questions?.length, 5);
    assert.equal(cached.audioParts, 1);
  });
});

describe("legacy scan language", () => {
  it("treats a missing stored language as Hindi", async () => {
    assert.equal(canReuseExtractedText(null, "hi-IN"), true);
    assert.equal(canReuseExtractedText(null, "en-IN"), false);
    assert.equal(canReuseExtractedText(undefined, "en-IN"), false);
    assert.equal(canReuseExtractedText(null), true);

    await rememberExtractedText("legacy123456", "[Page 1]\nपुराना स्कैन");
    assert.equal(await lookupExtractedText("legacy123456", "hi-IN"), "[Page 1]\nपुराना स्कैन");
    assert.equal(await lookupExtractedText("legacy123456", "en-IN"), null);
  });
});

describe("safeJsonParse", () => {
  it("strips fences and recovers an object from surrounding text", () => {
    assert.deepEqual(safeJsonParse('```json\n{"ok":true}\n```'), { ok: true });
    assert.deepEqual(safeJsonParse('```\n{"ok":true}\n```'), { ok: true });
    assert.deepEqual(safeJsonParse('prefix {"ok":true} suffix'), { ok: true });
    assert.equal(safeJsonParse("not json"), null);
  });
});

describe("deep audit UI guards", () => {
  it("keeps later mic recordings alive and grades the spoken answer", async () => {
    const mic = await readFile(new URL("../components/MicButton.tsx", import.meta.url), "utf8");
    const quiz = await readFile(new URL("../components/QuizCard.tsx", import.meta.url), "utf8");
    const review = await readFile(new URL("../components/ReviewMissed.tsx", import.meta.url), "utf8");
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");

    assert.match(mic, /handledStopRef/);
    assert.match(mic, /stopSignal !== handledStopRef\.current|stopSignal === handledStopRef\.current/);
    assert.match(mic, /stopAndSendRef/);
    assert.match(mic, /Promise<string \| null>/);
    assert.doesNotMatch(mic, /\[stopSignal, recording, stopAndSend\]/);

    assert.match(quiz, /micRecording/);
    assert.match(quiz, /micRef\.current\?\.stop/);
    assert.match(quiz, /!answer\.trim\(\) && !micRecording/);

    assert.match(review, /notesRef\.current\[id\] === "correct"/);
    assert.match(review, /micStops\[id\]/);
    assert.match(review, /micRefs\.current\[id\]\?\.stop/);
    assert.doesNotMatch(review, /if \(notesRef\.current\[id\]\)/);

    assert.match(home, /resetBookState\(\)/);
    assert.match(home, /cached\?\.summary && reuseCachedText/);
    assert.match(home, /Promise\.allSettled/);
    assert.doesNotMatch(home, /—/);
    assert.doesNotMatch(quiz, /—/);
    assert.doesNotMatch(review, /—/);
    assert.doesNotMatch(mic, /—/);
  });
});
