import { query } from "./db";
import type { MissedQuestion, MissedSaveRequest, ProgressRecord, ProgressSaveRequest } from "./contracts";

type MemoryProgress = {
  records: Map<string, ProgressRecord>;
  missed: MissedQuestion[];
  nextId: number;
};

type GlobalProgress = {
  store?: MemoryProgress;
};

const globalProgress = globalThis as typeof globalThis & { __pustakProgress?: GlobalProgress };

function memory(): MemoryProgress {
  globalProgress.__pustakProgress ??= {
    store: {
      records: new Map(),
      missed: [],
      nextId: 1,
    },
  };
  globalProgress.__pustakProgress.store ??= {
    records: new Map(),
    missed: [],
    nextId: 1,
  };
  return globalProgress.__pustakProgress.store;
}

function progressKey(userId: string, book: string): string {
  return `${userId}::${book}`;
}

export async function saveProgress(
  input: ProgressSaveRequest,
): Promise<{ record: ProgressRecord; stored: boolean }> {
  const record: ProgressRecord = {
    user_id: input.user_id,
    book: input.book,
    score: input.score,
    total: input.total,
  };

  const rows = await query<ProgressRecord>(
    `INSERT INTO progress (user_id, book, score, total, updated_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id, book) DO UPDATE
     SET score = EXCLUDED.score,
         total = EXCLUDED.total,
         updated_at = now()
     RETURNING user_id, book, score, total, updated_at`,
    [input.user_id, input.book, input.score, input.total],
  );

  if (rows?.[0]) {
    return { record: { ...rows[0], score: Number(rows[0].score) }, stored: true };
  }

  memory().records.set(progressKey(input.user_id, input.book), record);
  return { record, stored: false };
}

export async function loadProgress(userId: string): Promise<{ records: ProgressRecord[]; stored: boolean }> {
  const rows = await query<ProgressRecord>(
    "SELECT user_id, book, score, total, updated_at FROM progress WHERE user_id = $1 ORDER BY updated_at DESC",
    [userId],
  );
  if (rows) {
    return {
      records: rows.map((row) => ({ ...row, score: Number(row.score) })),
      stored: true,
    };
  }

  return {
    records: [...memory().records.values()].filter((record) => record.user_id === userId),
    stored: false,
  };
}

export async function saveMissedQuestion(
  input: MissedSaveRequest,
): Promise<{ item: MissedQuestion; stored: boolean }> {
  const language = input.language?.trim() || null;
  const rows = await query<MissedQuestion>(
    `INSERT INTO missed_questions (user_id, book, question, expected_answer, user_answer, fixed, language)
     VALUES ($1, $2, $3, $4, $5, false, $6)
     ON CONFLICT (user_id, book, question) DO UPDATE
     SET expected_answer = EXCLUDED.expected_answer,
         user_answer = EXCLUDED.user_answer,
         language = COALESCE(EXCLUDED.language, missed_questions.language),
         fixed = false
     RETURNING id, user_id, book, question, expected_answer, user_answer, fixed, language`,
    [input.user_id, input.book, input.question, input.expected_answer, input.user_answer, language],
  );
  if (rows?.[0]) {
    return { item: { ...rows[0], id: Number(rows[0].id) }, stored: true };
  }

  const store = memory();
  const existing = store.missed.find(
    (entry) =>
      entry.user_id === input.user_id && entry.book === input.book && entry.question === input.question,
  );
  if (existing) {
    existing.expected_answer = input.expected_answer;
    existing.user_answer = input.user_answer;
    existing.language = language ?? existing.language;
    existing.fixed = false;
    return { item: existing, stored: false };
  }
  const item: MissedQuestion = {
    id: store.nextId,
    user_id: input.user_id,
    book: input.book,
    question: input.question,
    expected_answer: input.expected_answer,
    user_answer: input.user_answer,
    fixed: false,
    language,
  };
  store.nextId += 1;
  store.missed.push(item);
  return { item, stored: false };
}

function dedupeMissed(items: MissedQuestion[]): MissedQuestion[] {
  const seen = new Set<string>();
  const unique: MissedQuestion[] = [];
  for (const item of items) {
    const key = `${item.user_id}::${item.book}::${item.question}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

export async function loadMissedQuestions(
  userId: string,
): Promise<{ items: MissedQuestion[]; stored: boolean }> {
  const rows = await query<MissedQuestion>(
    `SELECT id, user_id, book, question, expected_answer, user_answer, fixed, language
     FROM missed_questions
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [userId],
  );
  if (rows) {
    return {
      items: dedupeMissed(rows.map((row) => ({ ...row, id: Number(row.id) }))),
      stored: true,
    };
  }
  return {
    items: dedupeMissed(memory().missed.filter((item) => item.user_id === userId)),
    stored: false,
  };
}

export async function markMissedFixed(
  userId: string,
  id: number,
): Promise<{ item: MissedQuestion | null; stored: boolean }> {
  const rows = await query<MissedQuestion>(
    `UPDATE missed_questions
     SET fixed = true
     WHERE id = $1 AND user_id = $2
     RETURNING id, user_id, book, question, expected_answer, user_answer, fixed, language`,
    [id, userId],
  );
  if (rows) {
    const row = rows[0];
    return { item: row ? { ...row, id: Number(row.id) } : null, stored: true };
  }

  const item = memory().missed.find((entry) => entry.id === id && entry.user_id === userId) ?? null;
  if (item) {
    item.fixed = true;
  }
  return { item, stored: false };
}

export function resetProgressMemoryForTests(): void {
  globalProgress.__pustakProgress = {
    store: {
      records: new Map(),
      missed: [],
      nextId: 1,
    },
  };
}
