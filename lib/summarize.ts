import {
  getCachedBook,
  getCachedChunkSummary,
  getCachedLangBook,
  invalidateSummaryAudio,
  replaceLangSummary,
  replaceSummary,
  saveChunkSummary,
  saveLangSummary,
  saveSummary,
} from "./cache";
import { cleanUserFacingText, rewriteInstruction } from "./script-clean";
import type { SummarizeRequest, SummarizeResponse } from "./contracts";
import { sha256PrefixFromText } from "./hash";
import {
  DEFAULT_OUTPUT_LANGUAGE,
  annaExample,
  languageUsesDevanagari,
  outputLanguage,
  parseOutputLanguage,
  summaryNeedsRewrite,
} from "./languages";
import { clearMemoryAudio } from "./audio-store";
import {
  clearMemoryLangAudio,
  getMemoryChunkSummary,
  getMemoryExtractedText,
  getMemoryLangSummary,
  getMemorySummary,
  getMemoryTitle,
  replaceMemoryLangSummary,
  replaceMemorySummary,
  saveMemoryChunkSummary,
  saveMemoryLangSummary,
  saveMemorySummary,
  saveMemoryTitle,
} from "./memory-cache";
import { summaryAudioStorageHash } from "./tts";
import { shareInflight } from "./inflight";
import { storedExtractedTextMatches } from "./book-cache";
import { createHindiChatCompletion } from "./sarvam";

function scriptGuidance(language: string): string {
  const lang = outputLanguage(language);
  const id = parseOutputLanguage(language);
  if (languageUsesDevanagari(id) && id === "hi") {
    return "Use the source wording for key objects and amounts. Do not swap similar-looking words. Do not leave English words in the summary. Translate or transliterate every English word into Hindi.";
  }
  const scriptRule = languageUsesDevanagari(id)
    ? `Write every word in ${lang.nativeName} using Devanagari.`
    : `Write the entire summary in ${lang.nativeName} script only. Never mix in Devanagari characters.`;
  return [
    scriptRule,
    "Transliterate or briefly explain money units, personal names, and culture terms in the target script.",
    `For example, the Hindi coin दो आने (two annas) must appear as ${annaExample(id)}, never as a look-alike word such as nails, and never with leftover Devanagari letters.`,
    "Keep the meaning of key objects and amounts. Do not copy Hindi spellings into another script.",
    "Do not leave English words in the summary. Translate or transliterate every English word into the target language and script.",
  ].join(" ");
}

function chunkSystem(language: string): string {
  const lang = outputLanguage(language);
  return [
    `Write a clear summary in ${lang.englishName} (${lang.nativeName}), using the native script.`,
    "Keep it faithful to the source. Do not add a title or commentary.",
    "Cover the main events in order, including the turning point and how the passage ends.",
    "Name who does each important action. Do not mix up speakers.",
    scriptGuidance(language),
    "Use at most about 180 words.",
  ].join(" ");
}

function combineSystem(language: string): string {
  const lang = outputLanguage(language);
  return [
    `Combine these partial ${lang.englishName} summaries into one clear ${lang.englishName} summary in the native script.`,
    "Keep the core plot, the turning point, and the ending.",
    "Keep who did what. Remove repetition. Stay within about 2,000 to 2,500 characters.",
    "If the source is a story, do not leave out the climax or the last scene.",
    scriptGuidance(language),
  ].join(" ");
}

async function allowlistSource(
  fileHash: string | undefined,
  fallbackText: string,
  title?: string,
): Promise<{ sourceText: string; title: string }> {
  const cached = fileHash ? await getCachedBook(fileHash) : null;
  const extracted = cached?.extracted_text?.trim() || (fileHash ? getMemoryExtractedText(fileHash) : null) || "";
  const savedTitle = cached?.title?.trim() || (fileHash ? getMemoryTitle(fileHash) : null) || "";
  return {
    sourceText: extracted || fallbackText,
    title: title?.trim() || savedTitle,
  };
}

function rememberTitle(fileHash: string | undefined, title?: string): void {
  if (fileHash && title?.trim()) {
    saveMemoryTitle(fileHash, title);
  }
}

async function writeSummary(
  system: string,
  user: string,
  maxTokens: number,
  language: string,
  sourceText: string,
  title: string,
): Promise<string> {
  const summary = await createHindiChatCompletion({
    system,
    user,
    maxTokens,
    errorMessage: "Could not write the summary.",
  });
  const id = parseOutputLanguage(language);
  if (!summaryNeedsRewrite(summary, id, sourceText, title)) {
    return summary;
  }
  const rewritten = await createHindiChatCompletion({
    system: `${system} ${rewriteInstruction(summary, id, sourceText, title)}`,
    user,
    maxTokens,
    errorMessage: "Could not write the summary.",
  });
  if (!summaryNeedsRewrite(rewritten, id, sourceText, title)) {
    return rewritten;
  }
  return cleanUserFacingText(rewritten, id, sourceText, title);
}

