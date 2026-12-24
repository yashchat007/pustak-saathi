import { getCachedBook, saveEnglishSummary } from "./cache";
import type { TranslateRequest, TranslateResponse } from "./contracts";
import { getMemoryEnglishSummary, saveMemoryEnglishSummary } from "./memory-cache";
import { SarvamConfigError, SarvamRequestError } from "./sarvam";
import { splitForMayura } from "./text-utils";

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
  return new SarvamRequestError("Could not translate the summary into English.", status >= 400 && status < 600 ? status : 502);
}

export async function translateChunkToEnglish(text: string): Promise<string> {
  const apiKey = readApiKey();
  const response = await fetch(SARVAM_TRANSLATE_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      input: text,
      source_language_code: "hi-IN",
      target_language_code: "en-IN",
      model: "mayura:v1",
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

export async function readCachedEnglishSummary(request: TranslateRequest): Promise<TranslateResponse | null> {
  if (request.fileHash) {
    const cached = await getCachedBook(request.fileHash);
    const cachedEnglish = cached?.summary_en?.trim() || getMemoryEnglishSummary(request.fileHash);
    if (cachedEnglish) {
      return { translated_text: cachedEnglish, cached: true };
    }
  }
  return null;
}

export async function translateSummaryToEnglish(request: TranslateRequest): Promise<TranslateResponse> {
  const cached = await readCachedEnglishSummary(request);
  if (cached) {
    return cached;
  }

  const pieces = splitForMayura(request.text);
  if (pieces.length === 0) {
    throw new SarvamRequestError("The summary is empty.", 400);
  }

  const translated: string[] = [];
  for (const piece of pieces) {
    translated.push(await translateChunkToEnglish(piece));
  }
  const english = translated.join(" ").trim();

  if (request.fileHash) {
    await saveEnglishSummary(request.fileHash, english);
    saveMemoryEnglishSummary(request.fileHash, english);
  }

  return { translated_text: english, cached: false };
}
