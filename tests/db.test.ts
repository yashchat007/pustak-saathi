import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { lookupBookCache } from "../lib/book-cache";
import { getCachedBook, saveQuiz, saveSummary } from "../lib/cache";
import {
  query,
  readDatabaseUrl,
  resetDbForTests,
  setDbClientForTests,
  setSchemaRetryMsForTests,
} from "../lib/db";
import { resetMemoryAudioForTests } from "../lib/audio-store";
import { resetMemoryCacheForTests } from "../lib/memory-cache";
import { loadMissedQuestions, resetProgressMemoryForTests, saveMissedQuestion } from "../lib/progress";
import { makeQuizQuestions } from "../lib/quiz";
import { summarizeBookText } from "../lib/summarize";
import { makeSummaryAudio } from "../lib/tts";

type QueryCall = { text: string; params: unknown[] };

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

function createMockPg(options?: { failFirstSchema?: boolean; failAllSchema?: boolean }) {
  const calls: QueryCall[] = [];
  const books = new Map<string, BookRow>();
  const audio = new Map<string, Buffer>();
  let schemaCalls = 0;

  const client = {
    async query(text: string, params: unknown[] = []) {
      calls.push({ text, params });
      const sql = text.replace(/\s+/g, " ").trim();

      if (
        sql.startsWith("CREATE TABLE") ||
        sql.startsWith("ALTER TABLE") ||
        sql.startsWith("DELETE FROM missed_questions") ||
        sql.startsWith("CREATE UNIQUE INDEX")
      ) {
        schemaCalls += 1;
        if (options?.failAllSchema) {
          throw new Error("schema unavailable");
        }
        if (options?.failFirstSchema && schemaCalls === 1) {
          throw new Error("cannot insert multiple commands into a prepared statement");
        }
        return { rows: [] };
      }

      if (sql.includes("FROM books_cache WHERE file_hash")) {
        const hash = String(params[0] ?? "");
        const row = books.get(hash);
        return { rows: row ? [row] : [] };
      }

      if (sql.startsWith("INSERT INTO books_cache") && sql.includes("summary_hi")) {
        const hash = String(params[0] ?? "");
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
        current.title = current.title ?? (typeof params[1] === "string" ? params[1] : current.title);
        if (typeof params[2] === "string" && !current.summary_hi) {
          current.summary_hi = params[2];
        }
        books.set(hash, current);
        return { rows: [{ file_hash: hash }] };
      }

      if (sql.startsWith("INSERT INTO books_cache") && sql.includes("quiz_json")) {
        const hash = String(params[0] ?? "");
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
        if (!current.quiz_json) {
          current.quiz_json = typeof params[1] === "string" ? JSON.parse(params[1]) : params[1];
        }
        books.set(hash, current);
        return { rows: [] };
      }

      if (sql.startsWith("INSERT INTO books_cache") && sql.includes("summary_en")) {
        const hash = String(params[0] ?? "");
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
        if (typeof params[1] === "string" && !current.summary_en) {
          current.summary_en = params[1];
        }
        books.set(hash, current);
        return { rows: [] };
      }

      if (sql.startsWith("INSERT INTO books_cache") && sql.includes("extracted_text")) {
        const hash = String(params[0] ?? "");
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
        if (sql.includes("extracted_language") && typeof params[1] === "string") {
          current.extracted_text = params[1];
          current.extracted_language = typeof params[2] === "string" ? params[2] : current.extracted_language;
        } else if (typeof params[1] === "string" && !current.extracted_text) {
          current.extracted_text = params[1];
        }
        books.set(hash, current);
        return { rows: [] };
      }

      if (sql.startsWith("INSERT INTO audio_parts")) {
        audio.set(`${params[0]}:${params[1]}`, params[2] as Buffer);
        return { rows: [] };
      }

      if (sql.startsWith("UPDATE books_cache") && sql.includes("summary_hi=NULL")) {
        const hash = String(params[0] ?? "");
        const current = books.get(hash);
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
        const hash = String(params[0] ?? "");
        const current = books.get(hash);
        if (current && current.audio_parts === 0) {
          current.audio_parts = Number(params[1] ?? 0);
        }
        return { rows: current ? [{ file_hash: hash }] : [] };
      }

      if (sql.includes("FROM audio_parts")) {
        const mp3 = audio.get(`${params[0]}:${params[1]}`);
        return { rows: mp3 ? [{ mp3 }] : [] };
      }

      if (sql.startsWith("INSERT INTO missed_questions")) {
        return {
          rows: [
            {
              id: 1,
              user_id: params[0],
              book: params[1],
              question: params[2],
              expected_answer: params[3],
              user_answer: params[4],
              fixed: false,
            },
          ],
        };
      }

      if (sql.includes("FROM missed_questions")) {
        return {
          rows: [
            {
              id: 1,
              user_id: params[0],
              book: "Pride and Prejudice",
              question: "एक सर्वमान्य सत्य क्या माना जाता है?",
              expected_answer: "एक अमीर कुंवारे को पत्नी चाहिए",
              user_answer: "कोई शादी होगी?",
              fixed: false,
            },
            {
              id: 2,
              user_id: params[0],
              book: "Pride and Prejudice",
              question: "एक सर्वमान्य सत्य क्या माना जाता है?",
              expected_answer: "एक अमीर कुंवारे को पत्नी चाहिए",
              user_answer: "शादी",
              fixed: false,
            },
          ],
        };
      }

      return { rows: [] };
    },
  };

  return { client, calls, books };
}

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetMemoryAudioForTests();
  resetProgressMemoryForTests();
  delete process.env.DATABASE_URL;
  delete process.env.POSTGRES_URL;
  delete process.env.POSTGRES_PRISMA_URL;
  delete process.env.DATABASE_URL_UNPOOLED;
});

