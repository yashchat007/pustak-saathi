export const SUMMARY_CHUNK_CHARS = 12_000;
export const TTS_CHUNK_CHARS = 2_500;
export const MAX_SUMMARIZE_CHARS = 24_000;
export const MAX_TTS_CHARS = 4_000;
export const MAX_BOOK_CHARS = 200_000;
export const LONG_BOOK_ASK_CHARS = 60_000;
export const MIN_SCAN_TEXT_LETTERS = 20;
export const MAYURA_MAX_CHARS = 1_000;
export const SARVAM_TRANSLATE_MAX_CHARS = 2_000;

const SENTENCE_END = /(?<=[.!?।॥])\s+/;

export function splitSentences(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }

  return normalized
    .split(SENTENCE_END)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function splitOversizedPiece(piece: string, maxChars: number): string[] {
  if (piece.length <= maxChars) {
    return [piece];
  }

  const parts: string[] = [];
  let remaining = piece;

  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars);
    const breakAt = Math.max(window.lastIndexOf(" "), window.lastIndexOf("\n"));
    const cut = breakAt >= Math.floor(maxChars * 0.5) ? breakAt : maxChars;
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) {
    parts.push(remaining);
  }

  return parts.filter((part) => part.length > 0);
}

export function chunkText(text: string, maxChars: number): string[] {
  if (maxChars < 1) {
    throw new Error("maxChars must be at least 1");
  }

  const sentences = splitSentences(text);
  if (sentences.length === 0) {
    return [];
  }

  const chunks: string[] = [];
  let current = "";

  const pushCurrent = () => {
    if (current) {
      chunks.push(current);
      current = "";
    }
  };

  for (const sentence of sentences) {
    const pieces = splitOversizedPiece(sentence, maxChars);
    for (const piece of pieces) {
      if (!current) {
        current = piece;
        continue;
      }

      const joined = `${current} ${piece}`;
      if (joined.length <= maxChars) {
        current = joined;
      } else {
        pushCurrent();
        current = piece;
      }
    }
  }

  pushCurrent();
  return chunks;
}

export function isTextUsable(text: string): boolean {
  const compact = text.replace(/\s+/g, " ").trim();
  const letters = compact.replace(/[^\p{L}\p{N}]+/gu, "");
  if (letters.length < MIN_SCAN_TEXT_LETTERS) {
    return false;
  }
  if (compact.length > 0 && letters.length / compact.length < 0.5) {
    return false;
  }

  const replacementChars = (compact.match(/\uFFFD/g) ?? []).length;
  return compact.length === 0 ? false : replacementChars / compact.length < 0.05;
}

