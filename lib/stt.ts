import { SarvamConfigError, SarvamRequestError } from "./sarvam";

const SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text";
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
export const MAX_AUDIO_SECONDS = 30;

export type TranscribeInput = {
  bytes: Buffer;
  filename: string;
  mimeType: string;
};

type SttResponse = {
  transcript?: string;
};

function readApiKey(): string {
  const key = process.env.SARVAM_API_KEY?.trim() ?? "";
  if (!key) {
    throw new SarvamConfigError("SARVAM_API_KEY is not set.");
  }
  return key;
}

export function normalizeAudioMime(mimeType: string): string {
  return mimeType.split(";")[0]?.trim() || "application/octet-stream";
}

export function filenameForAudio(mimeType: string, originalName?: string): string {
  const name = originalName?.trim() ?? "";
  if (name === "answer.webm" || name === "answer.mp4") {
    return name;
  }
  const mime = normalizeAudioMime(mimeType);
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) {
    return "answer.mp4";
  }
  return "answer.webm";
}

export function validateAudioUpload(options: {
  size: number;
  mimeType: string;
  filename: string;
}): { ok: true } | { ok: false; error: string } {
  if (options.size <= 0) {
    return { ok: false, error: "रिकॉर्डिंग खाली है। Please record a short answer." };
  }
  if (options.size > MAX_AUDIO_BYTES) {
    return { ok: false, error: "रिकॉर्डिंग बहुत बड़ी है। Keep it under about 4 MB and 30 seconds." };
  }
  const mime = normalizeAudioMime(options.mimeType).toLowerCase();
  const name = options.filename.toLowerCase();
  const allowed =
    mime.includes("webm") ||
    mime.includes("mp4") ||
    mime.includes("mpeg") ||
    mime.includes("ogg") ||
    mime.includes("wav") ||
    name.endsWith(".webm") ||
    name.endsWith(".mp4");
  if (!allowed) {
    return { ok: false, error: "यह ऑडियो प्रकार नहीं चल सकता। Use a short WebM or MP4 recording." };
  }
  return { ok: true };
}

export async function transcribeAnswer(input: TranscribeInput): Promise<string> {
  const mimeType = normalizeAudioMime(input.mimeType);
  const check = validateAudioUpload({
    size: input.bytes.byteLength,
    mimeType,
    filename: input.filename,
  });
  if (!check.ok) {
    throw new SarvamRequestError(check.error, 400);
  }

  const apiKey = readApiKey();
  const filename = filenameForAudio(mimeType, input.filename);
  const form = new FormData();
  const blob = new Blob([new Uint8Array(input.bytes)], {
    type: mimeType,
  });
  form.append("file", blob, filename);
  form.append("model", "saaras:v4");
  form.append("mode", "transcribe");
  form.append("language_code", "hi-IN");

  const response = await fetch(SARVAM_STT_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
    },
    body: form,
  });

  let payload: SttResponse | null = null;
  try {
    payload = (await response.json()) as SttResponse;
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

  const transcript = payload?.transcript?.trim() ?? "";
  if (!transcript) {
    throw new SarvamRequestError("आवाज़ से कोई शब्द नहीं मिला। No transcript came back.", 502);
  }
  return transcript;
}
