import type { BookCacheResponse } from "@/lib/contracts";
import { lookupBookCache } from "@/lib/book-cache";
import { jsonError } from "@/lib/http";
import { isFileHash } from "@/lib/validate";

export async function GET(request: Request): Promise<Response> {
  const hash = new URL(request.url).searchParams.get("hash");
  if (!hash || !isFileHash(hash)) {
    return jsonError("hash must be a 12-character hex string.", 400);
  }

  const body: BookCacheResponse = await lookupBookCache(hash);
  return Response.json(body);
}
