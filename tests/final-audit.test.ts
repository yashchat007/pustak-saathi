import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { GET as bookCacheGet, POST as bookCachePost } from "../app/api/book-cache/route";
import { POST as docPost } from "../app/api/doc/route";
import { POST as gradePost } from "../app/api/grade/route";
import { POST as summarizePost } from "../app/api/summarize/route";
import { POST as transcribePost } from "../app/api/transcribe/route";
import { resetDbForTests } from "../lib/db";
import { MAX_JSON_BODY_BYTES } from "../lib/http";
import { resetInflightForTests } from "../lib/inflight";
import { resetMemoryAudioForTests } from "../lib/audio-store";
import { resetMemoryCacheForTests } from "../lib/memory-cache";
import { resetQaMemoryForTests, askBook } from "../lib/qa";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { summarizeBookText } from "../lib/summarize";
import { MAX_BOOK_CHARS } from "../lib/text-utils";
import { MAX_GRADE_FIELD_CHARS, validateGradeRequest } from "../lib/validate";
import { pdfFitsSizeLimit } from "../lib/pdf-limits";
import { testVisitorCookie } from "./http";

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.99",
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
  resetRateLimitMemoryForTests();
  resetQaMemoryForTests();
  resetInflightForTests();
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

describe("final audit route guards", () => {
  it("rejects an invalid grade body before spending quota", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Sarvam should not run");
    }) as typeof fetch;

    const invalid = await gradePost(
      sameOrigin("http://127.0.0.1/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "Who?" }),
      }),
    );
    assert.equal(invalid.status, 400);
    assert.equal(fetchCalls, 0);

    for (let i = 0; i < 61; i += 1) {
      const ok = await gradePost(
        sameOrigin("http://127.0.0.1/api/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: "Who?", expected: "Ram", answer: "Ram" }),
        }),
      );
      assert.equal(ok.status, 200);
    }
  });

  it("grades an exact match without a Sarvam call or paid quota", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Sarvam should not run");
    }) as typeof fetch;

    const response = await gradePost(
      sameOrigin("http://127.0.0.1/api/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "नायक कौन है?", expected: "राम", answer: "राम" }),
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { verdict: string };
    assert.equal(body.verdict, "correct");
    assert.equal(fetchCalls, 0);
  });

  it("rejects oversized grade fields", () => {
    const tooLong = "a".repeat(MAX_GRADE_FIELD_CHARS + 1);
    assert.equal(
      validateGradeRequest({ question: tooLong, expected: "Ram", answer: "Ram" }).ok,
      false,
    );
  });

  it("keeps book-cache reads on the same app and caps extracted text", async () => {
    const blocked = await bookCacheGet(new Request("http://127.0.0.1/api/book-cache?hash=abcdef123456"));
    assert.equal(blocked.status, 403);

    const tooLong = await bookCachePost(
      sameOrigin("http://127.0.0.1/api/book-cache", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hash: "abcdef123456",
          extractedText: "क".repeat(MAX_BOOK_CHARS + 1),
        }),
      }),
    );
    assert.equal(tooLong.status, 400);
  });

  it("rejects oversized JSON bodies", async () => {
    const response = await summarizePost(
      sameOrigin("http://127.0.0.1/api/summarize", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "content-length": String(MAX_JSON_BODY_BYTES + 1),
        },
        body: JSON.stringify({
          text: "source",
          fileHash: "abcdef123456",
          mode: "chunk",
          final: true,
        }),
      }),
    );
    assert.equal(response.status, 413);
  });

  it("rejects an oversized recording before calling Sarvam", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Sarvam should not run");
    }) as typeof fetch;

    const form = new FormData();
    form.append("file", new File([new Uint8Array(4 * 1024 * 1024 + 1)], "answer.webm", { type: "audio/webm" }));
    const response = await transcribePost(
      sameOrigin("http://127.0.0.1/api/transcribe", { method: "POST", body: form }),
    );
    assert.equal(response.status, 400);
    assert.equal(fetchCalls, 0);
  });

  it("rejects an oversized scanned PDF before calling Sarvam", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Sarvam should not run");
    }) as typeof fetch;

    const form = new FormData();
    form.append("file", new File([new Uint8Array(4 * 1024 * 1024 + 1)], "scan.pdf", { type: "application/pdf" }));
    form.append("pageCount", "2");
    const response = await docPost(sameOrigin("http://127.0.0.1/api/doc", { method: "POST", body: form }));
    assert.equal(response.status, 400);
    assert.equal(fetchCalls, 0);
  });
});

describe("final audit cost controls", () => {
  it("shares one summarize call when two identical requests overlap", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "एक छोटा सारांश।" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const request = {
      text: "गाँव में एक पुस्तकालय खुला।",
      fileHash: "abcdef123456",
      mode: "chunk" as const,
      final: true,
    };
    const [first, second] = await Promise.all([summarizeBookText(request), summarizeBookText(request)]);
    assert.equal(first.summary, "एक छोटा सारांश।");
    assert.equal(second.summary, first.summary);
    assert.equal(fetchCalls, 1);
  });

  it("caches a repeated short Ask the Book answer", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "हामिद ने चिमटा खरीदा।",
                  quote: "हामिद ने मेले से लोहे का चिमटा खरीदा।",
                  found: true,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const request = {
      fileHash: "abcdef123456",
      question: "हामिद ने क्या खरीदा?",
      text: "हामिद ने मेले से लोहे का चिमटा खरीदा।",
      language: "hi",
    };
    const first = await askBook(request);
    const second = await askBook(request);
    assert.equal(first.answer, "हामिद ने चिमटा खरीदा।");
    assert.equal(second.answer, first.answer);
    assert.equal(fetchCalls, 1);
  });
});

describe("final audit client guards", () => {
  it("rejects empty and huge PDFs and labels review inputs", async () => {
    assert.equal(pdfFitsSizeLimit({ size: 0 }), false);
    assert.equal(pdfFitsSizeLimit({ size: 25 * 1024 * 1024 + 1 }), false);
    assert.equal(pdfFitsSizeLimit({ size: 1024 }), true);

    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const review = await readFile(new URL("../components/ReviewMissed.tsx", import.meta.url), "utf8");
    const mic = await readFile(new URL("../components/MicButton.tsx", import.meta.url), "utf8");
    const player = await readFile(new URL("../components/AudioPlayer.tsx", import.meta.url), "utf8");
    const pkg = await readFile(new URL("../package.json", import.meta.url), "utf8");
    assert.match(home, /pdfFitsSizeLimit/);
    assert.match(home, /copy\.emptyPdf/);
    assert.match(review, /review-answer-/);
    assert.match(mic, /aria-label=/);
    assert.match(player, /aria-label=/);
    assert.doesNotMatch(pkg, /"sarvamai"/);
    assert.doesNotMatch(pkg, /"jszip"/);
  });
});
