import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { lookupBookCache } from "../lib/book-cache";
import { resetDbForTests } from "../lib/db";
import {
  OUTPUT_LANGUAGE_IDS,
  summaryHasLeftoverEnglish,
  summaryNeedsRewrite,
} from "../lib/languages";
import { resetMemoryCacheForTests, saveMemoryLangQuiz, saveMemoryLangSummary } from "../lib/memory-cache";
import { parseQuizValue } from "../lib/quiz-parse";
import {
  emptyQuizSession,
  quizSessionForLanguage,
  quizSessionVisible,
  replaceQuizSession,
} from "../lib/quiz-session";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { summarizeBookText } from "../lib/summarize";
import { uiCopy } from "../lib/ui-copy";

const tamilQuestions = [
  { question: "ஹாமித் யார்?", expected_answer: "ஒரு சிறுவன்" },
  { question: "அவன் எங்கே சென்றான்?", expected_answer: "திருவிழாவுக்கு" },
  { question: "அவன் என்ன வாங்கினான்?", expected_answer: "சிம்டா" },
  { question: "யார் கோபப்பட்டார்?", expected_answer: "அமீனா" },
  { question: "கதை எப்படி முடிகிறது?", expected_answer: "ஹாமித் சிம்டாவுடன் திரும்பினான்" },
];

const bengaliQuestions = [
  { question: "হামিদ কে?", expected_answer: "একটি ছেলে" },
  { question: "সে কোথায় গিয়েছিল?", expected_answer: "মেলায়" },
  { question: "সে কী কিনেছিল?", expected_answer: "চিমটা" },
  { question: "কে রেগে গিয়েছিল?", expected_answer: "আমিনা" },
  { question: "গল্প কীভাবে শেষ হয়?", expected_answer: "হামিদ চিমটা নিয়ে ফিরেছিল" },
];

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
  resetMemoryCacheForTests();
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

describe("quiz copies stay at the source", () => {
  it("rejects a concatenated quiz payload instead of keeping extra copies", () => {
    const doubled = [...tamilQuestions, ...tamilQuestions];
    assert.equal(parseQuizValue({ questions: doubled }, "ta"), null);
    assert.equal(parseQuizValue({ questions: tamilQuestions }, "ta")?.length, 5);
  });

  it("replaces the quiz session and drops the previous language", () => {
    let session = replaceQuizSession({ questions: tamilQuestions }, "ta");
    assert.equal(quizSessionVisible(session, "ta", "தமிழ் சுருக்கம்"), true);
    session = quizSessionForLanguage(session, "bn");
    assert.deepEqual(session, emptyQuizSession());
    session = replaceQuizSession({ questions: bengaliQuestions }, "bn");
    assert.equal(quizSessionVisible(session, "bn", "বাংলা সারাংশ"), true);
    assert.equal(quizSessionVisible(session, "ta", "বাংলা সারাংশ"), false);
  });

  it("does not let Listen or Show in English fetch or append a quiz", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const listenBody = home.slice(home.indexOf("async function onListen"), home.indexOf("async function onRetryAudio"));
    const englishBody = home.slice(
      home.indexOf("async function onShowEnglish"),
      home.indexOf("async function onSummarize"),
    );
    assert.doesNotMatch(listenBody, /\/api\/quiz/);
    assert.doesNotMatch(listenBody, /replaceQuiz|setQuestions/);
    assert.doesNotMatch(englishBody, /\/api\/quiz/);
    assert.doesNotMatch(englishBody, /replaceQuiz|setQuestions/);
    assert.equal((home.match(/<QuizCard/g) ?? []).length, 1);
    assert.match(home, /parseQuizValue/);
    assert.match(home, /language !== outputLanguageRef\.current/);
  });

  it("keeps Tamil and Bengali quizzes in separate language caches", async () => {
    saveMemoryLangSummary("abcdef123456", "ta", "தமிழ் சுருக்கம்");
    saveMemoryLangQuiz("abcdef123456", "ta", tamilQuestions);
    saveMemoryLangSummary("abcdef123456", "bn", "বাংলা সারাংশ");
    saveMemoryLangQuiz("abcdef123456", "bn", bengaliQuestions);

    const tamil = await lookupBookCache("abcdef123456", "ta");
    const bengali = await lookupBookCache("abcdef123456", "bn");
    assert.equal(tamil.questions?.[0]?.question, "ஹாமித் யார்?");
    assert.equal(bengali.questions?.[0]?.question, "হামিদ কে?");
    assert.notEqual(tamil.questions?.[0]?.question, bengali.questions?.[0]?.question);
  });
});

