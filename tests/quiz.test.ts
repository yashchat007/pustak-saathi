import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseQuizJson, parseQuizValue } from "../lib/quiz";

const validQuestions = [
  { question: "पुस्तक का मुख्य विषय क्या है?", expected_answer: "एक गाँव का पुस्तकालय" },
  { question: "नायक कौन है?", expected_answer: "राम" },
  { question: "कहानी कहाँ घटती है?", expected_answer: "गाँव में" },
  { question: "अंत में क्या होता है?", expected_answer: "पुस्तकालय खुलता है" },
  { question: "लेखक क्या सिखाना चाहता है?", expected_answer: "पढ़ने की आदत" },
];

describe("parseQuizJson", () => {
  it("accepts exactly five Hindi questions", () => {
    const parsed = parseQuizJson(JSON.stringify({ questions: validQuestions }));
    assert.ok(parsed);
    assert.equal(parsed.length, 5);
    assert.equal(parsed[0]?.expected_answer, "एक गाँव का पुस्तकालय");
  });

  it("rejects the wrong number of questions", () => {
    assert.equal(parseQuizJson(JSON.stringify({ questions: validQuestions.slice(0, 4) })), null);
    assert.equal(parseQuizJson(JSON.stringify({ questions: [...validQuestions, validQuestions[0]] })), null);
  });

  it("rejects bad JSON", () => {
    assert.equal(parseQuizJson("{not json"), null);
  });

  it("reads quiz JSON wrapped in fences or extra text", () => {
    const raw = JSON.stringify({ questions: validQuestions });
    assert.equal(parseQuizJson("```json\n" + raw + "\n```")?.length, 5);
    assert.equal(parseQuizJson("Here is the quiz:\n" + raw + "\nThanks")?.length, 5);
  });

  it("rejects English-only questions", () => {
    const english = validQuestions.map((item) => ({
      question: "What is the topic?",
      expected_answer: item.expected_answer,
    }));
    assert.equal(parseQuizValue({ questions: english }), null);
  });

  it("rejects a missing expected answer", () => {
    const broken = validQuestions.map((item, index) =>
      index === 2 ? { question: item.question, expected_answer: "" } : item,
    );
    assert.equal(parseQuizValue({ questions: broken }), null);
  });
});
