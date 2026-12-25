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

function sourceAcronyms(sourceText: string, title: string): Set<string> {
  const found = new Set<string>();
  for (const word of [...latinTokens(sourceText), ...latinTokens(title)]) {
    if (/^[A-Z0-9]{2,}$/.test(word) && /[A-Z]/.test(word)) {
      found.add(word);
    }
  }
  return found;
}

function isAllowedAcronym(word: string, sourceText: string, title: string): boolean {
  if (!/^[A-Z0-9]{2,}$/.test(word) || !/[A-Z]/.test(word)) {
    return false;
  }
  if (COMMON_ACRONYMS.has(word)) {
    return true;
  }
  if (COMMON_ENGLISH.has(word.toLowerCase())) {
    return false;
  }
  return sourceAcronyms(sourceText, title).has(word);
}

const COMMON_ENGLISH = new Set([
  "a", "an", "the", "and", "or", "but", "if", "of", "to", "in", "on", "at", "by", "for", "with", "from",
  "as", "is", "was", "are", "were", "be", "been", "being", "am", "this", "that", "these", "those", "it",
  "its", "he", "she", "they", "we", "you", "i", "his", "her", "their", "them", "him", "us", "our", "your",
  "my", "me", "not", "no", "yes", "do", "does", "did", "done", "have", "has", "had", "will", "would",
  "can", "could", "shall", "should", "may", "might", "must", "than", "then", "there", "here", "where",
  "when", "what", "which", "who", "whom", "whose", "why", "how", "all", "any", "each", "every", "few",
  "more", "most", "other", "some", "such", "only", "own", "same", "so", "too", "very", "just", "also",
  "into", "over", "after", "before", "about", "again", "once", "because", "while", "during", "without",
  "through", "between", "under", "above", "below", "up", "down", "out", "off", "away", "back", "still",
  "even", "ever", "never", "always", "often", "already", "however", "suddenly", "therefore", "though",
  "although", "until", "since", "upon", "among", "across", "along", "around", "behind", "beside",
  "tame", "tamed", "little", "prince", "tiger", "hello", "good", "bad", "big", "small", "long", "short",
  "new", "old", "first", "last", "next", "many", "much", "well", "now", "then", "come", "came", "go",
  "went", "gone", "see", "saw", "seen", "make", "made", "take", "took", "taken", "give", "gave",
  "know", "knew", "known", "think", "thought", "say", "said", "tell", "told", "look", "looked",
  "want", "wanted", "need", "needed", "like", "liked", "love", "loved", "live", "lived", "day",
  "night", "man", "woman", "boy", "girl", "child", "children", "people", "time", "year", "way",
  "life", "world", "home", "house", "book", "story", "king", "queen", "father", "mother", "friend",
  "chapter", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "part", "section", "page", "was", "were",
]);

const HONORIFICS = new Set(["mr", "mrs", "ms", "dr", "st"]);

function isSentenceOrQuoteStart(text: string, index: number): boolean {
  let cursor = index - 1;
  while (cursor >= 0 && /\s/.test(text[cursor] ?? "")) {
    cursor -= 1;
  }
  if (cursor < 0) {
    return true;
  }
  const previous = text[cursor] ?? "";
  if (previous === ".") {
    let end = cursor - 1;
    while (end >= 0 && /\s/.test(text[end] ?? "")) {
      end -= 1;
    }
    let start = end;
    while (start >= 0 && /[A-Za-z]/.test(text[start] ?? "")) {
      start -= 1;
    }
    const honorific = text.slice(start + 1, end + 1).toLowerCase();
    if (HONORIFICS.has(honorific)) {
      return false;
    }
  }
  return /[.!?\n"'“‘«]/.test(previous);
}

function appearsAsMidSentenceName(sourceText: string, lower: string): boolean {
  if (COMMON_ENGLISH.has(lower)) {
    return false;
  }
  let sawName = false;
  const pattern = new RegExp(LATIN_TOKEN.source, "g");
  let match = pattern.exec(sourceText);
  while (match) {
    const word = match[0];
    if (word.toLowerCase() === lower) {
      if (word !== word.toLowerCase() && !isSentenceOrQuoteStart(sourceText, match.index) && /^[A-Z]/.test(word)) {
        sawName = true;
      } else if (word === word.toLowerCase()) {
        return false;
      }
    }
    match = pattern.exec(sourceText);
  }
  return sawName;
}

function titleWordAllowlist(title: string): Set<string> {
  const allow = new Set<string>();
  for (const word of latinTokens(title)) {
    const lower = word.toLowerCase();
    if (/^[A-Z]/.test(word) && !COMMON_ENGLISH.has(lower)) {
      allow.add(lower);
    }
  }
  return allow;
}

function stripTitlePhrase(text: string, title: string): string {
  const phrase = title.trim();
  if (!phrase) {
    return text;
  }
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`\\b${escaped}\\b`, "gi"), " ");
}

export function sourceNameAllowlist(sourceText = "", title = ""): Set<string> {
  const allow = titleWordAllowlist(title);
  for (const word of latinTokens(sourceText)) {
    const lower = word.toLowerCase();
    if (allow.has(lower) || COMMON_ENGLISH.has(lower)) {
      continue;
    }
    if (appearsAsMidSentenceName(sourceText, lower)) {
      allow.add(lower);
    }
  }
  return allow;
}

export function leftoverEnglishWords(text: string, sourceText = "", title = ""): string[] {
  const allow = sourceNameAllowlist(sourceText, title);
  const scanned = stripTitlePhrase(text, title);
  return latinTokens(scanned).filter((word) => {
    if (isAllowedAcronym(word, sourceText, title)) {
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
