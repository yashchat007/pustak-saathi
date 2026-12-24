export const SUMMARY_CHUNK_CHARS = 12_000;
export const TTS_CHUNK_CHARS = 2_500;
export const MAX_SUMMARIZE_CHARS = 24_000;
export const MAX_TTS_CHARS = 4_000;
export const MAX_BOOK_CHARS = 200_000;
export const MIN_USEFUL_TEXT_CHARS = 40;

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
  if (compact.length < MIN_USEFUL_TEXT_CHARS) {
    return false;
  }

  const letters = compact.replace(/[^\p{L}\p{N}]+/gu, "");
  if (letters.length < MIN_USEFUL_TEXT_CHARS / 2) {
    return false;
  }

  const replacementChars = (compact.match(/\uFFFD/g) ?? []).length;
  return replacementChars / compact.length < 0.05;
}

export function safeJsonParse<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function joinSummaries(summaries: string[]): string {
  return summaries
    .map((summary) => summary.trim())
    .filter((summary) => summary.length > 0)
    .join("\n\n");
}
