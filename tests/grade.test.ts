import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  answerCapturesPartOfIdea,
  answersMatchExactly,
  gradeAnswer,
  parseGradeJson,
  parseGradeVerdict,
  resetGradeMemoryForTests,
} from "../lib/grade";

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

afterEach(() => {
  resetGradeMemoryForTests();
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) {
    delete process.env.SARVAM_API_KEY;
  } else {
    process.env.SARVAM_API_KEY = originalKey;
  }
});

describe("answersMatchExactly", () => {
  it("matches after trimming", () => {
    assert.equal(answersMatchExactly("  राम  ", "राम"), true);
    assert.equal(answersMatchExactly("राम", "श्याम"), false);
  });

  it("ignores a trailing question mark", () => {
    assert.equal(answersMatchExactly("राम", "राम?"), true);
  });
});

describe("parseGradeVerdict", () => {
  it("accepts mixed-case and Hindi labels", () => {
    assert.equal(parseGradeVerdict("Partly"), "partly");
    assert.equal(parseGradeVerdict("आंशिक"), "partly");
  });
});

describe("parseGradeJson", () => {
  it("reads a verdict object", () => {
    assert.equal(parseGradeJson('{"verdict":"partly"}'), "partly");
    assert.equal(parseGradeJson('{"verdict":"maybe"}'), null);
  });

  it("reads a fenced or padded verdict object", () => {
    assert.equal(parseGradeJson('```json\n{"verdict":"correct"}\n```'), "correct");
    assert.equal(parseGradeJson('Verdict: {"verdict":"wrong"}'), "wrong");
  });
});

describe("gradeAnswer", () => {
  it("returns correct without calling Sarvam when the answer matches", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      throw new Error("fetch should not run");
    }) as typeof fetch;

    const result = await gradeAnswer({
      question: "नायक कौन है?",
      expected: "राम",
      answer: "  राम ",
    });
    assert.deepEqual(result, { verdict: "correct" });
    assert.equal(calls, 0);
  });

  it("uses Prism when it returns a verdict", async () => {
    process.env.SARVAM_API_KEY = "test-key";
    const urls: string[] = [];
    globalThis.fetch = (async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ answers: { grade: { choice: "partly" } } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const result = await gradeAnswer({
      question: "नायक कौन है?",
      expected: "राम",
      answer: "राम और सीता",
    });
    assert.deepEqual(result, { verdict: "partly" });
    assert.deepEqual(urls, ["https://api.sarvam.ai/v2/systemone"]);
  });

  it("falls back to sarvam-105b when Prism fails", async () => {
    process.env.SARVAM_API_KEY = "test-key";
    const urls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/v2/systemone")) {
        return new Response("nope", { status: 500 });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"verdict":"wrong"}' } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const result = await gradeAnswer({
      question: "नायक कौन है?",
      expected: "राम",
      answer: "श्याम",
    });
    assert.deepEqual(result, { verdict: "wrong" });
    assert.deepEqual(urls, [
      "https://api.sarvam.ai/v2/systemone",
      "https://api.sarvam.ai/v1/chat/completions",
    ]);
  });

  it("returns partly when a Pride and Prejudice answer captures the marriage idea", async () => {
    process.env.SARVAM_API_KEY = "test-key";
    const urls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/v2/systemone")) {
        return new Response(JSON.stringify({ answers: { grade: { choice: "wrong" } } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"verdict":"wrong"}' } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const expected = "एक अमीर कुंवारे पुरुष को पत्नी की आवश्यकता होती है";
    const answer = "कोई शादी होगी?";
    assert.equal(answerCapturesPartOfIdea(expected, answer), true);
    assert.equal(answerCapturesPartOfIdea(expected, "koi shaadi hogi"), true);
    assert.equal(
      answerCapturesPartOfIdea("अमीर कुंवारे आदमी को पत्नी की ज़रूरत होती है", "koi shaadi hogi"),
      true,
    );

    const result = await gradeAnswer({
      question: "एक सर्वमान्य सत्य क्या माना जाता है?",
      expected,
      answer,
    });
    assert.deepEqual(result, { verdict: "partly" });
    assert.deepEqual(urls, [
      "https://api.sarvam.ai/v2/systemone",
      "https://api.sarvam.ai/v1/chat/completions",
    ]);
  });
});

describe("answerCapturesPartOfIdea", () => {
  it("keeps unrelated answers wrong even if they share one common word", () => {
    const expected = "अमीर कुंवारे आदमी को पत्नी चाहिए";
    assert.equal(answerCapturesPartOfIdea(expected, "आदमी सूरज देखता है"), false);
    assert.equal(answerCapturesPartOfIdea(expected, "सूरज पूरब से उगता है"), false);
  });

  it("does not mark a short expected answer partly from one shared word", () => {
    assert.equal(answerCapturesPartOfIdea("एक अमीर आदमी", "अमीर"), false);
  });
});
