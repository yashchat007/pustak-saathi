import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { POST as summarizePost } from "../app/api/summarize/route";
import { lookupBookCache } from "../lib/book-cache";
import { resetDbForTests } from "../lib/db";
import {
  OUTPUT_LANGUAGE_IDS,
  summaryHasLeftoverEnglish,
  summaryNeedsRewrite,
} from "../lib/languages";
import {
  getMemoryLangQuiz,
  resetMemoryCacheForTests,
  saveMemoryLangQuiz,
  saveMemoryLangSummary,
} from "../lib/memory-cache";
import { makeQuizQuestions } from "../lib/quiz";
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

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.88",
      ...(init?.headers ?? {}),
    },
  });
}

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

  it("does not return a concatenated memory quiz from the cache fallback", async () => {
    const concatenated = [...tamilQuestions, ...tamilQuestions, ...tamilQuestions];
    saveMemoryLangSummary("abcdef123456", "ta", "தமிழ் சுருக்கம்");
    saveMemoryLangQuiz("abcdef123456", "ta", concatenated);

    const cached = await lookupBookCache("abcdef123456", "ta");
    assert.equal(cached.questions, null);

    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions: tamilQuestions }) } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const quiz = await makeQuizQuestions({
      fileHash: "abcdef123456",
      summary: "தமிழ் சுருக்கம்",
      title: "ஈத்கா",
      language: "ta",
    });
    assert.equal(quiz.questions.length, 5);
    assert.equal(calls, 1);
  });

  it("keeps a saved quiz at five questions when the returned list is mutated", async () => {
    saveMemoryLangSummary("abcdef123456", "ta", "தமிழ் சுருக்கம்");
    saveMemoryLangQuiz("abcdef123456", "ta", tamilQuestions);
    const first = getMemoryLangQuiz("abcdef123456", "ta");
    assert.equal(first?.length, 5);
    first?.push(tamilQuestions[0]!);
    saveMemoryLangQuiz("abcdef123456", "ta", [...tamilQuestions, ...tamilQuestions]);

    const cached = await lookupBookCache("abcdef123456", "ta");
    assert.equal(cached.questions?.length, 5);
    assert.equal(getMemoryLangQuiz("abcdef123456", "ta")?.length, 5);

    const again = await makeQuizQuestions({
      fileHash: "abcdef123456",
      summary: "தமிழ் சுருக்கம்",
      language: "ta",
    });
    assert.equal(again.cached, true);
    assert.equal(again.questions.length, 5);
  });

  it("replaces the page quiz instead of appending when the same quiz arrives again", () => {
    let session = replaceQuizSession({ questions: tamilQuestions }, "ta");
    const afterListen = replaceQuizSession({ questions: tamilQuestions }, "ta");
    const afterEnglish = replaceQuizSession({ questions: [...tamilQuestions, ...tamilQuestions] }, "ta");
    session = afterListen;
    assert.equal(session.questions?.length, 5);
    assert.equal(afterEnglish.questions, null);
    assert.equal(quizSessionVisible(session, "ta", "தமிழ் சுருக்கம்"), true);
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

  it("uses the newly chosen language for summary and quiz status text", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const runBody = home.slice(home.indexOf("async function runSummary"), home.indexOf("async function onShowEnglish"));
    const finishBody = home.slice(home.indexOf("async function finishSummary"), home.indexOf("<main className=\"shell\">"));
    assert.match(runBody, /uiCopy\(language\)\.requestTimeout/);
    assert.match(runBody, /uiCopy\(language\)\.couldNotWriteSummary/);
    assert.doesNotMatch(runBody, /copy\.requestTimeout/);
    assert.match(finishBody, /const copy = uiCopy\(language\)/);
    assert.match(finishBody, /copy\.summaryAndQuizReady/);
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
  it("flags a stray English word and allows titles, names, and acronyms", () => {
    assert.equal(summaryHasLeftoverEnglish("বাঘটিকে tame করা যায়নি।"), true);
    assert.equal(summaryNeedsRewrite("বাঘটিকে tame করা যায়নি।", "bn"), true);
    assert.equal(summaryHasLeftoverEnglish("বাঘটিকে বশ করা যায়নি।"), false);
    assert.equal(summaryNeedsRewrite("বাঘটিকে বশ করা যায়নি।", "bn"), false);
    assert.equal(
      summaryHasLeftoverEnglish("এটি The Little Prince-এর গল্প।", "The Little Prince is a book.", "The Little Prince"),
      false,
    );
    assert.equal(summaryHasLeftoverEnglish("PDF এবং AI নিয়ে লেখা।"), false);
    assert.equal(summaryNeedsRewrite("এটি The Little Prince-এর গল্প। PDF থেকে।", "bn", "The Little Prince", "The Little Prince"), false);
  });

  it("serves a cached summary that contains The Little Prince with zero Sarvam calls", async () => {
    const summary = "এটি The Little Prince-এর গল্প। রাজকুমার একটি গ্রহে থাকত।";
    saveMemoryLangSummary("abcdef123456", "bn", summary);

    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("Sarvam should not be called for a cached title summary");
    }) as typeof fetch;

    const request = {
      text: "The Little Prince lived on a small planet.",
      fileHash: "abcdef123456",
      title: "The Little Prince",
      mode: "chunk" as const,
      final: true,
      language: "bn",
    };
    const first = await summarizeBookText(request);
    const second = await summarizeBookText(request);
    assert.equal(first.cached, true);
    assert.equal(first.summary, summary);
    assert.equal(second.summary, summary);
    assert.equal(calls, 0);

    const cached = await lookupBookCache("abcdef123456", "bn");
    assert.equal(cached.summary, summary);

    const response = await summarizePost(
      sameOrigin("http://127.0.0.1/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      }),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { cached: boolean; summary: string };
    assert.equal(body.cached, true);
    assert.equal(body.summary, summary);
    assert.equal(calls, 0);
  });

  it("rewrites a stray word like tame once, then serves the saved summary with zero paid calls", async () => {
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

    const request = {
      text: "The tiger could not be tamed.",
      fileHash: "bbbbbb123456",
      title: "The Tiger",
      mode: "chunk" as const,
      final: true,
      language: "bn",
    };
    const result = await summarizeBookText(request);
    assert.equal(calls, 2);
    assert.match(system, /English words/);
    assert.equal(result.summary, "বাঘটিকে বশ করা যায়নি।");

    const cached = await lookupBookCache("bbbbbb123456", "bn");
    assert.equal(cached.summary, "বাঘটিকে বশ করা যায়নি।");

    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("Sarvam should not be called after the summary is cached");
    }) as typeof fetch;

    const second = await summarizeBookText(request);
    const third = await summarizeBookText(request);
    assert.equal(second.cached, true);
    assert.equal(third.cached, true);
    assert.equal(second.summary, "বাঘটিকে বশ করা যায়নি।");
    assert.equal(calls, 2);

    const response = await summarizePost(
      sameOrigin("http://127.0.0.1/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      }),
    );
    assert.equal(response.status, 200);
    assert.equal(calls, 2);
  });

  it("cleans a rewrite that still contains a stray word, then reuses it with zero paid calls", async () => {
    let calls = 0;
    let rewritePrompt = "";
    globalThis.fetch = (async (_input, init) => {
      calls += 1;
      const payload = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ content?: string }> };
      if (calls === 2) {
        rewritePrompt = payload.messages?.[0]?.content ?? "";
      }
      const content = "বাঘটিকে tame করা যায়নি।";
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const request = {
      text: "The tiger could not be tamed.",
      fileHash: "cccccc123456",
      mode: "chunk" as const,
      final: true,
      language: "bn",
    };
    const result = await summarizeBookText(request);
    assert.equal(calls, 2);
    assert.match(rewritePrompt, /tame/);
    assert.equal(summaryHasLeftoverEnglish(result.summary, request.text, ""), false);
    assert.doesNotMatch(result.summary, /[A-Za-z]/);

    const cached = await lookupBookCache("cccccc123456", "bn");
    assert.equal(cached.summary, result.summary);

    const again = await summarizeBookText(request);
    assert.equal(again.cached, true);
    assert.equal(again.summary, result.summary);
    assert.equal(calls, 2);
  });
});
