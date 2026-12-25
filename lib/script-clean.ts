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
  ["eigh", "ए"],
  ["igh", "आइ"],
  ["tch", "च"],
  ["dge", "ज"],
  ["aa", "आ"],
  ["ee", "ई"],
  ["ea", "ई"],
  ["oo", "ऊ"],
  ["ai", "ए"],
  ["ay", "ए"],
  ["ei", "ए"],
  ["oa", "ओ"],
  ["ow", "औ"],
  ["ou", "औ"],
  ["au", "ऑ"],
  ["aw", "ऑ"],
  ["oi", "ऑय"],
  ["oy", "ऑय"],
  ["kh", "ख"],
  ["gh", "घ"],
  ["ch", "च"],
  ["jh", "झ"],
  ["th", "थ"],
  ["dh", "ध"],
  ["ph", "फ"],
  ["bh", "भ"],
  ["sh", "श"],
  ["wh", "व"],
  ["ck", "क"],
  ["qu", "क्व"],
  ["ng", "ङ"],
];

const LATIN_LETTERS: Record<string, string> = {
  a: "अ",
  b: "ब",
  c: "क",
  d: "ड",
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
  t: "ट",
  u: "उ",
  v: "व",
  w: "व",
  x: "क्स",
  y: "य",
  z: "ज",
};

const VOWEL_MATRA: Record<string, string> = {
  अ: "",
  आ: "ा",
  इ: "ि",
  ई: "ी",
  उ: "ु",
  ऊ: "ू",
  ए: "े",
  ऐ: "ै",
  ओ: "ो",
  औ: "ौ",
  ऑ: "ॉ",
};

const VOWEL_SOUNDS = new Set(Object.keys(VOWEL_MATRA));

const SCRIPT_OFFSET: Partial<Record<OutputLanguageId, number>> = {
  bn: 0x80,
  pa: 0x100,
  gu: 0x180,
  od: 0x200,
  te: 0x300,
  kn: 0x380,
  ml: 0x400,
};

const CANDRA_O_INDEPENDENT: Partial<Record<OutputLanguageId, string>> = {
  bn: "ও",
  pa: "ਓ",
  gu: "ઓ",
  od: "ଓ",
  te: "ఒ",
  kn: "ಒ",
  ml: "ഒ",
  ta: "ஒ",
};

const CANDRA_O_SIGN: Partial<Record<OutputLanguageId, string>> = {
  bn: "ো",
  pa: "ੋ",
  gu: "ો",
  od: "ୋ",
  te: "ొ",
  kn: "ೊ",
  ml: "ൊ",
  ta: "ொ",
};

function isAssignedChar(char: string): boolean {
  return /\p{Assigned}/u.test(char);
}

const SCRIPT_FALLBACKS: Partial<Record<OutputLanguageId, Record<string, string>>> = {
  bn: {
    "ऄ": "অ", "ऍ": "এ", "ऎ": "এ", "ऑ": "ও", "ऒ": "ও",
    "ऩ": "ন", "ऱ": "র", "ळ": "ল", "ऴ": "ল", "व": "ৱ",
    "ऺ": "া", "ऻ": "া", "ॅ": "ে", "ॆ": "ে", "ॉ": "ো", "ॊ": "ো",
    "क़": "ক", "ख़": "খ", "ग़": "গ", "ज़": "জ", "फ़": "ফ", "य़": "য়", "ॿ": "ব",
  },
  pa: {
    "ऄ": "ਅ", "ऋ": "ਰ", "ऌ": "ਲ", "ऍ": "ਏ", "ऎ": "ਏ", "ऑ": "ਓ", "ऒ": "ਓ",
    "ऩ": "ਨ", "ऱ": "ਰ", "ऴ": "ਲ", "ष": "ਸ਼",
    "ऺ": "ਾ", "ऻ": "ਾ", "ृ": "੍ਰ", "ॄ": "੍ਰ", "ॅ": "ੇ", "ॆ": "ੇ", "ॉ": "ੋ", "ॊ": "ੋ",
    "क़": "ਕ", "ख़": "ਖ", "ग़": "ਗ", "ज़": "ਜ", "ड़": "ਡ", "ढ़": "ਡ", "फ़": "ਫ", "य़": "ਯ",
    "ॠ": "ਰ", "ॡ": "ਲ", "ॢ": "੍ਰ", "ॣ": "੍ਰ",
  },
  gu: {
    "ऄ": "અ", "ऎ": "એ", "ऒ": "ઓ", "ऩ": "ન", "ऱ": "ર", "ऴ": "ળ",
    "ऺ": "ા", "ऻ": "ા", "ॆ": "ે", "ॊ": "ો",
    "क़": "ક", "ख़": "ખ", "ग़": "ગ", "ज़": "જ", "ड़": "ડ", "ढ़": "ઢ", "फ़": "ફ", "य़": "ય",
  },
  od: {
    "ऄ": "ଅ", "ऍ": "ଏ", "ऎ": "ଏ", "ऑ": "ଓ", "ऒ": "ଓ",
    "ऩ": "ନ", "ऱ": "ର", "ऴ": "ଳ",
    "ऺ": "ା", "ऻ": "ା", "ॅ": "େ", "ॆ": "େ", "ॉ": "ୋ", "ॊ": "ୋ",
    "क़": "କ", "ख़": "ଖ", "ग़": "ଗ", "ज़": "ଜ", "फ़": "ଫ", "य़": "ୟ",
  },
  te: {
    "ऍ": "ఎ", "ऑ": "ఒ", "ऩ": "న",
    "ऺ": "ా", "ऻ": "ా", "ॅ": "ె", "ॉ": "ొ",
    "क़": "క", "ख़": "ఖ", "ग़": "గ", "ज़": "జ", "फ़": "ఫ", "य़": "య",
  },
  kn: {
    "ऍ": "ಎ", "ऑ": "ಒ", "ऩ": "ನ", "ऴ": "ಳ",
    "ऺ": "ಾ", "ऻ": "ಾ", "ॅ": "ೆ", "ॉ": "ೊ",
    "क़": "ಕ", "ख़": "ಖ", "ग़": "ಗ", "ज़": "ಜ", "फ़": "ಫ", "य़": "ಯ",
  },
  ml: {
    "ऍ": "എ", "ऑ": "ഒ", "ॅ": "െ", "ॉ": "ൊ",
  },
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
  "\u0911": "ஒ",
  "\u0949": "ொ",
  "\u0904": "அ",
  "\u090B": "ர",
  "\u090C": "ல",
  "\u090D": "எ",
  "\u090E": "எ",
  "\u0912": "ஒ",
  "\u0929": "ந",
  "\u0931": "ர",
  "\u0933": "ள",
  "\u0934": "ழ",
  "\u0943": "ி",
  "\u0944": "ீ",
  "\u0945": "ெ",
  "\u0946": "ெ",
  "\u094A": "ொ",
  "\u0958": "க",
  "\u0959": "க",
  "\u095A": "க",
  "\u095B": "ஜ",
  "\u095C": "ட",
  "\u095D": "ட",
  "\u095E": "ப",
  "\u095F": "ய",
  "\u0960": "ர",
  "\u0961": "ல",
  "\u0962": "ி",
  "\u0963": "ீ",
};

