import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { POST as docPost } from "../app/api/doc/route";
import { lookupBookCache, rememberExtractedText } from "../lib/book-cache";
import { resetDbForTests } from "../lib/db";
import { resetDocJobsForTests } from "../lib/doc-route";
import { sha256PrefixFromBytes } from "../lib/hash";
import { resetMemoryCacheForTests } from "../lib/memory-cache";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { canReuseExtractedText, fallbackExtractedText, isTextUsable } from "../lib/text-utils";

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.92",
      ...(init?.headers ?? {}),
    },
  });
}

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetDocJobsForTests();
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

describe("short text PDFs", () => {
  it("treats a short readable extract as usable text", () => {
    assert.equal(isTextUsable("The village library opened at dawn."), true);
    assert.equal(isTextUsable("abc"), false);
  });

  it("falls back to extracted text when a scan fails", () => {
    assert.equal(fallbackExtractedText("  leftover letters from the PDF  "), "leftover letters from the PDF");
    assert.equal(fallbackExtractedText("   "), null);
  });
});

describe("scanned text language cache", () => {
  it("reuses saved text when the language is missing or unchanged", async () => {
    assert.equal(canReuseExtractedText(null, "en-IN"), false);
    assert.equal(canReuseExtractedText(null, "hi-IN"), true);
    assert.equal(canReuseExtractedText(null), true);
    assert.equal(canReuseExtractedText("hi-IN", "hi-IN"), true);
    assert.equal(canReuseExtractedText("hi-IN", "en-IN"), false);
  });

  it("re-runs Document AI when the chosen scan language changes", async () => {
    const bytes = new Uint8Array(32);
    const hash = await sha256PrefixFromBytes(bytes);
    await rememberExtractedText(hash, "[Page 1]\nहिंदी पाठ", "hi-IN");

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ job_id: "job_relang1", status: "pending" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const same = new FormData();
    same.append("file", new File([bytes], "scan.pdf", { type: "application/pdf" }));
    same.append("pageCount", "2");
    same.append("language", "hi-IN");
    const cached = await docPost(sameOrigin("http://127.0.0.1/api/doc", { method: "POST", body: same }));
    const cachedBody = (await cached.json()) as { cached?: boolean; text?: string };
    assert.equal(cachedBody.cached, true);
    assert.equal(fetchCalls, 0);

    const changed = new FormData();
    changed.append("file", new File([bytes], "scan.pdf", { type: "application/pdf" }));
    changed.append("pageCount", "2");
    changed.append("language", "en-IN");
    const rerun = await docPost(sameOrigin("http://127.0.0.1/api/doc", { method: "POST", body: changed }));
    const rerunBody = (await rerun.json()) as { job_id?: string; cached?: boolean };
    assert.equal(rerunBody.cached, undefined);
    assert.equal(rerunBody.job_id, "job_relang1");
    assert.equal(fetchCalls, 1);

    const stored = await lookupBookCache(hash);
    assert.equal(stored.extractedLanguage, "hi-IN");
  });
});

describe("audit UI copy", () => {
  it("labels the scan language, shows transcribing, and reveals the expected answer", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const mic = await readFile(new URL("../components/MicButton.tsx", import.meta.url), "utf8");
    const quiz = await readFile(new URL("../components/QuizCard.tsx", import.meta.url), "utf8");

    assert.match(home, /Scanned PDF language/);
    assert.match(home, /scannedPdfLanguage/);
    assert.match(home, /Scanned PDF language/);
    assert.ok(home.indexOf("Scanned PDF language") < home.indexOf("<UploadBox"));
    assert.match(home, /setProgressWarning\(""\)/);
    assert.match(mic, /copy\.transcribing/);
    assert.doesNotMatch(mic, /Listening\.\.\./);
    assert.match(quiz, /correctAnswer/);
    assert.match(quiz, /Correct answer/);
    assert.match(quiz, /stopSignal=\{micStop\}/);
    assert.match(quiz, /verdictRef\.current/);
    assert.doesNotMatch(home, /—/);
    assert.doesNotMatch(quiz, /—/);
    assert.doesNotMatch(mic, /—/);
  });
});
