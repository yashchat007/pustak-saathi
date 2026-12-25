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
  await query("DELETE FROM stored_audio_parts WHERE audio_hash=$1", [fileHash]);
  await invalidateLangBookCache(fileHash);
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

export async function invalidateSummaryAudio(fileHash: string, language: string, storageHash: string): Promise<void> {
  if (language === "hi") {
    await query("UPDATE books_cache SET audio_parts=0 WHERE file_hash=$1", [fileHash]);
    await query("DELETE FROM audio_parts WHERE file_hash=$1", [fileHash]);
  } else {
    await query(
      "UPDATE book_lang_cache SET audio_hash=NULL, audio_parts=0 WHERE file_hash=$1 AND language=$2",
      [fileHash, language],
    );
  }
  await query("DELETE FROM audio_parts WHERE file_hash=$1", [storageHash]);
  await query("DELETE FROM stored_audio_parts WHERE audio_hash=$1", [storageHash]);
}

export async function replaceSummary(fileHash: string, summary: string): Promise<void> {
  await query(
    `INSERT INTO books_cache (file_hash, summary_hi)
     VALUES ($1, $2)
     ON CONFLICT (file_hash) DO UPDATE
     SET summary_hi = EXCLUDED.summary_hi`,
    [fileHash, summary],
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
  if (mp3) {
    return mp3;
  }
  const stored = await query<{ mp3: Buffer }>(
    "SELECT mp3 FROM stored_audio_parts WHERE audio_hash = $1 AND part = $2",
    [fileHash, part],
  );
  return stored?.[0]?.mp3 ?? null;
}

export async function getCachedAudioPartCount(fileHash: string): Promise<number | null> {
  const book = await getCachedBook(fileHash);
  if (book && book.audio_parts > 0) {
    return book.audio_parts;
  }
  const stored = await query<{ count: string | number }>(
    "SELECT COUNT(*)::int AS count FROM stored_audio_parts WHERE audio_hash = $1",
    [fileHash],
  );
  const count = Number(stored?.[0]?.count ?? 0);
  return count > 0 ? count : null;
}

export async function saveDetachedAudioParts(audioHash: string, parts: Buffer[]): Promise<boolean> {
  const existing = await getCachedAudioPartCount(audioHash);
  if (existing && existing > 0) {
    return true;
  }

  for (const [index, mp3] of parts.entries()) {
    const saved = await query(
      `INSERT INTO stored_audio_parts (audio_hash, part, mp3)
       VALUES ($1, $2, $3)
       ON CONFLICT (audio_hash, part) DO NOTHING`,
      [audioHash, index, mp3],
    );
    if (!saved) {
      return false;
    }
  }
  return true;
}

export async function getCachedExplain(
  cacheKey: string,
): Promise<{ answer: string; quote: string; found: boolean } | null> {
  const rows = await query<{ answer: string; quote: string; found: boolean }>(
    "SELECT answer, quote, found FROM ask_explain_cache WHERE cache_key = $1",
    [cacheKey],
  );
  const row = rows?.[0];
  if (!row?.answer?.trim()) {
    return null;
  }
  return { answer: row.answer.trim(), quote: row.quote?.trim() ?? "", found: row.found !== false };
}

export async function saveCachedExplain(
  cacheKey: string,
  value: { answer: string; quote: string; found: boolean },
): Promise<void> {
  await query(
    `INSERT INTO ask_explain_cache (cache_key, answer, quote, found)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (cache_key) DO NOTHING`,
    [cacheKey, value.answer, value.quote, value.found],
  );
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

export async function replaceQuiz(fileHash: string, questions: unknown): Promise<void> {
  await query(
    `INSERT INTO books_cache (file_hash, quiz_json)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (file_hash) DO UPDATE
     SET quiz_json = EXCLUDED.quiz_json`,
    [fileHash, JSON.stringify(questions)],
  );
}

export type CachedLangBook = {
  file_hash: string;
  language: string;
  summary: string | null;
  summary_en: string | null;
  quiz_json: unknown;
  audio_hash: string | null;
  audio_parts: number;
};

export async function getCachedLangBook(
  fileHash: string,
  language: string,
): Promise<CachedLangBook | null> {
  const rows = await query<CachedLangBook>(
    "SELECT file_hash, language, summary, summary_en, quiz_json, audio_hash, audio_parts FROM book_lang_cache WHERE file_hash = $1 AND language = $2",
    [fileHash, language],
  );
  return rows?.[0] ?? null;
}

export async function saveLangSummary(
  fileHash: string,
  language: string,
  summary: string,
): Promise<void> {
  await query(
    `INSERT INTO book_lang_cache (file_hash, language, summary)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_hash, language) DO UPDATE
     SET summary = COALESCE(book_lang_cache.summary, EXCLUDED.summary)`,
    [fileHash, language, summary],
  );
}

export async function replaceLangSummary(fileHash: string, language: string, summary: string): Promise<void> {
  await query(
    `INSERT INTO book_lang_cache (file_hash, language, summary)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_hash, language) DO UPDATE
     SET summary = EXCLUDED.summary`,
    [fileHash, language, summary],
  );
}

export async function saveLangEnglishSummary(
  fileHash: string,
  language: string,
  summaryEn: string,
): Promise<void> {
  await query(
    `INSERT INTO book_lang_cache (file_hash, language, summary_en)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_hash, language) DO UPDATE
     SET summary_en = COALESCE(book_lang_cache.summary_en, EXCLUDED.summary_en)`,
    [fileHash, language, summaryEn],
  );
}

export async function saveLangQuiz(
  fileHash: string,
  language: string,
  questions: unknown,
): Promise<void> {
  await query(
    `INSERT INTO book_lang_cache (file_hash, language, quiz_json)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (file_hash, language) DO UPDATE
     SET quiz_json = COALESCE(book_lang_cache.quiz_json, EXCLUDED.quiz_json)`,
    [fileHash, language, JSON.stringify(questions)],
  );
}

export async function replaceLangQuiz(
  fileHash: string,
  language: string,
  questions: unknown,
): Promise<void> {
  await query(
    `INSERT INTO book_lang_cache (file_hash, language, quiz_json)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (file_hash, language) DO UPDATE
     SET quiz_json = EXCLUDED.quiz_json`,
    [fileHash, language, JSON.stringify(questions)],
  );
}

export async function saveLangAudioMeta(
  fileHash: string,
  language: string,
  audioHash: string,
  audioParts: number,
): Promise<void> {
  await query(
    `INSERT INTO book_lang_cache (file_hash, language, audio_hash, audio_parts)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (file_hash, language) DO UPDATE
     SET audio_hash = COALESCE(book_lang_cache.audio_hash, EXCLUDED.audio_hash),
         audio_parts = CASE
           WHEN book_lang_cache.audio_parts > 0 THEN book_lang_cache.audio_parts
           ELSE EXCLUDED.audio_parts
         END`,
    [fileHash, language, audioHash, audioParts],
  );
}

export async function invalidateLangBookCache(fileHash: string): Promise<void> {
  const rows = await query<{ audio_hash: string | null }>(
    "SELECT audio_hash FROM book_lang_cache WHERE file_hash = $1",
    [fileHash],
  );
  for (const row of rows ?? []) {
    if (row.audio_hash) {
      await query("DELETE FROM audio_parts WHERE file_hash=$1", [row.audio_hash]);
      await query("DELETE FROM stored_audio_parts WHERE audio_hash=$1", [row.audio_hash]);
    }
  }
  await query("DELETE FROM book_lang_cache WHERE file_hash=$1", [fileHash]);
  await query("DELETE FROM book_chunk_embeddings WHERE file_hash=$1", [fileHash]);
  await query("DELETE FROM book_chunks WHERE file_hash=$1", [fileHash]);
}

export async function deleteChunkEmbeddings(fileHash: string): Promise<void> {
  await query("DELETE FROM book_chunk_embeddings WHERE file_hash=$1", [fileHash]);
}

export async function getChunkEmbeddings(
  fileHash: string,
): Promise<Array<{ chunk_index: number; embedding: unknown }>> {
  const rows = await query<{ chunk_index: number; embedding: unknown }>(
    "SELECT chunk_index, embedding FROM book_chunk_embeddings WHERE file_hash = $1 ORDER BY chunk_index ASC",
    [fileHash],
  );
  return rows ?? [];
}

export async function saveChunkEmbedding(
  fileHash: string,
  chunkIndex: number,
  embedding: number[],
): Promise<void> {
  await query(
    `INSERT INTO book_chunk_embeddings (file_hash, chunk_index, embedding)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (file_hash, chunk_index) DO NOTHING`,
    [fileHash, chunkIndex, JSON.stringify(embedding)],
  );
}
