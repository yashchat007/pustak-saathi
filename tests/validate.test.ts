import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  validateAudioQuery,
  validateGradeRequest,
  validateSummarizeRequest,
  validateTtsRequest,
  validateTranslateRequest,
} from "../lib/validate";

describe("validateSummarizeRequest", () => {
  it("accepts a normal chunk request", () => {
    const result = validateSummarizeRequest({
      text: "A short chapter about a village library.",
      mode: "chunk",
      fileHash: "abcdef123456",
      final: true,
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.mode, "chunk");
      assert.equal(result.value.final, true);
    }
  });

  it("rejects empty text", () => {
    const result = validateSummarizeRequest({ text: "   ", fileHash: "abcdef123456" });
    assert.equal(result.ok, false);
  });

  it("requires a file hash", () => {
    const result = validateSummarizeRequest({ text: "Enough text to summarize." });
    assert.equal(result.ok, false);
  });

  it("rejects a bad file hash", () => {
    const result = validateSummarizeRequest({
      text: "Enough text to summarize.",
      fileHash: "not-a-hash",
    });
    assert.equal(result.ok, false);
  });

  it("rejects an unknown mode", () => {
    const result = validateSummarizeRequest({
      text: "Enough text to summarize.",
      fileHash: "abcdef123456",
      mode: "full",
    });
    assert.equal(result.ok, false);
  });
});

describe("validateTtsRequest", () => {
  it("requires text and a 12-character hash", () => {
    assert.equal(validateTtsRequest({ text: "नमस्ते", fileHash: "abcdef123456" }).ok, true);
    assert.equal(
      validateTtsRequest({ text: "नमस्ते", fileHash: "abcdef123456", purpose: "answer" }).ok,
      true,
    );
    assert.equal(validateTtsRequest({ text: "", fileHash: "abcdef123456" }).ok, false);
    assert.equal(validateTtsRequest({ text: "नमस्ते", fileHash: "xyz" }).ok, false);
  });
});

describe("validateAudioQuery", () => {
  it("parses hash and part", () => {
    const result = validateAudioQuery("abcdef123456", "0");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.part, 0);
    }
  });

  it("rejects a missing part", () => {
    assert.equal(validateAudioQuery("abcdef123456", null).ok, false);
  });
});

describe("validateGradeRequest", () => {
  it("requires the three answer fields", () => {
    assert.equal(
      validateGradeRequest({
        question: "Who?",
        expected: "Ram",
        answer: "Ram",
      }).ok,
      true,
    );
    assert.equal(validateGradeRequest({ question: "Who?" }).ok, false);
    assert.equal(
      validateGradeRequest({
        question: "Who?",
        expected: "Ram",
        answer: "a".repeat(2_001),
      }).ok,
      false,
    );
  });
});

describe("validateTranslateRequest", () => {
  it("accepts a summary longer than one Mayura call", () => {
    assert.equal(
      validateTranslateRequest({
        text: "हिंदी सारांश। ".repeat(80),
        fileHash: "abcdef123456",
      }).ok,
      true,
    );
    assert.equal(validateTranslateRequest({ text: "" }).ok, false);
  });
});
