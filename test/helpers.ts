import WebSocket from 'ws';
import { createApp } from '../server/app.ts';
import { localBus, type Bus } from '../server/bus.ts';
import { loadConfig } from '../server/config.ts';
import { openDb, type Db } from '../server/db.ts';
import type { Llm } from '../server/ai/llm.ts';

export const ADMIN = { email: 'admin@test.dev', password: 'admin-password' };

/** A stand-in for the AI. `reply` decides what "the model" says. */
export const fakeLlm = (reply: (r: { system: string; user: string }) => Record<string, unknown> | null) =>
  ({ enabled: true, calls: 0, failures: 0, status: () => ({}), json: async (r: any) => reply(r) }) as unknown as Llm;
export const noLlm = { enabled: false, status: () => ({}), json: async () => null } as unknown as Llm;

export async function startApp(options: { ballMs?: number; db?: Db; bus?: Bus; name?: string; llm?: Llm } = {}) {
  const config = loadConfig({ BALL_INTERVAL_MS: String(options.ballMs ?? 100), ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, JWT_SECRET: 'test' });
  const app = await createApp(config, options.db ?? (await openDb('memory')), options.bus ?? localBus(), options.name ?? 'one', options.llm ?? noLlm);
  const port = await app.start(0);
  const base = `http://127.0.0.1:${port}`;
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const response = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, body: (await response.json()) as any };
  };
  let n = 0;
  return {
    app, port, call,
    get: (path: string, token?: string) => call('GET', path, undefined, token),
    post: (path: string, body?: unknown, token?: string) => call('POST', path, body, token),
    fan: async () => (await call('POST', '/api/auth/signup', { email: `fan${Date.now()}-${n++}@test.dev`, password: 'password123', name: `Fan ${n}` })).body as { token: string; user: any },
    admin: async () => (await call('POST', '/api/auth/login', ADMIN)).body as { token: string; user: any },
    socket: (query = 'matchId=demo') => listen(`ws://127.0.0.1:${port}/ws?${query}`),
  };
}

export function listen(url: string) {
  const ws = new WebSocket(url);
  const messages: any[] = [];
  let closed: number | null = null;
  ws.on('message', (raw) => messages.push(JSON.parse(String(raw))));
  ws.on('close', (code) => { closed = code; });
  ws.on('error', () => {});
  return { ws, messages, balls: () => messages.filter((m) => m.type === 'ball'), closeCode: () => closed };
}

export async function until<T>(check: () => T | Promise<T>, what = 'condition', ms = 10_000): Promise<Exclude<T, false | null | undefined | 0>> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value as Exclude<T, false | null | undefined | 0>;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

export const isConsecutive = (seqs: number[]) => seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1);
