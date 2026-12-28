import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { sentenceIndexForAudioRatio, splitPageIntoParagraphs } from "@/lib/chapters";
import {
  findSupportingSentence,
  normalizeQaResult,
  rankChunksBm25,
  transliterateDevanagariToLatin,
} from "@/lib/qa";

const PRIDE_TEXT = readFileSync(
  path.join(process.cwd(), "public", "samples", "pride-and-prejudice.txt"),
  "utf8",
);

test("transliterates Devanagari proper nouns cleanly to Latin", () => {
  assert.ok(transliterateDevanagariToLatin("नेदरफील्ड").includes("nedar"));
  assert.equal(transliterateDevanagariToLatin("पार्क"), "park");
  assert.ok(transliterateDevanagariToLatin("बिंगली").includes("bingal"));
});

test("ranks the Netherfield Park / Bingley chunk first for a Hindi question on an English book", () => {
  const chunks = [
    "Chapter 12. The weather in London was cold and rainy throughout November with heavy fog.",
    "Chapter 14. Elizabeth walked along the garden path reading a letter from her sister Jane.",
    'Chapter 2. "Why, my dear, you must know, Mrs. Long says that Netherfield Park is taken by a young man of large fortune named Bingley."',
    "Chapter 19. Dinner was served at six o'clock in the dining room with roasted fowl.",
  ];

  const ranked = rankChunksBm25("नेदरफील्ड पार्क में कौन आया है?", chunks, 2);
  assert.ok(ranked[0]?.includes("Netherfield Park"));
  assert.ok(ranked[0]?.includes("Bingley"));
});

test("recovers the verbatim English supporting sentence for a Hindi answer about Netherfield Park and Bingley", () => {
  const recovered = findSupportingSentence(PRIDE_TEXT, [
    "नेदरफील्ड पार्क में बिंगली नामक एक धनी अविवाहित युवक आया है।",
    "नेदरफील्ड पार्क में कौन आया है?",
  ]);
  assert.ok(recovered.toLowerCase().includes("netherfield"));
});

test("preserves grounded Bingley answer and verbatim quote in normalizeQaResult", () => {
  const result = normalizeQaResult(
    {
      answer: "नेदरफील्ड पार्क में बिंगली नामक एक धनी अविवाहित युवक आया है।",
      quote: "Mrs. Long says that Netherfield is taken by a young man of large fortune from the north of England",
      found: true,
    },
    PRIDE_TEXT,
    "hi",
    "नेदरफील्ड पार्क में कौन आया है?",
  );
  assert.equal(result.found, true);
  assert.ok(result.answer.includes("बिंगली"));
  assert.ok(result.quote.includes("Netherfield"));
});

test("protects Mr./Mrs. abbreviations and weights sentence spans by spoken length", () => {
  const page2 = [
    '"Do you not want to know who has taken it?" cried his wife impatiently.',
    '"Why, my dear, you must know, Mrs. Long says that Netherfield is taken by a young man of large fortune from the north of England; that he came down on Monday in a chaise and four to see the place, and was so much delighted with it, that he agreed with Mr. Morris immediately; that he is to take possession before Michaelmas, and some of his servants are to be in the house by the end of next week."',
    '"What is his name?"',
    '"Bingley."',
  ].join("\n\n");

  const info = splitPageIntoParagraphs(page2);
  assert.equal(info.totalSentences, 4);
  const sentences = info.paragraphs.flatMap((p) => p.sentences);

  assert.ok(sentences[1]?.text.includes("Mrs. Long"));
  assert.ok(sentences[1]?.text.includes("Mr. Morris"));

  const longSpan = (sentences[1]?.endRatio ?? 0) - (sentences[1]?.startRatio ?? 0);
  const shortSpan = (sentences[3]?.endRatio ?? 0) - (sentences[3]?.startRatio ?? 0);
  assert.ok(longSpan > shortSpan * 8);

  assert.equal(sentenceIndexForAudioRatio(info, 0.5), 1);
  assert.equal(sentenceIndexForAudioRatio(info, 0.98), 3);
});

test("boosts sentences containing matched transliterated entity tokens over adjacent lines", () => {
  const source = [
    "Mrs. Bennet told her husband that a young man had arrived in the neighbourhood.",
    "Mrs. Long says that Netherfield Park is taken by a young man of large fortune from the north of England.",
  ].join(" ");

  const recovered = findSupportingSentence(source, [
    "नेदरफील्ड पार्क में कौन आया है?",
    "नेदरफील्ड पार्क एक धनी युवक ने लिया है।",
  ]);
  assert.ok(recovered.includes("Netherfield Park"));
  assert.ok(recovered.includes("fortune"));
});

test("defers Recap/Quiz summary fetch on language switch when Companion Drawer is closed", () => {
  const homeApp = readFileSync(path.join(process.cwd(), "components", "HomeApp.tsx"), "utf8");
  assert.match(
    homeApp,
    /const shouldFetchSummary =\s*hadSummary && drawerOpen && \(drawerTab === "recap" \|\| drawerTab === "quiz"\);/,
  );
  const audioDeck = readFileSync(path.join(process.cwd(), "components", "BottomAudioDeck.tsx"), "utf8");
  assert.ok(audioDeck.includes("const playTimerRef = useRef<number | null>(null);"));
  assert.ok(audioDeck.includes("if (!mountedRef.current || controller.signal.aborted)"));
});
