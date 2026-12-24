import { comingSoon } from "@/lib/http";

export async function POST(): Promise<Response> {
  return comingSoon("Voice answer transcription");
}