describe("language switch loads the new summary", () => {
  it("starts a new summary when the chosen language has no saved summary", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const switchBody = home.slice(
      home.indexOf("async function onOutputLanguage"),
      home.indexOf("async function onListen"),
    );
    assert.match(switchBody, /clearQuiz\(\)/);
    assert.match(switchBody, /await runSummary\(bookText, fileHash, fileName, next, gen\)/);
  });
});

describe("output language copy", () => {
  it("localizes Listen, quiz, ask, and ready messages for all 10 languages", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const quiz = await readFile(new URL("../components/QuizCard.tsx", import.meta.url), "utf8");
    const ask = await readFile(new URL("../components/AskPanel.tsx", import.meta.url), "utf8");
    const mic = await readFile(new URL("../components/MicButton.tsx", import.meta.url), "utf8");

    assert.match(home, /\{copy\.listen\}/);
    assert.match(home, /copy\.showInEnglish/);
    assert.match(home, /copy\.hideEnglish/);
    assert.match(home, /copy\.summaryAndQuizReady/);
    assert.doesNotMatch(home, />\s*Listen\s*</);
    assert.doesNotMatch(home, /Show in English/);
    assert.doesNotMatch(home, /Summary and quiz are ready/);
    assert.match(quiz, /copy\.quizTitle/);
    assert.match(quiz, /copy\.check/);
    assert.match(quiz, /copy\.next/);
    assert.doesNotMatch(quiz, />\s*Quiz\s*</);
    assert.doesNotMatch(quiz, />\s*Check\s*</);
    assert.match(ask, /copy\.ask/);
    assert.doesNotMatch(ask, />\s*Ask\s*</);
    assert.match(mic, /copy\.mic/);
    assert.doesNotMatch(mic, />\s*Mic\s*</);

    for (const id of OUTPUT_LANGUAGE_IDS) {
      const copy = uiCopy(id);
      assert.notEqual(copy.listen, "Listen");
      assert.notEqual(copy.showInEnglish, "Show in English");
      assert.notEqual(copy.quizTitle, "Quiz");
      assert.notEqual(copy.check, "Check");
      assert.notEqual(copy.next, "Next");
      assert.notEqual(copy.mic, "Mic");
      assert.notEqual(copy.ask, "Ask");
      assert.notEqual(copy.summaryAndQuizReady, "Summary and quiz are ready. Press Listen to hear the summary.");
    }
    assert.equal(uiCopy("ta").listen, "கேளுங்கள்");
    assert.equal(uiCopy("bn").showInEnglish, "ইংরেজিতে দেখুন");
  });
});

describe("leftover English in summaries", () => {
  it("flags a Bengali summary that still contains the English word tame", () => {
    assert.equal(summaryHasLeftoverEnglish("বাঘটিকে tame করা যায়নি।"), true);
    assert.equal(summaryNeedsRewrite("বাঘটিকে tame করা যায়নি।", "bn"), true);
    assert.equal(summaryHasLeftoverEnglish("বাঘটিকে বশ করা যায়নি।"), false);
    assert.equal(summaryNeedsRewrite("বাঘটিকে বশ করা যায়নি।", "bn"), false);
  });

  it("rewrites once when the first Bengali summary leaves an English word", async () => {
    let calls = 0;
    let system = "";
    globalThis.fetch = (async (_input, init) => {
      calls += 1;
      const payload = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: string }> };
      system = payload.messages?.[0]?.content ?? "";
      const content = calls === 1 ? "বাঘটিকে tame করা যায়নি।" : "বাঘটিকে বশ করা যায়নি।";
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const result = await summarizeBookText({
      text: "The tiger could not be tamed.",
      fileHash: "bbbbbb123456",
      mode: "chunk",
      final: true,
      language: "bn",
    });
    assert.equal(calls, 2);
    assert.match(system, /English words/);
    assert.equal(result.summary, "বাঘটিকে বশ করা যায়নি।");
  });

  it("does not serve a cached Bengali summary that still contains English", async () => {
    saveMemoryLangSummary("abcdef123456", "bn", "বাঘটিকে tame করা যায়নি।");
    const cached = await lookupBookCache("abcdef123456", "bn");
    assert.equal(cached.summary, null);
  });
});
