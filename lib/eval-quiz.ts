import { readFile } from "node:fs/promises";
import type { GradeVerdict } from "./contracts";
import { answerCapturesPartOfIdea, answersMatchExactly } from "./grade";

export type EvalCase = {
  id: string;
  language: string;
  question: string;
  expected: string;
  answer: string;
  expectedVerdict: GradeVerdict;
};

export type EvalResult = {
  total: number;
  passed: number;
  failed: Array<{ id: string; expected: GradeVerdict; actual: GradeVerdict }>;
};

export function gradeOffline(expected: string, answer: string): GradeVerdict {
  if (answersMatchExactly(expected, answer)) {
    return "correct";
  }
  if (answerCapturesPartOfIdea(expected, answer)) {
    return "partly";
  }
  return "wrong";
}

export async function loadEvalCases(
  path = new URL("../eval_cases.json", import.meta.url),
): Promise<EvalCase[]> {
  const raw = JSON.parse(await readFile(path, "utf8")) as EvalCase[];
  if (!Array.isArray(raw) || raw.length !== 30) {
    throw new Error("eval_cases.json must contain exactly 30 cases.");
  }
  return raw;
}

export async function runOfflineQuizEval(cases?: EvalCase[]): Promise<EvalResult> {
  const items = cases ?? (await loadEvalCases());
  const failed: EvalResult["failed"] = [];
  for (const item of items) {
    const actual = gradeOffline(item.expected, item.answer);
    if (actual !== item.expectedVerdict) {
      failed.push({ id: item.id, expected: item.expectedVerdict, actual });
    }
  }
  return { total: items.length, passed: items.length - failed.length, failed };
}
