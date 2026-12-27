import { detectChapters, normalizePageMarkers } from "./text-utils";

export const READER_PAGE_TARGET_CHARS = 1_650;
export const READER_PAGE_MAX_CHARS = 2_000;

export type BookChapter = {
  index: number;
  title: string;
  generatedKind?: "chapter" | "section";
  generatedNumber?: number;
  rawText: string;
  displayText: string;
  pages: string[];
  estimatedMinutes: number;
  startPageLabel?: number;
};

export function localizedChapterTitle(
  chapter: BookChapter,
  labels: { chapterLabel: string; sectionLabel: string },
): string {
  if (chapter.generatedKind === "chapter" && chapter.generatedNumber) {
    return `${labels.chapterLabel} ${chapter.generatedNumber}`;
  }
  if (chapter.generatedKind === "section" && chapter.generatedNumber) {
    return `${labels.sectionLabel} ${chapter.generatedNumber}`;
  }
  return chapter.title;
}

export type ParsedBook = {
  chapters: BookChapter[];
  hasRealChapters: boolean;
  totalPages: number;
};

function stripPageMarkers(text: string): string {
  return text
    .replace(/\[Page\s+\d+\]\s*/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function firstPageMarker(text: string): number | undefined {
  const match = text.match(/\[Page\s+(\d+)\]/i);
  if (!match) {
    return undefined;
  }
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function estimateReadingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 180));
}

function splitLongParagraph(paragraph: string, maxChars: number): string[] {
  if (paragraph.length <= maxChars) {
    return [paragraph];
  }
  const sentences = paragraph
    .split(/(?<=[।॥.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 1) {
    const out: string[] = [];
    let rest = paragraph;
    while (rest.length > maxChars) {
      const slice = rest.slice(0, maxChars);
      const cut = Math.max(slice.lastIndexOf(" "), slice.lastIndexOf("\n"));
      const idx = cut >= Math.floor(maxChars * 0.5) ? cut : maxChars;
      out.push(rest.slice(0, idx).trim());
      rest = rest.slice(idx).trim();
    }
    if (rest) {
      out.push(rest);
    }
    return out;
  }

  const out: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const next = current ? `${current} ${sentence}` : sentence;
    if (current && next.length > maxChars) {
      out.push(current);
      current = sentence;
    } else {
      current = next;
    }
  }
  if (current) {
    out.push(current);
  }
  return out;
}

export function paginateChapterText(
  displayText: string,
  targetChars = READER_PAGE_TARGET_CHARS,
  maxChars = READER_PAGE_MAX_CHARS,
): string[] {
  const cleaned = displayText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!cleaned) {
    return [];
  }

  const rawParagraphs = cleaned
    .split(/\n{2,}/)
    .map((para) => para.trim())
    .filter(Boolean);

  const units: string[] = [];
  for (const para of rawParagraphs) {
    units.push(...splitLongParagraph(para, maxChars));
  }

  const pages: string[] = [];
  let current = "";

  for (const unit of units) {
    if (!current) {
      current = unit;
      continue;
    }
    const joined = `${current}\n\n${unit}`;
    if (joined.length <= maxChars && (current.length < targetChars || joined.length <= targetChars + 260)) {
      current = joined;
    } else {
      pages.push(current);
      current = unit;
    }
  }
  if (current) {
    pages.push(current);
  }

  return pages.length > 0 ? pages : [cleaned];
}

function splitByPageMarkers(normalizedText: string): Array<{ pageNum: number; text: string }> {
  const regex = /(?:^|\n)\[Page\s+(\d+)\]\s*/gi;
  const matches: Array<{ pageNum: number; start: number; bodyStart: number }> = [];
  let match: RegExpExecArray | null = regex.exec(normalizedText);
  while (match) {
    matches.push({
      pageNum: Number(match[1]) || matches.length + 1,
      start: match.index,
      bodyStart: match.index + match[0].length,
    });
    match = regex.exec(normalizedText);
  }

  if (matches.length < 2) {
    return [];
  }

  const sections: Array<{ pageNum: number; text: string }> = [];
  for (let i = 0; i < matches.length; i += 1) {
    const current = matches[i];
    const nextStart = matches[i + 1]?.start ?? normalizedText.length;
    const body = normalizedText.slice(current.bodyStart, nextStart).trim();
    if (body) {
      sections.push({ pageNum: current.pageNum, text: body });
    }
  }
  return sections;
}

