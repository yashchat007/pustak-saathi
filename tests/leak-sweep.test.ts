import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { lookupBookCache } from "../lib/book-cache";
import { resetDbForTests } from "../lib/db";
import { flowCopy } from "../lib/flow-copy";
import {
  leftoverEnglishWords,
  OUTPUT_LANGUAGE_IDS,
  summaryHasLeftoverEnglish,
  summaryHasUnexpectedDevanagari,
  summaryNeedsRewrite,
} from "../lib/languages";
import { resetMemoryCacheForTests, saveMemoryExtractedText, saveMemoryLangSummary, saveMemoryTitle } from "../lib/memory-cache";
import { askBook, resetQaMemoryForTests } from "../lib/qa";
import { makeQuizQuestions } from "../lib/quiz";
import { parseQuizValue } from "../lib/quiz-parse";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { cleanUserFacingText } from "../lib/script-clean";
import { summarizeBookText } from "../lib/summarize";
import { bilingual, uiCopy, verdictCopy } from "../lib/ui-copy";

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
  resetQaMemoryForTests();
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

describe("capitalised leftover English", () => {
  it("catches Tame at the start of a Tamil sentence", () => {
    const summary = "Tame புலியை அடக்க முடியவில்லை.";
    assert.deepEqual(leftoverEnglishWords(summary, "The tiger could not be tamed.", "The Tiger"), ["Tame"]);
    assert.equal(summaryHasLeftoverEnglish(summary, "The tiger could not be tamed.", "The Tiger"), true);
    assert.equal(summaryNeedsRewrite(summary, "ta", "The tiger could not be tamed.", "The Tiger"), true);
  });

  it("keeps a title and a source character name", () => {
    const source = "Then Hamid went to the fair. The Little Prince lived on a small planet.";
    assert.equal(
      summaryHasLeftoverEnglish("இது The Little Prince கதை. Hamid சந்தைக்குச் சென்றான்.", source, "The Little Prince"),
      false,
    );
    assert.equal(summaryHasLeftoverEnglish("the புலி tame ஆகவில்லை.", source, "The Little Prince"), true);
  });
});

describe("deterministic cleanup", () => {
  it("removes Devanagari from a Bengali summary and leftover Latin from a rewrite", () => {
    const cleaned = cleanUserFacingText("বাঘটিকে tame করা যায়নি। दो आने", "bn", "The tiger could not be tamed.");
    assert.equal(summaryHasLeftoverEnglish(cleaned, "The tiger could not be tamed."), false);
    assert.equal(summaryHasUnexpectedDevanagari(cleaned, "bn"), false);
    assert.doesNotMatch(cleaned, /tame/i);
  });

  it("serves a cleaned cached Bengali summary with zero paid calls", async () => {
    saveMemoryTitle("abcdef123456", "The Tiger");
    saveMemoryExtractedText("abcdef123456", "The tiger could not be tamed.");
    saveMemoryLangSummary("abcdef123456", "bn", "বাঘটিকে tame করা যায়নি। दो आने");
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("Sarvam should not run for a cached summary");
    }) as typeof fetch;

    const cached = await lookupBookCache("abcdef123456", "bn");
    assert.equal(calls, 0);
    assert.ok(cached.summary);
    assert.equal(summaryHasLeftoverEnglish(cached.summary ?? "", "The tiger could not be tamed.", "The Tiger"), false);
    assert.equal(summaryHasUnexpectedDevanagari(cached.summary ?? "", "bn"), false);

    const again = await summarizeBookText({
      text: "The tiger could not be tamed.",
      fileHash: "abcdef123456",
      title: "The Tiger",
      mode: "chunk",
      final: true,
      language: "bn",
    });
    assert.equal(again.cached, true);
    assert.equal(again.summary, cached.summary);
    assert.equal(calls, 0);
  });
});

