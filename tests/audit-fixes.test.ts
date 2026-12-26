import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { POST as bookCachePost, GET as bookCacheGet } from "../app/api/book-cache/route";
import { POST as docPost } from "../app/api/doc/route";
import { GET as docStatusGet } from "../app/api/doc/status/route";
import { POST as missedPost } from "../app/api/missed/route";
import { POST as quizPost } from "../app/api/quiz/route";
import { POST as summarizePost } from "../app/api/summarize/route";
import { POST as ttsPost } from "../app/api/tts/route";
import { nextAudioPart } from "../lib/audio-parts";
import { rememberExtractedText } from "../lib/book-cache";
import { saveMemoryQuiz, saveMemorySummary } from "../lib/memory-cache";
import { resetDbForTests } from "../lib/db";
import { checkDocumentParse } from "../lib/doc-parse";
import { resetDocJobsForTests } from "../lib/doc-route";
import { sha256PrefixFromBytes } from "../lib/hash";
import { micStartErrorMessage } from "../lib/mic-errors";
import { resetMemoryAudioForTests } from "../lib/audio-store";
import { resetMemoryCacheForTests } from "../lib/memory-cache";
import { resetProgressMemoryForTests } from "../lib/progress";
import { consumePaidRouteQuota, resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { rememberDocJobHash } from "../lib/doc-route";
import { TEST_VISITOR_ID, testVisitorCookie } from "./http";

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.88",
      cookie: testVisitorCookie(),
      ...(init?.headers ?? {}),
    },
  });
}

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetMemoryAudioForTests();
  resetProgressMemoryForTests();
  resetRateLimitMemoryForTests();
  resetDocJobsForTests();
  delete process.env.DATABASE_URL;
  process.env.SARVAM_API_KEY = "test-key";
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

describe("audio part advance", () => {
  it("moves to the next part and stops at the last part", () => {
    assert.equal(nextAudioPart(0, 3), 1);
    assert.equal(nextAudioPart(2, 3), null);
  });
});

describe("mic start errors", () => {
  it("shows the permission message only for NotAllowedError", () => {
    const denied = new Error("denied");
    denied.name = "NotAllowedError";
    assert.equal(micStartErrorMessage(denied), "माइक की अनुमति नहीं मिली।");
    assert.equal(micStartErrorMessage(new Error("device missing")), "माइक चालू नहीं हो सका।");
    assert.match(micStartErrorMessage(denied, "ta"), /ஒலிவாங்கி/);
  });
});

describe("missed route", () => {
  it("allows an empty user_answer", async () => {
    const response = await missedPost(
      sameOrigin("http://127.0.0.1/api/missed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: "empty-answer-user",
          book: "sample",
          question: "हामिद कौन है?",
          expected_answer: "एक लड़का",
          user_answer: "",
        }),
      }),
    );
    assert.equal(response.status, 200);
    const data = (await response.json()) as { item: { user_answer: string } };
    assert.equal(data.item.user_answer, "");
  });
});

describe("document AI status", () => {
  it("treats completed and failed statuses as case-insensitive", async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith("/status")) {
        return new Response(JSON.stringify({ status: "COMPLETED" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          documents: [{ pages: [{ page_num: 1, blocks: [{ text: "स्कैन पाठ", reading_order: 1 }] }] }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const done = await checkDocumentParse("job_case_ok");
    assert.equal(done.status, "completed");
    assert.equal(done.text, "[Page 1]\nस्कैन पाठ");

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ status: "FAILED", error: "nope" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
    const failed = await checkDocumentParse("job_case_fail");
    assert.equal(failed.status, "failed");
    assert.equal(failed.error, "nope");
  });
});

describe("extracted text cache", () => {
  it("returns saved Document AI text without starting a new job", async () => {
    const bytes = new Uint8Array(32);
    const hash = await sha256PrefixFromBytes(bytes);
    await rememberExtractedText(hash, "[Page 1] सहेजा गया स्कैन पाठ");

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Document AI should not run");
    }) as typeof fetch;

    const form = new FormData();
    form.append("file", new File([bytes], "scan.pdf", { type: "application/pdf" }));
    form.append("pageCount", "2");
    const response = await docPost(sameOrigin("http://127.0.0.1/api/doc", { method: "POST", body: form }));
    assert.equal(response.status, 200);
    const body = (await response.json()) as { text?: string; cached?: boolean; job_id?: string };
    assert.equal(body.cached, true);
    assert.equal(body.text, "[Page 1]\nसहेजा गया स्कैन पाठ");
    assert.equal(body.job_id, undefined);
    assert.equal(fetchCalls, 0);
  });

  it("stores extracted text on the book cache", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const hash = await sha256PrefixFromBytes(bytes);
    const form = new FormData();
    form.append("file", new File([bytes], "book.pdf", { type: "application/pdf" }));
    form.append("hash", hash);
    form.append("extractedText", "Chapter 1\nपाठ");
    const save = await bookCachePost(
      sameOrigin("http://127.0.0.1/api/book-cache", {
        method: "POST",
        body: form,
      }),
    );
    assert.equal(save.status, 200);
    const load = await bookCacheGet(sameOrigin(`http://127.0.0.1/api/book-cache?hash=${hash}`));
    const body = (await load.json()) as { extractedText: string | null };
    assert.equal(body.extractedText, "Chapter 1\nपाठ");
  });
});

