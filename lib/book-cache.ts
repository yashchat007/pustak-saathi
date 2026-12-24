import { clearMemoryAudio, getMemoryAudioPartCount } from "./audio-store";
import { getCachedBook, invalidateDerivedBookCache, saveExtractedText } from "./cache";
import type { BookCacheResponse } from "./contracts";
import {
  clearMemoryDerivedBookCache,
  getMemoryEnglishSummary,
  getMemoryExtractedLanguage,
  getMemoryExtractedText,
  getMemoryQuiz,
  getMemorySummary,
  saveMemoryExtractedText,
} from "./memory-cache";
import { parseQuizValue } from "./quiz";
import { canReuseExtractedText, normalizePageMarkers } from "./text-utils";

export { canReuseExtractedText };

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
  const extractedLanguage = cached?.extracted_language?.trim() || getMemoryExtractedLanguage(fileHash);

  return {
    summary: summary || null,
    summaryEn: summaryEn || null,
    extractedText: extractedText || null,
    extractedLanguage: extractedLanguage || null,
    audioParts,
    questions,
  };
}

export async function lookupExtractedText(
  fileHash: string,
  requestedLanguage?: string | null,
): Promise<string | null> {
  const cached = await lookupBookCache(fileHash);
  if (!cached.extractedText || !canReuseExtractedText(cached.extractedLanguage, requestedLanguage)) {
    return null;
  }
  return cached.extractedText;
}

function storedLanguageOrHindi(language: string | null | undefined): string {
  return language?.trim() || "hi-IN";
}

export async function rememberExtractedText(
  fileHash: string,
  extractedText: string,
  language?: string | null,
): Promise<void> {
  const text = extractedText.trim();
  if (!fileHash || !text) {
    return;
  }

  const cached = await lookupBookCache(fileHash);
  const storedText = cached.extractedText?.trim() || "";
  const nextText = normalizePageMarkers(text);
  const textChanged = Boolean(storedText) && storedText !== nextText;
  const languageChanged =
    Boolean(language) && Boolean(storedText) && storedLanguageOrHindi(cached.extractedLanguage) !== language;
  if (textChanged || languageChanged) {
    await invalidateDerivedBookCache(fileHash);
    clearMemoryDerivedBookCache(fileHash);
    clearMemoryAudio(fileHash);
  }

  await saveExtractedText(fileHash, text, language);
  saveMemoryExtractedText(fileHash, text, language);
}
