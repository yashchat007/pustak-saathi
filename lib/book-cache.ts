import { getMemoryAudioPartCount } from "./audio-store";
import { getCachedBook } from "./cache";
import type { BookCacheResponse } from "./contracts";
import { getMemoryEnglishSummary, getMemoryQuiz, getMemorySummary } from "./memory-cache";
import { parseQuizValue } from "./quiz";

export async function lookupBookCache(fileHash: string): Promise<BookCacheResponse> {
  const cached = await getCachedBook(fileHash);
  const summary = cached?.summary_hi?.trim() || getMemorySummary(fileHash);
  const summaryEn = cached?.summary_en?.trim() || getMemoryEnglishSummary(fileHash);
  const questions = parseQuizValue(cached?.quiz_json) ?? getMemoryQuiz(fileHash);
  const audioParts =
    (cached?.audio_parts && cached.audio_parts > 0 ? cached.audio_parts : null) ??
    getMemoryAudioPartCount(fileHash) ??
    0;

  return {
    summary: summary || null,
    summaryEn: summaryEn || null,
    audioParts,
    questions,
  };
}
