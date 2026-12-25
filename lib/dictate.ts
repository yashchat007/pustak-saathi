import { outputLanguage, parseOutputLanguage } from "./languages";
import { SarvamConfigError, SarvamRequestError, sarvamFetch } from "./sarvam";
import {
  filenameForAudio,
  normalizeAudioMime,
  transcribeAnswer,
  validateAudioUpload,
  type TranscribeInput,
} from "./stt";

const SARVAM_DICTATE_URL = "https://api.sarvam.ai/v2/dictate";
export const MAX_DICTATE_BYTES = 10_000_000;

type DictateResponse = {
  text?: string;
  transcript?: string;
  degraded?: string | null;
};

function readApiKey(): string {
  const key = process.env.SARVAM_API_KEY?.trim() ?? "";
  if (!key) {
    throw new SarvamConfigError("SARVAM_API_KEY is not set.");
  }
  return key;
}

export async function dictateAnswer(
  input: TranscribeInput & { language?: string },
): Promise<string> {
  const mimeType = normalizeAudioMime(input.mimeType);
  const check = validateAudioUpload({
    size: input.bytes.byteLength,
    mimeType,
    filename: input.filename,
    maxBytes: MAX_DICTATE_BYTES,
  });
  if (!check.ok) {
    throw new SarvamRequestError(check.error, 400);
  }

  const apiKey = readApiKey();
  const filename = filenameForAudio(mimeType, input.filename);
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(input.bytes)], { type: mimeType }),
    filename,
  );
  form.append("language_code", outputLanguage(input.language).dictateCode);
  form.append("mode", "transcribe");

  const response = await sarvamFetch(SARVAM_DICTATE_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
    },
    body: form,
  });

  let payload: DictateResponse | null = null;
  try {
    payload = (await response.json()) as DictateResponse;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    if (response.status === 402) {
      throw new SarvamRequestError("Sarvam credits are exhausted. Please try again later.", 402);
    }
    if (response.status === 401 || response.status === 403) {
      throw new SarvamRequestError("Sarvam rejected the API key.", 502);
    }
    if (response.status === 429) {
      throw new SarvamRequestError("Sarvam is rate limiting requests. Please wait and try again.", 429);
    }
    throw new SarvamRequestError(
      "आवाज़ समझ नहीं आई। Could not transcribe the recording.",
      response.status >= 400 && response.status < 600 ? response.status : 502,
    );
  }

  const cleaned = payload?.text?.trim() ?? "";
  const raw = payload?.transcript?.trim() ?? "";
  const transcript = cleaned || raw;
  if (!transcript) {
    throw new SarvamRequestError("आवाज़ से कोई शब्द नहीं मिला। No transcript came back.", 502);
  }
  return transcript;
}

export async function transcribeSpokenAnswer(
  input: TranscribeInput & { language?: string; engine?: "saaras" | "dictate" },
): Promise<string> {
  const language = parseOutputLanguage(input.language);
  if (input.engine === "dictate") {
    try {
      return await dictateAnswer({ ...input, language });
    } catch (error) {
      if (
        error instanceof SarvamRequestError &&
        (error.status === 400 ||
          error.status === 401 ||
          error.status === 402 ||
          error.status === 403 ||
          error.status === 429)
      ) {
        throw error;
      }
      return transcribeAnswer({ ...input, language });
    }
  }
  return transcribeAnswer({ ...input, language });
}
