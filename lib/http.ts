import type { ApiErrorResponse, ComingSoonResponse } from "./contracts";

export function jsonError(error: string, status: number): Response {
  const body: ApiErrorResponse = { error };
  return Response.json(body, { status });
}

export function comingSoon(feature: string): Response {
  const body: ComingSoonResponse = {
    error: `${feature} is coming soon.`,
    stub: true,
  };
  return Response.json(body, { status: 501 });
}

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
