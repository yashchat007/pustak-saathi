import type { QuizQuestion } from "./contracts";
import type { OutputLanguageId } from "./languages";
import { parseQuizValue } from "./quiz-parse";

export type QuizSession = {
  questions: QuizQuestion[] | null;
  language: OutputLanguageId | null;
};

export function emptyQuizSession(): QuizSession {
  return { questions: null, language: null };
}

export function replaceQuizSession(
  payload: unknown,
  language: OutputLanguageId,
): QuizSession {
  const questions = parseQuizValue(payload, language);
  if (!questions) {
    return emptyQuizSession();
  }
  return { questions, language };
}

export function quizSessionForLanguage(
  session: QuizSession,
  language: OutputLanguageId,
): QuizSession {
  if (!session.questions || session.language !== language) {
    return emptyQuizSession();
  }
  return session;
}

export function quizSessionVisible(
  session: QuizSession,
  language: OutputLanguageId,
  summary: string,
): boolean {
  return Boolean(summary && session.questions && session.language === language);
}
