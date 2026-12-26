import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { POST as docPost } from "../app/api/doc/route";
import { GET as missedGet, POST as missedPost } from "../app/api/missed/route";
import { GET as progressGet, POST as progressPost } from "../app/api/progress/route";
import { POST as summarizePost } from "../app/api/summarize/route";
import { UploadBox } from "../components/UploadBox";
import { lookupBookCache, rememberExtractedText } from "../lib/book-cache";
import { markDatabaseForRetry, query, resetDbForTests, setDbClientForTests, setSchemaRetryMsForTests } from "../lib/db";
import { resetMemoryCacheForTests, saveMemoryChunkSummary } from "../lib/memory-cache";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { chunkSummaryKey, readCachedSummary, summarizeBookText } from "../lib/summarize";
import { MAX_BOOK_CHARS } from "../lib/text-utils";
import { testVisitorCookie } from "./http";

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.91",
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

describe("partial summary cache", () => {
  it("returns a cached partial summary without calling Sarvam or counting a new paid call", async () => {
    const text = "Chapter 1\nThe library opened at dawn.";
    const chunkHash = await chunkSummaryKey(text);
    saveMemoryChunkSummary(chunkHash, "पुस्तकालय सुबह खुला।");

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Sarvam should not be called");
    }) as typeof fetch;

    const cached = await readCachedSummary({
      text,
      fileHash: "abcdef123456",
      mode: "chunk",
      final: false,
    });
    assert.equal(cached?.cached, true);
    assert.equal(cached?.summary, "पुस्तकालय सुबह खुला।");

    const response = await summarizePost(
      sameOrigin("http://127.0.0.1/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          fileHash: "abcdef123456",
          mode: "chunk",
          final: false,
        }),
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { cached: boolean; summary: string };
    assert.equal(body.cached, true);
    assert.equal(fetchCalls, 0);
  });

  it("asks for a bounded partial summary and stores it by chunk hash", async () => {
    let system = "";
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: string }> };
      system = payload.messages?.[0]?.content ?? "";
      return new Response(JSON.stringify({ choices: [{ message: { content: "छोटा सारांश" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const text = "A short chapter about a village library.";
    const result = await summarizeBookText({
      text,
      fileHash: "bbbbbb123456",
      mode: "chunk",
      final: false,
    });
    assert.equal(result.cached, false);
    assert.match(system, /180 words/);
    assert.match(system, /turning point/);
    const cached = await readCachedSummary({
      text,
      fileHash: "bbbbbb123456",
      mode: "chunk",
      final: false,
    });
    assert.equal(cached?.summary, "छोटा सारांश");
  });
});

describe("scanned book language", () => {
  it("sends English scans to Document AI as en-IN", async () => {
    globalThis.fetch = (async (_input, init) => {
      const form = init?.body;
      assert.ok(form instanceof FormData);
      assert.equal(form.get("language"), "en-IN");
      return new Response(JSON.stringify({ job_id: "job_english1", status: "pending" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const form = new FormData();
    form.append("file", new File([new Uint8Array(32)], "scan.pdf", { type: "application/pdf" }));
    form.append("pageCount", "3");
    form.append("language", "en-IN");
    const response = await docPost(sameOrigin("http://127.0.0.1/api/doc", { method: "POST", body: form }));
    assert.equal(response.status, 200);
  });
});

describe("saved extracted text", () => {
  it("normalizes old page markers when reading the book cache", async () => {
    await rememberExtractedText("abcdef123456", "[Page 1] Chapter 1\nLibrary.\n[Page 2] Chapter 2\nChildren.");
    const cached = await lookupBookCache("abcdef123456");
    assert.match(cached.extractedText ?? "", /\[Page 1\]\nChapter 1/);
    assert.ok((cached.extractedText ?? "").length < MAX_BOOK_CHARS);
  });
});

describe("upload keyboard access", () => {
  it("keeps the file input focusable instead of hidden", () => {
    const markup = renderToStaticMarkup(UploadBox({ onFile: () => undefined }));
    assert.match(markup, /type="file"/);
    assert.doesNotMatch(markup, /\shidden(=|\s|>)/);
    assert.match(markup, /file-input/);
  });
});

describe("database retry after idle errors", () => {
  it("marks the database for retry after a pool error", async () => {
    const client = {
      async query() {
        return { rows: [] };
      },
    };
    setDbClientForTests(client);
    setSchemaRetryMsForTests(30_000);
    markDatabaseForRetry(new Error("idle timeout"));
    const rows = await query("SELECT 1");
    assert.equal(rows, null);
  });
});

describe("progress and missed origin checks", () => {
  it("rejects progress and missed requests from another origin", async () => {
    const foreign = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin: "https://evil.example",
        host: "127.0.0.1",
      },
      body: JSON.stringify({ user_id: "u1", book: "sample", score: 1, total: 5 }),
    };
    const progress = await progressPost(new Request("http://127.0.0.1/api/progress", foreign));
    assert.equal(progress.status, 403);
    const missed = await missedPost(
      new Request("http://127.0.0.1/api/missed", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: "https://evil.example",
          host: "127.0.0.1",
        },
        body: JSON.stringify({
          user_id: "u1",
          book: "sample",
          question: "कौन?",
          expected_answer: "राम",
          user_answer: "",
        }),
      }),
    );
    assert.equal(missed.status, 403);
    const loadProgress = await progressGet(
      new Request("http://127.0.0.1/api/progress?user_id=u1", {
        headers: { origin: "https://evil.example", host: "127.0.0.1" },
      }),
    );
    assert.equal(loadProgress.status, 403);
    const loadMissed = await missedGet(
      new Request("http://127.0.0.1/api/missed?user_id=u1", {
        headers: { origin: "https://evil.example", host: "127.0.0.1" },
      }),
    );
    assert.equal(loadMissed.status, 403);
  });
});
