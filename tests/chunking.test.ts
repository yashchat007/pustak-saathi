import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chunkText, isTextUsable, joinSummaries, splitSentences } from "../lib/text-utils";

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
  });

  it("accepts a normal paragraph", () => {
    assert.equal(
      isTextUsable("This PDF has enough readable letters to summarize into Hindi for a reader."),
      true,
    );
  });
});

describe("joinSummaries", () => {
  it("joins non-empty summaries with blank lines", () => {
    assert.equal(joinSummaries(["पहला", "  ", "दूसरा"]), "पहला\n\nदूसरा");
  });
});
