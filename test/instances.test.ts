// Two server instances sharing one database, joined by a bus we can make unreliable.
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Bus, BusHandler } from '../server/bus.ts';
import { openDb, type Db } from '../server/db.ts';
import { Store } from '../server/store.ts';
import { SEED_MATCHES } from '../server/seed.ts';
import { bowl } from '../server/simulator.ts';
import { applyBall, newGame } from '../shared/cricket.ts';
import { isConsecutive, startApp, until } from './helpers.ts';

let loss = 0;
function joinedBuses(): [Bus, Bus] {
  const handlers: BusHandler[] = [];
  const make = (me: number): Bus => ({
    redis: null, async close() {}, onMessage(h) { handlers[me] = h; },
    publish(matchId, message) { if (Math.random() >= loss) setImmediate(() => handlers[1 - me]?.(matchId, structuredClone(message))); },
  });
  return [make(0), make(1)];
}

let real: Db, a: Awaited<ReturnType<typeof startApp>>, b: typeof a;
beforeAll(async () => {
  real = await openDb('memory');
  const db: Db = { query: real.query, async close() {} };
  const [busA, busB] = joinedBuses();
  a = await startApp({ db, bus: busA, name: 'A' });
  b = await startApp({ db, bus: busB, name: 'B' });
});
afterAll(async () => { await b.app.stop(); await real.close(); });

it('only one instance bowls, fans on both get every ball, and the other takes over when it stops', async () => {
  expect([a.app.bowling.isBowling('demo'), b.app.bowling.isBowling('demo')]).toEqual([true, false]);
  const [onA, onB] = [a.socket('matchId=demo&since=0'), b.socket('matchId=demo&since=0')];
  await until(() => onB.balls().length >= 10, 'balls on B');

  loss = 0.4; // the bus now loses 40% of messages; gaps are repaired from the database
  await until(() => onB.balls().length >= 40, 'balls on B with a lossy bus', 15_000);
  loss = 0;

  const fan = await a.fan(); // chat crosses instances
  await a.post('/api/matches/demo/chat', { text: 'hello from A' }, fan.token);
  await until(() => onB.messages.find((m) => m.type === 'chat'), 'chat on B');

  await a.app.stop();
  const seqAtStop = b.app.matches.get('demo')!.state.seq;
  await until(() => b.app.matches.get('demo')!.state.seq > seqAtStop + 10, 'B to take over', 15_000);
  expect(onA.closeCode()).toBe(1001);
  const seqs = onB.balls().map((x) => x.seq);
  expect(seqs[0]).toBe(1);
  expect(isConsecutive(seqs)).toBe(true);
}, 40_000);

it('the database refuses a repeated or skipped seq and locks an over that has started', async () => {
  const db = await openDb('memory');
  const store = new Store(db);
  const match = SEED_MATCHES[0];
  await store.seedMatch(match);
  const [{ id }] = await db.query<{ id: number }>(`INSERT INTO users (email, name, password_hash) VALUES ('x', 'x', 'x') RETURNING id`);
  const over1 = { game: 1, innings: 1, over: 1 };
  expect(await store.predict(match.id, id, over1, '0-5')).toBe('ok');
  expect(await store.predict(match.id, id, over1, '11+')).toBe('duplicate');

  const state = newGame(match, 1, 0);
  const first = bowl(match, state);
  expect(await store.insertBall(first)).toBe(true);
  expect(await store.insertBall(first)).toBe(false);
  expect(await store.insertBall({ ...bowl(match, applyBall(match, state, first)), seq: 3 })).toBe(false);

  const [{ id: late }] = await db.query<{ id: number }>(`INSERT INTO users (email, name, password_hash) VALUES ('y', 'y', 'y') RETURNING id`);
  expect(await store.predict(match.id, late, over1, '0-5')).toBe('locked');
  expect(await store.predict(match.id, late, { ...over1, over: 2 }, '0-5')).toBe('ok');
  await db.close();
});
