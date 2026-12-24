import type { DocStatusResponse } from "@/lib/contracts";
import { checkDocumentParse } from "@/lib/doc-parse";
import { jsonError } from "@/lib/http";
import { isSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { isDocJobId } from "@/lib/validate";

export async function GET(request: Request): Promise<Response> {
  if (!isSameAppRequest(request)) {
    return jsonError("This request did not come from the app.", 403);
  }

  const jobId = new URL(request.url).searchParams.get("job_id")?.trim() ?? "";
  if (!isDocJobId(jobId)) {
    return jsonError("job_id is required.", 400);
  }

  try {
    const result = await checkDocumentParse(jobId);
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
