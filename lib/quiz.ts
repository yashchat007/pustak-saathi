import { getCachedBook, getCachedLangBook, replaceLangQuiz, replaceQuiz, saveLangQuiz, saveQuiz } from "./cache";
import { getMemoryLangSummary, getMemorySummary } from "./memory-cache";
import type { QuizQuestion, QuizRequest, QuizResponse } from "./contracts";
import {
  DEFAULT_OUTPUT_LANGUAGE,
  languageHasScript,
  outputLanguage,
  parseOutputLanguage,
  type OutputLanguageId,
} from "./languages";
import { parseQuizJson, parseQuizValue } from "./quiz-parse";
import { cleanQuizQuestions } from "./script-clean";
import {
  getMemoryLangQuiz,
  getMemoryQuiz,
  replaceMemoryLangQuiz,
  replaceMemoryQuiz,
  saveMemoryLangQuiz,
  saveMemoryQuiz,
} from "./memory-cache";

import { shareInflight } from "./inflight";
import { createHindiChatCompletion } from "./sarvam";

export { parseQuizJson, parseQuizValue };

function quizSystem(language: OutputLanguageId): string {
  const lang = outputLanguage(language);
  return [
    `Write exactly 5 short quiz questions in ${lang.englishName} (${lang.nativeName}) about the summary.`,
    'Return JSON only, with this shape: {"questions":[{"question":"...","expected_answer":"..."}]}.',
    `Each expected_answer must be a short ${lang.englishName} answer.`,
    "Ask about the main plot, who did what, and the ending.",
    `Write every question and answer in ${lang.nativeName} script only.`,
    "Transliterate names, money units, and culture terms into that script. Do not mix in Devanagari unless the language itself uses Devanagari.",
    "Do not add extra keys or commentary.",
  ].join(" ");
}

async function generateQuizQuestions(
  summary: string,
  title: string | undefined,
  language: OutputLanguageId,
): Promise<QuizQuestion[]> {
  const user = title ? `Title: ${title}\n\nSummary:\n${summary}` : summary;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await createHindiChatCompletion({
      system: quizSystem(language),
      user,
      maxTokens: 1200,
      jsonObject: true,
      errorMessage: "Could not write the quiz questions.",
    });
    const questions = parseQuizJson(raw, language);
    if (questions) {
      const cleaned = cleanQuizQuestions(questions, language, summary, title ?? "");
      if (
        cleaned.every(
          (question) =>
            languageHasScript(question.question, language) && languageHasScript(question.expected_answer, language),
        )
      ) {
        return cleaned;
      }
    }
  }

  throw new Error("Sarvam returned quiz questions that could not be read.");
}

export async function readCachedQuiz(request: QuizRequest): Promise<QuizResponse | null> {
  const language = parseOutputLanguage(request.language);
  if (language === DEFAULT_OUTPUT_LANGUAGE) {
    const cachedBook = await getCachedBook(request.fileHash);
    const cachedQuestions =
      parseQuizValue(cachedBook?.quiz_json, language) ?? parseQuizValue(getMemoryQuiz(request.fileHash), language);
    if (cachedQuestions) {
      return {
        questions: cleanQuizQuestions(cachedQuestions, language, request.summary, request.title ?? ""),
        cached: true,
      };
    }
    return null;
  }

  const cachedBook = await getCachedLangBook(request.fileHash, language);
  const cachedQuestions =
    parseQuizValue(cachedBook?.quiz_json, language) ??
    parseQuizValue(getMemoryLangQuiz(request.fileHash, language), language);
  if (cachedQuestions) {
    return {
      questions: cleanQuizQuestions(cachedQuestions, language, request.summary, request.title ?? ""),
      cached: true,
    };
  }
  return null;
}

export async function makeQuizQuestions(request: QuizRequest): Promise<QuizResponse> {
  const cached = await readCachedQuiz(request);
  if (cached) {
    return cached;
  }

  const language = parseOutputLanguage(request.language);
  return shareInflight(`quiz:${request.fileHash}:${language}`, async () => {
    const again = await readCachedQuiz(request);
    if (again) {
      return again;
    }

    const questions = await generateQuizQuestions(request.summary, request.title, language);
    const cachedBook =
      language === DEFAULT_OUTPUT_LANGUAGE
        ? await getCachedBook(request.fileHash)
        : await getCachedLangBook(request.fileHash, language);
    const storedSummary =
      language === DEFAULT_OUTPUT_LANGUAGE
        ? (cachedBook && "summary_hi" in cachedBook ? cachedBook.summary_hi?.trim() : "") ||
          getMemorySummary(request.fileHash)
        : (cachedBook && "summary" in cachedBook ? cachedBook.summary?.trim() : "") ||
          getMemoryLangSummary(request.fileHash, language);
    const storedQuiz = cachedBook?.quiz_json;
    const memoryQuiz =
      language === DEFAULT_OUTPUT_LANGUAGE
        ? getMemoryQuiz(request.fileHash)
        : getMemoryLangQuiz(request.fileHash, language);
    const storedQuizInvalid =
      (storedQuiz != null && !parseQuizValue(storedQuiz, language)) ||
      (memoryQuiz != null && !parseQuizValue(memoryQuiz, language));
    if (storedSummary && storedSummary === request.summary.trim()) {
      if (language === DEFAULT_OUTPUT_LANGUAGE) {
        if (storedQuizInvalid) {
          await replaceQuiz(request.fileHash, { questions });
          replaceMemoryQuiz(request.fileHash, questions);
        } else {
          await saveQuiz(request.fileHash, { questions });
          saveMemoryQuiz(request.fileHash, questions);
        }
      } else if (storedQuizInvalid) {
        await replaceLangQuiz(request.fileHash, language, { questions });
        replaceMemoryLangQuiz(request.fileHash, language, questions);
      } else {
        await saveLangQuiz(request.fileHash, language, { questions });
        saveMemoryLangQuiz(request.fileHash, language, questions);
      }
    }
    return { questions, cached: false };
  });
}
