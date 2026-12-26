import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { POST as bookCachePost } from "../app/api/book-cache/route";
import { POST as summarizePost } from "../app/api/summarize/route";
import { POST as translatePost } from "../app/api/translate/route";
import { findSupportingSentence } from "../lib/qa";
import {
  getBookPosition,
  getCompletedChapters,
  markChapterCompleted,
  saveBookPosition,
  toggleChapterCompleted,
} from "../components/reading-goal";
import { rememberExtractedText, storedExtractedTextMatches } from "../lib/book-cache";
import { localizedChapterTitle, parseBookIntoChapters, READER_PAGE_MAX_CHARS, splitPageIntoParagraphs } from "../lib/chapters";
import { sha256PrefixFromText } from "../lib/hash";
import { OUTPUT_LANGUAGE_IDS } from "../lib/languages";
import { readerCopy } from "../lib/reader-copy";
import { resetSampleIndexForTests, sampleTextForHash } from "../lib/samples";
import { canonicalBookComparison, normalizePageMarkers } from "../lib/text-utils";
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

describe("sample book CRLF/LF matching fix", () => {
  it("accepts both LF and CRLF variants of Eidgah and Pride and Prejudice", async () => {
    resetSampleIndexForTests();
    for (const file of ["eidgah.txt", "pride-and-prejudice.txt"]) {
      const raw = await readFile(path.join(process.cwd(), "public", "samples", file), "utf8");
      const lf = normalizePageMarkers(raw.trim().replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
      const crlf = normalizePageMarkers(lf.replace(/\n/g, "\r\n"));
      const lfHash = await sha256PrefixFromText(lf);
      const crlfHash = await sha256PrefixFromText(crlf);

      const sampleFromLf = await sampleTextForHash(lfHash);
      const sampleFromCrlf = await sampleTextForHash(crlfHash);
      assert.ok(sampleFromLf, `${file} LF hash should match sample index`);
      assert.ok(sampleFromCrlf, `${file} CRLF hash should match sample index`);
      assert.equal(canonicalBookComparison(lf), canonicalBookComparison(crlf));

      await rememberExtractedText(lfHash, lf, file === "eidgah.txt" ? "hi-IN" : "en-IN");
      assert.equal(await storedExtractedTextMatches(lfHash, crlf), true);
      assert.equal(await storedExtractedTextMatches(lfHash, lf.replace(/\n\n/g, " ")), true);

      const cacheRes = await bookCachePost(
        sameOrigin("http://127.0.0.1/api/book-cache", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hash: lfHash, extractedText: crlf }),
        }),
      );
      assert.equal(cacheRes.status, 200);

      const sumRes = await summarizePost(
        sameOrigin("http://127.0.0.1/api/summarize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileHash: lfHash,
            text: "completely mismatched tampered text",
            mode: "chunk",
            final: true,
            language: "hi",
          }),
        }),
      );
      assert.equal(sumRes.status, 400);
    }
  });
});

describe("chapter engine and pagination", () => {
  it("parses a 15-chapter book into separate chapters and paginates long pages", () => {
    const longPara = "This is a calm, rich literary sentence designed to test reader pagination cleanly. ".repeat(18);
    const chaptersRaw = Array.from({ length: 15 }, (_, idx) => {
      return `Chapter ${idx + 1}\n\n${longPara}\n\n${longPara}\n\n${longPara}`;
    }).join("\n\n");

    const parsed = parseBookIntoChapters(chaptersRaw);
    assert.equal(parsed.hasRealChapters, true);
    assert.equal(parsed.chapters.length, 15);
    assert.ok(parsed.totalPages >= 30);
    for (const chapter of parsed.chapters) {
      assert.ok(chapter.title.startsWith("Chapter "));
      for (const page of chapter.pages) {
        assert.ok(page.length <= READER_PAGE_MAX_CHARS + 50, `page length ${page.length} exceeded bound`);
        assert.equal(/\[Page\s+\d+\]/i.test(page), false);
      }
    }
  });

  it("splits Eidgah into 4 readable sections without [Page N] markers", async () => {
    const raw = await readFile(path.join(process.cwd(), "public", "samples", "eidgah.txt"), "utf8");
    const parsed = parseBookIntoChapters(raw);
    assert.equal(parsed.chapters.length, 4);
    for (const ch of parsed.chapters) {
      for (const page of ch.pages) {
        assert.equal(/\[Page\s+\d+\]/i.test(page), false);
        const split = splitPageIntoParagraphs(page);
        assert.ok(split.paragraphs.length >= 1);
        assert.ok(split.totalSentences >= 1);
      }
    }
  });
});

describe("readerCopy localization and guardrails", () => {
  it("covers all 10 languages with zero em dashes and zero forbidden branding", () => {
    for (const lang of OUTPUT_LANGUAGE_IDS) {
      const c = readerCopy(lang);
      for (const [key, value] of Object.entries(c)) {
        assert.equal(typeof value, "string", `${lang}.${key} must be a string`);
        assert.ok(value.trim().length > 0, `${lang}.${key} must be non-empty`);
        assert.equal(value.includes("—"), false, `${lang}.${key} must not contain em dash`);
        assert.equal(/smriti/i.test(value), false, `${lang}.${key} must not contain forbidden word`);
      }
    }
  });
});

describe("reading-goal chapter completion and position helpers", () => {
  it("handles missing optional fields cleanly without throwing", () => {
    const legacyState = { goalMinutes: 10 as const, dailyMinutes: {}, lastBook: null };
    assert.equal(getBookPosition(legacyState, "abc123def456"), null);
    assert.deepEqual(getCompletedChapters(legacyState, "abc123def456"), []);
    assert.equal(typeof markChapterCompleted, "function");
    assert.equal(typeof toggleChapterCompleted, "function");
    assert.equal(typeof saveBookPosition, "function");
  });
});

describe("localized section headings and on-demand page translation", () => {
  it("localizes generated Section N headings across all 10 languages", async () => {
    const raw = await readFile(path.join(process.cwd(), "public", "samples", "eidgah.txt"), "utf8");
    const parsed = parseBookIntoChapters(raw);
    const sec4 = parsed.chapters[3];
    assert.ok(sec4);
    for (const lang of OUTPUT_LANGUAGE_IDS) {
      const copy = readerCopy(lang);
      const heading = localizedChapterTitle(sec4, copy);
      assert.equal(heading, `${copy.sectionLabel} 4`);
      assert.equal(/^Section\s+\d+$/i.test(heading), false, `${lang} heading should not be English Section N`);
    }
  });

  it("rejects oversized page translation (>2,200 chars) on /api/translate", async () => {
    const res = await translatePost(
      sameOrigin("http://127.0.0.1/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "a".repeat(2_300),
          purpose: "page",
          sourceLanguage: "en-IN",
          targetLanguage: "hi",
          language: "hi",
        }),
      }),
    );
    assert.equal(res.status, 400);
  });

  it("does not split supporting quotes on abbreviations like Mr., Mrs., Ms., or Dr.", () => {
    const excerpt =
      '"My dear Mr. Bennet," said his lady to him one day, "have you heard that Netherfield Park is let at last?" "But it is," returned she; "for Mrs. Long has just been here, and she told me all about it."';
    const quote = findSupportingSentence(excerpt, ["Mrs. Long", "Netherfield Park"]);
    assert.ok(quote.includes("Mrs. Long has just been here"), `unexpected split quote: ${quote}`);
    assert.equal(quote.trim().endsWith("Mr."), false);
    assert.equal(quote.trim().endsWith("Mrs."), false);
  });
});
