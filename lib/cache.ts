import { query } from "./db";

export type CachedBook = {
  file_hash: string;
  title: string | null;
  summary_hi: string | null;
  summary_en: string | null;
  extracted_text: string | null;
  extracted_language: string | null;
  quiz_json: unknown;
  audio_parts: number;
};

export async function getCachedBook(fileHash: string): Promise<CachedBook | null> {
  const rows = await query<CachedBook>(
    "SELECT file_hash, title, summary_hi, summary_en, extracted_text, extracted_language, quiz_json, audio_parts FROM books_cache WHERE file_hash = $1",
    [fileHash],
  );
  return rows?.[0] ?? null;
}

export async function getCachedChunkSummary(chunkHash: string): Promise<string | null> {
  const rows = await query<{ summary: string }>(
    "SELECT summary FROM chunk_summaries WHERE chunk_hash = $1",
    [chunkHash],
  );
  return rows?.[0]?.summary?.trim() || null;
}

export async function saveChunkSummary(chunkHash: string, summary: string): Promise<void> {
  await query(
    `INSERT INTO chunk_summaries (chunk_hash, summary)
     VALUES ($1, $2)
     ON CONFLICT (chunk_hash) DO UPDATE
     SET summary = COALESCE(chunk_summaries.summary, EXCLUDED.summary)`,
    [chunkHash, summary],
  );
}

export async function invalidateDerivedBookCache(fileHash: string): Promise<void> {
  await query(
    "UPDATE books_cache SET summary_hi=NULL, summary_en=NULL, quiz_json=NULL, audio_parts=0 WHERE file_hash=$1",
    [fileHash],
  );
  await query("DELETE FROM audio_parts WHERE file_hash=$1", [fileHash]);
}

export async function saveExtractedText(
  fileHash: string,
  extractedText: string,
  language?: string | null,
): Promise<void> {
  if (language) {
    await query(
      `INSERT INTO books_cache (file_hash, extracted_text, extracted_language)
       VALUES ($1, $2, $3)
       ON CONFLICT (file_hash) DO UPDATE
       SET extracted_text = EXCLUDED.extracted_text,
           extracted_language = EXCLUDED.extracted_language`,
      [fileHash, extractedText, language],
    );
    return;
  }

  await query(
    `INSERT INTO books_cache (file_hash, extracted_text)
     VALUES ($1, $2)
     ON CONFLICT (file_hash) DO UPDATE
     SET extracted_text = COALESCE(books_cache.extracted_text, EXCLUDED.extracted_text)`,
    [fileHash, extractedText],
  );
}

export async function saveEnglishSummary(fileHash: string, summaryEn: string): Promise<void> {
  await query(
    `INSERT INTO books_cache (file_hash, summary_en)
     VALUES ($1, $2)
     ON CONFLICT (file_hash) DO UPDATE
     SET summary_en = COALESCE(books_cache.summary_en, EXCLUDED.summary_en)`,
    [fileHash, summaryEn],
  );
}

export async function saveSummary(options: {
  fileHash: string;
  title?: string;
  summary: string;
}): Promise<void> {
  await query(
    `INSERT INTO books_cache (file_hash, title, summary_hi)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_hash) DO UPDATE
     SET title = COALESCE(books_cache.title, EXCLUDED.title),
         summary_hi = COALESCE(books_cache.summary_hi, EXCLUDED.summary_hi)`,
    [options.fileHash, options.title ?? null, options.summary],
  );
}

export async function saveAudioParts(options: {
  fileHash: string;
  title?: string;
  summary?: string;
  parts: Buffer[];
}): Promise<boolean> {
  const existing = await getCachedAudioPartCount(options.fileHash);
  if (existing && existing > 0) {
    return true;
  }

  const inserted = await query(
    `INSERT INTO books_cache (file_hash, title, summary_hi, audio_parts)
     VALUES ($1, $2, $3, 0)
     ON CONFLICT (file_hash) DO UPDATE
     SET title = COALESCE(books_cache.title, EXCLUDED.title),
         summary_hi = COALESCE(books_cache.summary_hi, EXCLUDED.summary_hi)
     RETURNING file_hash`,
    [options.fileHash, options.title ?? null, options.summary ?? null],
  );
  if (!inserted) {
    return false;
  }

  for (const [index, mp3] of options.parts.entries()) {
    const saved = await query(
      `INSERT INTO audio_parts (file_hash, part, mp3)
       VALUES ($1, $2, $3)
       ON CONFLICT (file_hash, part) DO NOTHING`,
      [options.fileHash, index, mp3],
    );
    if (!saved) {
      return false;
    }
  }

  const counted = await query(
    `UPDATE books_cache
     SET audio_parts = $2
     WHERE file_hash = $1 AND audio_parts = 0
     RETURNING file_hash`,
    [options.fileHash, options.parts.length],
  );
  return counted !== null;
}

export async function getAudioPart(fileHash: string, part: number): Promise<Buffer | null> {
  const rows = await query<{ mp3: Buffer }>(
    "SELECT mp3 FROM audio_parts WHERE file_hash = $1 AND part = $2",
    [fileHash, part],
  );
  const mp3 = rows?.[0]?.mp3;
  return mp3 ?? null;
}

export async function getCachedAudioPartCount(fileHash: string): Promise<number | null> {
  const book = await getCachedBook(fileHash);
  if (!book || book.audio_parts < 1) {
    return null;
  }
  return book.audio_parts;
}

export async function saveQuiz(fileHash: string, questions: unknown): Promise<void> {
  await query(
    `INSERT INTO books_cache (file_hash, quiz_json)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (file_hash) DO UPDATE
     SET quiz_json = COALESCE(books_cache.quiz_json, EXCLUDED.quiz_json)`,
    [fileHash, JSON.stringify(questions)],
  );
}
