import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, it } from "node:test";
import { resetDbForTests } from "../lib/db";
import {
  askBook,
  findSupportingSentence,
  looksLikeNotFoundAnswer,
  normalizeQaResult,
  rankChunksBm25,
  readCachedAskAnswer,
  resetQaMemoryForTests,
  verifyQuoteInSource,
} from "../lib/qa";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { uiCopy } from "../lib/ui-copy";

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetDbForTests();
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

describe("Ask the Book grounding and Indic tokenization", () => {
  it("preserves Indic vowel marks when ranking Devanagari chunks for chimta question", () => {
    const chunks = [
      "महमूद के पास बारह पैसे हैं और मोहसिन के पास पन्द्रह पैसे हैं।",
      "हामिद ने लोहे की दुकान से तीन पैसे में चिमटा खरीदा क्योंकि दादी की उँगलियाँ तवे से जल जाती थीं।",
      "गाँव में ईदगाह जाने की तैयारियाँ हो रही हैं और सब प्रसन्न हैं।",
    ];
    const ranked = rankChunksBm25("हामिद ने चिमटा क्यों खरीदा?", chunks);
    assert.equal(ranked[0], chunks[1]);
  });

  it("includes the chimta climax passage in the built-in Eidgah sample book", async () => {
    const eidgah = await readFile(new URL("../public/samples/eidgah.txt", import.meta.url), "utf8");
    assert.match(eidgah, /चिमटा/);
    assert.match(eidgah, /दादी/);
    assert.match(eidgah, /उँगलियाँ|हाथ/);
    assert.match(eidgah, /तीन पैसे/);
  });

  it("never returns a hallucinated answer or fake quote when found is false", async () => {
    const source = "हामिद लोहे की दुकान पर रुकता है। तुम्हारी उँगलियाँ तवे से जल जाती थीं, इसलिए मैंने इसे लिया।";
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "हामिद ने चिमटा इसलिए खरीदा ताकि वह अपनी दादी के जलते हुए हाथ बचा सके।",
                  quote: "दाल-रोटी तो आटे की है, चिमटा कैसा?",
                  found: false,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const result = await askBook({
      fileHash: "aaaa1111bbbb",
      question: "हामिद ने चिमटा क्यों खरीदा?",
      text: source,
      language: "hi",
    });

    assert.equal(result.found, false);
    assert.equal(result.quote, "");
    assert.equal(result.answer, uiCopy("hi").answerNotInBook);
    assert.doesNotMatch(result.answer, /जलते हुए हाथ/);
  });

  it("promotes an over-conservative found=false answer when backed by a verbatim source quote", async () => {
    const source =
      "मेले में घूमते हुए हामिद लोहे की दुकान पर रुकता है। तुम्हारी उँगलियाँ तवे से जल जाती थीं, इसलिए मैंने इसे लिया।";
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "हामिद ने दादी की उँगलियाँ तवे से जलने से बचाने के लिए चिमटा खरीदा।",
                  quote: "तुम्हारी उँगलियाँ तवे से जल जाती थीं, इसलिए मैंने इसे लिया।",
                  found: false,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const result = await askBook({
      fileHash: "cccc2222dddd",
      question: "हामिद ने चिमटा क्यों खरीदा?",
      text: source,
      language: "hi",
    });

    assert.equal(result.found, true);
    assert.equal(result.quote, "तुम्हारी उँगलियाँ तवे से जल जाती थीं, इसलिए मैंने इसे लिया।");
    assert.match(result.answer, /चिमटा खरीदा/);
  });

  it("recovers the verbatim supporting sentence when a found=true quote is paraphrased", async () => {
    const source =
      "रमजान के पूरे तीस रोजों के बाद आज ईद आयी है। तवे से रोटियाँ उतारती हैं, तो हाथ जल जाता है। दुकानदार तीन पैसे में चिमटा दे देता है।";
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "हामिद ने तीन पैसे में चिमटा खरीदा ताकि दादी के हाथ न जलें।",
                  quote: "दादी के हाथ रोटियाँ उतारते समय जल जाते थे",
                  found: true,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const result = await askBook({
      fileHash: "eeee3333ffff",
      question: "हामिद ने चिमटा क्यों खरीदा?",
      text: source,
      language: "hi",
    });

    assert.equal(result.found, true);
    assert.equal(verifyQuoteInSource(result.quote, source), result.quote);
    assert.ok(result.quote.length > 0);
  });

  it("heals contradictory cached entries and detects not-found phrases cleanly", async () => {
    const source = "It is a truth universally acknowledged that a single man in possession of a good fortune must be in want of a wife.";
    const healed = normalizeQaResult(
      {
        answer: "The book does not contain this answer.",
        quote: "completely fabricated passage",
        found: true,
      },
      source,
      "hi",
      "What happened on Mars?",
    );
    assert.equal(healed.found, false);
    assert.equal(healed.quote, "");
    assert.equal(healed.answer, uiCopy("hi").answerNotInBook);
    assert.equal(looksLikeNotFoundAnswer("This is not mentioned in the book.", "hi"), true);
    assert.equal(findSupportingSentence(source, ["Mars", "spaceship", "astronaut"]), "");

    const cachedMiss = await readCachedAskAnswer({
      fileHash: "000011112222",
      question: "unasked",
      text: source,
      language: "hi",
    });
    assert.equal(cachedMiss, null);
  });

  it("returns clean localized not-found state for out-of-book Hindi and English questions", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "This answer is not found in the book.",
                  quote: "",
                  found: false,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const outHi = await askBook({
      fileHash: "1234abcd5678",
      question: "चाँद पर कौन गया था?",
      text: "हामिद ने तीन पैसे में चिमटा खरीदा।",
      language: "hi",
    });
    assert.equal(outHi.found, false);
    assert.equal(outHi.quote, "");
    assert.equal(outHi.answer, uiCopy("hi").answerNotInBook);

    const outTa = await askBook({
      fileHash: "1234abcd5678",
      question: "Who landed on Mars?",
      text: "Mr. Bennet lived with his family.",
      language: "ta",
    });
    assert.equal(outTa.found, false);
    assert.equal(outTa.quote, "");
    assert.equal(outTa.answer, uiCopy("ta").answerNotInBook);
  });

  it("instructs Sarvam to keep quote verbatim in original book script for cross-language Ask", async () => {
    let sentSystem = "";
    const prideSnippet =
      'Mrs. Long says that Netherfield is taken by a young man of large fortune from the north of England. "What is his name?" "Bingley."';
    globalThis.fetch = (async (_input, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { messages?: Array<{ role?: string; content?: string }> };
      sentSystem = payload.messages?.find((m) => m.role === "system")?.content ?? "";
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  answer: "நெதர்ஃபீல்ட் பூங்காவை பிங்லி வாடகைக்கு எடுத்தார்.",
                  quote: "Mrs. Long says that Netherfield is taken by a young man of large fortune from the north of England.",
                  found: true,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const result = await askBook({
      fileHash: "9876fedc5432",
      question: "நெதர்ஃபீல்ட் பூங்காவை யார் வாடகைக்கு எடுத்தார்?",
      text: prideSnippet,
      language: "ta",
    });

    assert.match(sentSystem, /never translate quote/i);
    assert.equal(result.found, true);
    assert.equal(
      result.quote,
      "Mrs. Long says that Netherfield is taken by a young man of large fortune from the north of England.",
    );
    assert.equal(verifyQuoteInSource(result.quote, prideSnippet), result.quote);
  });
});

describe("component state and race-condition guards", () => {
  it("renders Ask answer and not-found states mutually exclusively with request guards", async () => {
    const ask = await readFile(new URL("../components/AskPanel.tsx", import.meta.url), "utf8");
    assert.match(ask, /\{answer\.found \? \(/);
    assert.match(ask, /ask-not-found/);
    assert.match(ask, /askInFlightRef/);
    assert.match(ask, /askAbortRef/);
    assert.match(ask, /ttsAbortRef/);
    assert.match(ask, /mountedRef/);
    assert.match(ask, /if \(!answer\?\.found \|\| !answer\.answer/);
  });

  it("pauses audio on cleanup, restarts multi-part replay from part 0, and reloads on error", async () => {
    const player = await readFile(new URL("../components/AudioPlayer.tsx", import.meta.url), "utf8");
    assert.match(player, /audio\?\.pause\(\)/);
    assert.match(player, /atEnd && parts > 1 && part > 0/);
    assert.match(player, /setPart\(0\)/);
    assert.match(player, /audio\.load\(\)/);
  });

  it("guards QuizCard against double-submit and post-unmount updates", async () => {
    const quiz = await readFile(new URL("../components/QuizCard.tsx", import.meta.url), "utf8");
    assert.match(quiz, /checkingRef/);
    assert.match(quiz, /mountedRef/);
  });

  it("clears fileName in HomeApp whenever upload or sample validation fails", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const clearMatches = home.match(/setFileName\(undefined\)/g) ?? [];
    assert.ok(clearMatches.length >= 6, `Expected >= 6 setFileName(undefined) guards, got ${clearMatches.length}`);
  });
});
