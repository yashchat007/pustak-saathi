import { comingSoon } from "@/lib/http";

export async function GET(): Promise<Response> {
  return comingSoon("Document AI job status");
}