afterEach(() => {
  resetDbForTests();
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) {
    delete process.env.SARVAM_API_KEY;
  } else {
    process.env.SARVAM_API_KEY = originalKey;
  }
});

describe("readDatabaseUrl", () => {
  it("prefers the Grok Build DATABASE_URL value", () => {
    process.env.POSTGRES_URL = "postgres://other";
    process.env.DATABASE_URL = "postgres://grok-build";
    assert.equal(readDatabaseUrl(), "postgres://grok-build");
  });
});

describe("schema setup", () => {
  it("runs schema statements one by one and stays available if one statement fails", async () => {
    const mock = createMockPg({ failFirstSchema: true });
    setDbClientForTests(mock.client);

    const rows = await query("SELECT 1");
    assert.ok(rows);
    const schemaCalls = mock.calls.filter((call) =>
      /^(CREATE TABLE|ALTER TABLE|DELETE FROM missed_questions|CREATE UNIQUE INDEX)/.test(
        call.text.replace(/\s+/g, " ").trim(),
      ),
    );
    assert.ok(schemaCalls.length > 1);
    assert.equal(
      schemaCalls.every((call) => !call.text.includes("CREATE TABLE IF NOT EXISTS audio_parts")),
      false,
    );
  });

  it("retries schema setup after every statement fails", async () => {
    const failing = createMockPg({ failAllSchema: true });
    setDbClientForTests(failing.client);
    setSchemaRetryMsForTests(0);

    const first = await query("SELECT 1");
    assert.equal(first, null);

    const recovered = createMockPg();
    setDbClientForTests(recovered.client);
    const second = await query("SELECT 1");
    assert.ok(second);
  });
});