function phoneticUnits(word: string): string[] {
  let lower = word.toLowerCase();
  if (lower.length > 2 && lower.endsWith("e") && !/[aeiou]e$/.test(lower) && /[aeiou][^aeiou]e$/.test(lower)) {
    const stem = lower.slice(0, -1);
    lower = stem.replace(/a([^aeiou])$/, "e$1").replace(/i([^aeiou])$/, "ai$1").replace(/o([^aeiou])$/, "o$1");
  }
  const units: string[] = [];
  let index = 0;
  while (index < lower.length) {
    const pair = LATIN_DIGRAPHS.find(([latin]) => lower.startsWith(latin, index));
    if (pair) {
      units.push(pair[1]);
      index += pair[0].length;
      continue;
    }
    const letter = lower[index] ?? "";
    if (/[0-9]/.test(letter)) {
      units.push(letter);
    } else if (letter === "a" && index > 0) {
      units.push("आ");
    } else if (letter === "i" && index > 0) {
      units.push("इ");
    } else {
      units.push(LATIN_LETTERS[letter] ?? "");
    }
    index += 1;
  }
  return units.filter(Boolean);
}

function isMatra(char: string): boolean {
  return /[ािीुूेैोौॉ]/.test(char);
}

function latinToDevanagari(word: string): string {
  const letters = phoneticUnits(word).flatMap((unit) => [...unit]);
  let out = "";
  for (const letter of letters) {
    if (/[0-9]/.test(letter)) {
      out += letter;
      continue;
    }
    if (VOWEL_SOUNDS.has(letter)) {
      if (!out) {
        out += letter;
        continue;
      }
      const last = out[out.length - 1] ?? "";
      if (last === "्") {
        out = `${out.slice(0, -1)}${VOWEL_MATRA[letter] ?? ""}`;
        continue;
      }
      if (VOWEL_SOUNDS.has(last) || isMatra(last)) {
        out += letter;
        continue;
      }
      out += VOWEL_MATRA[letter] ?? letter;
      continue;
    }
    if (letter === "्") {
      if (out && out[out.length - 1] !== "्") {
        out += "्";
      }
      continue;
    }
    if (out) {
      const last = out[out.length - 1] ?? "";
      if (!VOWEL_SOUNDS.has(last) && !isMatra(last) && last !== "्") {
        out += "्";
      }
    }
    out += letter;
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
      const fallback = SCRIPT_FALLBACKS[language]?.[char];
      if (fallback) {
        return fallback;
      }
      if (char === "ऑ") {
        return CANDRA_O_INDEPENDENT[language] ?? "";
      }
      if (char === "ॉ") {
        return CANDRA_O_SIGN[language] ?? "";
      }
      const code = char.codePointAt(0) ?? 0;
      if (code < 0x0900 || code > 0x097f || code === 0x0964 || code === 0x0965) {
        return char;
      }
      const mapped = String.fromCodePoint(code + offset);
      if (script.test(mapped) && isAssignedChar(mapped)) {
        return mapped;
      }
      return "";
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