function deriveChapterTitle(rawText: string, index: number, isSection: boolean): string {
  const cleaned = stripPageMarkers(rawText);
  const firstLine = cleaned
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);

  if (firstLine && firstLine.length <= 72 && !/[।.!?]$/.test(firstLine)) {
    return firstLine;
  }
  if (
    firstLine &&
    firstLine.length <= 80 &&
    /^(chapter|part|अध्याय|भाग)\b/i.test(firstLine)
  ) {
    return firstLine;
  }
  if (isSection) {
    return `Section ${index + 1}`;
  }
  return `Chapter ${index + 1}`;
}

export function parseBookIntoChapters(rawBookText: string): ParsedBook {
  const normalized = normalizePageMarkers(
    rawBookText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim(),
  );
  if (!normalized) {
    return { chapters: [], hasRealChapters: false, totalPages: 0 };
  }

  const detected = detectChapters(normalized);
  if (detected.length >= 2) {
    const chapters: BookChapter[] = detected.map((rawChunk, idx) => {
      const displayText = stripPageMarkers(rawChunk);
      const pages = paginateChapterText(displayText);
      return {
        index: idx,
        title: deriveChapterTitle(rawChunk, idx, false),
        generatedKind: /^Chapter \d+$/i.test(deriveChapterTitle(rawChunk, idx, false)) ? "chapter" : undefined,
        generatedNumber: idx + 1,
        rawText: rawChunk,
        displayText,
        pages: pages.length > 0 ? pages : [displayText],
        estimatedMinutes: estimateReadingMinutes(displayText),
        startPageLabel: firstPageMarker(rawChunk),
      };
    });
    return {
      chapters,
      hasRealChapters: true,
      totalPages: chapters.reduce((sum, ch) => sum + ch.pages.length, 0),
    };
  }

  const pageSections = splitByPageMarkers(normalized);
  if (pageSections.length >= 2) {
    const chapters: BookChapter[] = pageSections.map((sec, idx) => {
      const displayText = stripPageMarkers(sec.text);
      const pages = paginateChapterText(displayText);
      const lineTitle = displayText
        .split("\n")
        .map((l) => l.trim())
        .find(Boolean);
      const hasShortTitle =
        Boolean(lineTitle) &&
        (lineTitle?.length ?? 0) <= 56 &&
        displayText.includes("\n") &&
        !/[।.!?]$/.test(lineTitle ?? "");
      return {
        index: idx,
        title: hasShortTitle && lineTitle ? lineTitle : `Section ${sec.pageNum}`,
        generatedKind: hasShortTitle && lineTitle ? undefined : "section",
        generatedNumber: sec.pageNum,
        rawText: `[Page ${sec.pageNum}]\n${sec.text}`,
        displayText,
        pages: pages.length > 0 ? pages : [displayText],
        estimatedMinutes: estimateReadingMinutes(displayText),
        startPageLabel: sec.pageNum,
      };
    });
    return {
      chapters,
      hasRealChapters: false,
      totalPages: chapters.reduce((sum, ch) => sum + ch.pages.length, 0),
    };
  }

  const displayText = stripPageMarkers(normalized);
  const pages = paginateChapterText(displayText);
  if (pages.length <= 1) {
    return {
      chapters: [
        {
          index: 0,
          title: deriveChapterTitle(normalized, 0, true),
          generatedKind: /^Section \d+$/i.test(deriveChapterTitle(normalized, 0, true)) ? "section" : undefined,
          generatedNumber: 1,
          rawText: normalized,
          displayText,
          pages: pages.length > 0 ? pages : [displayText],
          estimatedMinutes: estimateReadingMinutes(displayText),
          startPageLabel: firstPageMarker(normalized) ?? 1,
        },
      ],
      hasRealChapters: false,
      totalPages: Math.max(1, pages.length),
    };
  }

  const chapters: BookChapter[] = pages.map((pageText, idx) => ({
    index: idx,
    title: `Section ${idx + 1}`,
    generatedKind: "section",
    generatedNumber: idx + 1,
    rawText: pageText,
    displayText: pageText,
    pages: [pageText],
    estimatedMinutes: estimateReadingMinutes(pageText),
    startPageLabel: idx + 1,
  }));
  return {
    chapters,
    hasRealChapters: false,
    totalPages: chapters.length,
  };
}

