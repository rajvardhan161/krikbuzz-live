import { randomBytes } from 'node:crypto';

/** Puts DATABASE_PASSWORD into the address, so it can be pasted as it is, with any symbols in it. */
function databaseUrl(address?: string, password?: string) {
  if (!address || !password) return address || null; // empty: embedded Postgres (PGlite) in .data/
  const url = new URL(address);
  url.password = encodeURIComponent(password.trim());
  return url.href;
}

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production && !env.JWT_SECRET) throw new Error('JWT_SECRET is required in production');
  if (production && !env.DATABASE_URL) throw new Error('DATABASE_URL is required in production');
  const ballMs = Number(env.BALL_INTERVAL_MS ?? 2500);
  if (!(ballMs >= 20 && ballMs <= 3000)) throw new Error('BALL_INTERVAL_MS must be between 20 and 3000');
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: databaseUrl(env.DATABASE_URL, env.DATABASE_PASSWORD),
    redisUrl: env.REDIS_URL || null, // empty: single instance, in-memory pub/sub
    jwtSecret: env.JWT_SECRET || randomBytes(32).toString('hex'),
    ballMs,
    admin: env.ADMIN_EMAIL && env.ADMIN_PASSWORD ? { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD } : null,
    fan: env.FAN_EMAIL && env.FAN_PASSWORD ? { email: env.FAN_EMAIL, password: env.FAN_PASSWORD } : null,
    publicUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || null,
    ai: {
      geminiKey: env.GEMINI_API_KEY || null,
      geminiModel: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      groqKey: env.GROQ_API_KEY || null,
      groqModel: env.GROQ_MODEL || 'openai/gpt-oss-20b',
      openrouterKey: env.OPENROUTER_API_KEY || null,
      openrouterModel: env.OPENROUTER_MODEL || 'openrouter/free',
      commentaryCallsPerDay: Number(env.COMMENTARY_CALLS_PER_DAY ?? 200),
      commentaryGapMs: Number(env.COMMENTARY_GAP_MS ?? 15_000),
    },
  };
}
export type Config = ReturnType<typeof loadConfig>;