describe("quiz and answer leaks", () => {
  it("rejects a Hindi quiz that is only English plus a danda", () => {
    const questions = [
      { question: "Who is the hero?।", expected_answer: "Hamid।" },
      { question: "Where did he go?।", expected_answer: "Fair।" },
      { question: "What did he buy?।", expected_answer: "Tongs।" },
      { question: "Who was angry?।", expected_answer: "Amina।" },
      { question: "How does it end?।", expected_answer: "Happy।" },
    ];
    assert.equal(parseQuizValue({ questions }, "hi"), null);
  });

  it("rejects duplicate quiz questions", () => {
    const questions = [
      { question: "ஹாமித் யார்?", expected_answer: "ஒரு சிறுவன்" },
      { question: "ஹாமித் யார்?", expected_answer: "ஒரு சிறுவன்" },
      { question: "அவன் என்ன வாங்கினான்?", expected_answer: "சிம்டா" },
      { question: "யார் கோபப்பட்டார்?", expected_answer: "அமீனா" },
      { question: "கதை எப்படி முடிகிறது?", expected_answer: "ஹாமித் திரும்பினான்" },
    ];
    assert.equal(parseQuizValue({ questions }, "ta"), null);
  });

  it("cleans leftover English from generated quiz questions", async () => {
    const leaky = [
      { question: "ஹாமித் யார்?", expected_answer: "ஒரு சிறுவன்" },
      { question: "அவன் எங்கே சென்றான்?", expected_answer: "திருவிழாவுக்கு" },
      { question: "அவன் என்ன வாங்கினான்?", expected_answer: "சிம்டா" },
      { question: "யார் கோபப்பட்டார்?", expected_answer: "அமீனா" },
      { question: "புலியை tame செய்ய முடியுமா?", expected_answer: "முடியாது" },
    ];
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions: leaky }) } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as typeof fetch;

    const quiz = await makeQuizQuestions({
      fileHash: "abcdef123456",
      summary: "புலியை அடக்க முடியவில்லை.",
      title: "புலி",
      language: "ta",
    });
    assert.equal(quiz.questions.length, 5);
    for (const question of quiz.questions) {
      assert.equal(summaryHasLeftoverEnglish(question.question, "புலியை அடக்க முடியவில்லை.", "புலி"), false);
      assert.equal(summaryHasLeftoverEnglish(question.expected_answer, "புலியை அடக்க முடியவில்லை.", "புலி"), false);
    }
  });

  it("cleans an English Q&A answer before it is returned", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "Hamid bought tongs at the fair.",
                  quote: "Hamid bought the tongs.",
                  found: true,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const result = await askBook({
      fileHash: "abcdef123456",
      question: "ஹாமித் என்ன வாங்கினான்?",
      text: "Hamid bought the tongs.",
      language: "ta",
    });
    assert.equal(summaryHasLeftoverEnglish(result.answer, "Hamid bought the tongs."), false);
    assert.equal(summaryHasUnexpectedDevanagari(result.answer, "ta"), false);
  });
});

describe("labels stay in the chosen language", () => {
  it("does not append English to verdicts or bilingual messages", () => {
    assert.equal(bilingual("சரி", "Correct"), "சரி");
    assert.equal(verdictCopy("ta", "correct"), uiCopy("ta").verdictCorrect);
    assert.doesNotMatch(verdictCopy("bn", "wrong"), /Wrong/);
    for (const id of OUTPUT_LANGUAGE_IDS) {
      assert.doesNotMatch(flowCopy(id).uploadTitle, /Upload/);
      assert.doesNotMatch(uiCopy(id).listen, /Listen/);
    }
  });

  it("keeps the home screen free of the old English status lines", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(home, /Checking for a saved summary/);
    assert.doesNotMatch(home, /Audio could not be made/);
    assert.doesNotMatch(home, /Try a sample book/);
    assert.doesNotMatch(home, /Upload a PDF/);
    assert.match(home, /clearQuiz\(\)/);
    assert.match(home, /setAudio\(null\)/);
    assert.match(home, /setEnglishSummary\(""\)/);
    assert.match(home, /browserExtract\?\.usable/);
  });
});
