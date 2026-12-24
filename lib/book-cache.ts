import { getMemoryAudioPartCount } from "./audio-store";
import { getCachedBook, saveExtractedText } from "./cache";
import type { BookCacheResponse } from "./contracts";
import {
  getMemoryEnglishSummary,
  getMemoryExtractedText,
  getMemoryQuiz,
  getMemorySummary,
  saveMemoryExtractedText,
} from "./memory-cache";
import { parseQuizValue } from "./quiz";
import { normalizePageMarkers } from "./text-utils";

export async function lookupBookCache(fileHash: string): Promise<BookCacheResponse> {
  const cached = await getCachedBook(fileHash);
  const summary = cached?.summary_hi?.trim() || getMemorySummary(fileHash);
  const summaryEn = cached?.summary_en?.trim() || getMemoryEnglishSummary(fileHash);
  const questions = parseQuizValue(cached?.quiz_json) ?? getMemoryQuiz(fileHash);
  const audioParts =
    (cached?.audio_parts && cached.audio_parts > 0 ? cached.audio_parts : null) ??
    getMemoryAudioPartCount(fileHash) ??
    0;
  const rawExtracted = cached?.extracted_text?.trim() || getMemoryExtractedText(fileHash);
  const extractedText = rawExtracted ? normalizePageMarkers(rawExtracted) : null;

  return {
    summary: summary || null,
    summaryEn: summaryEn || null,
    extractedText: extractedText || null,
    audioParts,
    questions,
  };
}

export async function lookupExtractedText(fileHash: string): Promise<string | null> {
  const cached = await lookupBookCache(fileHash);
  return cached.extractedText;
}

export async function rememberExtractedText(fileHash: string, extractedText: string): Promise<void> {
  const text = extractedText.trim();
  if (!fileHash || !text) {
    return;
  }
  await saveExtractedText(fileHash, text);
  saveMemoryExtractedText(fileHash, text);
}