describe("cache hits skip rate limits", () => {
  it("does not count cached summarize, quiz, tts, or translate requests", async () => {
    saveMemorySummary("abcdef123456", "सहेजी सारांश");
    saveMemoryQuiz("abcdef123456", [
      { question: "पुस्तक का मुख्य विषय क्या है?", expected_answer: "एक गाँव का पुस्तकालय" },
      { question: "नायक कौन है?", expected_answer: "राम" },
      { question: "कहानी कहाँ घटती है?", expected_answer: "गाँव में" },
      { question: "अंत में क्या होता है?", expected_answer: "पुस्तकालय खुलता है" },
      { question: "लेखक क्या सिखाना चाहता है?", expected_answer: "पढ़ने की आदत" },
    ]);

    const summarize = await summarizePost(
      sameOrigin("http://127.0.0.1/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "source",
          fileHash: "abcdef123456",
          mode: "chunk",
          final: true,
        }),
      }),
    );
    assert.equal(summarize.status, 200);
    const summarized = (await summarize.json()) as { cached: boolean };
    assert.equal(summarized.cached, true);

    const quiz = await quizPost(
      sameOrigin("http://127.0.0.1/api/quiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileHash: "abcdef123456", summary: "सहेजी सारांश" }),
      }),
    );
    assert.equal(quiz.status, 200);

    for (let i = 0; i < 12; i += 1) {
      const allowed = await consumePaidRouteQuota(
        sameOrigin("http://127.0.0.1/api/tts", { method: "POST" }),
        "tts",
      );
      assert.equal(allowed.ok, true);
    }
    const blocked = await consumePaidRouteQuota(
      sameOrigin("http://127.0.0.1/api/tts", { method: "POST" }),
      "tts",
    );
    assert.equal(blocked.ok, false);

    const { saveMemoryAudio } = await import("../lib/audio-store");
    saveMemoryAudio("abcdef123456", [Buffer.from("a"), Buffer.from("b")]);
    const tts = await ttsPost(
      sameOrigin("http://127.0.0.1/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "सहेजी सारांश", fileHash: "abcdef123456" }),
      }),
    );
    assert.equal(tts.status, 200);
    const ttsBody = (await tts.json()) as { cached: boolean };
    assert.equal(ttsBody.cached, true);
  });
});

describe("doc status route", () => {
  it("accepts a completed job and stores the extracted text", async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith("/status")) {
        return new Response(JSON.stringify({ status: "Completed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          documents: [{ pages: [{ page_num: 1, blocks: [{ text: "नया स्कैन", reading_order: 1 }] }] }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    await rememberDocJobHash("job_abc12345", "abcdef123456", "hi-IN", TEST_VISITOR_ID);
    const response = await docStatusGet(
      sameOrigin("http://127.0.0.1/api/doc/status?job_id=job_abc12345&hash=abcdef123456"),
    );
    assert.equal(response.status, 200);
    const cached = await bookCacheGet(sameOrigin("http://127.0.0.1/api/book-cache?hash=abcdef123456"));
    const body = (await cached.json()) as { extractedText: string | null };
    assert.equal(body.extractedText, "[Page 1]\nनया स्कैन");
  });
});
