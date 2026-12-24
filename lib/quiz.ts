import type { GradeResponse, QuizQuestion } from "./contracts";

export async function makeQuizQuestions(): Promise<QuizQuestion[]> {
  throw new Error("Quiz generation is not implemented yet.");
}

export async function gradeAnswer(): Promise<GradeResponse> {
  throw new Error("Quiz grading is not implemented yet.");
}