function usableCachedSummary(summary: string | null | undefined): string | null {
  const text = summary?.trim() ?? "";
  return text || null;
}

function presentCachedSummary(
  summary: string,
  language: string,
  sourceText: string,
  title: string,
): string {
  const id = parseOutputLanguage(language);
  if (!summaryNeedsRewrite(summary, id, sourceText, title)) {
    return summary;
  }
  return cleanUserFacingText(summary, id, sourceText, title);
}

async function persistCleanedSummary(
  fileHash: string,
  language: string,
  stored: string,
  shown: string,
): Promise<void> {
  if (!fileHash || !shown || shown === stored) {
    return;
  }
  if (parseOutputLanguage(language) === DEFAULT_OUTPUT_LANGUAGE) {
    await replaceSummary(fileHash, shown);
    replaceMemorySummary(fileHash, shown);
  } else {
    await replaceLangSummary(fileHash, language, shown);
    replaceMemoryLangSummary(fileHash, language, shown);
  }
  const storageHash = await summaryAudioStorageHash(fileHash, language);
  await invalidateSummaryAudio(fileHash, language, storageHash);
  clearMemoryAudio(storageHash);
  if (parseOutputLanguage(language) === DEFAULT_OUTPUT_LANGUAGE) {
    clearMemoryAudio(fileHash);
  } else {
    clearMemoryLangAudio(fileHash, language);
  }
}

export async function chunkSummaryKey(text: string, languageRaw?: string): Promise<string> {
  const language = parseOutputLanguage(languageRaw);
  if (language === DEFAULT_OUTPUT_LANGUAGE) {
    return sha256PrefixFromText(text);
  }
  return sha256PrefixFromText(`${language}:${text}`);
}

export async function readCachedSummary(request: SummarizeRequest): Promise<SummarizeResponse | null> {
  const language = parseOutputLanguage(request.language);
  rememberTitle(request.fileHash, request.title);
  const allow = await allowlistSource(request.fileHash, request.text, request.title);

  if (request.final && request.fileHash) {
    if (language === DEFAULT_OUTPUT_LANGUAGE) {
      const cached = usableCachedSummary(
        (await getCachedBook(request.fileHash))?.summary_hi || getMemorySummary(request.fileHash),
      );
      if (cached) {
        const summary = presentCachedSummary(cached, language, allow.sourceText, allow.title);
        await persistCleanedSummary(request.fileHash, language, cached, summary);
        return {
          summary,
          cached: true,
        };
      }
    } else {
      const cached = usableCachedSummary(
        (await getCachedLangBook(request.fileHash, language))?.summary ||
          getMemoryLangSummary(request.fileHash, language),
      );
      if (cached) {
        const summary = presentCachedSummary(cached, language, allow.sourceText, allow.title);
        await persistCleanedSummary(request.fileHash, language, cached, summary);
        return {
          summary,
          cached: true,
        };
      }
    }
  }

  const chunkHash = await chunkSummaryKey(request.text, language);
  const cachedChunk = usableCachedSummary(
    (await getCachedChunkSummary(chunkHash)) || getMemoryChunkSummary(chunkHash),
  );
  if (cachedChunk) {
    return {
      summary: presentCachedSummary(cachedChunk, language, allow.sourceText, allow.title),
      cached: true,
    };
  }
  return null;
}

export async function summarizeBookText(request: SummarizeRequest): Promise<SummarizeResponse> {
  const cached = await readCachedSummary(request);
  if (cached) {
    return cached;
  }

  const language = parseOutputLanguage(request.language);
  const chunkHash = await chunkSummaryKey(request.text, language);
  return shareInflight(`summary:${chunkHash}:${request.final ? request.fileHash : "chunk"}:${language}`, async () => {
    const again = await readCachedSummary(request);
    if (again) {
      return again;
    }

    rememberTitle(request.fileHash, request.title);
    const allow = await allowlistSource(request.fileHash, request.text, request.title);
    const summary = await writeSummary(
      request.mode === "combine" ? combineSystem(language) : chunkSystem(language),
      request.text,
      request.mode === "combine" ? 1500 : 500,
      language,
      allow.sourceText,
      allow.title,
    );

    await saveChunkSummary(chunkHash, summary);
    saveMemoryChunkSummary(chunkHash, summary);

    if (request.final && request.fileHash && (await storedExtractedTextMatches(request.fileHash, request.text))) {
      if (language === DEFAULT_OUTPUT_LANGUAGE) {
        await saveSummary({
          fileHash: request.fileHash,
          title: request.title,
          summary,
        });
        saveMemorySummary(request.fileHash, summary);
      } else {
        await saveLangSummary(request.fileHash, language, summary);
        saveMemoryLangSummary(request.fileHash, language, summary);
      }
    }

    return { summary, cached: false };
  });
}
