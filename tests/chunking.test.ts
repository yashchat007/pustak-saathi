import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  chunkText,
  detectChapters,
  isChapterHeading,
  isTextUsable,
  joinSummaries,
  groupCombineBatches,
  normalizePageMarkers,
  packNeighbouringChapters,
  planSummaryChunks,
  splitForMayura,
  splitSentences,
} from "../lib/text-utils";

describe("splitSentences", () => {
  it("splits English and Hindi sentence endings", () => {
    const parts = splitSentences("Hello world. यह एक वाक्य है। Next one!");
    assert.deepEqual(parts, ["Hello world.", "यह एक वाक्य है।", "Next one!"]);
  });
});

describe("chunkText", () => {
  it("keeps short text in one chunk", () => {
    assert.deepEqual(chunkText("A short book.", 100), ["A short book."]);
  });

  it("packs sentences without crossing the limit", () => {
    const chunks = chunkText("One. Two. Three. Four.", 10);
    assert.ok(chunks.length >= 2);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= 10);
    }
    assert.equal(chunks.join(" "), "One. Two. Three. Four.");
  });

  it("splits a single oversized sentence", () => {
    const chunks = chunkText("abcdefghij", 4);
    assert.deepEqual(chunks, ["abcd", "efgh", "ij"]);
  });

  it("returns no chunks for empty text", () => {
    assert.deepEqual(chunkText("   ", 20), []);
  });
});

describe("isTextUsable", () => {
  it("rejects empty or tiny extracts", () => {
    assert.equal(isTextUsable(""), false);
    assert.equal(isTextUsable("hi"), false);
    assert.equal(isTextUsable("short scan"), false);
  });

  it("accepts a normal paragraph", () => {
    assert.equal(
      isTextUsable(
        "This PDF has enough readable letters to summarize into Hindi for a reader. The village library opened at dawn and the children arrived with their books. The librarian read a story about a kind boy who shared his meal with a friend. After the story the children sat together and talked about the books they wanted to borrow next.",
      ),
      true,
    );
  });

  it("accepts a short text PDF and rejects mostly non-letter extracts", () => {
    assert.equal(isTextUsable("A short readable sentence about a library."), true);
    assert.equal(isTextUsable(`${"!@#$%^&*()_+-=[]{}".repeat(20)} library`), false);
  });
});

describe("splitForMayura", () => {
  it("splits a long summary at sentence ends under 1,000 characters", () => {
    const sentence = `${"Hindi summary sentence. ".repeat(30)}`.trim();
    const text = `${sentence} ${sentence} ${sentence}`;
    const pieces = splitForMayura(text);
    assert.ok(pieces.length >= 2);
    for (const piece of pieces) {
      assert.ok(piece.length <= 1_000);
    }
  });
});

describe("joinSummaries", () => {
  it("joins non-empty summaries with blank lines", () => {
    assert.equal(joinSummaries(["पहला", "  ", "दूसरा"]), "पहला\n\nदूसरा");
  });
});

