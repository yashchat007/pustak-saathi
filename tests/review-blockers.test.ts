import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { POST as quizPost } from "../app/api/quiz/route";
import { POST as translatePost } from "../app/api/translate/route";
import { proxy } from "../proxy";
import { lookupBookCache } from "../lib/book-cache";
import { getCachedBook, saveQuiz, saveSummary } from "../lib/cache";
import { resetDbForTests, setDbClientForTests } from "../lib/db";
import { leftoverEnglishWords, summaryHasLeftoverEnglish } from "../lib/languages";
import {
  getMemoryLangSummary,
  resetMemoryCacheForTests,
  saveMemoryExtractedText,
  saveMemoryLangSummary,
  saveMemoryTitle,
} from "../lib/memory-cache";
import { makeQuizQuestions } from "../lib/quiz";
import { parseQuizValue } from "../lib/quiz-parse";
import { consumePaidRouteQuota, resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { cleanUserFacingText } from "../lib/script-clean";
import { testVisitorCookie } from "./http";

const bengaliQuestions = [
  { question: "হামিদ কে?", expected_answer: "একটি ছেলে" },
  { question: "সে কোথায় গিয়েছিল?", expected_answer: "মেলায়" },
  { question: "সে কী কিনেছিল?", expected_answer: "চিমটা" },
  { question: "কে রেগে গিয়েছিল?", expected_answer: "আমিনা" },
  { question: "গল্প কীভাবে শেষ হয়?", expected_answer: "হামিদ চিমটা নিয়ে ফিরেছিল" },
];

const hindiQuestions = [
  { question: "पुस्तक का मुख्य विषय क्या है?", expected_answer: "एक गाँव का पुस्तकालय" },
  { question: "नायक कौन है?", expected_answer: "राम" },
  { question: "कहानी कहाँ घटती है?", expected_answer: "गाँव में" },
  { question: "अंत में क्या होता है?", expected_answer: "पुस्तकालय खुलता है" },
  { question: "लेखक क्या सिखाना चाहता है?", expected_answer: "पढ़ने की आदत" },
];

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetRateLimitMemoryForTests();
  delete process.env.DATABASE_URL;
  process.env.SARVAM_API_KEY = "test-key";
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) {
    delete process.env.SARVAM_API_KEY;
  } else {
    process.env.SARVAM_API_KEY = originalKey;
  }
});

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      cookie: testVisitorCookie(),
      ...(init?.headers ?? {}),
    },
  });
}

describe("visitor cookie lockout", () => {
  it("rejects an unsigned cookie instead of treating it as a visitor", async () => {
    const unsigned = sameOrigin("http://127.0.0.1/api/tts", {
      method: "POST",
      headers: { cookie: "pustak_vid=11111111-1111-4111-8111-111111111111" },
    });
    const result = await consumePaidRouteQuota(unsigned, "tts");
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 401);
    }
  });

  it("mints exactly once on a first document visit and ignores static assets", async () => {
    const document = await proxy(
      new NextRequest("http://127.0.0.1/", { headers: { "sec-fetch-dest": "document" } }),
    );
    const issued = document.cookies.get("pustak_vid")?.value ?? "";
    assert.ok(issued.includes("."));

    const manifest = await proxy(
      new NextRequest("http://127.0.0.1/samples/manifest.json", {
        headers: { "sec-fetch-dest": "empty" },
      }),
    );
    const sample = await proxy(
      new NextRequest("http://127.0.0.1/samples/eidgah.txt", { headers: { "sec-fetch-dest": "empty" } }),
    );
    const worker = await proxy(
      new NextRequest("http://127.0.0.1/pdf.worker.min.mjs", { headers: { "sec-fetch-dest": "script" } }),
    );
    assert.equal(manifest.cookies.get("pustak_vid"), undefined);
    assert.equal(sample.cookies.get("pustak_vid"), undefined);
    assert.equal(worker.cookies.get("pustak_vid"), undefined);

    const again = await proxy(
      new NextRequest("http://127.0.0.1/", {
        headers: { "sec-fetch-dest": "document", cookie: `pustak_vid=${issued}` },
      }),
    );
    assert.equal(again.cookies.get("pustak_vid"), undefined);
  });

  it("replaces an unsigned cookie on a real document load", async () => {
    const page = await proxy(
      new NextRequest("http://127.0.0.1/", {
        headers: {
          "sec-fetch-dest": "document",
          cookie: "pustak_vid=11111111-1111-4111-8111-111111111111",
        },
      }),
    );
    const issued = page.cookies.get("pustak_vid")?.value ?? "";
    assert.ok(issued.includes("."));
    assert.notEqual(issued, "11111111-1111-4111-8111-111111111111");

    const asset = await proxy(
      new NextRequest("http://127.0.0.1/samples/manifest.json", {
        headers: {
          "sec-fetch-dest": "empty",
          cookie: "pustak_vid=11111111-1111-4111-8111-111111111111",
        },
      }),
    );
    assert.equal(asset.cookies.get("pustak_vid"), undefined);
  });
});

