import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { POST as translatePost } from "../app/api/translate/route";
import { getCachedBook, saveSummary } from "../lib/cache";
import { resetDbForTests, setDbClientForTests } from "../lib/db";
import { resetMemoryCacheForTests } from "../lib/memory-cache";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { translateSummaryToEnglish } from "../lib/translate";
import { testVisitorCookie } from "./http";

type BookRow = {
  file_hash: string;
  title: string | null;
  summary_hi: string | null;
  summary_en: string | null;
  quiz_json: unknown;
  audio_parts: number;
};

function createMockPg() {
  const books = new Map<string, BookRow>();
  return {
    books,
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
          };
          if (typeof params[2] === "string" && !current.summary_hi) {
            current.summary_hi = params[2];
          }
          books.set(hash, current);
          return { rows: [{ file_hash: hash }] };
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
          };
          if (typeof params[1] === "string" && !current.summary_en) {
            current.summary_en = params[1];
          }
          books.set(hash, current);
          return { rows: [] };
        }
        return { rows: [] };
      },
    },
  };
}

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.50",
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

describe("translateSummaryToEnglish", () => {
  it("splits a long Hindi summary and joins the English pieces in order", async () => {
    const first = `${"यह एक लंबा हिंदी वाक्य है। ".repeat(40)}`.trim();
    const second = `${"दूसरा लंबा हिंदी वाक्य भी है। ".repeat(40)}`.trim();
    const summary = `${first} ${second}`;
    const inputs: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { input?: string; model?: string };
      inputs.push(body.input ?? "");
      assert.equal(body.model, "sarvam-translate:v1");
      assert.ok((body.input ?? "").length <= 2_000);
      return new Response(JSON.stringify({ translated_text: `EN:${body.input?.slice(0, 12)}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const result = await translateSummaryToEnglish({ text: summary });
    assert.equal(result.cached, false);
    assert.ok(inputs.length >= 2);
    assert.equal(result.translated_text, inputs.map((input) => `EN:${input.slice(0, 12)}`).join(" "));
  });

  it("returns a cached English summary without calling Mayura", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    await saveSummary({ fileHash: "abcdef123456", summary: "हिंदी सारांश" });
    mock.books.get("abcdef123456")!.summary_en = "Saved English summary";

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Mayura should not be called");
    }) as typeof fetch;

    const result = await translateSummaryToEnglish({
      text: "हिंदी सारांश",
      fileHash: "abcdef123456",
    });
    assert.equal(result.cached, true);
    assert.equal(result.translated_text, "Saved English summary");
    assert.equal(fetchCalls, 0);
  });

  it("writes the English summary to the database cache", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ translated_text: "The boy went to the fair." }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    mock.books.set("bbbbbb123456", {
      file_hash: "bbbbbb123456",
      title: "sample",
      summary_hi: "हामिद मेले गया।",
      summary_en: null,
      quiz_json: null,
      audio_parts: 0,
    });
    const result = await translateSummaryToEnglish({
      text: "हामिद मेले गया।",
      fileHash: "bbbbbb123456",
    });
    assert.equal(result.cached, false);
    const cached = await getCachedBook("bbbbbb123456");
    assert.equal(cached?.summary_en, "The boy went to the fair.");
  });

  it("falls back to Mayura when Sarvam Translate fails", async () => {
    const models: string[] = [];
    globalThis.fetch = (async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
      models.push(body.model ?? "");
      if (body.model === "sarvam-translate:v1") {
        return new Response(JSON.stringify({ error: { message: "nope" } }), { status: 500 });
      }
      return new Response(JSON.stringify({ translated_text: "Hamid went to the fair." }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const result = await translateSummaryToEnglish({ text: "हामिद मेले गया।" });
    assert.deepEqual(models, ["sarvam-translate:v1", "mayura:v1"]);
    assert.equal(result.translated_text, "Hamid went to the fair.");
  });

  it("does not call Mayura after a credit or auth failure", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: { message: "credits" } }), { status: 402 });
    }) as typeof fetch;

    await assert.rejects(() => translateSummaryToEnglish({ text: "हामिद मेले गया।" }));
    assert.equal(fetchCalls, 1);
  });
});

describe("translate route", () => {
  it("rejects an empty translate request", async () => {
    const response = await translatePost(
      sameOrigin("http://127.0.0.1/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "" }),
      }),
    );
    assert.equal(response.status, 400);
  });
});
