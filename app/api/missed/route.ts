import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { isOutputLanguageId } from "@/lib/languages";
import { loadMissedQuestions, markMissedFixed, saveMissedQuestion } from "@/lib/progress";
import { requireSameAppRequest } from "@/lib/rate-limit";
import {
  MAX_BOOK_NAME_CHARS,
  MAX_MISSED_ANSWER_CHARS,
  MAX_MISSED_QUESTION_CHARS,
  MAX_USER_ID_CHARS,
} from "@/lib/validate";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function GET(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }
  const userId = new URL(request.url).searchParams.get("user_id")?.trim() ?? "";
  if (!userId) {
    return jsonError("user_id is required.", 400);
  }
  if (userId.length > MAX_USER_ID_CHARS) {
    return jsonError("user_id is too long.", 400);
  }
  return Response.json(await loadMissedQuestions(userId));
}

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }
  const parsedBody = await readJsonBodyOrResponse(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }
  const body = parsedBody.value;
  if (!isRecord(body)) {
    return jsonError("Request body must be a JSON object.", 400);
  }

  if (body.action === "fix") {
    const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
    const id = Number(body.id);
    if (!userId || !Number.isInteger(id) || id < 1) {
      return jsonError("user_id and id are required to mark a question fixed.", 400);
    }
    if (userId.length > MAX_USER_ID_CHARS) {
      return jsonError("user_id is too long.", 400);
    }
    return Response.json(await markMissedFixed(userId, id));
  }

  const userId = typeof body.user_id === "string" ? body.user_id.trim() : "";
  const book = typeof body.book === "string" ? body.book.trim() : "";
  const question = typeof body.question === "string" ? body.question.trim() : "";
  const expected = typeof body.expected_answer === "string" ? body.expected_answer.trim() : "";
  const answer = typeof body.user_answer === "string" ? body.user_answer.trim() : "";
  if (!userId || !book || !question || !expected) {
    return jsonError("user_id, book, question, and expected_answer are required.", 400);
  }
  if (userId.length > MAX_USER_ID_CHARS) {
    return jsonError("user_id is too long.", 400);
  }
  if (book.length > MAX_BOOK_NAME_CHARS) {
    return jsonError("book is too long.", 400);
  }
  if (question.length > MAX_MISSED_QUESTION_CHARS) {
    return jsonError("The question is too long.", 400);
  }
  if (expected.length > MAX_MISSED_ANSWER_CHARS || answer.length > MAX_MISSED_ANSWER_CHARS) {
    return jsonError("The answer is too long.", 400);
  }
  if (body.language !== undefined && !isOutputLanguageId(body.language)) {
    return jsonError("language must be one of the 10 supported Indian languages.", 400);
  }

  return Response.json(
    await saveMissedQuestion({
      user_id: userId,
      book,
      question,
      expected_answer: expected,
      user_answer: answer,
      language: typeof body.language === "string" ? body.language : undefined,
    }),
  );
}
