import { outputLanguage, type OutputLanguageId } from "./languages";

const SARVAM_CHAT_URL = "https://api.sarvam.ai/v1/chat/completions";
const SARVAM_PRISM_URL = "https://api.sarvam.ai/v2/systemone";
const SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech";
const SARVAM_FETCH_MS = 50_000;

export class SarvamConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SarvamConfigError";
  }
}

export class SarvamRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SarvamRequestError";
    this.status = status;
  }
}

type ChatCompletionResponse = {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
};

function readApiKey(): string {
  const key = process.env.SARVAM_API_KEY?.trim() ?? "";
  if (!key) {
    throw new SarvamConfigError("SARVAM_API_KEY is not set.");
  }
  return key;
}

export function sarvamFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(SARVAM_FETCH_MS),
  });
}

function publicSarvamError(status: number, fallback: string): SarvamRequestError {
  if (status === 402) {
    return new SarvamRequestError("Sarvam credits are exhausted. Please try again later.", 402);
  }
  if (status === 401 || status === 403) {
    return new SarvamRequestError("Sarvam rejected the API key.", 502);
  }
  if (status === 429) {
    return new SarvamRequestError("Sarvam is rate limiting requests. Please wait and try again.", 429);
  }
  return new SarvamRequestError(fallback, status >= 400 && status < 600 ? status : 502);
}

export async function createHindiChatCompletion(options: {
  system: string;
  user: string;
  maxTokens?: number;
  jsonObject?: boolean;
  errorMessage?: string;
}): Promise<string> {
  const apiKey = readApiKey();

  const response = await sarvamFetch(SARVAM_CHAT_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "sarvam-105b",
      reasoning_effort: null,
      ...(options.jsonObject ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: options.system },
        { role: "user", content: options.user },
      ],
      max_tokens: options.maxTokens ?? 1500,
    }),
  });

  let payload: ChatCompletionResponse | null = null;
  try {
    payload = (await response.json()) as ChatCompletionResponse;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw publicSarvamError(
      response.status,
      options.errorMessage ?? "Could not write the summary.",
    );
  }

  const content = payload?.choices?.[0]?.message?.content?.trim() ?? "";
  if (!content) {
    throw new SarvamRequestError("Sarvam returned an empty response.", 502);
  }
  return content;
}

type PrismResponse = {
  answers?: {
    grade?: {
      choice?: string;
    };
  };
};

export async function gradeWithPrism(options: {
  question: string;
  expected: string;
  answer: string;
}): Promise<string> {
  const apiKey = readApiKey();
  const response = await sarvamFetch(SARVAM_PRISM_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "sarvam-prism",
      state: {
        question: options.question,
        expected_answer: options.expected,
        student_answer: options.answer,
      },
      questions: {
        grade: {
          type: "choice",
          instructions:
            "Grade the student's answer against the expected answer. Use correct when the main idea matches, in any language or Hinglish transliteration. Use partly when the answer gets some of the key idea right but is incomplete or vague, for example \"koi shaadi hogi\" for \"Mrs. Bennet hopes Mr. Bingley will marry one of her daughters\". Use wrong when the answer misses the idea or contradicts it.",
          criteria: {
            correct: "The main idea matches, in any language or Hinglish transliteration.",
            partly:
              "The answer gets some of the key idea right but is incomplete or vague, for example \"koi shaadi hogi\" for \"Mrs. Bennet hopes Mr. Bingley will marry one of her daughters\".",
            wrong: "The answer misses the idea or contradicts it.",
          },
        },
      },
    }),
  });

  let payload: PrismResponse | null = null;
  try {
    payload = (await response.json()) as PrismResponse;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw publicSarvamError(response.status, "Could not grade the answer.");
  }

  const choice = payload?.answers?.grade?.choice?.trim() ?? "";
  if (!choice) {
    throw new SarvamRequestError("Sarvam Prism returned an empty grade.", 502);
  }
  return choice;
}

type TtsResponsePayload = {
  audios?: string[];
};

export async function synthesizeMp3(
  text: string,
  language: OutputLanguageId = "hi",
): Promise<Buffer> {
  const apiKey = readApiKey();
  const lang = outputLanguage(language);
  const response = await sarvamFetch(SARVAM_TTS_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text,
      language_code: lang.ttsCode,
      model: "bulbul:v4-flash",
      speaker: lang.speaker,
      output_audio_codec: "mp3",
    }),
  });

  let payload: TtsResponsePayload | null = null;
  try {
    payload = (await response.json()) as TtsResponsePayload;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw publicSarvamError(response.status, "Could not create the audio.");
  }

  const encoded = payload?.audios?.[0];
  if (!encoded) {
    throw new SarvamRequestError("Sarvam returned no audio.", 502);
  }
  return Buffer.from(encoded, "base64");
}

export async function synthesizeHindiMp3(text: string): Promise<Buffer> {
  return synthesizeMp3(text, "hi");
}

export function statusForSarvamError(error: unknown): { status: number; message: string } {
  if (error instanceof SarvamConfigError) {
    return { status: 503, message: "Sarvam is not configured on the server yet." };
  }
  if (error instanceof SarvamRequestError) {
    return { status: error.status, message: error.message };
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return { status: 504, message: "The Sarvam request took too long. Please try again." };
  }
  return { status: 502, message: "The Sarvam request failed." };
}
