import { Pool, type QueryResultRow } from "pg";

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS books_cache (
    file_hash     TEXT PRIMARY KEY,
    title         TEXT,
    summary_hi    TEXT,
    quiz_json     JSONB,
    audio_parts   INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS audio_parts (
    file_hash     TEXT NOT NULL REFERENCES books_cache(file_hash) ON DELETE CASCADE,
    part          INTEGER NOT NULL,
    mp3           BYTEA NOT NULL,
    PRIMARY KEY (file_hash, part)
  )`,
  `CREATE TABLE IF NOT EXISTS progress (
    user_id       TEXT NOT NULL,
    book          TEXT NOT NULL,
    score         NUMERIC NOT NULL DEFAULT 0,
    total         INTEGER NOT NULL DEFAULT 0,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, book)
  )`,
  `CREATE TABLE IF NOT EXISTS missed_questions (
    id              BIGSERIAL PRIMARY KEY,
    user_id         TEXT NOT NULL,
    book            TEXT NOT NULL,
    question        TEXT NOT NULL,
    expected_answer TEXT,
    user_answer     TEXT,
    fixed           BOOLEAN NOT NULL DEFAULT false,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    bucket        TEXT NOT NULL,
    window_start  TIMESTAMPTZ NOT NULL,
    count         INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (bucket, window_start)
  )`,
  `CREATE TABLE IF NOT EXISTS book_chunks (
    file_hash     TEXT NOT NULL,
    chunk_index   INTEGER NOT NULL,
    text          TEXT NOT NULL,
    PRIMARY KEY (file_hash, chunk_index)
  )`,
  `ALTER TABLE progress ALTER COLUMN score TYPE NUMERIC USING score::numeric`,
  `DELETE FROM missed_questions a
   USING missed_questions b
   WHERE a.id > b.id
     AND a.user_id = b.user_id
     AND a.book = b.book
     AND a.question = b.question`,
  `CREATE UNIQUE INDEX IF NOT EXISTS missed_questions_user_book_question
   ON missed_questions (user_id, book, question)`,
  `ALTER TABLE books_cache ADD COLUMN IF NOT EXISTS summary_en TEXT`,
  `ALTER TABLE books_cache ADD COLUMN IF NOT EXISTS extracted_text TEXT`,
  `ALTER TABLE books_cache ADD COLUMN IF NOT EXISTS extracted_language TEXT`,
  `CREATE TABLE IF NOT EXISTS chunk_summaries (
    chunk_hash    TEXT PRIMARY KEY,
    summary       TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS book_lang_cache (
    file_hash     TEXT NOT NULL,
    language      TEXT NOT NULL,
    summary       TEXT,
    summary_en    TEXT,
    quiz_json     JSONB,
    audio_hash    TEXT,
    audio_parts   INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (file_hash, language)
  )`,
  `CREATE TABLE IF NOT EXISTS book_chunk_embeddings (
    file_hash     TEXT NOT NULL,
    chunk_index   INTEGER NOT NULL,
    embedding     JSONB NOT NULL,
    PRIMARY KEY (file_hash, chunk_index)
  )`,
  `CREATE TABLE IF NOT EXISTS stored_audio_parts (
    audio_hash    TEXT NOT NULL,
    part          INTEGER NOT NULL,
    mp3           BYTEA NOT NULL,
    PRIMARY KEY (audio_hash, part)
  )`,
  `CREATE TABLE IF NOT EXISTS ask_explain_cache (
    cache_key     TEXT PRIMARY KEY,
    answer        TEXT NOT NULL,
    quote         TEXT NOT NULL,
    found         BOOLEAN NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE missed_questions ADD COLUMN IF NOT EXISTS language TEXT`,
  `CREATE TABLE IF NOT EXISTS doc_jobs (
    job_id        TEXT PRIMARY KEY,
    file_hash     TEXT NOT NULL,
    language      TEXT NOT NULL,
    visitor_id    TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
];

type Queryable = {
  query: (text: string, params?: unknown[]) => Promise<{ rows: QueryResultRow[] }>;
};

const SCHEMA_RETRY_MS = 30_000;

type GlobalDb = {
  pool?: Pool;
  schemaReady?: Promise<boolean>;
  schemaRetryAt?: number;
  schemaRetryMs?: number;
  unavailable?: boolean;
  poolErrorBound?: boolean;
  testClient?: Queryable | null;
};

const missingUrlLog = globalThis as typeof globalThis & { __pustakDbMissingUrlLogged?: boolean };

const globalDb = globalThis as typeof globalThis & { __pustakDb?: GlobalDb };

function dbState(): GlobalDb {
  globalDb.__pustakDb ??= {};
  return globalDb.__pustakDb;
}

function safeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : error ? String(error) : "";
  return raw.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[redacted]");
}

function logDb(message: string, error?: unknown): void {
  const detail = safeErrorMessage(error);
  if (detail) {
    console.error(`[db] ${message}: ${detail}`);
    return;
  }
  console.error(`[db] ${message}`);
}

export function readDatabaseUrl(): string {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.POSTGRES_URL_NON_POOLING,
  ];
  for (const candidate of candidates) {
    const value = candidate?.trim() ?? "";
    if (value) {
      return value;
    }
  }
  return "";
}

