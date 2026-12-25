export const OUTPUT_LANGUAGE_IDS = [
  "hi",
  "bn",
  "ta",
  "te",
  "gu",
  "kn",
  "ml",
  "mr",
  "pa",
  "od",
] as const;

export type OutputLanguageId = (typeof OUTPUT_LANGUAGE_IDS)[number];

export type OutputLanguage = {
  id: OutputLanguageId;
  englishName: string;
  nativeName: string;
  ttsCode: string;
  sttCode: string;
  dictateCode: string;
  translateCode: string;
  docCode: string;
  speaker: string;
  script: RegExp;
};

export const DEVANAGARI_SCRIPT = /[\u0900-\u0963\u0966-\u097F]/;

export const DOC_LANGUAGE_CODES = [
  "en-IN",
  "hi-IN",
  "bn-IN",
  "ta-IN",
  "te-IN",
  "gu-IN",
  "kn-IN",
  "ml-IN",
  "mr-IN",
  "pa-IN",
  "od-IN",
] as const;

export type DocLanguageCode = (typeof DOC_LANGUAGE_CODES)[number];

export const DEFAULT_OUTPUT_LANGUAGE: OutputLanguageId = "hi";

export const OUTPUT_LANGUAGES: Record<OutputLanguageId, OutputLanguage> = {
  hi: {
    id: "hi",
    englishName: "Hindi",
    nativeName: "हिन्दी",
    ttsCode: "hi-IN",
    sttCode: "hi-IN",
    dictateCode: "hi-IN",
    translateCode: "hi-IN",
    docCode: "hi-IN",
    speaker: "roopa_hi_narration",
    script: /[\u0900-\u097F]/,
  },
  bn: {
    id: "bn",
    englishName: "Bengali",
    nativeName: "বাংলা",
    ttsCode: "bn-IN",
    sttCode: "bn-IN",
    dictateCode: "bn-IN",
    translateCode: "bn-IN",
    docCode: "bn-IN",
    speaker: "roopa_bn_conversational",
    script: /[\u0980-\u09FF]/,
  },
  ta: {
    id: "ta",
    englishName: "Tamil",
    nativeName: "தமிழ்",
    ttsCode: "ta-IN",
    sttCode: "ta-IN",
    dictateCode: "ta-IN",
    translateCode: "ta-IN",
    docCode: "ta-IN",
    speaker: "meenakshi_ta_narration",
    script: /[\u0B80-\u0BFF]/,
  },
  te: {
    id: "te",
    englishName: "Telugu",
    nativeName: "తెలుగు",
    ttsCode: "te-IN",
    sttCode: "te-IN",
    dictateCode: "te-IN",
    translateCode: "te-IN",
    docCode: "te-IN",
    speaker: "kavitha_te_narration",
    script: /[\u0C00-\u0C7F]/,
  },
  gu: {
    id: "gu",
    englishName: "Gujarati",
    nativeName: "ગુજરાતી",
    ttsCode: "gu-IN",
    sttCode: "gu-IN",
    dictateCode: "gu-IN",
    translateCode: "gu-IN",
    docCode: "gu-IN",
    speaker: "pooja_gu_conversational",
    script: /[\u0A80-\u0AFF]/,
  },
  kn: {
    id: "kn",
    englishName: "Kannada",
    nativeName: "ಕನ್ನಡ",
    ttsCode: "kn-IN",
    sttCode: "kn-IN",
    dictateCode: "kn-IN",
    translateCode: "kn-IN",
    docCode: "kn-IN",
    speaker: "chaitra_kn_narration",
    script: /[\u0C80-\u0CFF]/,
  },
  ml: {
    id: "ml",
    englishName: "Malayalam",
    nativeName: "മലയാളം",
    ttsCode: "ml-IN",
    sttCode: "ml-IN",
    dictateCode: "ml-IN",
    translateCode: "ml-IN",
    docCode: "ml-IN",
    speaker: "anagha_ml_companion",
    script: /[\u0D00-\u0D7F]/,
  },
  mr: {
    id: "mr",
    englishName: "Marathi",
    nativeName: "मराठी",
    ttsCode: "mr-IN",
    sttCode: "mr-IN",
    dictateCode: "mr-IN",
    translateCode: "mr-IN",
    docCode: "mr-IN",
    speaker: "mrunal_mr_narration",
    script: /[\u0900-\u097F]/,
  },
  pa: {
    id: "pa",
    englishName: "Punjabi",
    nativeName: "ਪੰਜਾਬੀ",
    ttsCode: "pa-IN",
    sttCode: "pa-IN",
    dictateCode: "pa-IN",
    translateCode: "pa-IN",
    docCode: "pa-IN",
    speaker: "harpreet_pa_narration",
    script: /[\u0A00-\u0A7F]/,
  },
  od: {
    id: "od",
    englishName: "Odia",
    nativeName: "ଓଡ଼ିଆ",
    ttsCode: "od-IN",
    sttCode: "od-IN",
    dictateCode: "or-IN",
    translateCode: "od-IN",
    docCode: "od-IN",
    speaker: "debasish_or_narration",
    script: /[\u0B00-\u0B7F]/,
  },
};

export function isOutputLanguageId(value: unknown): value is OutputLanguageId {
  return typeof value === "string" && (OUTPUT_LANGUAGE_IDS as readonly string[]).includes(value);
}

export function parseOutputLanguage(value: unknown): OutputLanguageId {
  return isOutputLanguageId(value) ? value : DEFAULT_OUTPUT_LANGUAGE;
}

