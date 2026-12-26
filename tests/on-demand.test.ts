import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { POST as translatePost } from "../app/api/translate/route";
import { POST as ttsPost } from "../app/api/tts/route";
import { saveMemoryAudio, resetMemoryAudioForTests } from "../lib/audio-store";
import { lookupBookCache } from "../lib/book-cache";
import { saveSummary } from "../lib/cache";
import { resetDbForTests, setDbClientForTests } from "../lib/db";
import { resetMemoryCacheForTests, saveMemoryEnglishSummary, saveMemorySummary } from "../lib/memory-cache";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { summaryAudioStorageHash } from "../lib/tts";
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

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetMemoryAudioForTests();
  resetRateLimitMemoryForTests();
  delete process.env.DATABASE_URL;
});

afterEach(() => {
  resetDbForTests();
  globalThis.fetch = originalFetch;
});

describe("on-demand audio and English", () => {
  it("does not generate summary audio until Listen, and ignores stale on-demand results", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const ask = await readFile(new URL("../components/AskPanel.tsx", import.meta.url), "utf8");

    assert.match(home, /\{copy\.listen\}/);
    assert.match(home, /copy\.pressListenHint/);
    assert.match(home, /skipAudio: true/);
    assert.match(home, /const skipAudio = options\?\.skipAudio !== false/);
    assert.doesNotMatch(home, /audio and quiz/);
    assert.match(home, /async function onListen/);
    assert.match(home, /async function onShowEnglish/);
    assert.match(home, /onShowEnglish[\s\S]*requestIsCurrent\(gen\)/);
    assert.match(home, /onListen[\s\S]*requestGen\.current/);

    assert.match(ask, /copy\.playAnswer/);
    assert.match(ask, /purpose: "answer"/);
    assert.equal(ask.includes("/api/tts"), true);
    assert.equal((ask.match(/\/api\/tts/g) ?? []).length, 1);
    assert.match(ask, /audioRequest/);
  });

  it("plays cached Hindi and Tamil summary audio without a new Bulbul call", async () => {
    saveMemorySummary("abcdef123456", "हिंदी सारांश");
    saveMemoryAudio("abcdef123456", [Buffer.from("hindi-audio")]);
    const hindi = await lookupBookCache("abcdef123456", "hi");
    assert.equal(hindi.audioParts, 1);
    assert.equal(hindi.audioHash, "abcdef123456");

    const tamilHash = await summaryAudioStorageHash("abcdef123456", "ta");
    saveMemoryAudio(tamilHash, [Buffer.from("tamil-audio")]);
    const tamil = await lookupBookCache("abcdef123456", "ta");
    assert.equal(tamil.audioParts, 1);
    assert.equal(tamil.audioHash, tamilHash);

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Bulbul should not be called for cached audio");
    }) as typeof fetch;

    const hindiTts = await ttsPost(
      sameOrigin("http://127.0.0.1/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "हिंदी सारांश", fileHash: "abcdef123456", language: "hi" }),
      }),
    );
    assert.equal(hindiTts.status, 200);
    assert.equal(((await hindiTts.json()) as { cached: boolean }).cached, true);

    const tamilTts = await ttsPost(
      sameOrigin("http://127.0.0.1/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "தமிழ் சுருக்கம்",
          fileHash: "abcdef123456",
          language: "ta",
        }),
      }),
    );
    assert.equal(tamilTts.status, 200);
    assert.equal(((await tamilTts.json()) as { cached: boolean; hash: string }).cached, true);
    assert.equal(fetchCalls, 0);
  });

  it("returns cached English without calling Translate", async () => {
    saveMemorySummary("abcdef123456", "हिंदी सारांश");
    saveMemoryEnglishSummary("abcdef123456", "Saved English summary");
    const cached = await lookupBookCache("abcdef123456", "hi");
    assert.equal(cached.summaryEn, "Saved English summary");

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error("Translate should not be called for cached English");
    }) as typeof fetch;

    const response = await translatePost(
      sameOrigin("http://127.0.0.1/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "हिंदी सारांश", fileHash: "abcdef123456", language: "hi" }),
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { translated_text: string; cached: boolean };
    assert.equal(body.cached, true);
    assert.equal(body.translated_text, "Saved English summary");
    assert.equal(fetchCalls, 0);
  });

  it("keeps old Hindi audio_parts rows available for immediate playback", async () => {
    const mock = {
      books: new Map<string, { file_hash: string; summary_hi: string | null; summary_en: string | null; audio_parts: number; quiz_json: unknown; extracted_text: string | null; extracted_language: string | null; title: string | null }>(),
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
            const found = mock.books.get(String(params[0] ?? ""));
            return { rows: found ? [found] : [] };
          }
          return { rows: [] };
        },
      },
    };
    setDbClientForTests(mock.client);
    mock.books.set("abcdef123456", {
      file_hash: "abcdef123456",
      title: "ईदगाह",
      summary_hi: "पुराना सारांश",
      summary_en: "Old English",
      quiz_json: null,
      audio_parts: 2,
      extracted_text: null,
      extracted_language: null,
    });
    await saveSummary({ fileHash: "abcdef123456", summary: "पुराना सारांश" });
    const cached = await lookupBookCache("abcdef123456", "hi");
    assert.equal(cached.summary, "पुराना सारांश");
    assert.equal(cached.summaryEn, "Old English");
    assert.equal(cached.audioParts, 2);
    assert.equal(cached.audioHash, "abcdef123456");
  });
});
