import { clearMemoryAudio, getMemoryAudioPartCount } from "./audio-store";
import {
  getCachedAudioPartCount,
  getCachedBook,
  getCachedLangBook,
  invalidateDerivedBookCache,
  invalidateSummaryAudio,
  replaceLangSummary,
  replaceSummary,
  saveExtractedText,
} from "./cache";
import type { BookCacheResponse } from "./contracts";
import {
  clearMemoryDerivedBookCache,
  clearMemoryEmbeddings,
  clearMemoryLangBooks,
  getMemoryEnglishSummary,
  getMemoryExtractedLanguage,
  getMemoryExtractedText,
  getMemoryLangAudio,
  getMemoryLangEnglishSummary,
  getMemoryLangQuiz,
  getMemoryLangSummary,
  getMemoryQuiz,
  getMemorySummary,
  getMemoryTitle,
  clearMemoryLangAudio,
  replaceMemoryLangSummary,
  replaceMemorySummary,
  saveMemoryExtractedText,
} from "./memory-cache";
import {
  DEFAULT_OUTPUT_LANGUAGE,
  OUTPUT_LANGUAGE_IDS,
  parseOutputLanguage,
  summaryNeedsRewrite,
} from "./languages";
import { clearQaChunks } from "./qa";
import { parseQuizValue } from "./quiz";
import { cleanQuizQuestions, cleanUserFacingText } from "./script-clean";
import { canReuseExtractedText, canonicalBookComparison, normalizePageMarkers } from "./text-utils";
import { summaryAudioStorageHash } from "./tts";

export { canReuseExtractedText };

export async function lookupBookCache(
  fileHash: string,
  languageRaw?: string | null,
): Promise<BookCacheResponse> {
  const language = parseOutputLanguage(languageRaw);
  const cached = await getCachedBook(fileHash);
  const rawExtracted = cached?.extracted_text?.trim() || getMemoryExtractedText(fileHash);
  const extractedText = rawExtracted ? normalizePageMarkers(rawExtracted) : null;
  const extractedLanguage = cached?.extracted_language?.trim() || getMemoryExtractedLanguage(fileHash);
  const title = cached?.title?.trim() || getMemoryTitle(fileHash) || "";
  const sourceText = extractedText || "";

  const presentSummary = async (raw: string | null | undefined): Promise<string | null> => {
    const summary = raw?.trim() || "";
    if (!summary) {
      return null;
    }
    if (!summaryNeedsRewrite(summary, language, sourceText, title)) {
      return summary;
    }
    const cleaned = cleanUserFacingText(summary, language, sourceText, title);
    if (cleaned && cleaned !== summary) {
      if (language === DEFAULT_OUTPUT_LANGUAGE) {
        await replaceSummary(fileHash, cleaned);
        replaceMemorySummary(fileHash, cleaned);
      } else {
        await replaceLangSummary(fileHash, language, cleaned);
        replaceMemoryLangSummary(fileHash, language, cleaned);
      }
      const storageHash = await summaryAudioStorageHash(fileHash, language);
      await invalidateSummaryAudio(fileHash, language, storageHash);
      clearMemoryAudio(storageHash);
      if (language === DEFAULT_OUTPUT_LANGUAGE) {
        clearMemoryAudio(fileHash);
      } else {
        clearMemoryLangAudio(fileHash, language);
      }
    }
    return cleaned;
  };
  const presentQuiz = (questions: ReturnType<typeof parseQuizValue>) =>
    questions ? cleanQuizQuestions(questions, language, sourceText, title) : null;

  if (language === DEFAULT_OUTPUT_LANGUAGE) {
    const rawSummary = cached?.summary_hi?.trim() || getMemorySummary(fileHash);
    const summary = await presentSummary(rawSummary);
    const summaryEn = cached?.summary_en?.trim() || getMemoryEnglishSummary(fileHash);
    const questions = presentQuiz(
      parseQuizValue(cached?.quiz_json, language) ?? parseQuizValue(getMemoryQuiz(fileHash), language),
    );
    const audioParts =
      (cached?.audio_parts && cached.audio_parts > 0 ? cached.audio_parts : null) ??
      getMemoryAudioPartCount(fileHash) ??
      0;
    return {
      summary: summary || null,
      summaryEn: summaryEn || null,
      extractedText: extractedText || null,
      extractedLanguage: extractedLanguage || null,
      audioParts,
      audioHash: fileHash,
      questions,
      language,
    };
  }

  const langCached = await getCachedLangBook(fileHash, language);
  const rawSummary = langCached?.summary?.trim() || getMemoryLangSummary(fileHash, language);
  const summary = await presentSummary(rawSummary);
  const summaryEn = langCached?.summary_en?.trim() || getMemoryLangEnglishSummary(fileHash, language);
  const questions = presentQuiz(
    parseQuizValue(langCached?.quiz_json, language) ?? parseQuizValue(getMemoryLangQuiz(fileHash, language), language),
  );
  const memoryAudio = getMemoryLangAudio(fileHash, language);
  let audioParts =
    (langCached?.audio_parts && langCached.audio_parts > 0 ? langCached.audio_parts : null) ??
    memoryAudio?.audioParts ??
    0;
  let audioHash = langCached?.audio_hash || memoryAudio?.audioHash || null;
  if (audioParts < 1) {
    const storageHash = await summaryAudioStorageHash(fileHash, language);
    const storedParts =
      (await getCachedAudioPartCount(storageHash)) ?? getMemoryAudioPartCount(storageHash) ?? 0;
    if (storedParts > 0) {
      audioParts = storedParts;
      audioHash = storageHash;
    }
  }

  return {
    summary: summary || null,
    summaryEn: summaryEn || null,
    extractedText: extractedText || null,
    extractedLanguage: extractedLanguage || null,
    audioParts,
    audioHash,
    questions,
    language,
  };
}

export async function storedExtractedTextMatches(fileHash: string, text: string): Promise<boolean> {
  const cached = await lookupBookCache(fileHash);
  const stored = cached.extractedText?.trim() || "";
  if (!stored) {
    return false;
  }
  return canonicalBookComparison(stored) === canonicalBookComparison(text);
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

export async function rememberClientExtractedText(
  fileHash: string,
  extractedText: string,
  language?: string | null,
): Promise<void> {
  const cached = await lookupBookCache(fileHash);
  if (cached.extractedText?.trim()) {
    return;
  }
  await rememberExtractedText(fileHash, extractedText, language);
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
    clearMemoryLangBooks(fileHash);
    clearMemoryEmbeddings(fileHash);
    clearQaChunks(fileHash);
    for (const language of OUTPUT_LANGUAGE_IDS) {
      if (language !== DEFAULT_OUTPUT_LANGUAGE) {
        clearMemoryAudio(await summaryAudioStorageHash(fileHash, language));
      }
    }
  }

  await saveExtractedText(fileHash, text, language);
  saveMemoryExtractedText(fileHash, text, language);
}
