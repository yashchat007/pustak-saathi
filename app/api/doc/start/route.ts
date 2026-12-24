import { handleDocStart } from "@/lib/doc-route";

export async function POST(request: Request): Promise<Response> {
  return handleDocStart(request);
}
