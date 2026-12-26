import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { POST as askPost } from "../app/api/ask/route";
import { POST as missedPost } from "../app/api/missed/route";
import { POST as preparePost } from "../app/api/prepare-ask/route";
import { getAudioPart, getCachedBook, saveAudioParts } from "../lib/cache";
import { resetDbForTests, setDbClientForTests } from "../lib/db";
import { languageFromQuestionText } from "../lib/languages";
import { resetMemoryCacheForTests } from "../lib/memory-cache";
import { resetMemoryAudioForTests } from "../lib/audio-store";
import {
  loadMissedQuestions,
  resetProgressMemoryForTests,
  saveMissedQuestion,
} from "../lib/progress";
import { askBook, contextAroundQuote, prepareBookForAsk, resetQaMemoryForTests } from "../lib/qa";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { makeSummaryAudio, summaryAudioStorageHash } from "../lib/tts";
import { testVisitorCookie } from "./http";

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
  const stored = new Map<string, Buffer>();
  const langs = new Map<string, { audio_hash: string | null; audio_parts: number; summary: string | null }>();
  const explain = new Map<string, { answer: string; quote: string; found: boolean }>();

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
    stored,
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
        if (sql.startsWith("INSERT INTO books_cache") && sql.includes("summary_hi") && sql.includes("audio_parts")) {
          const current = row(String(params[0] ?? ""));
          current.title = current.title ?? (typeof params[1] === "string" ? params[1] : current.title);
          if (typeof params[2] === "string" && !current.summary_hi) {
            current.summary_hi = params[2];
          }
          return { rows: [{ file_hash: current.file_hash }] };
        }
        if (sql.startsWith("INSERT INTO audio_parts")) {
          audio.set(`${params[0]}:${params[1]}`, params[2] as Buffer);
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
        if (sql.includes("FROM stored_audio_parts") && sql.includes("COUNT")) {
          const hash = String(params[0] ?? "");
          let count = 0;
          for (const key of stored.keys()) {
            if (key.startsWith(`${hash}:`)) {
              count += 1;
            }
          }
          return { rows: [{ count }] };
        }
        if (sql.includes("FROM stored_audio_parts")) {
          const mp3 = stored.get(`${params[0]}:${params[1]}`);
          return { rows: mp3 ? [{ mp3 }] : [] };
        }
        if (sql.startsWith("INSERT INTO stored_audio_parts")) {
          stored.set(`${params[0]}:${params[1]}`, params[2] as Buffer);
          return { rows: [] };
        }
        if (sql.includes("FROM book_lang_cache")) {
          const found = langs.get(`${params[0]}:${params[1]}`);
          return {
            rows: found
              ? [
                  {
                    file_hash: params[0],
                    language: params[1],
                    summary: found.summary,
                    summary_en: null,
                    quiz_json: null,
                    audio_hash: found.audio_hash,
                    audio_parts: found.audio_parts,
                  },
                ]
              : [],
          };
        }
        if (sql.startsWith("INSERT INTO book_lang_cache") && sql.includes("audio_hash")) {
          langs.set(`${params[0]}:${params[1]}`, {
            audio_hash: String(params[2] ?? ""),
            audio_parts: Number(params[3] ?? 0),
            summary: langs.get(`${params[0]}:${params[1]}`)?.summary ?? null,
          });
          return { rows: [] };
        }
        if (sql.includes("FROM ask_explain_cache")) {
          const found = explain.get(String(params[0] ?? ""));
          return { rows: found ? [found] : [] };
        }
        if (sql.startsWith("INSERT INTO ask_explain_cache")) {
          explain.set(String(params[0] ?? ""), {
            answer: String(params[1] ?? ""),
            quote: String(params[2] ?? ""),
            found: params[3] !== false,
          });
          return { rows: [] };
        }
        return { rows: [] };
      },
    },
  };
}

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetMemoryAudioForTests();
  resetRateLimitMemoryForTests();
  resetQaMemoryForTests();
  resetProgressMemoryForTests();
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

describe("review retry and language race", () => {
  it("retries only the failed audio or quiz and ignores stale language results", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    assert.match(home, /copy\.retryAudio/);
    assert.match(home, /copy\.retryQuiz/);
    assert.match(home, /async function onListen/);
    assert.match(home, /\/api\/tts/);
    assert.match(home, /skipAudio: true/);
    assert.match(home, /beginRequest/);
    assert.match(home, /requestIsCurrent\(gen\)/);
    assert.match(home, /uiCopy\(next\)\.loadingSummary/);
    assert.match(home, /await runSummary\(bookText, fileHash, fileName, next, gen\)/);
  });
});

describe("missed question language", () => {
  it("stores the question language and detects script for old rows", async () => {
    const saved = await saveMissedQuestion({
      user_id: "lang-user",
      book: "sample",
      question: "ஹாமித் யார்?",
      expected_answer: "ஒரு சிறுவன்",
      user_answer: "தெரியாது",
      language: "ta",
    });
    assert.equal(saved.item.language, "ta");
    const listed = await loadMissedQuestions("lang-user");
    assert.equal(listed.items[0]?.language, "ta");
    assert.equal(languageFromQuestionText("ஹாமித் யார்?"), "ta");
    assert.equal(languageFromQuestionText("हामिद कौन है?"), "hi");

    const response = await missedPost(
      sameOrigin("http://127.0.0.1/api/missed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: "lang-user-2",
          book: "sample",
          question: "ஹாமித் யார்?",
          expected_answer: "ஒரு சிறுவன்",
          user_answer: "தெரியாது",
          language: "ta",
        }),
      }),
    );
    assert.equal(response.status, 200);
    const review = await readFile(new URL("../components/ReviewMissed.tsx", import.meta.url), "utf8");
    assert.match(review, /missedLanguage\(item\)/);
    assert.match(review, /item\.language/);
  });
});

