import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { chooseQaTier, parseQaJson, rankChunksBm25, splitOverlappingChunks } from "../lib/qa";

describe("chooseQaTier", () => {
  it("uses tier 1 for shorter books and tier 2 for longer books", () => {
    assert.equal(chooseQaTier("a".repeat(60_000)), 1);
    assert.equal(chooseQaTier("a".repeat(60_001)), 2);
  });
});

describe("splitOverlappingChunks", () => {
  it("makes overlapping chunks of about 800 characters", () => {
    const chunks = splitOverlappingChunks("abcdefghij".repeat(200), 800, 160);
    assert.ok(chunks.length > 1);
    assert.ok(chunks[0] && chunks[0].length <= 800);
    assert.ok((chunks[0]?.slice(-20) ?? "").length > 0);
  });
});

describe("rankChunksBm25", () => {
  it("ranks the chunk that contains the query terms first", () => {
    const ranked = rankChunksBm25("हामिद चिमटा", [
      "महमूद के पास बारह पैसे हैं।",
      "हामिद ने मेले से लोहे का चिमटा खरीदा।",
      "गाँव में ईद की तैयारियाँ हो रही हैं।",
    ]);
    assert.equal(ranked[0], "हामिद ने मेले से लोहे का चिमटा खरीदा।");
  });
});

describe("parseQaJson", () => {
  it("reads a grounded answer", () => {
    const parsed = parseQaJson('{"answer":"हामिद","quote":"हामिद प्रसन्न है","found":true}');
    assert.equal(parsed?.found, true);
    assert.equal(parsed?.answer, "हामिद");
  });

  it("reads a fenced or padded answer object", () => {
    const parsed = parseQaJson('```json\n{"answer":"हामिद","quote":"हामिद प्रसन्न है","found":true}\n```');
    assert.equal(parsed?.answer, "हामिद");
    const padded = parseQaJson('Result: {"answer":"हामिद","quote":"","found":true} done');
    assert.equal(padded?.found, true);
  });
});