describe("database cache by file hash", () => {
  it("returns a saved summary without calling Sarvam", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    await saveSummary({
      fileHash: "abcdef123456",
      title: "ईदगाह",
      summary: "हामिद मेले गया।",
    });

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Sarvam should not be called");
    }) as typeof fetch;

    const result = await summarizeBookText({
      text: "source",
      mode: "chunk",
      final: true,
      fileHash: "abcdef123456",
      title: "ईदगाह",
    });
    assert.equal(result.cached, true);
    assert.equal(result.summary, "हामिद मेले गया।");
    assert.equal(fetchCalls, 0);
  });

  it("writes a new summary to the database cache", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    process.env.SARVAM_API_KEY = "test-key";
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "नई सारांश पंक्ति" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    const { rememberExtractedText } = await import("../lib/book-cache");
    await rememberExtractedText("bbbbbb123456", "source text");
    const result = await summarizeBookText({
      text: "source text",
      mode: "chunk",
      final: true,
      fileHash: "bbbbbb123456",
      title: "sample",
    });
    assert.equal(result.cached, false);
    const cached = await getCachedBook("bbbbbb123456");
    assert.equal(cached?.summary_hi, "नई सारांश पंक्ति");
  });

  it("writes a new quiz to the database cache", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    process.env.SARVAM_API_KEY = "test-key";
    const questions = [
      { question: "पुस्तक का मुख्य विषय क्या है?", expected_answer: "एक गाँव का पुस्तकालय" },
      { question: "नायक कौन है?", expected_answer: "राम" },
      { question: "कहानी कहाँ घटती है?", expected_answer: "गाँव में" },
      { question: "अंत में क्या होता है?", expected_answer: "पुस्तकालय खुलता है" },
      { question: "लेखक क्या सिखाना चाहता है?", expected_answer: "पढ़ने की आदत" },
    ];
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions }) } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    await saveSummary({ fileHash: "ffffff123456", summary: "सारांश" });
    const result = await makeQuizQuestions({
      fileHash: "ffffff123456",
      summary: "सारांश",
    });
    assert.equal(result.cached, false);
    const cached = await getCachedBook("ffffff123456");
    assert.deepEqual(cached?.quiz_json, { questions });
  });

  it("returns a saved quiz without calling Sarvam", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    const questions = [
      { question: "पुस्तक का मुख्य विषय क्या है?", expected_answer: "एक गाँव का पुस्तकालय" },
      { question: "नायक कौन है?", expected_answer: "राम" },
      { question: "कहानी कहाँ घटती है?", expected_answer: "गाँव में" },
      { question: "अंत में क्या होता है?", expected_answer: "पुस्तकालय खुलता है" },
      { question: "लेखक क्या सिखाना चाहता है?", expected_answer: "पढ़ने की आदत" },
    ];
    await saveQuiz("cccccc123456", { questions });

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Sarvam should not be called");
    }) as typeof fetch;

    const result = await makeQuizQuestions({
      fileHash: "cccccc123456",
      summary: "सारांश",
    });
    assert.equal(result.cached, true);
    assert.equal(result.questions.length, 5);
    assert.equal(fetchCalls, 0);
  });

  it("returns saved audio without calling Sarvam", async () => {
    const mock = createMockPg();
    mock.books.set("dddddd123456", {
      file_hash: "dddddd123456",
      title: "sample",
      summary_hi: "सारांश",
      summary_en: null,
      quiz_json: null,
      audio_parts: 2,
      extracted_text: null,
      extracted_language: null,
    });
    setDbClientForTests(mock.client);

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Sarvam should not be called");
    }) as typeof fetch;

    const result = await makeSummaryAudio({
      fileHash: "dddddd123456",
      text: "सारांश",
    });
    assert.equal(result.cached, true);
    assert.equal(result.parts, 2);
    assert.equal(fetchCalls, 0);
  });

  it("lets book-cache read the database by file hash", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    await saveSummary({
      fileHash: "eeeeee123456",
      summary: "सहेजी गई सारांश",
    });
    const cached = await lookupBookCache("eeeeee123456");
    assert.equal(cached.summary, "सहेजी गई सारांश");
  });
});

describe("missed question dedupe", () => {
  it("upserts the same user, book, and question", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    await saveMissedQuestion({
      user_id: "user-1",
      book: "Pride and Prejudice",
      question: "एक सर्वमान्य सत्य क्या माना जाता है?",
      expected_answer: "एक अमीर कुंवारे को पत्नी चाहिए",
      user_answer: "कोई शादी होगी?",
    });
    const insert = mock.calls.find((call) => call.text.includes("INSERT INTO missed_questions"));
    assert.ok(insert?.text.includes("ON CONFLICT (user_id, book, question)"));
  });

  it("dedupes missed questions when loading review items", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    const loaded = await loadMissedQuestions("user-1");
    assert.equal(loaded.items.length, 1);
    assert.equal(loaded.items[0]?.question, "एक सर्वमान्य सत्य क्या माना जाता है?");
  });
});
