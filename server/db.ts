// One small interface over two Postgres drivers: `pg` for a real server, PGlite (Postgres
// compiled to WebAssembly) for local development and tests. The SQL is identical.
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { mkdirSync } from 'node:fs';

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- head_seq and (game, innings, over_no) are the position of the last ball bowled.
-- They change in the same statement that inserts the ball.
CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  info JSONB NOT NULL,
  status TEXT NOT NULL,
  head_seq INT NOT NULL DEFAULT 0,
  game INT NOT NULL DEFAULT 1,
  innings INT NOT NULL DEFAULT 0,
  over_no INT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS balls (
  match_id TEXT NOT NULL REFERENCES matches(id),
  seq INT NOT NULL,
  game INT NOT NULL,
  innings INT NOT NULL,
  over_no INT NOT NULL,
  runs INT NOT NULL,
  data JSONB NOT NULL,
  PRIMARY KEY (match_id, seq)
);
CREATE TABLE IF NOT EXISTS predictions (
  id SERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  game INT NOT NULL,
  innings INT NOT NULL,
  over_no INT NOT NULL,
  user_id INT NOT NULL REFERENCES users(id),
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (match_id, game, innings, over_no, user_id)
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  user_id INT NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_by_match ON chat_messages (match_id, id DESC);
CREATE TABLE IF NOT EXISTS summaries (
  match_id TEXT NOT NULL REFERENCES matches(id),
  game INT NOT NULL,
  innings INT NOT NULL,
  data JSONB NOT NULL,
  PRIMARY KEY (match_id, game, innings)
);
-- Commentary lines written by the AI, with {placeholders} instead of facts.
CREATE TABLE IF NOT EXISTS phrases (
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (kind, text)
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  data JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value JSONB NOT NULL);
-- Which server instance is currently bowling for which match.
CREATE TABLE IF NOT EXISTS leases (name TEXT PRIMARY KEY, holder TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL);
`;

/** url null: embedded database on disk. "memory": embedded and thrown away, for tests. */
export async function openDb(url: string | null): Promise<Db> {
  if (url && url !== 'memory') {
    const local = /@(localhost|127\.0\.0\.1|postgres)[:/]/.test(url);
    const pool = new pg.Pool({
      connectionString: url, max: 8, connectionTimeoutMillis: 8000,
      ssl: local ? false : { rejectUnauthorized: false }, // encrypted; hosted poolers use a private CA
    });
    pool.on('error', (error) => console.error('[db] idle connection error:', error.message));
    await pool.query(SCHEMA);
    return {
      query: async (sql, params) => (await pool.query(sql, params)).rows,
      close: () => pool.end(),
    };
  }
  if (!url) mkdirSync('.data', { recursive: true });
  const lite = await PGlite.create(url === 'memory' ? 'memory://' : '.data/pg');
  await lite.exec(SCHEMA);
  return {
    query: async <T>(sql: string, params?: unknown[]) => (await lite.query<T>(sql, params)).rows,
    close: () => lite.close(),
  };
}
