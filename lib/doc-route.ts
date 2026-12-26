import type { DocStartResponse } from "./contracts";
import { lookupExtractedText, rememberClientExtractedText } from "./book-cache";
import { query } from "./db";
import { startDocumentParse, validateScannedPdfUpload } from "./doc-parse";
import { sha256PrefixFromBytes } from "./hash";
import { jsonError, rejectOversizedUpload } from "./http";
import { MAX_SCANNED_PDF_BYTES } from "./pdf-limits";
import { consumePaidRouteQuota, requireSameAppRequest } from "./rate-limit";
import { statusForSarvamError } from "./sarvam";
import { validateDocLanguage } from "./validate";

type JobInfo = {
  hash: string;
  language: string;
  visitorId: string;
};

type JobHashes = {
  jobs?: Map<string, JobInfo>;
};

const globalJobs = globalThis as typeof globalThis & { __pustakDocJobs?: JobHashes };

function jobHashes(): Map<string, JobInfo> {
  globalJobs.__pustakDocJobs ??= {};
  globalJobs.__pustakDocJobs.jobs ??= new Map();
  return globalJobs.__pustakDocJobs.jobs;
}

export async function rememberDocJobHash(
  jobId: string,
  fileHash: string,
  language = "hi-IN",
  visitorId = "",
): Promise<void> {
  const info = { hash: fileHash, language, visitorId };
  jobHashes().set(jobId, info);
  if (!visitorId) {
    return;
  }
  await query(
    `INSERT INTO doc_jobs (job_id, file_hash, language, visitor_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (job_id) DO UPDATE
     SET file_hash = EXCLUDED.file_hash,
         language = EXCLUDED.language,
         visitor_id = EXCLUDED.visitor_id`,
    [jobId, fileHash, language, visitorId],
  );
}

export async function lookupDocJob(jobId: string): Promise<JobInfo | null> {
  const memory = jobHashes().get(jobId);
  if (memory) {
    return memory;
  }
  const rows = await query<{ file_hash: string; language: string; visitor_id: string }>(
    "SELECT file_hash, language, visitor_id FROM doc_jobs WHERE job_id = $1",
    [jobId],
  );
  const row = rows?.[0];
  if (!row) {
    return null;
  }
  const info = { hash: row.file_hash, language: row.language, visitorId: row.visitor_id };
  jobHashes().set(jobId, info);
  return info;
}

export async function fileHashForDocJob(jobId: string): Promise<string | null> {
  return (await lookupDocJob(jobId))?.hash ?? null;
}

export async function languageForDocJob(jobId: string): Promise<string | null> {
  return (await lookupDocJob(jobId))?.language ?? null;
}

export function resetDocJobsForTests(): void {
  globalJobs.__pustakDocJobs = { jobs: new Map() };
}

export async function handleDocStart(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const oversized = rejectOversizedUpload(request, MAX_SCANNED_PDF_BYTES);
  if (oversized) {
    return oversized;
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("Could not read the PDF upload.", 400);
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return jsonError("A PDF file is required.", 400);
  }

  const pageCountRaw = form.get("pageCount");
  const pageCount =
    typeof pageCountRaw === "string" && /^\d+$/.test(pageCountRaw) ? Number(pageCountRaw) : undefined;
  const validSize = validateScannedPdfUpload({
    size: file.size,
    mimeType: file.type || "application/pdf",
    filename: file.name || "book.pdf",
    pageCount,
  });
  if (!validSize.ok) {
    return jsonError(validSize.error, 400);
  }

  const languageRaw = form.get("language");
  const language = validateDocLanguage(typeof languageRaw === "string" && languageRaw ? languageRaw : "hi-IN");
  if (!language.ok) {
    return jsonError(language.error, 400);
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const valid = validateScannedPdfUpload({
    size: bytes.byteLength,
    mimeType: file.type || "application/pdf",
    filename: file.name || "book.pdf",
    pageCount,
  });
  if (!valid.ok) {
    return jsonError(valid.error, 400);
  }

  const fileHash = await sha256PrefixFromBytes(bytes);
  const cachedText = await lookupExtractedText(fileHash, language.value);
  if (cachedText) {
    const body: DocStartResponse = { text: cachedText, cached: true };
    return Response.json(body);
  }

  const quota = await consumePaidRouteQuota(request, "doc");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const started = await startDocumentParse({
      bytes,
      filename: file.name || "book.pdf",
      mimeType: file.type || "application/pdf",
      language: language.value,
    });
    if (started.job_id) {
      await rememberDocJobHash(started.job_id, fileHash, language.value, sameApp.visitorId);
    }
    const body: DocStartResponse = started;
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}

export async function rememberDocJobText(
  jobId: string,
  text: string,
  fileHash?: string,
  language?: string | null,
): Promise<void> {
  const job = await lookupDocJob(jobId);
  const hash = job?.hash || fileHash;
  if (!hash) {
    return;
  }
  await rememberClientExtractedText(hash, text, job?.language || language || null);
}
