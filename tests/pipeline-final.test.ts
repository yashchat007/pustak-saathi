import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { GET as bookCacheGet, POST as bookCachePost } from "../app/api/book-cache/route";
import { POST as docPost } from "../app/api/doc/route";
import { GET as docStatusGet } from "../app/api/doc/status/route";
import { POST as gradePost } from "../app/api/grade/route";
import { POST as summarizePost } from "../app/api/summarize/route";
import { lookupBookCache } from "../lib/book-cache";
import { canReuseExtractedText } from "../lib/text-utils";
import { resetDbForTests } from "../lib/db";
import { runOfflineQuizEval } from "../lib/eval-quiz";
import { resetGradeMemoryForTests } from "../lib/grade";
import {
  OUTPUT_LANGUAGE_IDS,
  OUTPUT_LANGUAGES,
  annaExample,
  parseDocLanguage,
  summaryHasUnexpectedDevanagari,
} from "../lib/languages";
import { resetMemoryCacheForTests, saveMemoryLangSummary } from "../lib/memory-cache";
import { parseQuizJson } from "../lib/quiz";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { summarizeBookText } from "../lib/summarize";
import { uiCopy, verdictCopy } from "../lib/ui-copy";
import { validateDocLanguage, validateGradeRequest } from "../lib/validate";
import { rememberDocJobHash, resetDocJobsForTests } from "../lib/doc-route";
import { sha256PrefixFromBytes } from "../lib/hash";
import { TEST_VISITOR_ID, testVisitorCookie } from "./http";

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.77",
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
  resetRateLimitMemoryForTests();
  resetGradeMemoryForTests();
  delete process.env.DATABASE_URL;
  process.env.SARVAM_API_KEY = "test-key";
});

afterEach(() => {
  resetDbForTests();
  resetGradeMemoryForTests();
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) {
    delete process.env.SARVAM_API_KEY;
  } else {
    process.env.SARVAM_API_KEY = originalKey;
  }
});

describe("quiz UI pipeline", () => {
  it("keeps one quiz, clears it on language change, and places it after the summary", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const quiz = await readFile(new URL("../components/QuizCard.tsx", import.meta.url), "utf8");
    assert.equal((home.match(/<QuizCard/g) ?? []).length, 1);
    assert.match(home, /function clearQuiz/);
    assert.match(home, /function replaceQuiz/);
    assert.match(home, /quizLanguage === outputLanguageId/);
    assert.match(home, /async function onOutputLanguage[\s\S]*clearQuiz\(\)/);
    const listenStart = home.indexOf("async function onListen");
    const listenEnd = home.indexOf("async function onRetryAudio");
    const listenBody = home.slice(listenStart, listenEnd);
    assert.match(listenBody, /\/api\/tts/);
    assert.doesNotMatch(listenBody, /\/api\/quiz/);
    assert.doesNotMatch(home, /\/api\/prepare-ask/);
    assert.match(home, /clientFetch/);
    assert.match(home, /language=\$\{encodeURIComponent\(bookLanguage\)\}/);
    assert.doesNotMatch(home, /pdfChosen/);
    const summaryAt = home.indexOf("{copy.summaryHeading}");
    const audioAt = home.indexOf("<AudioPlayer");
    const quizAt = home.indexOf("<QuizCard");
    assert.ok(summaryAt > 0 && audioAt > summaryAt && quizAt > audioAt);
    assert.match(quiz, /useId/);
    assert.doesNotMatch(quiz, /id="quiz-answer"/);
    assert.match(quiz, /htmlFor=\{answerId\}/);
  });

  it("localizes quiz, ask, and review labels for all 10 languages", async () => {
    const quiz = await readFile(new URL("../components/QuizCard.tsx", import.meta.url), "utf8");
    const ask = await readFile(new URL("../components/AskPanel.tsx", import.meta.url), "utf8");
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    assert.match(quiz, /copy\.yourAnswer/);
    assert.match(ask, /copy\.askTheBook/);
    assert.doesNotMatch(quiz, /आपका उत्तर/);
    assert.doesNotMatch(ask, /किताब से पूछें/);
    assert.doesNotMatch(home, /उत्तर की भाषा/);
    for (const id of OUTPUT_LANGUAGE_IDS) {
      const copy = uiCopy(id);
      assert.ok(copy.yourAnswer.length > 0);
      assert.ok(copy.askTheBook.length > 0);
      assert.doesNotMatch(verdictCopy(id, "correct"), /Correct/);
      assert.doesNotMatch(verdictCopy(id, "wrong"), /Wrong/);
      if (id !== "hi") {
        assert.notEqual(copy.yourAnswer, uiCopy("hi").yourAnswer);
        assert.notEqual(copy.askTheBook, uiCopy("hi").askTheBook);
      }
    }
    assert.equal(uiCopy("ta").yourAnswer, "உங்கள் பதில்");
    assert.equal(uiCopy("bn").askTheBook, "বইকে জিজ্ঞাসা করুন");
  });
});

