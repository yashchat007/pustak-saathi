import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { GET as audioGet } from "../app/api/audio/route";
import { POST as transcribePost } from "../app/api/transcribe/route";
import { saveMemoryAudio, resetMemoryAudioForTests } from "../lib/audio-store";
import { lookupBookCache } from "../lib/book-cache";
import { resetDbForTests } from "../lib/db";
import { transcribeSpokenAnswer } from "../lib/dictate";
import {
  DOCUMENT_PREFIX,
  QUERY_PREFIX,
  rankChunksByEmbedding,
} from "../lib/embeddings";
import {
  OUTPUT_LANGUAGE_IDS,
  OUTPUT_LANGUAGES,
  parseOutputLanguage,
} from "../lib/languages";
import { resetMemoryCacheForTests, saveMemoryLangSummary, saveMemorySummary } from "../lib/memory-cache";
import { askBook, contextAroundQuote } from "../lib/qa";
import { resetQaMemoryForTests } from "../lib/qa";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { chunkSummaryKey, readCachedSummary } from "../lib/summarize";
import { synthesizeMp3 } from "../lib/sarvam";
import { parseQuizJson } from "../lib/quiz";
import { filenameForAudio, validateAudioUpload } from "../lib/stt";
import { testVisitorCookie } from "./http";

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
  resetMemoryAudioForTests();
  resetRateLimitMemoryForTests();
  resetQaMemoryForTests();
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

describe("output languages", () => {
  it("lists the 10 pipeline languages and keeps Hindi as the default", () => {
    assert.deepEqual([...OUTPUT_LANGUAGE_IDS], [
      "hi",
      "bn",
      "ta",
      "te",
      "gu",
      "kn",
      "ml",
      "mr",
      "pa",
      "od",
    ]);
    assert.equal(parseOutputLanguage("nope"), "hi");
    assert.equal(OUTPUT_LANGUAGES.od.ttsCode, "od-IN");
    assert.equal(OUTPUT_LANGUAGES.od.sttCode, "od-IN");
    assert.equal(OUTPUT_LANGUAGES.od.dictateCode, "or-IN");
    assert.equal(OUTPUT_LANGUAGES.bn.speaker, "roopa_bn_conversational");
    assert.equal(OUTPUT_LANGUAGES.gu.speaker, "pooja_gu_conversational");
    assert.equal(OUTPUT_LANGUAGES.ml.speaker, "anagha_ml_companion");
  });
});

describe("per-language cache keys", () => {
  it("keeps the Hindi chunk key as the hash of the source text", async () => {
    const text = "Chapter 1\nThe library opened at dawn.";
    const hindi = await chunkSummaryKey(text, "hi");
    const again = await chunkSummaryKey(text);
    const tamil = await chunkSummaryKey(text, "ta");
    assert.equal(hindi, again);
    assert.notEqual(hindi, tamil);
  });

  it("serves a saved Hindi summary without touching another language cache", async () => {
    saveMemorySummary("abcdef123456", "हिंदी सारांश");
    saveMemoryLangSummary("abcdef123456", "ta", "தமிழ் சுருக்கம்");
    const hindi = await lookupBookCache("abcdef123456", "hi");
    const tamil = await lookupBookCache("abcdef123456", "ta");
    assert.equal(hindi.summary, "हिंदी सारांश");
    assert.equal(tamil.summary, "தமிழ் சுருக்கம்");
    const cached = await readCachedSummary({
      text: "source",
      fileHash: "abcdef123456",
      final: true,
      language: "hi",
    });
    assert.equal(cached?.summary, "हिंदी सारांश");
  });
});

describe("embeddings ranking", () => {
  it("uses the documented document and query prefixes", () => {
    assert.equal(DOCUMENT_PREFIX, "title: none | text: ");
    assert.equal(QUERY_PREFIX, "task: search result | query: ");
  });

  it("ranks the closest embedding first", () => {
    const ranked = rankChunksByEmbedding(
      [1, 0],
      ["far", "near"],
      [
        [0, 1],
        [0.9, 0.1],
      ],
      1,
    );
    assert.deepEqual(ranked, ["near"]);
  });
});

