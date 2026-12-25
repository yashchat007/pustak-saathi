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
import {
  DEFAULT_OUTPUT_LANGUAGE,
  annaExample,
  languageUsesDevanagari,
  outputLanguage,
  parseOutputLanguage,
  summaryHasLeftoverEnglish,
  summaryNeedsRewrite,
} from "./languages";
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

function scriptGuidance(language: string): string {
  const lang = outputLanguage(language);
  const id = parseOutputLanguage(language);
  if (languageUsesDevanagari(id) && id === "hi") {
    return "Use the source wording for key objects and amounts. Do not swap similar-looking words.";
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

async function writeSummary(system: string, user: string, maxTokens: number, language: string): Promise<string> {
  const summary = await createHindiChatCompletion({
    system,
    user,
    maxTokens,
    errorMessage: "Could not write the summary.",
  });
  const id = parseOutputLanguage(language);
  if (!summaryNeedsRewrite(summary, id)) {
    return summary;
  }
  const rewritten = await createHindiChatCompletion({
    system: `${system} The previous draft mixed the wrong script or left English words. Rewrite the entire summary in ${outputLanguage(id).nativeName} script only, with no Devanagari letters and no English words.`,
    user,
    maxTokens,
    errorMessage: "Could not write the summary.",
  });
  if (summaryNeedsRewrite(rewritten, id)) {
    throw new Error("Could not write the summary.");
  }
  return rewritten;
}

function usableCachedSummary(summary: string | null | undefined): string | null {
  const text = summary?.trim() ?? "";
  if (!text || summaryHasLeftoverEnglish(text)) {
    return null;
  }
  return text;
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
      const cached = usableCachedSummary(
        (await getCachedBook(request.fileHash))?.summary_hi || getMemorySummary(request.fileHash),
      );
      if (cached) {
        return { summary: cached, cached: true };
      }
    } else {
      const cached = usableCachedSummary(
        (await getCachedLangBook(request.fileHash, language))?.summary ||
          getMemoryLangSummary(request.fileHash, language),
      );
      if (cached) {
        return { summary: cached, cached: true };
      }
    }
  }

  const chunkHash = await chunkSummaryKey(request.text, language);
  const cachedChunk = usableCachedSummary(
    (await getCachedChunkSummary(chunkHash)) || getMemoryChunkSummary(chunkHash),
  );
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

    const summary = await writeSummary(
      request.mode === "combine" ? combineSystem(language) : chunkSystem(language),
      request.text,
      request.mode === "combine" ? 1500 : 500,
      language,
    );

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
