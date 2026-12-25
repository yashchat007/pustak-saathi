import type { DocStartResponse, DocStatusResponse } from "./contracts";
import { MAX_SCANNED_PDF_BYTES, MAX_SCANNED_PDF_PAGES } from "./pdf-limits";
import { SarvamConfigError, SarvamRequestError, sarvamFetch } from "./sarvam";

const DOC_PARSE_URL = "https://api.sarvam.ai/doc-ai/v1/job/parse";
const TERMINAL_OK = new Set(["completed", "partially_completed"]);
const TERMINAL_FAIL = new Set(["failed", "rejected"]);

type ParseStartPayload = {
  job_id?: string;
  status?: string;
};

type ParseStatusPayload = {
  status?: string;
  error?: { message?: string } | string;
  documents?: Array<{ error?: { message?: string } | string }>;
};

type ParseBlock = {
  text?: string;
  reading_order?: number;
  layout_tag?: string;
};

type ParseResultsPayload = {
  documents?: Array<{
    pages?: Array<{
      page_num?: number;
      blocks?: ParseBlock[];
    }>;
  }>;
};

function readApiKey(): string {
  const key = process.env.SARVAM_API_KEY?.trim() ?? "";
  if (!key) {
    throw new SarvamConfigError("SARVAM_API_KEY is not set.");
  }
  return key;
}

function publicDocError(status: number, fallback: string): SarvamRequestError {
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

function stripMarkup(value: string): string {
  return value
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractParseText(payload: ParseResultsPayload): string {
  const pages: string[] = [];
  for (const document of payload.documents ?? []) {
    for (const page of document.pages ?? []) {
      const blocks = [...(page.blocks ?? [])].sort(
        (left, right) => (left.reading_order ?? 0) - (right.reading_order ?? 0),
      );
      const pageText = blocks
        .map((block) => {
          const text = stripMarkup(block.text ?? "");
          if (!text) {
            return "";
          }
          const tag = block.layout_tag?.trim().toLowerCase() ?? "";
          return tag === "section-title" ? `\n${text}\n` : text;
        })
        .filter((text) => text.length > 0)
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (pageText) {
        const pageNumber = page.page_num ?? pages.length + 1;
        pages.push(`[Page ${pageNumber}]\n${pageText}`);
      }
    }
  }
  return pages.join("\n\n").trim();
}

export function validateScannedPdfUpload(options: {
  size: number;
  mimeType: string;
  filename: string;
  pageCount?: number;
}): { ok: true } | { ok: false; error: string } {
  const mime = options.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const name = options.filename.toLowerCase();
  if (mime !== "application/pdf" && !name.endsWith(".pdf")) {
    return { ok: false, error: "Please upload a PDF file." };
  }
  if (options.size <= 0) {
    return { ok: false, error: "The PDF file is empty." };
  }
  if (options.size > MAX_SCANNED_PDF_BYTES) {
    return {
      ok: false,
      error:
        "This scanned PDF is too big to read (limit about 4 MB and 20 pages). Please upload a smaller part of the book, or try a sample book.",
    };
  }
  if (options.pageCount !== undefined && options.pageCount > MAX_SCANNED_PDF_PAGES) {
    return {
      ok: false,
      error:
        "This scanned PDF is too big to read (limit about 4 MB and 20 pages). Please upload a smaller part of the book, or try a sample book.",
    };
  }
  return { ok: true };
}

export async function startDocumentParse(options: {
  bytes: Buffer;
  filename: string;
  mimeType: string;
  language?: "hi-IN" | "en-IN";
}): Promise<DocStartResponse> {
  const apiKey = readApiKey();
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(options.bytes)], { type: options.mimeType || "application/pdf" }), options.filename);
  form.append("language", options.language === "en-IN" ? "en-IN" : "hi-IN");
  form.append("output_format", "md");
  form.append("model", "sarvam-vision-v1");

  const response = await sarvamFetch(DOC_PARSE_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
    },
    body: form,
  });

  let payload: ParseStartPayload | null = null;
  try {
    payload = (await response.json()) as ParseStartPayload;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw publicDocError(response.status, "Could not start reading the scanned PDF.");
  }

  const jobId = payload?.job_id?.trim() ?? "";
  if (!jobId) {
    throw new SarvamRequestError("Sarvam did not return a document job id.", 502);
  }
  return { job_id: jobId };
}

async function fetchParseText(jobId: string, apiKey: string): Promise<string> {
  const response = await sarvamFetch(`https://api.sarvam.ai/doc-ai/v1/job/${encodeURIComponent(jobId)}/results`, {
    method: "GET",
    headers: {
      "api-subscription-key": apiKey,
    },
  });

  let payload: ParseResultsPayload | null = null;
  try {
    payload = (await response.json()) as ParseResultsPayload;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload) {
    throw publicDocError(response.status, "Could not read the scanned PDF text.");
  }

  const text = extractParseText(payload);
  if (!text) {
    throw new SarvamRequestError("The scanned PDF did not return any readable text.", 502);
  }
  return text;
}

export async function checkDocumentParse(jobId: string): Promise<DocStatusResponse> {
  const apiKey = readApiKey();
  const response = await sarvamFetch(`https://api.sarvam.ai/doc-ai/v1/job/${encodeURIComponent(jobId)}/status`, {
    method: "GET",
    headers: {
      "api-subscription-key": apiKey,
    },
  });

  let payload: ParseStatusPayload | null = null;
  try {
    payload = (await response.json()) as ParseStatusPayload;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload) {
    throw publicDocError(response.status, "Could not check the scanned PDF job.");
  }

  const status = (payload.status?.trim() || "pending").toLowerCase();
  if (TERMINAL_FAIL.has(status)) {
    const documentError = payload.documents?.[0]?.error;
    const message =
      (typeof payload.error === "string" ? payload.error : payload.error?.message) ||
      (typeof documentError === "string" ? documentError : documentError?.message) ||
      "Could not read the scanned PDF.";
    return { status, error: message };
  }

  if (TERMINAL_OK.has(status)) {
    const text = await fetchParseText(jobId, apiKey);
    return { status, text };
  }

  return { status };
}
