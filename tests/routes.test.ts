import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { POST as askPost } from "../app/api/ask/route";
import { POST as missedPost } from "../app/api/missed/route";
import { GET as progressGet, POST as progressPost } from "../app/api/progress/route";
import { POST as transcribePost } from "../app/api/transcribe/route";
import { resetProgressMemoryForTests, saveMissedQuestion } from "../lib/progress";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { testVisitorCookie } from "./http";

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.40",
      cookie: testVisitorCookie(),
      ...(init?.headers ?? {}),
    },
  });
}

describe("new routes", () => {
  it("rejects a transcribe request with no audio file", async () => {
    resetRateLimitMemoryForTests();
    const form = new FormData();
    const response = await transcribePost(
      sameOrigin("http://127.0.0.1/api/transcribe", { method: "POST", body: form }),
    );
    assert.equal(response.status, 400);
  });

  it("rejects an ask request with no question", async () => {
    resetRateLimitMemoryForTests();
    const response = await askPost(
      sameOrigin("http://127.0.0.1/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileHash: "abcdef123456", text: "कुछ पाठ", question: "" }),
      }),
    );
    assert.equal(response.status, 400);
  });

  it("saves progress through the progress route", async () => {
    const save = await progressPost(
      sameOrigin("http://127.0.0.1/api/progress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user_id: "route-user",
          book: "sample",
          score: 4,
          total: 5,
        }),
      }),
    );
    assert.equal(save.status, 200);
    const load = await progressGet(sameOrigin("http://127.0.0.1/api/progress?user_id=route-user"));
    assert.equal(load.status, 200);
    const data = (await load.json()) as { records: Array<{ score: number }> };
    assert.equal(data.records[0]?.score, 4);
  });

  it("accepts a numeric string id when marking a missed question fixed", async () => {
    resetProgressMemoryForTests();
    const saved = await saveMissedQuestion({
      user_id: "fix-user",
      book: "sample",
      question: "हामिद कौन है?",
      expected_answer: "एक लड़का",
      user_answer: "पता नहीं",
    });
    const response = await missedPost(
      sameOrigin("http://127.0.0.1/api/missed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "fix",
          user_id: "fix-user",
          id: String(saved.item.id),
        }),
      }),
    );
    assert.equal(response.status, 200);
    const data = (await response.json()) as { item: { fixed: boolean } | null };
    assert.equal(data.item?.fixed, true);
  });
});
