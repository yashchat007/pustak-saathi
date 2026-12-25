import type { QuizQuestion } from "./contracts";
import {
  DEVANAGARI_SCRIPT,
  languageUsesDevanagari,
  leftoverEnglishWords,
  outputLanguage,
  parseOutputLanguage,
  summaryHasUnexpectedDevanagari,
  summaryNeedsRewrite,
  type OutputLanguageId,
} from "./languages";

const LATIN_WORD = /[A-Za-z][A-Za-z0-9]*/g;
const DEVANAGARI_RUN = /[\u0900-\u0963\u0966-\u097F]+/g;

const LATIN_DIGRAPHS: Array<[string, string]> = [
  ["tion", "शन"],
  ["ough", "ओ"],
  ["augh", "ऑ"],
  ["aa", "आ"],
  ["ee", "ई"],
  ["oo", "ऊ"],
  ["ai", "ऐ"],
  ["au", "औ"],
  ["kh", "ख"],
  ["gh", "घ"],
  ["ch", "च"],
  ["jh", "झ"],
  ["th", "थ"],
  ["dh", "ध"],
  ["ph", "फ"],
  ["bh", "भ"],
  ["sh", "श"],
  ["ng", "ङ"],
];

const LATIN_LETTERS: Record<string, string> = {
  a: "अ",
  b: "ब",
  c: "क",
  d: "द",
  e: "ए",
  f: "फ",
  g: "ग",
  h: "ह",
  i: "इ",
  j: "ज",
  k: "क",
  l: "ल",
  m: "म",
  n: "न",
  o: "ओ",
  p: "प",
  q: "क",
  r: "र",
  s: "स",
  t: "त",
  u: "उ",
  v: "व",
  w: "व",
  x: "क्स",
  y: "य",
  z: "ज",
};

const SCRIPT_OFFSET: Partial<Record<OutputLanguageId, number>> = {
  bn: 0x80,
  pa: 0x100,
  gu: 0x180,
  od: 0x200,
  te: 0x300,
  kn: 0x380,
  ml: 0x400,
};

const TAMIL_FROM_DEVANAGARI: Record<string, string> = {
  "\u0905": "அ",
  "\u0906": "ஆ",
  "\u0907": "இ",
  "\u0908": "ஈ",
  "\u0909": "உ",
  "\u090A": "ஊ",
  "\u090F": "எ",
  "\u0910": "ஐ",
  "\u0913": "ஒ",
  "\u0914": "ஔ",
  "\u0915": "க",
  "\u0916": "க",
  "\u0917": "க",
  "\u0918": "க",
  "\u0919": "ங",
  "\u091A": "ச",
  "\u091B": "ச",
  "\u091C": "ஜ",
  "\u091D": "ஜ",
  "\u091E": "ஞ",
  "\u091F": "ட",
  "\u0920": "ட",
  "\u0921": "ட",
  "\u0922": "ட",
  "\u0923": "ண",
  "\u0924": "த",
  "\u0925": "த",
  "\u0926": "த",
  "\u0927": "த",
  "\u0928": "ந",
  "\u092A": "ப",
  "\u092B": "ப",
  "\u092C": "ப",
  "\u092D": "ப",
  "\u092E": "ம",
  "\u092F": "ய",
  "\u0930": "ர",
  "\u0932": "ல",
  "\u0935": "வ",
  "\u0936": "ஶ",
  "\u0937": "ஷ",
  "\u0938": "ஸ",
  "\u0939": "ஹ",
  "\u093E": "ா",
  "\u093F": "ி",
  "\u0940": "ீ",
  "\u0941": "ு",
  "\u0942": "ூ",
  "\u0947": "ே",
  "\u0948": "ை",
  "\u094B": "ோ",
  "\u094C": "ௌ",
  "\u094D": "்",
  "\u0902": "ஂ",
  "\u0903": "ஃ",
};

function latinToDevanagari(word: string): string {
  const lower = word.toLowerCase();
  let index = 0;
  let out = "";
  while (index < lower.length) {
    const pair = LATIN_DIGRAPHS.find(([latin]) => lower.startsWith(latin, index));
    if (pair) {
      out += pair[1];
      index += pair[0].length;
      continue;
    }
    const letter = lower[index] ?? "";
    if (/[0-9]/.test(letter)) {
      out += letter;
    } else {
      out += LATIN_LETTERS[letter] ?? "";
    }
    index += 1;
  }
  return out || "अ";
}

function devanagariToLanguage(text: string, language: OutputLanguageId): string {
  if (languageUsesDevanagari(language)) {
    return text;
  }
  if (language === "ta") {
    return [...text].map((char) => TAMIL_FROM_DEVANAGARI[char] ?? "").join("");
  }
  const offset = SCRIPT_OFFSET[language] ?? 0;
  const script = outputLanguage(language).script;
  return [...text]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      if (code < 0x0900 || code > 0x097f || code === 0x0964 || code === 0x0965) {
        return char;
      }
      const mapped = String.fromCodePoint(code + offset);
      return script.test(mapped) ? mapped : "";
    })
    .join("");
}

function transliterateLatinWord(word: string, language: OutputLanguageId): string {
  return devanagariToLanguage(latinToDevanagari(word), language);
}

export function cleanUserFacingText(
  text: string,
  languageRaw: unknown,
  sourceText = "",
  title = "",
): string {
  const language = parseOutputLanguage(languageRaw);
  const leftovers = new Set(leftoverEnglishWords(text, sourceText, title).map((word) => word.toLowerCase()));
  let cleaned = text.replace(LATIN_WORD, (word) => {
    if (!leftovers.has(word.toLowerCase())) {
      return word;
    }
    return transliterateLatinWord(word, language);
  });
  if (summaryHasUnexpectedDevanagari(cleaned, language)) {
    cleaned = cleaned.replace(DEVANAGARI_RUN, (run) => devanagariToLanguage(run, language));
  }
  if (summaryNeedsRewrite(cleaned, language, sourceText, title) || (language !== "hi" && language !== "mr" && DEVANAGARI_SCRIPT.test(cleaned))) {
    cleaned = cleaned.replace(LATIN_WORD, (word) => {
      if (leftoverEnglishWords(word, sourceText, title).length === 0) {
        return word;
      }
      return transliterateLatinWord(word, language);
    });
    if (!languageUsesDevanagari(language)) {
      cleaned = cleaned.replace(DEVANAGARI_RUN, (run) => devanagariToLanguage(run, language));
    }
  }
  return cleaned;
}

export function cleanQuizQuestions(
  questions: QuizQuestion[],
  languageRaw: unknown,
  sourceText = "",
  title = "",
): QuizQuestion[] {
  return questions.map((question) => ({
    question: cleanUserFacingText(question.question, languageRaw, sourceText, title),
    expected_answer: cleanUserFacingText(question.expected_answer, languageRaw, sourceText, title),
  }));
}

export function rewriteInstruction(
  text: string,
  languageRaw: unknown,
  sourceText = "",
  title = "",
): string {
  const language = parseOutputLanguage(languageRaw);
  const words = [...new Set(leftoverEnglishWords(text, sourceText, title))];
  const parts = [
    `Rewrite the entire summary in ${outputLanguage(language).nativeName} script only.`,
  ];
  if (words.length > 0) {
    parts.push(
      `Translate or transliterate these exact leftover words into ${outputLanguage(language).nativeName} script: ${words.join(", ")}.`,
    );
  }
  if (summaryHasUnexpectedDevanagari(text, language)) {
    parts.push("Remove every Devanagari letter and write those words in the target script.");
  }
  parts.push("Do not leave English words in the summary.");
  return parts.join(" ");
}
