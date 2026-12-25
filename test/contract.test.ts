// The contract from the brief, tested over real HTTP and WebSockets.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { bucketOf, pointsFor } from '../shared/cricket.ts';
import { ADMIN, fakeLlm, isConsecutive, startApp, until } from './helpers.ts';

let s: Awaited<ReturnType<typeof startApp>>;
const llm = fakeLlm(({ system, user }) => {
  if (system.includes('moderate')) return { block: user.includes('nasty') };
  if (system.includes('route questions')) return { queries: user.includes('top scorer') ? [{ name: 'top_scorer' }] : [] };
  return null;
});
beforeAll(async () => { s = await startApp({ llm }); });
afterAll(() => s.app.stop());

it('GET /api/health', async () => {
  expect(await s.get('/api/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
});

it('signs up, logs in and rejects bad input', async () => {
  const account = { email: 'Asha@Test.dev', password: 'password123', name: 'Asha' };
  const signup = await s.post('/api/auth/signup', { ...account, role: 'admin' });
  expect(signup.status).toBe(201);
  expect(signup.body.user).toMatchObject({ email: 'asha@test.dev', role: 'fan' }); // asking for admin does nothing
  expect(JSON.stringify(signup.body)).not.toContain('password');
  expect((await s.post('/api/auth/signup', account)).status).toBe(409);
  expect((await s.post('/api/auth/login', account)).body.token).toBeTypeOf('string');
  expect((await s.post('/api/auth/login', { ...account, password: 'wrong-password' })).status).toBe(401);
  expect((await s.post('/api/auth/signup', { email: 'nope', password: 'x' })).status).toBe(400);
});

it('enforces roles on the server', async () => {
  const [fan, admin] = [await s.fan(), await s.admin()];
  const path = '/api/matches/delhi-kolkata/simulate';
  expect((await s.post(path)).status).toBe(401);
  expect((await s.post(path, {}, 'forged.token.here')).status).toBe(401);
  expect((await s.post(path, {}, fan.token)).status).toBe(403);
  expect((await s.post(path, {}, admin.token)).status).toBe(200);
  await until(async () => (await s.get('/api/matches/delhi-kolkata/balls?since=0')).body.balls.length > 2, 'the started match');
  expect((await s.post('/api/matches/demo/simulate', { action: 'stop' }, admin.token)).status).toBe(409);
  expect(ADMIN.email).toBe(admin.user.email);
});

it('returns every ball after since, in order', async () => {
  await until(async () => (await s.get('/api/matches/demo/balls?since=0')).body.balls.length >= 8, 'some balls');
  const all = (await s.get('/api/matches/demo/balls?since=0')).body.balls;
  expect(all[0].seq).toBe(1);
  expect(isConsecutive(all.map((b: any) => b.seq))).toBe(true);
  expect((await s.get('/api/matches/demo/balls?since=5')).body.balls[0].seq).toBe(6);
  expect((await s.get('/api/matches/demo/balls?since=abc')).status).toBe(400);
  expect((await s.get('/api/matches/nope/balls')).status).toBe(404);
  expect((await s.get('/api/matches')).body.matches.map((m: any) => m.id)).toContain('demo');
  expect(all.every((b: any) => b.commentary.length > 10)).toBe(true);
});

it('replays missed balls in order before live ones when a fan reconnects', async () => {
  const first = s.socket('matchId=demo&since=0');
  await until(() => first.balls().length >= 5, 'first balls');
  first.ws.close();
  const seen = first.balls().map((b) => b.seq);
  const lastSeq = seen.at(-1);
  await until(() => s.app.matches.get('demo')!.state.seq >= lastSeq + 4, 'balls bowled while away');
  const second = s.socket(`matchId=demo&since=${lastSeq}`);
  await until(() => second.balls().length >= 10, 'replay and live');
  second.ws.close();
  const after = second.balls().map((b) => b.seq);
  expect(after[0]).toBe(lastSeq + 1);
  expect(isConsecutive([...seen, ...after])).toBe(true);
  const unknown = s.socket('matchId=nope');
  await until(() => unknown.closeCode() === 4404, 'close code');
});

it('locks, de-duplicates and scores predictions', async () => {
  const fan = await s.fan();
  const path = '/api/matches/demo/predictions';
  expect((await s.post(path, { innings: 1, over: 2, bucket: '6-10' })).status).toBe(401);
  expect((await s.post(path, { innings: 1, over: 2, bucket: '7-9' }, fan.token)).status).toBe(400);

  const { openOvers } = (await s.get('/api/matches/demo')).body;
  const over = openOvers[1]; // the later one, so the test cannot lose a race
  const results = await Promise.all([1, 2, 3].map(() => s.post(path, { ...over, bucket: '6-10' }, fan.token)));
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]); // one per over, even sent together

  const settled = await until(async () => (await s.get(path, fan.token)).body.predictions.find((p: any) => p.points !== null), 'scoring', 8000);
  const balls = (await s.get('/api/matches/demo/balls')).body.balls.filter((b: any) => b.game === over.game && b.innings === over.innings && b.over === over.over);
  const runs = balls.reduce((n: number, b: any) => n + b.runs, 0);
  expect(settled.points).toBe(pointsFor('6-10', bucketOf(runs)));
  const board = (await s.get('/api/matches/demo/leaderboard')).body.leaderboard;
  expect(board.find((r: any) => r.userId === fan.user.id)).toMatchObject({ points: settled.points, predictions: 1 });
  expect((await s.post(path, { innings: over.innings, over: over.over, bucket: '0-5' }, fan.token)).body.code).toBe('OVER_LOCKED');
});