describe("chapter detection", () => {
  it("recognizes common English and Hindi headings", () => {
    assert.equal(isChapterHeading("Chapter 1"), true);
    assert.equal(isChapterHeading("CHAPTER I"), true);
    assert.equal(isChapterHeading("अध्याय 1"), true);
    assert.equal(isChapterHeading("अध्याय १"), true);
    assert.equal(isChapterHeading("पहला अध्याय"), true);
    assert.equal(isChapterHeading("दूसरा अध्याय"), true);
    assert.equal(isChapterHeading("अध्याय एक"), true);
    assert.equal(isChapterHeading("अध्याय दो"), true);
    assert.equal(isChapterHeading("॥ अध्याय १ ॥"), true);
    assert.equal(isChapterHeading("Part One"), true);
    assert.equal(isChapterHeading("CHAPTER I."), true);
    assert.equal(isChapterHeading("CHAPTER LXI."), true);
    assert.equal(isChapterHeading("Chapter Eleven"), true);
    assert.equal(isChapterHeading("अध्याय - १"), true);
    assert.equal(isChapterHeading("अध्याय ग्यारह"), true);
    assert.equal(isChapterHeading("ग्यारहवाँ अध्याय"), true);
    assert.equal(isChapterHeading("ग्यारहवां अध्याय"), true);
    assert.equal(isChapterHeading("chapter civil war broke out"), false);
    assert.equal(isChapterHeading("Part did not"), false);
    assert.equal(isChapterHeading("chapter mix"), false);
    assert.equal(isChapterHeading("Chapter ill"), false);
    assert.equal(isChapterHeading("2. The Village Library"), false);
    assert.equal(isChapterHeading("1. Buy milk"), false);
    assert.equal(isChapterHeading("This is an ordinary sentence."), false);
  });

  it("detects Hindi chapter headings and ignores numbered lists", () => {
    const hindi = ["पहला अध्याय", "गाँव में सुबह हुई।", "दूसरा अध्याय", "बच्चे स्कूल गए।"].join("\n");
    assert.equal(detectChapters(hindi).length, 2);

    const danda = ["॥ अध्याय १ ॥", "पहला भाग।", "॥ अध्याय २ ॥", "दूसरा भाग।"].join("\n");
    assert.equal(detectChapters(danda).length, 2);

    const numberedWords = ["अध्याय एक", "शुरुआत।", "अध्याय दो", "अंत।"].join("\n");
    assert.equal(detectChapters(numberedWords).length, 2);

    const list = ["Shopping", "1. Buy milk", "2. Buy bread", "3. Buy eggs"].join("\n");
    assert.equal(detectChapters(list).length, 0);

    const standalone = ["Intro", "", "1. The Village Library", "", "The library opened.", "", "2. The Children", "", "They arrived."].join(
      "\n",
    );
    assert.equal(detectChapters(standalone).length, 2);
  });

  it("splits a book when two or more chapters are found", () => {
    const text = [
      "Chapter 1",
      "The library opened at dawn.",
      "Chapter 2",
      "The children arrived with books.",
    ].join("\n");
    const chapters = detectChapters(text);
    assert.equal(chapters.length, 2);
    assert.match(chapters[0] ?? "", /library opened/);
    assert.match(chapters[1] ?? "", /children arrived/);
  });

  it("keeps the current chunking when no chapters are found", () => {
    const plan = planSummaryChunks("One short paragraph about a village library.", 12_000);
    assert.equal(plan.usedChapters, false);
    assert.equal(plan.longChapter, false);
    assert.equal(plan.chunks.length, 1);
  });

  it("splits a long chapter into parts", () => {
    const longBody = `${"A village library story. ".repeat(20)}`;
    const text = `Chapter 1\n${longBody}\nChapter 2\nShort ending.`;
    const plan = planSummaryChunks(text, 80);
    assert.equal(plan.usedChapters, true);
    assert.equal(plan.longChapter, true);
    assert.ok(plan.chunks.length >= 3);
    for (const chunk of plan.chunks) {
      assert.ok(chunk.length <= 80);
    }
  });

  it("groups neighbouring short chapters into 12,000-character chunks", () => {
    const chapters = Array.from({ length: 40 }, (_, index) => `Chapter ${index + 1}\n${"Short chapter text. ".repeat(8)}`);
    const packed = packNeighbouringChapters(chapters, 12_000);
    assert.ok(packed.length < 40);
    assert.ok(packed.length >= 1);
    for (const chunk of packed) {
      assert.ok(chunk.length <= 12_000);
    }
    const plan = planSummaryChunks(chapters.join("\n"), 12_000);
    assert.equal(plan.usedChapters, true);
    assert.ok(plan.chunks.length < 40);
  });
});

describe("combine batches and page markers", () => {
  it("splits joined partials that exceed the 24,000-character combine limit", () => {
    const parts = Array.from({ length: 20 }, (_, index) => `${"partial summary ".repeat(90)}${index}`);
    const batches = groupCombineBatches(parts, 24_000);
    assert.ok(batches.length >= 2);
    for (const batch of batches) {
      assert.ok(batch.join("\n\n").length <= 24_000);
    }
  });

  it("normalizes old saved page markers onto their own line", () => {
    const text = "[Page 1] Chapter 1\nThe library opened.\n[Page 2] Chapter 2\nThe children arrived.";
    const normalized = normalizePageMarkers(text);
    assert.match(normalized, /\[Page 1\]\nChapter 1/);
    assert.match(normalized, /\[Page 2\]\nChapter 2/);
  });
});
