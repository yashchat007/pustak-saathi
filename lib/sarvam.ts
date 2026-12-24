import { SarvamAIClient, SarvamAIError } from "sarvamai";

const SARVAM_CHAT_URL = "https://api.sarvam.ai/v1/chat/completions";
const SARVAM_PRISM_URL = "https://api.sarvam.ai/v2/systemone";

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

export function getSarvamClient(): SarvamAIClient {
  return new SarvamAIClient({
    apiSubscriptionKey: readApiKey(),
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

  const response = await fetch(SARVAM_CHAT_URL, {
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
      options.errorMessage ?? "Could not write the Hindi summary.",
    );
  }

  const content = payload?.choices?.[0]?.message?.content?.trim() ?? "";
  if (!content) {
    throw new SarvamRequestError("Sarvam returned an empty summary.", 502);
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
  const response = await fetch(SARVAM_PRISM_URL, {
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

export async function synthesizeHindiMp3(text: string): Promise<Buffer> {
  try {
    const client = getSarvamClient();
    const audio = await client.textToSpeech.convert({
      text,
      language_code: "hi-IN",
      model: "bulbul:v4-flash",
      speaker: "roopa_hi_narration",
      output_audio_codec: "mp3",
    });
    const encoded = audio.audios[0];
    if (!encoded) {
      throw new SarvamRequestError("Sarvam returned no audio.", 502);
    }
    return Buffer.from(encoded, "base64");
  } catch (error) {
    if (error instanceof SarvamConfigError || error instanceof SarvamRequestError) {
      throw error;
    }
    if (error instanceof SarvamAIError) {
      throw publicSarvamError(error.statusCode ?? 502, "Could not create the Hindi audio.");
    }
    throw new SarvamRequestError("Could not create the Hindi audio.", 502);
  }
}

export function statusForSarvamError(error: unknown): { status: number; message: string } {
  if (error instanceof SarvamConfigError) {
    return { status: 503, message: "Sarvam is not configured on the server yet." };
  }
  if (error instanceof SarvamRequestError) {
    return { status: error.status, message: error.message };
  }
  return { status: 502, message: "The Sarvam request failed." };
}