export function fallbackExtractedText(text: string): string | null {
  const trimmed = text.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function canReuseExtractedText(
  storedLanguage: string | null | undefined,
  requestedLanguage?: string | null,
): boolean {
  if (!requestedLanguage) {
    return true;
  }
  return (storedLanguage || "hi-IN") === requestedLanguage;
}

export function splitForMayura(text: string): string[] {
  return chunkText(text, MAYURA_MAX_CHARS);
}

export function splitForSarvamTranslate(text: string): string[] {
  return chunkText(text, SARVAM_TRANSLATE_MAX_CHARS);
}

function stripJsonFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

export function safeJsonParse<T>(raw: string): T | null {
  const stripped = stripJsonFences(raw);
  try {
    return JSON.parse(stripped) as T;
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(stripped.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function joinSummaries(summaries: string[]): string {
  return summaries
    .map((summary) => summary.trim())
    .filter((summary) => summary.length > 0)
    .join("\n\n");
}

const ENGLISH_NUMBER_WORDS = new Set([
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
]);
const HINDI_ORDINALS = new Set([
  "पहला",
  "पहली",
  "पहले",
  "दूसरा",
  "दूसरी",
  "दूसरे",
  "तीसरा",
  "तीसरी",
  "तीसरे",
  "चौथा",
  "चौथी",
  "पाँचवाँ",
  "पाँचवां",
  "पांचवां",
  "पांचवाँ",
  "छठा",
  "छठी",
  "सातवाँ",
  "सातवां",
  "आठवाँ",
  "आठवां",
  "नौवाँ",
  "नौवां",
  "दसवाँ",
  "दसवां",
  "ग्यारहवाँ",
  "ग्यारहवां",
  "बारहवाँ",
  "बारहवां",
  "तेरहवाँ",
  "तेरहवां",
  "चौदहवाँ",
  "चौदहवां",
  "पंद्रहवाँ",
  "पंद्रहवां",
  "पन्द्रहवाँ",
  "पन्द्रहवां",
  "सोलहवाँ",
  "सोलहवां",
  "सत्रहवाँ",
  "सत्रहवां",
  "अठारहवाँ",
  "अठारहवां",
  "उन्नीसवाँ",
  "उन्नीसवां",
  "बीसवाँ",
  "बीसवां",
]);
const HINDI_NUMBERS = new Set([
  "एक",
  "दो",
  "तीन",
  "चार",
  "पाँच",
  "पांच",
  "छह",
  "छः",
  "सात",
  "आठ",
  "नौ",
  "दस",
  "ग्यारह",
  "बारह",
  "तेरह",
  "चौदह",
  "पंद्रह",
  "पन्द्रह",
  "सोलह",
  "सत्रह",
  "अठारह",
  "उन्नीस",
  "बीस",
]);
const ROMAN_NUMERAL = /^(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
const NUMBERED_HEADING = /^(?:\d{1,2}|[०-९]{1,2})[.)]\s+\S.{0,70}$/;

function headingCore(line: string): string {
  return line.trim().replace(/^[॥\s]+/, "").replace(/[॥\s]+$/, "").trim();
}

function firstHeadingToken(rest: string): string {
  return rest.trim().split(/\s+/)[0]?.replace(/[.:]+$/g, "") ?? "";
}

function isEnglishChapterNumber(rest: string): boolean {
  const token = firstHeadingToken(rest);
  if (!token) {
    return false;
  }
  if (/^\d+$/.test(token) || (token === token.toUpperCase() && ROMAN_NUMERAL.test(token))) {
    return true;
  }
  return ENGLISH_NUMBER_WORDS.has(token.toLowerCase());
}

function isHindiChapterNumber(rest: string): boolean {
  const token = firstHeadingToken(rest);
  if (!token) {
    return false;
  }
  return /^[०-९0-9]+$/.test(token) || HINDI_NUMBERS.has(token);
}

export function isChapterHeading(line: string): boolean {
  const trimmed = headingCore(line);
  if (!trimmed || trimmed.length > 90) {
    return false;
  }

  const chapter = trimmed.match(/^chapter\s+(.+)$/i);
  if (chapter) {
    return isEnglishChapterNumber(chapter[1] ?? "");
  }

  const part = trimmed.match(/^part\s+(.+)$/i);
  if (part) {
    return isEnglishChapterNumber(part[1] ?? "");
  }

  const hindiAfter = trimmed.match(/^अध्याय\s*[-–:.]?\s*(.+)$/);
  if (hindiAfter) {
    return isHindiChapterNumber(hindiAfter[1] ?? "");
  }

  const hindiBefore = trimmed.match(/^(\S+)\s+अध्याय(?:\s|$|[।॥].*)?$/);
  if (hindiBefore) {
    return HINDI_ORDINALS.has(hindiBefore[1] ?? "");
  }

  return false;
}

export function isNumberedHeadingLine(line: string): boolean {
  const trimmed = headingCore(line);
  return Boolean(trimmed) && trimmed.length <= 90 && NUMBERED_HEADING.test(trimmed);
}

function isBlankLine(line: string | undefined): boolean {
  return !line || line.trim().length === 0;
}

export function detectChapters(text: string): string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const headingIndexes: number[] = [];

  for (const [index, line] of lines.entries()) {
    const numberedStandalone =
      isNumberedHeadingLine(line) && isBlankLine(lines[index - 1]) && isBlankLine(lines[index + 1]);
    if (isChapterHeading(line) || numberedStandalone) {
      headingIndexes.push(index);
    }
  }

  if (headingIndexes.length < 2) {
    return [];
  }

  const chapters: string[] = [];
  for (const [order, start] of headingIndexes.entries()) {
    const end = headingIndexes[order + 1] ?? lines.length;
    const from = order === 0 ? 0 : start;
    const chapter = lines.slice(from, end).join("\n").trim();
    if (chapter) {
      chapters.push(chapter);
    }
  }

  return chapters.length >= 2 ? chapters : [];
}

export type SummaryChunkPlan = {
  chunks: string[];
  longChapter: boolean;
  usedChapters: boolean;
};

export function packNeighbouringChapters(chapters: string[], maxChars: number): string[] {
  const packed: string[] = [];
  let current = "";

  const pushCurrent = () => {
    if (current) {
      packed.push(current);
      current = "";
    }
  };

  for (const chapter of chapters) {
    if (chapter.length > maxChars) {
      pushCurrent();
      packed.push(...chunkText(chapter, maxChars));
      continue;
    }
    const joined = current ? `${current}\n\n${chapter}` : chapter;
    if (joined.length <= maxChars) {
      current = joined;
    } else {
      pushCurrent();
      current = chapter;
    }
  }

  pushCurrent();
  return packed;
}

export function groupCombineBatches(parts: string[], maxChars: number): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];

  for (const part of parts) {
    const candidate = joinSummaries([...current, part]);
    if (current.length > 0 && candidate.length > maxChars) {
      batches.push(current);
      current = [part];
    } else {
      current.push(part);
    }
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

export function normalizePageMarkers(text: string): string {
  return text.replace(/\[Page (\d+)\][ \t]+/g, "[Page $1]\n");
}

export function canonicalBookComparison(text: string): string {
  return normalizePageMarkers(text.replace(/\r\n/g, "\n").replace(/\r/g, "\n"))
    .replace(/\s+/g, " ")
    .trim();
}

export function planSummaryChunks(text: string, maxChars = SUMMARY_CHUNK_CHARS): SummaryChunkPlan {
  const normalized = normalizePageMarkers(text);
  const chapters = detectChapters(normalized);
  if (chapters.length < 2) {
    return {
      chunks: chunkText(normalized, maxChars),
      longChapter: false,
      usedChapters: false,
    };
  }

  let longChapter = false;
  for (const chapter of chapters) {
    if (chapter.length > maxChars) {
      longChapter = true;
    }
  }

  return {
    chunks: packNeighbouringChapters(chapters, maxChars),
    longChapter,
    usedChapters: true,
  };
}