function getPool(): Queryable | null {
  const state = dbState();
  if (state.testClient) {
    return state.testClient;
  }
  if (state.unavailable) {
    return null;
  }
  const connectionString = readDatabaseUrl();
  if (!connectionString) {
    return null;
  }
  state.pool ??= new Pool({
    connectionString,
    max: 5,
    ssl: connectionString.includes("localhost") ? undefined : { rejectUnauthorized: false },
  });
  if (!state.poolErrorBound) {
    state.pool.on("error", (error) => {
      markDatabaseForRetry(error);
    });
    state.poolErrorBound = true;
  }
  return state.pool;
}

export function markDatabaseForRetry(error?: unknown): void {
  const state = dbState();
  logDb("Postgres connection error", error);
  state.schemaReady = undefined;
  state.schemaRetryAt = Date.now() + (state.schemaRetryMs ?? SCHEMA_RETRY_MS);
}

async function ensureSchema(): Promise<boolean> {
  const state = dbState();
  if (state.unavailable && !state.testClient) {
    return false;
  }
  if (state.schemaRetryAt && Date.now() < state.schemaRetryAt) {
    return false;
  }
  const pool = getPool();
  if (!pool) {
    if (!state.testClient && !readDatabaseUrl() && !missingUrlLog.__pustakDbMissingUrlLogged) {
      missingUrlLog.__pustakDbMissingUrlLogged = true;
      logDb("Postgres is unavailable because DATABASE_URL is not set");
    }
    return false;
  }

  state.schemaReady ??= (async () => {
    let created = 0;
    for (const statement of SCHEMA_STATEMENTS) {
      try {
        await pool.query(statement);
        created += 1;
      } catch (error) {
        logDb("Schema statement failed", error);
      }
    }
    if (created === 0) {
      logDb("Schema setup failed for every statement");
      state.schemaReady = undefined;
      state.schemaRetryAt = Date.now() + (state.schemaRetryMs ?? SCHEMA_RETRY_MS);
      return false;
    }
    state.schemaRetryAt = undefined;
    return true;
  })();

  return state.schemaReady;
}

export async function query<T extends QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[] | null> {
  const ready = await ensureSchema();
  const pool = getPool();
  if (!ready || !pool) {
    return null;
  }

  try {
    const result = await pool.query(text, params);
    return result.rows as T[];
  } catch (error) {
    logDb("Query failed", error);
    return null;
  }
}

export function setDbClientForTests(client: Queryable | null): void {
  const state = dbState();
  state.testClient = client;
  state.schemaReady = undefined;
  state.schemaRetryAt = undefined;
  state.unavailable = false;
}

export function setSchemaRetryMsForTests(ms: number | undefined): void {
  dbState().schemaRetryMs = ms;
}

export function resetDbForTests(): void {
  const state = dbState();
  state.testClient = null;
  state.schemaReady = undefined;
  state.schemaRetryAt = undefined;
  state.schemaRetryMs = undefined;
  state.unavailable = false;
  state.pool = undefined;
  state.poolErrorBound = false;
}
