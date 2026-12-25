import { afterEach, expect, it, vi } from 'vitest';
import { Llm } from '../server/ai/llm.ts';
import { loadConfig } from '../server/config.ts';
import { fakeLlm, startApp, until } from './helpers.ts';

afterEach(() => vi.unstubAllGlobals());
const ai = loadConfig({ GEMINI_API_KEY: 'g', GROQ_API_KEY: 'q' }).ai;
const ask = { system: 's', user: 'u', timeoutMs: 1000 };
const says = (content: string) => Response.json({ choices: [{ message: { content } }] });

it('moves to the next provider when one is out of quota, and rests the first', async () => {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => { urls.push(new URL(url).hostname); return url.includes('google') ? new Response('', { status: 429 }) : says('```json\n{"ok":true}\n```'); });
  const llm = new Llm(ai);
  expect(await llm.json(ask)).toEqual({ ok: true });
  await llm.json(ask);
  expect(urls).toEqual(['generativelanguage.googleapis.com', 'api.groq.com', 'api.groq.com']);
});

it('returns null, not an error, when every provider fails', async () => {
  vi.stubGlobal('fetch', async () => says('Sorry, I cannot do that'));
  expect(await new Llm(ai).json(ask)).toBeNull();
});

it('fills commentary from AI phrases and throws away the unsafe ones', async () => {
  const phrases = ['{striker} meets {bowler} with calm assurance.', '{striker} races to 50 against {bowler}!'];
  const llm = fakeLlm(({ system, user }) => system.includes('reusable') ? Object.fromEntries(JSON.parse(user).map((k: any) => [k.kind, phrases])) : null);
  const s = await startApp({ llm });
  const demo = s.app.matches.get('demo')!;
  const written = await until(() => { const list = demo.balls.filter((b) => b.commentarySource === 'ai-phrase'); return list.length > 10 && list; }, 'AI phrases');
  expect(written.every((b) => b.commentary === `${b.striker} meets ${b.bowler} with calm assurance.`)).toBe(true);
  await s.app.stop();
});