it('delivers chat live, blocks abuse with 422 and limits to 5 per 10 seconds', async () => {
  const [fan, other] = [await s.fan(), await s.fan()];
  const socket = s.socket();
  await until(() => socket.messages.length, 'hello');
  const path = '/api/matches/demo/chat';
  expect((await s.post(path, { text: 'hello' })).status).toBe(401);
  expect((await s.post(path, { text: 'What a shot!' }, fan.token)).status).toBe(201);
  await until(() => socket.messages.find((m) => m.type === 'chat' && m.message.text === 'What a shot!'), 'chat broadcast');
  expect((await s.post(path, { text: 'something nasty' }, fan.token)).status).toBe(422); // caught by the AI
  expect((await s.post(path, { text: 'what the fuck' }, fan.token)).status).toBe(422); // caught by the list
  expect((await s.get(path)).body.messages.some((m: any) => /nasty|fuck/.test(m.text))).toBe(false);

  const burst = await Promise.all(Array.from({ length: 7 }, (_, i) => s.post(path, { text: `go ${i}` }, other.token)));
  expect(burst.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 429, 429]);
  expect(burst.find((r) => r.status === 429)!.headers.get('retry-after')).toBeTruthy();
  socket.ws.close();
});

it('answers and refuses questions', async () => {
  await until(() => s.app.matches.get('demo')!.state.innings[0].runs > 0, 'runs');
  const path = '/api/matches/demo/ask';
  expect((await s.post(path, { question: 'who is the top scorer?' })).body).toMatchObject({ grounded: true, answer: expect.stringMatching(/top scorer/) });
  expect((await s.post(path, { question: 'who will win the world cup?' })).body).toMatchObject({ grounded: false, answer: expect.stringMatching(/can't answer/) });
  expect((await s.post(path, {})).status).toBe(400);
});

it('refuses push endpoints that are not browser push services', async () => {
  const subscribe = (endpoint: string) => s.post('/api/push/subscribe', { matchId: 'demo', subscription: { endpoint, keys: { p256dh: 'a', auth: 'b' } } });
  expect((await subscribe('http://169.254.169.254/latest')).status).toBe(400);
  expect((await subscribe('https://fcm.googleapis.com.evil.com/x')).status).toBe(400);
  expect((await subscribe('https://fcm.googleapis.com/fcm/send/abc')).status).toBe(201);
});

it('ends the innings with a summary of three highlights', async () => {
  const summaries = await until(async () => { const r = (await s.get('/api/matches/delhi-kolkata')).body.summaries; return r.length && r; }, 'summary', 15_000);
  expect(summaries[0].highlights).toHaveLength(3);
}, 20_000);