describe("explain context", () => {
  it("takes a window around the previous quote", () => {
    const text = `${"a".repeat(100)}QUOTE${"b".repeat(100)}`;
    const window = contextAroundQuote(text, "QUOTE", 40);
    assert.match(window, /QUOTE/);
    assert.ok(window.length <= 40);
  });

  it("asks for a longer explanation in explain mode", async () => {
    let system = "";
    let user = "";
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ content?: string }>;
      };
      system = payload.messages?.[0]?.content ?? "";
      user = payload.messages?.[1]?.content ?? "";
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "हामिद के माता-पिता की मृत्यु हो चुकी है, और वह दादी के साथ रहता है।",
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

    const result = await askBook({
      fileHash: "abcdef123456",
      question: "हामिद के माता-पिता का क्या हुआ?",
      text: "जिसका बाप गत वर्ष हैजे को भेंट हो गया और मां न जाने क्यों पीली होती-होती एक दिन मर गयी।",
      mode: "explain",
      previousQuestion: "हामिद के माता-पिता का क्या हुआ?",
      previousAnswer: "हामिद के पिता और माँ की मौत हो गई।",
      previousQuote: "जिसका बाप गत वर्ष हैजे को भेंट हो गया",
      language: "hi",
    });
    assert.match(system, /5 to 8 sentences/);
    assert.match(user, /Mode: explain/);
    assert.equal(result.found, true);
  });
});

