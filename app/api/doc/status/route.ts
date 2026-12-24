import type { DocStatusResponse } from "@/lib/contracts";
import { rememberDocJobText } from "@/lib/doc-route";
import { checkDocumentParse } from "@/lib/doc-parse";
import { jsonError } from "@/lib/http";
import { isSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { isDocJobId, isFileHash } from "@/lib/validate";

export async function GET(request: Request): Promise<Response> {
  if (!isSameAppRequest(request)) {
    return jsonError("This request did not come from the app.", 403);
  }

  const params = new URL(request.url).searchParams;
  const jobId = params.get("job_id")?.trim() ?? "";
  const fileHash = params.get("hash")?.trim() ?? "";
  if (!isDocJobId(jobId)) {
    return jsonError("job_id is required.", 400);
  }

  try {
    const result = await checkDocumentParse(jobId);
    if (result.text?.trim()) {
      await rememberDocJobText(jobId, result.text, isFileHash(fileHash) ? fileHash : undefined);
    }
    const body: DocStatusResponse = result;
    if (result.error) {
      return Response.json(body, { status: 502 });
    }
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