describe("cleaned summaries are saved back", () => {
  it("makes three quiz loads and three English views after one paid call each", async () => {
    const hash = "abcdef123456";
    saveMemoryTitle(hash, "The Tiger");
    saveMemoryExtractedText(hash, "The tiger could not be tamed.");
    saveMemoryLangSummary(hash, "bn", "বাঘটিকে tame করা যায়নি।");

    const cached = await lookupBookCache(hash, "bn");
    assert.ok(cached.summary);
    assert.equal(cached.summary?.includes("tame"), false);
    assert.equal(getMemoryLangSummary(hash, "bn"), cached.summary);

    let quizCalls = 0;
    let translateCalls = 0;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.includes("/translate")) {
        translateCalls += 1;
        return new Response(JSON.stringify({ translated_text: "The tiger could not be tamed." }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      quizCalls += 1;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions: bengaliQuestions }) } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    for (let i = 0; i < 3; i += 1) {
      const quiz = await quizPost(
        sameOrigin("http://127.0.0.1/api/quiz", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileHash: hash,
            summary: cached.summary,
            title: "The Tiger",
            language: "bn",
          }),
        }),
      );
      assert.equal(quiz.status, 200);
      const translated = await translatePost(
        sameOrigin("http://127.0.0.1/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileHash: hash,
            text: cached.summary,
            language: "bn",
          }),
        }),
      );
      assert.equal(translated.status, 200);
    }

    assert.equal(quizCalls, 1);
    assert.equal(translateCalls, 1);
  });
});

describe("invalid stored quizzes", () => {
  it("replaces a bad database quiz so the next load is cached", async () => {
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
    const books = new Map<string, BookRow>();
    setDbClientForTests({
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
          const row = books.get(String(params[0] ?? ""));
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
          if (sql.includes("SET summary_hi = EXCLUDED.summary_hi") && typeof params[1] === "string") {
            current.summary_hi = params[1];
          } else if (typeof params[2] === "string" && !current.summary_hi) {
            current.summary_hi = params[2];
          }
          books.set(hash, current);
          return { rows: [{ file_hash: hash }] };
        }
        if (sql.includes("quiz_json")) {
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
          const incoming = typeof params[1] === "string" ? JSON.parse(params[1]) : params[1];
          if (sql.includes("SET quiz_json = EXCLUDED.quiz_json") || !current.quiz_json) {
            current.quiz_json = incoming;
          }
          books.set(hash, current);
          return { rows: [] };
        }
        return { rows: [] };
      },
    });

    const hash = "ffffff123456";
    await saveSummary({ fileHash: hash, summary: "सारांश" });
    const duplicated = { questions: [...hindiQuestions, ...hindiQuestions] };
    await saveQuiz(hash, duplicated);
    assert.equal(parseQuizValue((await getCachedBook(hash))?.quiz_json), null);

    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions: hindiQuestions }) } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const first = await makeQuizQuestions({ fileHash: hash, summary: "सारांश" });
    assert.equal(first.cached, false);
    assert.equal(calls, 1);
    assert.equal(parseQuizValue((await getCachedBook(hash))?.quiz_json)?.length, 5);

    const second = await makeQuizQuestions({ fileHash: hash, summary: "सारांश" });
    assert.equal(second.cached, true);
    assert.equal(calls, 1);
  });
});

describe("leftover English allowlist", () => {
  it("flags all-caps words, sentence-start words, title stopwords, and I", () => {
    assert.deepEqual(leftoverEnglishWords("বাঘ TAME HELLO।"), ["TAME", "HELLO"]);
    assert.equal(
      summaryHasLeftoverEnglish("However বাঘটি।", "However the tiger ran. Suddenly it stopped."),
      true,
    );
    assert.equal(
      summaryHasLeftoverEnglish("Suddenly বাঘটি।", "However the tiger ran. Suddenly it stopped."),
      true,
    );
    assert.equal(summaryHasLeftoverEnglish("এটি and গল্প।", "", "Pride and Prejudice"), true);
    assert.equal(summaryHasLeftoverEnglish("I বাঘটি।"), true);
  });

  it("keeps The Little Prince and a real character name", () => {
    const source = "Then Hamid went to the fair. The Little Prince lived on a small planet.";
    assert.equal(
      summaryHasLeftoverEnglish("இது The Little Prince கதை. Hamid சந்தைக்குச் சென்றான்.", source, "The Little Prince"),
      false,
    );
  });

  it("transliterates leftover English phonetically instead of letter by letter", () => {
    const cleaned = cleanUserFacingText("বাঘটিকে tame করা যায়নি।", "bn", "The tiger could not be tamed.");
    assert.equal(cleaned.includes("tame"), false);
    assert.equal(cleaned.includes("তঅমএ"), false);
    assert.equal(summaryHasLeftoverEnglish(cleaned, "The tiger could not be tamed."), false);
  });
});
