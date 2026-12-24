import { Pool, type QueryResultRow } from "pg";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS books_cache (
  file_hash     TEXT PRIMARY KEY,
  title         TEXT,
  summary_hi    TEXT,
  quiz_json     JSONB,
  audio_parts   INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audio_parts (
  file_hash     TEXT NOT NULL REFERENCES books_cache(file_hash) ON DELETE CASCADE,
  part          INTEGER NOT NULL,
  mp3           BYTEA NOT NULL,
  PRIMARY KEY (file_hash, part)
);

CREATE TABLE IF NOT EXISTS progress (
  user_id       TEXT NOT NULL,
  book          TEXT NOT NULL,
  score         INTEGER NOT NULL DEFAULT 0,
  total         INTEGER NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, book)
);

CREATE TABLE IF NOT EXISTS missed_questions (
  id              BIGSERIAL PRIMARY KEY,
  user_id         TEXT NOT NULL,
  book            TEXT NOT NULL,
  question        TEXT NOT NULL,
  expected_answer TEXT,
  user_answer     TEXT,
  fixed           BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket        TEXT NOT NULL,
  window_start  TIMESTAMPTZ NOT NULL,
  count         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);

CREATE TABLE IF NOT EXISTS book_chunks (
  file_hash     TEXT NOT NULL,
  chunk_index   INTEGER NOT NULL,
  text          TEXT NOT NULL,
  PRIMARY KEY (file_hash, chunk_index)
);

DO $$
BEGIN
  ALTER TABLE progress ALTER COLUMN score TYPE NUMERIC USING score::numeric;
EXCEPTION
  WHEN others THEN
    NULL;
END $$;
`;

type GlobalDb = {
  pool?: Pool;
  schemaReady?: Promise<boolean>;
  unavailable?: boolean;
};

const globalDb = globalThis as typeof globalThis & { __pustakDb?: GlobalDb };

function dbState(): GlobalDb {
  globalDb.__pustakDb ??= {};
  return globalDb.__pustakDb;
}

export function readDatabaseUrl(): string {
  const candidates = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.DATABASE_URL_UNPOOLED,
  ];
  for (const candidate of candidates) {
    const value = candidate?.trim() ?? "";
    if (value) {
      return value;
    }
  }
  return "";
}

function getPool(): Pool | null {
  const state = dbState();
  if (state.unavailable) {
    return null;
  }
  const connectionString = readDatabaseUrl();
  if (!connectionString) {
    return null;
  }
  state.pool ??= new Pool({ connectionString, max: 5 });
  return state.pool;
}

async function ensureSchema(): Promise<boolean> {
  const state = dbState();
  if (state.unavailable) {
    return false;
  }
  const pool = getPool();
  if (!pool) {
    return false;
  }

  state.schemaReady ??= (async () => {
    try {
      await pool.query(SCHEMA_SQL);
      return true;
    } catch {
      state.unavailable = true;
      return false;
    }
  })();

  return state.schemaReady;
}

export async function isDatabaseAvailable(): Promise<boolean> {
  return ensureSchema();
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
    const result = await pool.query<T>(text, params);
    return result.rows;
  } catch {
    return null;
  }
}
