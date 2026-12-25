import type { ApiErrorResponse } from "./contracts";

export const MAX_JSON_BODY_BYTES = 800_000;

export class JsonBodyTooLargeError extends Error {
  readonly status = 413;

  constructor() {
    super("This request is too large.");
    this.name = "JsonBodyTooLargeError";
  }
}

export function jsonError(error: string, status: number): Response {
  const body: ApiErrorResponse = { error };
  return Response.json(body, { status });
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) {
    throw new JsonBodyTooLargeError();
  }

  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_JSON_BODY_BYTES) {
      throw new JsonBodyTooLargeError();
    }
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof JsonBodyTooLargeError) {
      throw error;
    }
    return null;
  }
}

export async function readJsonBodyOrResponse(
  request: Request,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  try {
    return { ok: true, value: await readJsonBody(request) };
  } catch (error) {
    if (error instanceof JsonBodyTooLargeError) {
      return { ok: false, response: jsonError(error.message, error.status) };
    }
    return { ok: true, value: null };
  }
}

export function rejectOversizedUpload(request: Request, maxBytes: number): Response | null {
  const declared = Number(request.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes + 256_000) {
    return jsonError("This upload is too large.", 413);
  }
  return null;
}