describe("long book prepare", () => {
  it("prepares a short book without embeddings and shows a preparing state", async () => {
    const prepared = await prepareBookForAsk("abcdef123456", "छोटी किताब");
    assert.equal(prepared.needed, false);
    assert.equal(prepared.ready, true);

    const response = await preparePost(
      sameOrigin("http://127.0.0.1/api/prepare-ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileHash: "abcdef123456", text: "छोटी किताब" }),
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { ready?: boolean; needed?: boolean };
    assert.equal(body.ready, true);
    assert.equal(body.needed, false);

    const panel = await readFile(new URL("../components/AskPanel.tsx", import.meta.url), "utf8");
    assert.match(panel, /flow\.preparingAsk/);
    assert.match(panel, /LONG_ASK_TIMEOUT_MS/);
    assert.match(panel, /\/api\/prepare-ask/);
  });

  it("embeds a long book before the first Ask", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input, init) => {
      urls.push(String(input));
      const body = JSON.parse(String(init?.body ?? "{}")) as { input?: string[] };
      const data = (body.input ?? []).map((_, index) => ({
        index,
        embedding: Array.from({ length: 768 }, (__, dim) => (dim === 0 ? 1 : 0)),
      }));
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const text = `${"chapter text ".repeat(5_000)} tongs ending`;
    const response = await preparePost(
      sameOrigin("http://127.0.0.1/api/prepare-ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileHash: "abcdef123456", text }),
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { ready?: boolean; needed?: boolean };
    assert.equal(body.needed, true);
    assert.equal(body.ready, true);
    assert.ok(urls.some((url) => url.includes("/v2/embeddings")));
  });
});

describe("explain quote and cache", () => {
  it("uses the best matching chunk when the quote is not exact", () => {
    const text = `${"शुरुआत ".repeat(40)}हामिद ने मेले से लोहे का चिमटा खरीदा।${" अंत".repeat(40)}`;
    const window = contextAroundQuote(text, "हामिद चिमटा खरीदा", 80);
    assert.match(window, /चिमटा/);
    assert.doesNotMatch(window, /^शुरुआत शुरुआत शुरुआत/);
  });

  it("retries a repeated short explain answer and serves the longer result from cache", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      const answer =
        calls === 1
          ? "हामिद के पिता और माँ की मौत हो गई।"
          : "हामिद के माता-पिता की मृत्यु हो चुकी है। वह दादी अमीना के साथ रहता है। मेले में वह अपने लिए कुछ नहीं खरीदता।";
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer,
                  quote: "जिसका बाप गत वर्ष हैजे को भेंट हो गया",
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
      question: "हामिद के माता-पिता का क्या हुआ?",
      text: "जिसका बाप गत वर्ष हैजे को भेंट हो गया और मां न जाने क्यों पीली होती-होती एक दिन मर गयी।",
      mode: "explain" as const,
      previousQuestion: "हामिद के माता-पिता का क्या हुआ?",
      previousAnswer: "हामिद के पिता और माँ की मौत हो गई।",
      previousQuote: "जिसका बाप गत वर्ष हैजे को भेंट हो गया",
      language: "hi",
    };
    const first = await askBook(request);
    assert.equal(calls, 2);
    assert.ok(first.answer.length > request.previousAnswer.length);

    const second = await askBook(request);
    assert.equal(calls, 2);
    assert.equal(second.answer, first.answer);

    const cachedRoute = await askPost(
      sameOrigin("http://127.0.0.1/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      }),
    );
    assert.equal(cachedRoute.status, 200);
    assert.equal(calls, 2);
  });
});

describe("detached language audio", () => {
  it("stores Tamil summary audio without creating a books_cache row", async () => {
    const mock = createMockPg();
    setDbClientForTests(mock.client);
    await saveAudioParts({
      fileHash: "abcdef123456",
      title: "ईदगाह",
      summary: "हिंदी सारांश",
      parts: [Buffer.from("hindi-audio")],
    });

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ audios: [Buffer.from("ID3tamil").toString("base64")] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    const tamil = await makeSummaryAudio({
      fileHash: "abcdef123456",
      text: "தமிழ் சுருக்கம்",
      title: "ஈத்காஹ்",
      language: "ta",
    });
    const derived = await summaryAudioStorageHash("abcdef123456", "ta");
    assert.equal(tamil.hash, derived);
    assert.equal(mock.books.has(derived), false);
    assert.equal(mock.stored.has(`${derived}:0`), true);
    assert.equal((await getCachedBook("abcdef123456"))?.summary_hi, "हिंदी सारांश");
    assert.equal((await getAudioPart("abcdef123456", 0))?.toString(), "hindi-audio");
    assert.ok(await getAudioPart(derived, 0));
  });
});

describe("fresh typecheck layout", () => {
  it("types the root layout without generated LayoutProps", async () => {
    const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
    assert.match(layout, /children: ReactNode/);
    assert.doesNotMatch(layout, /LayoutProps/);
  });
});
