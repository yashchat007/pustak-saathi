import type { DocStatusResponse } from "@/lib/contracts";
import { lookupDocJob, rememberDocJobText } from "@/lib/doc-route";
import { checkDocumentParse } from "@/lib/doc-parse";
import { jsonError } from "@/lib/http";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { isDocJobId, validateDocLanguage } from "@/lib/validate";

export async function GET(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const params = new URL(request.url).searchParams;
  const jobId = params.get("job_id")?.trim() ?? "";
  const languageRaw = params.get("language")?.trim() ?? "";
  if (!isDocJobId(jobId)) {
    return jsonError("job_id is required.", 400);
  }
  if (languageRaw) {
    const parsedLanguage = validateDocLanguage(languageRaw);
    if (!parsedLanguage.ok) {
      return jsonError(parsedLanguage.error, 400);
    }
  }

  const job = await lookupDocJob(jobId);
  if (job && job.visitorId && job.visitorId !== sameApp.visitorId) {
    return jsonError("This scan belongs to another browser.", 403);
  }

  try {
    const result = await checkDocumentParse(jobId);
    if (result.text?.trim() && job && job.visitorId === sameApp.visitorId) {
      const quota = await consumePaidRouteQuota(request, "cache");
      if (quota.ok) {
        await rememberDocJobText(jobId, result.text, job.hash, job.language);
      }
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
