import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { POST as ttsPost } from "../app/api/tts/route";
import { proxy } from "../proxy";
import { lookupBookCache } from "../lib/book-cache";
import { getMemoryAudioPartCount, resetMemoryAudioForTests, saveMemoryAudio } from "../lib/audio-store";
import { resetDbForTests } from "../lib/db";
import { leftoverEnglishWords, OUTPUT_LANGUAGE_IDS, summaryHasLeftoverEnglish } from "../lib/languages";
import {
  getMemoryLangAudio,
  resetMemoryCacheForTests,
  saveMemoryExtractedText,
  saveMemoryLangAudio,
  saveMemoryLangSummary,
  saveMemorySummary,
  saveMemoryTitle,
} from "../lib/memory-cache";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { cleanUserFacingText } from "../lib/script-clean";
import { summaryAudioStorageHash } from "../lib/tts";
import { testVisitorCookie } from "./http";

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetMemoryAudioForTests();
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

const SCRIPT_RANGES: Record<string, [number, number]> = {
  hi: [0x0900, 0x097f],
  mr: [0x0900, 0x097f],
  bn: [0x0980, 0x09ff],
  pa: [0x0a00, 0x0a7f],
  gu: [0x0a80, 0x0aff],
  od: [0x0b00, 0x0b7f],
  ta: [0x0b80, 0x0bff],
  te: [0x0c00, 0x0c7f],
  kn: [0x0c80, 0x0cff],
  ml: [0x0d00, 0x0d7f],
};

const VIRAMAS = new Set(["्", "্", "੍", "્", "୍", "்", "్", "್", "്"]);
const INDEPENDENT_VOWELS = new Set([
  ..."अआइईउऊएऐओऔऑ",
  ..."অআইঈউঊএঐওঔ",
  ..."ਅਆਇਈਉਊਏਐਓਔ",
  ..."અઆઇઈઉઊએઐઓઔ",
  ..."ଅଆଇଈଉଊଏଐଓଔ",
  ..."அஆஇஈஉஊஎஏஐஒஓஔ",
  ..."అఆఇఈఉఊఎఏఐఒఓఔ",
  ..."ಅಆಇಈಉಊಎಏಐಒಓಔ",
  ..."അആഇഈഉഊഎഏഐഒഓഔ",
]);
const DEPENDENT_VOWELS = new Set([
  ..."ािीुूृॄॅॆेैॉॊोौ",
  ..."ািীুূৃৄেৈোৌ",
  ..."ਾਿੀੁੂੇੈੋੌ",
  ..."ાિીુૂૃૄૅેૈૉોૌ",
  ..."ାିୀୁୂୃେୈୋୌ",
  ..."ாிீுூெேைொோௌ",
  ..."ాిీుూృెేైొోౌ",
  ..."ಾಿೀುೂೃೆೇೈೊೋೌ",
  ..."ാിീുൂൃെേൈൊോൌ",
]);
const VOWEL_MARKS = new Set([...INDEPENDENT_VOWELS, ...DEPENDENT_VOWELS]);
const VOWEL_DIGRAPHS = ["ough", "augh", "eigh", "igh", "aa", "ee", "ea", "oo", "ai", "ay", "ei", "oa", "ow", "ou", "au", "aw", "oi", "oy"];
const CONSONANT_DIGRAPHS = ["tch", "dge", "kh", "gh", "ch", "jh", "th", "dh", "ph", "bh", "sh", "wh", "ck", "ng"];

function latinConsonantCount(word: string): number {
  let lower = word.toLowerCase();
  if (lower.length > 2 && lower.endsWith("e") && !/[aeiou]e$/.test(lower) && /[aeiou][^aeiou]e$/.test(lower)) {
    lower = lower.slice(0, -1);
  }
  let count = 0;
  let index = 0;
  while (index < lower.length) {
    if (lower.startsWith("qu", index)) {
      count += 2;
      index += 2;
      continue;
    }
    const vowel = VOWEL_DIGRAPHS.find((part) => lower.startsWith(part, index));
    if (vowel) {
      index += vowel.length;
      continue;
    }
    const consonant = CONSONANT_DIGRAPHS.find((part) => lower.startsWith(part, index));
    if (consonant) {
      count += 1;
      index += consonant.length;
      continue;
    }
    if (/[bcdfghjklmnpqrstvwxyz]/.test(lower[index] ?? "")) {
      count += 1;
    }
    index += 1;
  }
  return count;
}

function outputConsonantCount(text: string): number {
  return [...text].filter((char) => !VIRAMAS.has(char) && !VOWEL_MARKS.has(char)).length;
}