describe("dictate and Safari audio", () => {
  it("accepts Safari mp4 and ogg recordings", () => {
    assert.equal(validateAudioUpload({ size: 12, mimeType: "audio/mp4", filename: "answer.mp4" }).ok, true);
    assert.equal(validateAudioUpload({ size: 12, mimeType: "audio/ogg", filename: "answer.ogg" }).ok, true);
    assert.equal(filenameForAudio("audio/mp4"), "answer.mp4");
    assert.equal(filenameForAudio("audio/ogg"), "answer.ogg");
  });

  it("sends quiz recordings to Dictate with the Odia or-IN code", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input, init) => {
      urls.push(String(input));
      const body = init?.body;
      assert.ok(body instanceof FormData);
      assert.equal(body.get("language_code"), "or-IN");
      return new Response(JSON.stringify({ text: "ହାମିଦ", transcript: "um hamid" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const transcript = await transcribeSpokenAnswer({
      bytes: Buffer.from("fake-audio"),
      filename: "answer.mp4",
      mimeType: "audio/mp4",
      language: "od",
      engine: "dictate",
    });
    assert.equal(transcript, "ହାମିଦ");
    assert.equal(urls[0], "https://api.sarvam.ai/v2/dictate");
  });

  it("falls back to Saaras when Dictate fails", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input) => {
      urls.push(String(input));
      if (String(input).includes("/v2/dictate")) {
        return new Response(JSON.stringify({ error: { message: "nope" } }), { status: 503 });
      }
      return new Response(JSON.stringify({ transcript: "राम" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const transcript = await transcribeSpokenAnswer({
      bytes: Buffer.from("fake-audio"),
      filename: "answer.webm",
      mimeType: "audio/webm",
      language: "hi",
      engine: "dictate",
    });
    assert.equal(transcript, "राम");
    assert.equal(urls[1], "https://api.sarvam.ai/speech-to-text");
  });

  it("does not fall back to Saaras after Dictate reports exhausted credits", async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ error: { message: "credits" } }), { status: 402 });
    }) as typeof fetch;

    await assert.rejects(() =>
      transcribeSpokenAnswer({
        bytes: Buffer.from("fake-audio"),
        filename: "answer.webm",
        mimeType: "audio/webm",
        language: "hi",
        engine: "dictate",
      }),
    );
    assert.equal(fetchCalls, 1);
  });

  it("keeps Ask the book on Saaras", async () => {
    let url = "";
    globalThis.fetch = (async (input, init) => {
      url = String(input);
      const body = init?.body;
      assert.ok(body instanceof FormData);
      assert.equal(body.get("model"), "saaras:v4");
      assert.equal(body.get("language_code"), "ta-IN");
      return new Response(JSON.stringify({ transcript: "ஹாமித்" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const form = new FormData();
    form.append("file", new File([new Uint8Array(16)], "answer.webm", { type: "audio/webm" }));
    form.append("engine", "saaras");
    form.append("language", "ta");
    const response = await transcribePost(
      sameOrigin("http://127.0.0.1/api/transcribe", { method: "POST", body: form }),
    );
    assert.equal(response.status, 200);
    assert.equal(url, "https://api.sarvam.ai/speech-to-text");
  });
});

describe("Bulbul language voices", () => {
  it("sends Tamil text with the Tamil narration speaker", async () => {
    let payload: { language_code?: string; speaker?: string } = {};
    globalThis.fetch = (async (_input, init) => {
      payload = JSON.parse(String(init?.body ?? "{}")) as { language_code?: string; speaker?: string };
      return new Response(JSON.stringify({ audios: [Buffer.from("ID3").toString("base64")] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const mp3 = await synthesizeMp3("வணக்கம்", "ta");
    assert.equal(payload.language_code, "ta-IN");
    assert.equal(payload.speaker, "meenakshi_ta_narration");
    assert.ok(mp3.byteLength > 0);
  });
});

describe("audio range requests", () => {
  it("returns a byte range so the player can read duration before play", async () => {
    saveMemoryAudio("abcdef123456", [Buffer.from("abcdefghij")]);
    const response = await audioGet(
      sameOrigin("http://127.0.0.1/api/audio?hash=abcdef123456&part=0", {
        headers: { range: "bytes=0-3" },
      }),
    );
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("Accept-Ranges"), "bytes");
    assert.equal(response.headers.get("Content-Range"), "bytes 0-3/10");
    assert.equal(await response.text(), "abcd");
  });

  it("returns the last bytes for a suffix range", async () => {
    saveMemoryAudio("abcdef123456", [Buffer.from("abcdefghij")]);
    const response = await audioGet(
      sameOrigin("http://127.0.0.1/api/audio?hash=abcdef123456&part=0", {
        headers: { range: "bytes=-4" },
      }),
    );
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("Content-Range"), "bytes 6-9/10");
    assert.equal(await response.text(), "ghij");
  });
});

describe("quiz language checks", () => {
  it("accepts Tamil questions and rejects Hindi questions for Tamil", () => {
    const tamil = Array.from({ length: 5 }, (_, index) => ({
      question: `கேள்வி ${index + 1}?`,
      expected_answer: "ஹாமித்",
    }));
    assert.equal(parseQuizJson(JSON.stringify({ questions: tamil }), "ta")?.length, 5);
    const hindi = Array.from({ length: 5 }, () => ({
      question: "हामिद कौन है?",
      expected_answer: "एक लड़का",
    }));
    assert.equal(parseQuizJson(JSON.stringify({ questions: hindi }), "ta"), null);
  });
});

describe("long book embeddings", () => {
  it("embeds chunks with the documented prefixes and ranks by meaning", async () => {
    const urls: string[] = [];
    const inputs: string[][] = [];
    globalThis.fetch = (async (input, init) => {
      urls.push(String(input));
      if (String(input).includes("/v2/embeddings")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string; input?: string[] };
        assert.equal(body.model, "embeddinggemma-2");
        inputs.push(body.input ?? []);
        const data = (body.input ?? []).map((_, index) => ({
          index,
          embedding: Array.from({ length: 768 }, (__, dim) => (dim === 0 ? 1 : 0)),
        }));
        return new Response(JSON.stringify({ data }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "ஹாமித் சிம்டா வாங்கினான்.",
                  quote: "tongs",
                  found: true,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const text = `${"chapter text ".repeat(5_000)} tongs ending`;
    const result = await askBook({
      fileHash: "abcdef123456",
      question: "What did Hamid buy?",
      text,
      language: "ta",
    });
    assert.equal(result.tier, 2);
    assert.equal(urls[0], "https://api.sarvam.ai/v2/embeddings");
    assert.ok(inputs[0]?.every((item) => item.startsWith(DOCUMENT_PREFIX)));
    assert.ok(inputs.at(-1)?.[0]?.startsWith(QUERY_PREFIX));
    assert.match(result.answer, /சிம்டா/);
  });
});

describe("UI fixes from the live audit", () => {
  it("shows the scanned picker before upload and finishes the last quiz item", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const quiz = await readFile(new URL("../components/QuizCard.tsx", import.meta.url), "utf8");
    const review = await readFile(new URL("../components/ReviewMissed.tsx", import.meta.url), "utf8");
    const player = await readFile(new URL("../components/AudioPlayer.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(home, /pdfChosen/);
    assert.ok(home.indexOf("scannedPdfLanguage") < home.indexOf("<UploadBox"));
    assert.match(home, /disabled=\{busy \|\| !bookText \|\| Boolean\(summary\)\}/);
    assert.match(home, /copy\.retryAudio/);
    assert.match(home, /copy\.retryQuiz/);
    assert.match(home, /requestIsCurrent/);
    assert.match(home, /OUTPUT_LANGUAGE_IDS/);
    assert.match(quiz, /copy\.finish/);
    assert.match(review, /fixedIds/);
    assert.match(player, /preload="metadata"/);
  });
});