describe("summary script and cache", () => {
  it("asks non-Hindi summaries to transliterate annas and avoid Devanagari", async () => {
    let system = "";
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: string }> };
      system = payload.messages?.[0]?.content ?? "";
      return new Response(JSON.stringify({ choices: [{ message: { content: "ஹாமித் இரண்டு அணா வைத்திருந்தான்." } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const result = await summarizeBookText({
      text: "हामिद के पास दो आने थे।",
      fileHash: "abcdef123456",
      mode: "chunk",
      final: true,
      language: "ta",
    });
    assert.equal(result.cached, false);
    assert.match(system, /அணா/);
    assert.match(system, /Devanagari/);
    assert.equal(annaExample("bn"), "দুই আনা");
    assert.equal(summaryHasUnexpectedDevanagari("ஹாமித் दो आने", "ta"), true);
    assert.equal(summaryHasUnexpectedDevanagari("हामिद के पास दो आने थे।", "hi"), false);
  });

  it("regenerates once when a Tamil summary contains Devanagari", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      const content = calls === 1 ? "ஹாமித் के पास दो आने थे।" : "ஹாமித் இரண்டு அணா வைத்திருந்தான்.";
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const result = await summarizeBookText({
      text: "हामिद के पास दो आने थे।",
      fileHash: "bbbbbb123456",
      mode: "chunk",
      final: false,
      language: "ta",
    });
    assert.equal(calls, 2);
    assert.equal(result.summary, "ஹாமித் இரண்டு அணா வைத்திருந்தான்.");
  });

  it("does not regenerate an existing cached Tamil summary", async () => {
    saveMemoryLangSummary("abcdef123456", "ta", "பழைய தமிழ் சுருக்கம் दो आने");
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("Sarvam should not run for a cached summary");
    }) as typeof fetch;

    const response = await summarizePost(
      sameOrigin("http://127.0.0.1/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "source",
          fileHash: "abcdef123456",
          final: true,
          language: "ta",
        }),
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { summary: string; cached: boolean };
    assert.equal(body.cached, true);
    assert.equal(calls, 0);
  });
});