describe("remaining leftover-English and mint leaks", () => {
  it("does not treat all-caps common English or mixed-case Ok as acronyms", () => {
    const source = "CHAPTER ONE. THE TIGER WAS TAME.";
    const leftovers = leftoverEnglishWords("CHAPTER THE TIGER TAME Ok NASA", source, "CHAPTER ONE");
    assert.ok(leftovers.includes("CHAPTER"));
    assert.ok(leftovers.includes("THE"));
    assert.ok(leftovers.includes("TIGER"));
    assert.ok(leftovers.includes("TAME"));
    assert.ok(leftovers.includes("Ok"));
    assert.equal(leftovers.includes("NASA"), true);
    assert.equal(summaryHasLeftoverEnglish("NASA मिशन।", "The NASA mission launched."), false);
  });

  it("matches a title only on word boundaries", () => {
    assert.deepEqual(leftoverEnglishWords("start", "", "Art"), ["start"]);
  });

  it("treats a name after Mr. as a name rather than a sentence start", () => {
    assert.equal(summaryHasLeftoverEnglish("Bennet घर गया।", "Mr. Bennet went to the ball.", ""), false);
  });

  it("does not mint a visitor cookie for a sample opened as a document", async () => {
    const sample = await proxy(
      new NextRequest("http://127.0.0.1/samples/eidgah.txt", {
        headers: { "sec-fetch-dest": "document" },
      }),
    );
    assert.equal(sample.cookies.get("pustak_vid"), undefined);
  });
});

describe("stale summary audio", () => {
  it("clears old audio after cleanup and regenerates Listen once", async () => {
    const hash = "abcdef123456";
    saveMemoryTitle(hash, "The Tiger");
    saveMemoryExtractedText(hash, "The tiger could not be tamed.");
    saveMemoryLangSummary(hash, "bn", "বাঘটিকে tame করা যায়নি।");
    const storageHash = await summaryAudioStorageHash(hash, "bn");
    saveMemoryAudio(storageHash, [Buffer.from("old-english-audio")]);
    saveMemoryLangAudio(hash, "bn", storageHash, 1);

    const cached = await lookupBookCache(hash, "bn");
    assert.ok(cached.summary);
    assert.equal(cached.summary?.includes("tame"), false);
    assert.equal(cached.audioParts, 0);
    assert.equal(getMemoryAudioPartCount(storageHash), null);
    assert.equal(getMemoryLangAudio(hash, "bn"), null);

    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ audios: [Buffer.from("new-audio-bytes").toString("base64")] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const first = await ttsPost(
      sameOrigin("http://127.0.0.1/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileHash: hash,
          text: cached.summary,
          title: "The Tiger",
          language: "bn",
        }),
      }),
    );
    assert.equal(first.status, 200);
    const firstBody = (await first.json()) as { cached: boolean };
    assert.equal(firstBody.cached, false);
    assert.equal(calls, 1);

    const second = await ttsPost(
      sameOrigin("http://127.0.0.1/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileHash: hash,
          text: cached.summary,
          title: "The Tiger",
          language: "bn",
        }),
      }),
    );
    assert.equal(second.status, 200);
    const secondBody = (await second.json()) as { cached: boolean };
    assert.equal(secondBody.cached, true);
    assert.equal(calls, 1);
  });

  it("keeps Hindi audio when a Bengali summary is cleaned", async () => {
    const hash = "abcdef123456";
    saveMemoryTitle(hash, "The Tiger");
    saveMemoryExtractedText(hash, "The tiger could not be tamed.");
    saveMemorySummary(hash, "बाघ को tame नहीं किया जा सका।");
    saveMemoryAudio(hash, [Buffer.from("hindi-audio")]);
    saveMemoryLangSummary(hash, "bn", "বাঘটিকে tame করা যায়নি।");
    const storageHash = await summaryAudioStorageHash(hash, "bn");
    saveMemoryAudio(storageHash, [Buffer.from("bengali-audio")]);
    saveMemoryLangAudio(hash, "bn", storageHash, 1);

    const cached = await lookupBookCache(hash, "bn");
    assert.equal(cached.summary?.includes("tame"), false);
    assert.equal(getMemoryAudioPartCount(storageHash), null);
    assert.equal(getMemoryAudioPartCount(hash), 1);
  });
});

describe("phonetic transliteration", () => {
  it("keeps every cleaned word inside the target script without dropping a consonant", () => {
    const words = [
      "river",
      "voice",
      "water",
      "question",
      "queen",
      "wave",
      "very",
      "boy",
      "night",
      "tame",
      "school",
      "phone",
      "computer",
    ];
    for (const language of OUTPUT_LANGUAGE_IDS) {
      const [start, end] = SCRIPT_RANGES[language] ?? [0, 0];
      for (const word of words) {
        const cleaned = cleanUserFacingText(word, language, "", "");
        assert.equal(/[A-Za-z]/.test(cleaned), false, `${language} ${word} left Latin`);
        const chars = [...cleaned];
        assert.ok(chars.length > 0, `${language} ${word} was empty`);
        assert.equal(DEPENDENT_VOWELS.has(chars[0] ?? ""), false, `${language} ${word} starts with a dependent vowel`);
        assert.ok(
          outputConsonantCount(cleaned) >= latinConsonantCount(word),
          `${language} ${word} dropped a consonant: ${cleaned}`,
        );
        for (let index = 0; index < chars.length; index += 1) {
          const char = chars[index] ?? "";
          const code = char.codePointAt(0) ?? 0;
          assert.equal(/\p{Assigned}/u.test(char), true, `${language} ${word} has unassigned U+${code.toString(16)}`);
          assert.ok(code >= start && code <= end, `${language} ${word} left the script block`);
          const next = chars[index + 1] ?? "";
          if (VIRAMAS.has(char)) {
            assert.equal(VIRAMAS.has(next), false, `${language} ${word} has a double virama`);
            assert.equal(VOWEL_MARKS.has(next), false, `${language} ${word} has virama before a vowel`);
          }
        }
      }
    }
  });
});
