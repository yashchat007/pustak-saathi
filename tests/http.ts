import { signVisitorId } from "../lib/visitor-cookie";

export const TEST_VISITOR_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

export function testVisitorCookie(): string {
  if (!process.env.SARVAM_API_KEY?.trim()) {
    process.env.SARVAM_API_KEY = "test-key";
  }
  const signed = signVisitorId(TEST_VISITOR_ID);
  if (!signed) {
    throw new Error("Could not sign the test visitor cookie.");
  }
  return `pustak_vid=${signed}`;
}
