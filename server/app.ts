// Wires everything together: REST API, WebSocket endpoint, static web app.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { openOvers } from '../shared/cricket.ts';
import { ask } from './ai/ask.ts';
import { Commentator } from './ai/commentary.ts';
import { Llm } from './ai/llm.ts';
import { isAbusive } from './ai/moderation.ts';
import { Summariser } from './ai/summary.ts';
import { Auth } from './auth.ts';
import { Bowling } from './bowling.ts';
import type { Bus } from './bus.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { LiveMatch } from './live.ts';
import { isPushEndpoint, Push } from './push.ts';
import { RateLimiter } from './ratelimit.ts';
import { SEED_MATCHES } from './seed.ts';
import { Store } from './store.ts';

const signupBody = z.object({ email: z.email().max(200), password: z.string().min(8).max(100), name: z.string().trim().min(1).max(40) });
const loginBody = z.object({ email: z.string().min(1).max(200), password: z.string().min(1).max(100) });
const predictionBody = z.object({ innings: z.int().min(1).max(2), over: z.int().min(1), bucket: z.enum(['0-5', '6-10', '11+']) });
const chatBody = z.object({ text: z.string().trim().min(1).max(300) });
const askBody = z.object({ question: z.string().trim().min(1).max(300) });
const simulateBody = z.object({ action: z.enum(['start', 'stop']).default('start') });
const pushBody = z.object({
  matchId: z.string(),
  subscription: z.object({ endpoint: z.string().max(1000).refine(isPushEndpoint, 'not a browser push endpoint'), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new HttpError(400, 'INVALID_INPUT', `${issue.path.join('.') || 'body'}: ${issue.message}`);
}

export async function createApp(config: Config, db: Db, bus: Bus, instance: string = randomUUID().slice(0, 8), llm = new Llm(config.ai)) {
  const store = new Store(db);
  const auth = new Auth(db, config.jwtSecret);
  const limiter = new RateLimiter(bus.redis);
  const push = new Push(db);
  const commentator = new Commentator(llm, store, db, config.ai);
  const summariser = new Summariser(llm, commentator);

  await push.load();
  for (const match of SEED_MATCHES) await store.seedMatch(match);
  await store.setStatus('demo', 'live');
  if (config.admin) await auth.ensureUser(config.admin.email, config.admin.password, 'Admin', 'admin');
  if (config.fan) await auth.ensureUser(config.fan.email, config.fan.password, 'Test Fan', 'fan');

  const matches = new Map<string, LiveMatch>();
  for (const match of await store.matches()) {
    const live = new LiveMatch(match, store, bus);
    await live.load();
    matches.set(match.id, live);
  }
  bus.onMessage((matchId, message) => void matches.get(matchId)?.receive(message).catch(() => {}));

  const bowling = new Bowling({ store, matches, commentator, summariser, push, instance, ballMs: config.ballMs });

  // ---- HTTP

  const app = express();
  app.set('trust proxy', 1); // the host's load balancer sets the real client address
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
      // Safe to open to any origin: auth is a bearer token, never a cookie.
      'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE',
    });
    if (req.method === 'OPTIONS') res.sendStatus(204);
    else next();
  });
  app.use(compression());
  app.use(express.json({ limit: '10kb' }));

  const limit = async (key: string, max: number, windowMs: number, message: string, res: Response) => {
    const wait = await limiter.hit(key, max, windowMs);
    if (!wait) return;
    res.set('Retry-After', String(Math.ceil(wait / 1000)));
    throw new HttpError(429, 'RATE_LIMITED', message);
  };
  const matchFor = (req: Request): LiveMatch => {
    const live = matches.get(String(req.params.id));
    if (!live) throw new HttpError(404, 'NO_SUCH_MATCH', 'There is no match with this id');
    return live;
  };

  app.get('/api/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/api/status', (_req, res) => {
    res.json({
      instance, uptimeSeconds: Math.round(process.uptime()), redis: bus.redis?.status ?? 'off', ai: llm.status(), commentary: commentator.status(),
      matches: [...matches.values()].map((m) => ({ id: m.match.id, status: m.match.status, headSeq: m.state.seq, fansHere: m.clients.size, bowlingHere: bowling.isBowling(m.match.id) })),
    });
  });

  app.post('/api/auth/signup', async (req, res) => {
    const body = parse(signupBody, req.body);
    await limit(`signup:${req.ip}`, 60, 60_000, 'Too many sign-ups from this network. Try again in a minute.', res);
    const user = await auth.signup(body.email, body.password, body.name);
    res.status(201).json({ token: auth.tokenFor(user), user });
  });
  app.post('/api/auth/login', async (req, res) => {
    const body = parse(loginBody, req.body);
    await limit(`login:${req.ip}:${body.email.toLowerCase()}`, 10, 60_000, 'Too many attempts. Try again in a minute.', res);
    const user = await auth.login(body.email, body.password);
    res.json({ token: auth.tokenFor(user), user });
  });
  app.get('/api/auth/me', auth.required, (_req, res) => { res.json({ user: res.locals.user }); });

  app.get('/api/matches', (_req, res) => {
    res.json({
      matches: [...matches.values()].map(({ match, state, balls }) => ({ ...match, headSeq: state.seq, score: balls.at(-1)?.score ?? null, battingTeam: balls.at(-1)?.battingTeam ?? null, result: state.result })),
    });
  });
  /** Everything a client needs to draw the page. The WebSocket then continues from state.seq. */
  app.get('/api/matches/:id', async (req, res) => {
    const live = matchFor(req);
    live.lastRead = Date.now();
    const summaries = await store.latestSummaries(live.match.id);
    // Read the live state after the await, so state and balls describe the same moment.
    const { match, state, balls } = live;
    res.json({ match, state, recentBalls: balls.slice(-60), openOvers: openOvers(match, state), summaries, fans: live.fans() });
  });
  app.get('/api/matches/:id/balls', (req, res) => {
    const live = matchFor(req);
    const since = Number(req.query.since ?? 0);
    if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'INVALID_INPUT', 'since must be a whole number');
    live.lastRead = Date.now();
    res.json({ balls: live.ballsSince(since), headSeq: live.state.seq });
  });

  app.post('/api/matches/:id/predictions', auth.required, async (req, res) => {
    const live = matchFor(req);
    const body = parse(predictionBody, req.body);
    if (body.over > live.match.overs) throw new HttpError(400, 'INVALID_INPUT', `over: this match has ${live.match.overs} overs`);
    if (live.match.status !== 'live') throw new HttpError(409, 'NOT_LIVE', 'This match is not live');
    const over = openOvers(live.match, live.state).find((o) => o.innings === body.innings && o.over === body.over);
    if (!over) throw new HttpError(409, 'OVER_LOCKED', 'Predictions are open only for the next over, before it starts');
    const outcome = await store.predict(live.match.id, res.locals.user.id, over, body.bucket);
    if (outcome === 'locked') throw new HttpError(409, 'OVER_LOCKED', 'This over has already started');
    if (outcome === 'duplicate') throw new HttpError(409, 'ALREADY_PREDICTED', 'You already have a prediction for this over');
    res.status(201).json({ prediction: { ...over, bucket: body.bucket, points: null } });
  });
  app.get('/api/matches/:id/predictions', auth.required, async (req, res) => {
    res.json({ predictions: await store.myPredictions(matchFor(req).match.id, res.locals.user.id) });
  });
  app.get('/api/matches/:id/leaderboard', async (req, res) => {
    res.json({ leaderboard: await store.leaderboard(matchFor(req).match.id) });
  });

  app.get('/api/matches/:id/chat', async (req, res) => {
    res.json({ messages: await store.recentChat(matchFor(req).match.id) });
  });
  app.post('/api/matches/:id/chat', auth.required, async (req, res) => {
    const live = matchFor(req);
    const { text } = parse(chatBody, req.body);
    // Counted before moderation, so sending abuse quickly is limited too.
    await limit(`chat:${res.locals.user.id}`, 5, 10_000, 'Slow down: 5 messages every 10 seconds.', res);
    if (await isAbusive(llm, text)) throw new HttpError(422, 'MESSAGE_BLOCKED', 'This message was blocked. Keep the chat friendly.');
    const message = await store.addChat(live.match.id, res.locals.user, text);
    await live.emit({ type: 'chat', message });
    res.status(201).json({ message });
  });

  app.post('/api/matches/:id/ask', auth.optional, async (req, res) => {
    const live = matchFor(req);
    const { question } = parse(askBody, req.body);
    await limit(`ask:${res.locals.user?.id ?? req.ip}`, 20, 60_000, 'Too many questions. Try again in a minute.', res);
    if (!live.balls.length) return void res.json({ answer: 'This match has not started, so there is no data yet.', grounded: false, queries: [] });
    res.json(await ask(llm, live.match, live.state, live.balls.at(-1)!, question));
  });

  app.post('/api/matches/:id/simulate', auth.required, auth.admin, async (req, res) => {
    const { match } = matchFor(req);
    const { action } = parse(simulateBody, req.body);
    if (match.id === 'demo' && action === 'stop') throw new HttpError(409, 'ALWAYS_LIVE', 'The demo match is always live');
    await store.setStatus(match.id, action === 'start' ? 'live' : 'paused');
    await bowling.manage();
    res.json({ matchId: match.id, status: action === 'start' ? 'live' : 'paused' });
  });

  app.get('/api/push/key', (_req, res) => { res.json({ publicKey: push.publicKey }); });
  app.post('/api/push/subscribe', async (req, res) => {
    const body = parse(pushBody, req.body);
    if (!matches.has(body.matchId)) throw new HttpError(404, 'NO_SUCH_MATCH', 'There is no match with this id');
    await limit(`push:${req.ip}`, 10, 60_000, 'Too many requests', res);
    await push.subscribe(body.matchId, body.subscription);
    res.status(201).json({ subscribed: true });
  });
  app.post('/api/push/unsubscribe', async (req, res) => {
    await push.unsubscribe(parse(z.object({ endpoint: z.string() }), req.body).endpoint);
    res.json({ subscribed: false });
  });

  app.use('/api', () => { throw new HttpError(404, 'NOT_FOUND', 'There is no such endpoint'); });

  const dist = fileURLToPath(new URL('../web/dist/', import.meta.url));
  if (existsSync(dist)) {
    app.use('/assets', express.static(`${dist}assets`, { immutable: true, maxAge: '1y' })); // file names contain a hash
    app.use(express.static(dist, { maxAge: 0 }));
    app.get('/{*path}', (_req, res) => { res.sendFile('index.html', { root: dist }); });
  }

  app.use((error: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) return void res.status(error.status).json({ error: error.message, code: error.code });
    if (error.status && error.status < 500) return void res.status(error.status).json({ error: 'The request could not be read', code: 'BAD_REQUEST' });
    console.error('[http]', error);
    res.status(500).json({ error: 'Something went wrong on our side', code: 'INTERNAL' });
  });

  // ---- WebSocket: /ws?matchId=demo&since=123

  const server = createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024, perMessageDeflate: false });
  const alive = new WeakSet<WebSocket>();
  wss.on('connection', (socket, req) => {
    socket.on('error', () => socket.terminate());
    const params = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const live = matches.get(params.get('matchId') ?? '');
    if (!live) return socket.close(4404, 'No such match');
    const raw = params.get('since');
    const since = raw === null || raw === '' ? null : Number(raw);
    if (since !== null && (!Number.isInteger(since) || since < 0)) return socket.close(4400, 'since must be a whole number');
    alive.add(socket);
    socket.on('pong', () => alive.add(socket));
    live.join(socket, since);
  });
  wss.on('error', () => {}); // also reported on the http server

  // Drop connections that died without saying goodbye, for example a phone that lost signal.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!alive.has(socket)) { socket.terminate(); continue; }
      alive.delete(socket);
      socket.ping();
    }
  }, 25_000);
  const presence = setInterval(() => matches.forEach((m) => m.announceFans(instance)), 5000);

  return {
    server, matches, store, auth, bowling,
    async start(port: number) {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, resolve); });
      await commentator.start();
      await bowling.start();
      return (server.address() as { port: number }).port;
    },
    async stop() {
      clearInterval(heartbeat);
      clearInterval(presence);
      commentator.stop();
      await bowling.stop();
      for (const socket of wss.clients) socket.close(1001, 'Server restarting'); // clients reconnect and catch up
      await new Promise<void>((resolve) => { server.close(() => resolve()); setTimeout(() => { server.closeAllConnections(); resolve(); }, 1000).unref(); });
      await bus.close();
      await db.close();
    },
  };
}
