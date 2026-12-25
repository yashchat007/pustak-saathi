import {
  getCachedBook,
  getCachedLangBook,
  saveEnglishSummary,
  saveLangEnglishSummary,
} from "./cache";
import type { TranslateRequest, TranslateResponse } from "./contracts";
import { DEFAULT_OUTPUT_LANGUAGE, outputLanguage, parseOutputLanguage } from "./languages";
import {
  getMemoryEnglishSummary,
  getMemoryLangEnglishSummary,
  getMemoryLangSummary,
  getMemorySummary,
  saveMemoryEnglishSummary,
  saveMemoryLangEnglishSummary,
} from "./memory-cache";
import { shareInflight } from "./inflight";
import { SarvamConfigError, SarvamRequestError, sarvamFetch } from "./sarvam";
import { splitForMayura, splitForSarvamTranslate } from "./text-utils";

const SARVAM_TRANSLATE_URL = "https://api.sarvam.ai/translate";

type MayuraResponse = {
  translated_text?: string;
};

function readApiKey(): string {
  const key = process.env.SARVAM_API_KEY?.trim() ?? "";
  if (!key) {
    throw new SarvamConfigError("SARVAM_API_KEY is not set.");
  }
  return key;
}

function shouldSkipTranslateFallback(error: unknown): boolean {
  if (error instanceof SarvamConfigError) {
    return true;
  }
  return (
    error instanceof SarvamRequestError &&
    (error.status === 401 || error.status === 402 || error.status === 403 || error.status === 429)
  );
}

function publicTranslateError(status: number): SarvamRequestError {
  if (status === 402) {
    return new SarvamRequestError("Sarvam credits are exhausted. Please try again later.", 402);
  }
  if (status === 401 || status === 403) {
    return new SarvamRequestError("Sarvam rejected the API key.", 502);
  }
  if (status === 429) {
    return new SarvamRequestError("Sarvam is rate limiting requests. Please wait and try again.", 429);
  }
  return new SarvamRequestError(
    "Could not translate the summary into English.",
    status >= 400 && status < 600 ? status : 502,
  );
}

async function translateChunk(
  text: string,
  sourceLanguage: string,
  model: "sarvam-translate:v1" | "mayura:v1",
): Promise<string> {
  const apiKey = readApiKey();
  const response = await sarvamFetch(SARVAM_TRANSLATE_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      input: text,
      source_language_code: sourceLanguage,
      target_language_code: "en-IN",
      model,
      mode: "formal",
    }),
  });

  let payload: MayuraResponse | null = null;
  try {
    payload = (await response.json()) as MayuraResponse;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw publicTranslateError(response.status);
  }

  const translated = payload?.translated_text?.trim() ?? "";
  if (!translated) {
    throw new SarvamRequestError("Sarvam returned an empty translation.", 502);
  }
  return translated;
}

export async function translateChunkToEnglish(
  text: string,
  sourceLanguage = "hi-IN",
): Promise<string> {
  try {
    return await translateChunk(text, sourceLanguage, "sarvam-translate:v1");
  } catch (error) {
    if (shouldSkipTranslateFallback(error)) {
      throw error;
    }
    return translateChunk(text, sourceLanguage, "mayura:v1");
  }
}

export async function readCachedEnglishSummary(
  request: TranslateRequest,
): Promise<TranslateResponse | null> {
  if (!request.fileHash) {
    return null;
  }
  const language = parseOutputLanguage(request.language);
  if (language === DEFAULT_OUTPUT_LANGUAGE) {
    const cached = await getCachedBook(request.fileHash);
    const cachedEnglish = cached?.summary_en?.trim() || getMemoryEnglishSummary(request.fileHash);
    if (cachedEnglish) {
      return { translated_text: cachedEnglish, cached: true };
    }
    return null;
  }

  const cached = await getCachedLangBook(request.fileHash, language);
  const cachedEnglish =
    cached?.summary_en?.trim() || getMemoryLangEnglishSummary(request.fileHash, language);
  if (cachedEnglish) {
    return { translated_text: cachedEnglish, cached: true };
  }
  return null;
}

export async function translateSummaryToEnglish(
  request: TranslateRequest,
): Promise<TranslateResponse> {
  const cached = await readCachedEnglishSummary(request);
  if (cached) {
    return cached;
  }

  const language = parseOutputLanguage(request.language);
  const inflightKey = request.fileHash
    ? `translate:${request.fileHash}:${language}`
    : `translate:text:${language}:${request.text}`;
  return shareInflight(inflightKey, async () => {
    const again = await readCachedEnglishSummary(request);
    if (again) {
      return again;
    }

    const sourceLanguage = outputLanguage(language).translateCode;
    const pieces = splitForSarvamTranslate(request.text);
    if (pieces.length === 0) {
      throw new SarvamRequestError("The summary is empty.", 400);
    }

    const translated: string[] = [];
    for (const piece of pieces) {
      try {
        translated.push(await translateChunk(piece, sourceLanguage, "sarvam-translate:v1"));
      } catch (error) {
        if (shouldSkipTranslateFallback(error)) {
          throw error;
        }
        const mayuraPieces = splitForMayura(piece);
        const mayuraTranslated: string[] = [];
        for (const mayuraPiece of mayuraPieces) {
          mayuraTranslated.push(await translateChunk(mayuraPiece, sourceLanguage, "mayura:v1"));
        }
        translated.push(mayuraTranslated.join(" ").trim());
      }
    }
    const english = translated.join(" ").trim();

    if (request.fileHash) {
      const storedSummary =
        language === DEFAULT_OUTPUT_LANGUAGE
          ? (await getCachedBook(request.fileHash))?.summary_hi?.trim() || getMemorySummary(request.fileHash)
          : (await getCachedLangBook(request.fileHash, language))?.summary?.trim() ||
            getMemoryLangSummary(request.fileHash, language);
      if (storedSummary && storedSummary === request.text.trim()) {
        if (language === DEFAULT_OUTPUT_LANGUAGE) {
          await saveEnglishSummary(request.fileHash, english);
          saveMemoryEnglishSummary(request.fileHash, english);
        } else {
          await saveLangEnglishSummary(request.fileHash, language, english);
          saveMemoryLangEnglishSummary(request.fileHash, language, english);
        }
      }
    }

    return { translated_text: english, cached: false };
  });
}