export function outputLanguage(value: unknown): OutputLanguage {
  return OUTPUT_LANGUAGES[parseOutputLanguage(value)];
}

export function languageHasScript(text: string, language: OutputLanguageId): boolean {
  return OUTPUT_LANGUAGES[language].script.test(text);
}

export function languageFromQuestionText(text: string): OutputLanguageId {
  for (const id of OUTPUT_LANGUAGE_IDS) {
    if (id === "hi" || id === "mr") {
      continue;
    }
    if (OUTPUT_LANGUAGES[id].script.test(text)) {
      return id;
    }
  }
  if (OUTPUT_LANGUAGES.hi.script.test(text)) {
    return "hi";
  }
  return DEFAULT_OUTPUT_LANGUAGE;
}

export function summaryButtonLabel(language: OutputLanguageId): string {
  return `Get ${OUTPUT_LANGUAGES[language].englishName} summary`;
}

export function summaryHeading(language: OutputLanguageId): string {
  return `${OUTPUT_LANGUAGES[language].englishName} summary`;
}

export function languageUsesDevanagari(language: OutputLanguageId): boolean {
  return language === "hi" || language === "mr";
}

export function hasDevanagari(text: string): boolean {
  return DEVANAGARI_SCRIPT.test(text);
}

export function summaryHasUnexpectedDevanagari(text: string, language: OutputLanguageId): boolean {
  return !languageUsesDevanagari(language) && hasDevanagari(text);
}

const LATIN_TOKEN = /[A-Za-z][A-Za-z0-9]*/g;
const COMMON_ACRONYMS = new Set(["AI", "API", "CSS", "GPS", "HTML", "ID", "JSON", "OK", "PDF", "TTS", "TV", "URL", "USB"]);

function latinTokens(text: string): string[] {
  return text.match(LATIN_TOKEN) ?? [];
}

function isAcronym(word: string): boolean {
  return COMMON_ACRONYMS.has(word.toUpperCase()) || (/^[A-Z0-9]{2,}$/.test(word) && /[A-Z]/.test(word));
}

const COMMON_ENGLISH = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "if",
  "of",
  "to",
  "in",
  "on",
  "at",
  "by",
  "for",
  "with",
  "from",
  "as",
  "is",
  "was",
  "are",
  "were",
  "be",
  "been",
  "this",
  "that",
  "these",
  "those",
  "it",
  "its",
  "he",
  "she",
  "they",
  "we",
  "you",
  "his",
  "her",
  "their",
  "not",
  "no",
  "yes",
  "tame",
  "tamed",
]);

function appearsOnlyAsName(sourceText: string, lower: string): boolean {
  let sawName = false;
  for (const word of latinTokens(sourceText)) {
    if (word.toLowerCase() !== lower) {
      continue;
    }
    if (isAcronym(word) || /^[A-Z]/.test(word)) {
      sawName = true;
      continue;
    }
    return false;
  }
  return sawName;
}

export function sourceNameAllowlist(sourceText = "", title = ""): Set<string> {
  const allow = new Set<string>();
  for (const word of latinTokens(title)) {
    if (word.length >= 1) {
      allow.add(word.toLowerCase());
    }
  }
  for (const word of latinTokens(sourceText)) {
    const lower = word.toLowerCase();
    if (allow.has(lower) || COMMON_ENGLISH.has(lower)) {
      continue;
    }
    if ((isAcronym(word) || /^[A-Z]/.test(word)) && appearsOnlyAsName(sourceText, lower)) {
      allow.add(lower);
    }
  }
  return allow;
}

export function leftoverEnglishWords(text: string, sourceText = "", title = ""): string[] {
  const allow = sourceNameAllowlist(sourceText, title);
  return latinTokens(text).filter((word) => {
    if (word.length < 2 && word.toLowerCase() !== "a") {
      return false;
    }
    if (isAcronym(word)) {
      return false;
    }
    if (allow.has(word.toLowerCase())) {
      return false;
    }
    return true;
  });
}

export function summaryHasLeftoverEnglish(text: string, sourceText = "", title = ""): boolean {
  return leftoverEnglishWords(text, sourceText, title).length >= 1;
}

export function summaryNeedsRewrite(
  text: string,
  language: OutputLanguageId,
  sourceText = "",
  title = "",
): boolean {
  return summaryHasUnexpectedDevanagari(text, language) || summaryHasLeftoverEnglish(text, sourceText, title);
}

export function isDocLanguageCode(value: unknown): value is DocLanguageCode {
  return typeof value === "string" && (DOC_LANGUAGE_CODES as readonly string[]).includes(value);
}

export function parseDocLanguage(value: unknown): DocLanguageCode {
  if (isDocLanguageCode(value)) {
    return value;
  }
  if (isOutputLanguageId(value)) {
    return OUTPUT_LANGUAGES[value].docCode as DocLanguageCode;
  }
  return "hi-IN";
}

export function annaExample(language: OutputLanguageId): string {
  const examples: Record<OutputLanguageId, string> = {
    hi: "दो आने",
    bn: "দুই আনা",
    ta: "இரண்டு அணா",
    te: "రెండు అణాలు",
    gu: "બે આના",
    kn: "ಎರಡು ಆಣೆ",
    ml: "രണ്ട് അണ",
    mr: "दोन आणे",
    pa: "ਦੋ ਆਨੇ",
    od: "ଦୁଇ ଅଣା",
  };
  return examples[language];
}