export type ReaderSentence = {
  text: string;
  globalIdx: number;
  startRatio: number;
  endRatio: number;
};

export type ReaderParagraph = {
  index: number;
  text: string;
  isHeading: boolean;
  sentences: ReaderSentence[];
};

const READER_ABBR_TOKEN = "\uE001";
const READER_ABBR_PATTERN = /\b(Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr)\./gi;

function splitParagraphSentences(text: string): string[] {
  const protectedText = text.replace(READER_ABBR_PATTERN, `$1${READER_ABBR_TOKEN}`);
  const pieces = protectedText
    .split(/(?<=[।॥.!?]["”’']?)\s+(?![a-z])/)
    .map((s) => s.replaceAll(READER_ABBR_TOKEN, ".").trim())
    .filter(Boolean);
  return pieces.length > 0 ? pieces : [text];
}

function sentenceSpeakWeight(text: string, isHeading: boolean): number {
  const clean = text.replace(/\s+/g, " ").trim();
  const baseChars = Math.max(4, clean.length);
  // Headings and sentence endings have natural TTS pauses (~12-16 chars of speech duration)
  const pauseWeight = isHeading ? 16 : 12;
  return baseChars + pauseWeight;
}

export function splitPageIntoParagraphs(pageText: string): {
  paragraphs: ReaderParagraph[];
  totalSentences: number;
} {
  const rawParagraphs = pageText
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const expanded: string[] = [];
  for (const block of rawParagraphs) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 2 && lines[0].length <= 54 && !/[।.!?]$/.test(lines[0])) {
      expanded.push(lines[0], lines[1]);
    } else if (lines.length > 1 && lines.every((l) => l.length <= 48 && !/[।.!?]$/.test(l))) {
      expanded.push(...lines);
    } else {
      expanded.push(lines.join(" "));
    }
  }

  let globalIdx = 0;
  const rawEntries: Array<{
    index: number;
    text: string;
    isHeading: boolean;
    pieces: Array<{ text: string; globalIdx: number; weight: number }>;
  }> = [];

  let totalWeight = 0;
  for (let index = 0; index < expanded.length; index += 1) {
    const text = expanded[index] ?? "";
    const isHeading =
      index <= 1 &&
      text.length <= 58 &&
      !/[।.!?,;"”]$/.test(text) &&
      text.split(/\s+/).length <= 8;
    const pieces = splitParagraphSentences(text).map((piece) => {
      const weight = sentenceSpeakWeight(piece, isHeading);
      totalWeight += weight;
      const item = { text: piece, globalIdx, weight };
      globalIdx += 1;
      return item;
    });
    rawEntries.push({ index, text, isHeading, pieces });
  }

  const denom = Math.max(1, totalWeight);
  let cursor = 0;
  const paragraphs: ReaderParagraph[] = rawEntries.map((entry) => ({
    index: entry.index,
    text: entry.text,
    isHeading: entry.isHeading,
    sentences: entry.pieces.map((piece) => {
      const startRatio = cursor / denom;
      cursor += piece.weight;
      const endRatio = cursor / denom;
      return {
        text: piece.text,
        globalIdx: piece.globalIdx,
        startRatio,
        endRatio,
      };
    }),
  }));

  return { paragraphs, totalSentences: globalIdx };
}

export function sentenceIndexForAudioRatio(
  pageInfo: { paragraphs: ReaderParagraph[]; totalSentences: number },
  ratio: number,
): number | null {
  if (pageInfo.totalSentences <= 0) {
    return null;
  }
  const clamped = Math.min(1, Math.max(0, ratio));
  let lastIdx = 0;
  for (const para of pageInfo.paragraphs) {
    for (const sentence of para.sentences) {
      lastIdx = sentence.globalIdx;
      if (clamped < sentence.endRatio) {
        return sentence.globalIdx;
      }
    }
  }
  return lastIdx;
}
