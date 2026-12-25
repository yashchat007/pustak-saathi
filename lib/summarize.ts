import {
  getCachedBook,
  getCachedChunkSummary,
  getCachedLangBook,
  saveChunkSummary,
  saveLangSummary,
  saveSummary,
} from "./cache";
import type { SummarizeRequest, SummarizeResponse } from "./contracts";
import { sha256PrefixFromText } from "./hash";
import { DEFAULT_OUTPUT_LANGUAGE, outputLanguage, parseOutputLanguage } from "./languages";
import {
  getMemoryChunkSummary,
  getMemoryLangSummary,
  getMemorySummary,
  saveMemoryChunkSummary,
  saveMemoryLangSummary,
  saveMemorySummary,
} from "./memory-cache";
import { shareInflight } from "./inflight";
import { createHindiChatCompletion } from "./sarvam";

function chunkSystem(language: string): string {
  const lang = outputLanguage(language);
  return [
    `Write a clear summary in ${lang.englishName} (${lang.nativeName}), using the native script.`,
    "Keep it faithful to the source. Do not add a title or commentary.",
    "Cover the main events in order, including the turning point and how the passage ends.",
    "Name who does each important action. Do not mix up speakers.",
    "Use the source wording for key objects and amounts. Do not swap similar-looking words.",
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
  ].join(" ");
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

  if (request.final && request.fileHash) {
    if (language === DEFAULT_OUTPUT_LANGUAGE) {
      const cached = await getCachedBook(request.fileHash);
      if (cached?.summary_hi) {
        return { summary: cached.summary_hi, cached: true };
      }
      const memorySummary = getMemorySummary(request.fileHash);
      if (memorySummary) {
        return { summary: memorySummary, cached: true };
      }
    } else {
      const cached = await getCachedLangBook(request.fileHash, language);
      if (cached?.summary?.trim()) {
        return { summary: cached.summary.trim(), cached: true };
      }
      const memorySummary = getMemoryLangSummary(request.fileHash, language);
      if (memorySummary) {
        return { summary: memorySummary, cached: true };
      }
    }
  }

  const chunkHash = await chunkSummaryKey(request.text, language);
  const cachedChunk = (await getCachedChunkSummary(chunkHash)) || getMemoryChunkSummary(chunkHash);
  if (cachedChunk) {
    return { summary: cachedChunk, cached: true };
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

    const summary = await createHindiChatCompletion({
      system: request.mode === "combine" ? combineSystem(language) : chunkSystem(language),
      user: request.text,
      maxTokens: request.mode === "combine" ? 1500 : 500,
      errorMessage: "Could not write the summary.",
    });

    await saveChunkSummary(chunkHash, summary);
    saveMemoryChunkSummary(chunkHash, summary);

    if (request.final && request.fileHash) {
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
