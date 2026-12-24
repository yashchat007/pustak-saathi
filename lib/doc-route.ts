import type { DocStartResponse } from "./contracts";
import { startDocumentParse, validateScannedPdfUpload } from "./doc-parse";
import { jsonError } from "./http";
import { consumePaidRouteQuota } from "./rate-limit";
import { statusForSarvamError } from "./sarvam";

export async function handleDocStart(request: Request): Promise<Response> {
  const quota = await consumePaidRouteQuota(request, "doc");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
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

  try {
    const started = await startDocumentParse({
      bytes,
      filename: file.name || "book.pdf",
      mimeType: file.type || "application/pdf",
    });
    const body: DocStartResponse = started;
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