describe("language-aware routes", () => {
  it("accepts all 10 Document AI languages and English", () => {
    assert.equal(validateDocLanguage("ta-IN").ok, true);
    assert.equal(validateDocLanguage("od").ok, true);
    assert.equal(parseDocLanguage("bn"), "bn-IN");
    assert.equal(OUTPUT_LANGUAGES.od.docCode, "od-IN");
    assert.equal(OUTPUT_LANGUAGES.od.dictateCode, "or-IN");
    assert.equal(validateDocLanguage("fr-FR").ok, false);
    assert.equal(canReuseExtractedText("ta-IN", "ta-IN"), true);
    assert.equal(canReuseExtractedText("ta-IN", "hi-IN"), false);
  });

  it("stores Tamil scanned text with ta-IN instead of treating it as Hindi", async () => {
    const bytes = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
    const hash = await sha256PrefixFromBytes(bytes);
    const form = new FormData();
    form.append("file", new File([bytes], "scan.pdf", { type: "application/pdf" }));
    form.append("hash", hash);
    form.append("extractedText", "[Page 1]\nதமிழ் உரை");
    form.append("language", "ta-IN");
    const save = await bookCachePost(
      sameOrigin("http://127.0.0.1/api/book-cache", {
        method: "POST",
        body: form,
      }),
    );
    assert.equal(save.status, 200);
    const stored = await lookupBookCache(hash);
    assert.equal(stored.extractedLanguage, "ta-IN");
    assert.equal(canReuseExtractedText(stored.extractedLanguage, "hi-IN"), false);

    const overwriteForm = new FormData();
    overwriteForm.append("file", new File([bytes], "scan.pdf", { type: "application/pdf" }));
    overwriteForm.append("hash", hash);
    overwriteForm.append("extractedText", "[Page 1]\nदूसरा पाठ");
    overwriteForm.append("language", "hi-IN");
    const overwrite = await bookCachePost(
      sameOrigin("http://127.0.0.1/api/book-cache", {
        method: "POST",
        body: overwriteForm,
      }),
    );
    assert.equal(overwrite.status, 200);
    const unchanged = await lookupBookCache(hash);
    assert.equal(unchanged.extractedText, "[Page 1]\nதமிழ் உரை");
    assert.equal(unchanged.extractedLanguage, "ta-IN");

    const rejectedForm = new FormData();
    rejectedForm.append("file", new File([bytes], "scan.pdf", { type: "application/pdf" }));
    rejectedForm.append("hash", hash);
    rejectedForm.append("extractedText", "[Page 1]\ntext");
    rejectedForm.append("language", "fr-FR");
    const rejected = await bookCachePost(
      sameOrigin("http://127.0.0.1/api/book-cache", {
        method: "POST",
        body: rejectedForm,
      }),
    );
    assert.equal(rejected.status, 400);
  });

  it("keeps the scan language when Document AI status is polled from another instance", async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith("/status")) {
        return new Response(JSON.stringify({ status: "completed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          documents: [{ pages: [{ page_num: 1, blocks: [{ text: "தமிழ் ஸ்கேன்", reading_order: 1 }] }] }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    resetDocJobsForTests();
    await rememberDocJobHash("job_tamil_99", "bbbbbb123456", "ta-IN", TEST_VISITOR_ID);
    const response = await docStatusGet(
      sameOrigin("http://127.0.0.1/api/doc/status?job_id=job_tamil_99&hash=bbbbbb123456&language=ta-IN"),
    );
    assert.equal(response.status, 200);
    const cached = await bookCacheGet(sameOrigin("http://127.0.0.1/api/book-cache?hash=bbbbbb123456"));
    const body = (await cached.json()) as { extractedLanguage: string | null; extractedText: string | null };
    assert.equal(body.extractedLanguage, "ta-IN");
    assert.equal(body.extractedText, "[Page 1]\nதமிழ் ஸ்கேன்");
  });

  it("sends Tamil scanned PDFs to Document AI as ta-IN", async () => {
    globalThis.fetch = (async (_input, init) => {
      const form = init?.body;
      assert.ok(form instanceof FormData);
      assert.equal(form.get("language"), "ta-IN");
      return new Response(JSON.stringify({ job_id: "job_tamil_01", status: "pending" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const form = new FormData();
    form.append("file", new File([new Uint8Array(32)], "scan.pdf", { type: "application/pdf" }));
    form.append("language", "ta-IN");
    form.append("pageCount", "2");
    const response = await docPost(sameOrigin("http://127.0.0.1/api/doc", { method: "POST", body: form }));
    assert.equal(response.status, 200);
  });

  it("accepts a grade language and rejects mixed-script Tamil quiz items", async () => {
    const parsed = validateGradeRequest({
      question: "ஹாமித் யார்?",
      expected: "சிறுவன்",
      answer: "சிறுவன்",
      language: "ta",
    });
    assert.equal(parsed.ok, true);
    const mixed = Array.from({ length: 5 }, () => ({
      question: "ஹாமித் कौन?",
      expected_answer: "சிறுவன்",
    }));
    assert.equal(parseQuizJson(JSON.stringify({ questions: mixed }), "ta"), null);

    const response = await gradePost(
      sameOrigin("http://127.0.0.1/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: "ஹாமித் யார்?",
          expected: "சிறுவன்",
          answer: "சிறுவன்",
          language: "ta",
        }),
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(((await response.json()) as { verdict: string }).verdict, "correct");
  });
});

describe("HTML cache headers and offline eval", () => {
  it("makes HTML uncacheable while leaving hashed static assets cacheable", async () => {
    const config = await readFile(new URL("../next.config.ts", import.meta.url), "utf8");
    assert.match(config, /no-store/);
    assert.match(config, /_next\/static/);
    assert.match(config, /immutable/);
  });

  it("runs the 30 offline quiz eval cases without Sarvam", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("Eval must stay offline");
    }) as typeof fetch;
    const result = await runOfflineQuizEval();
    assert.equal(result.total, 30);
    assert.equal(result.passed, 30);
    assert.equal(calls, 0);
  });
});
