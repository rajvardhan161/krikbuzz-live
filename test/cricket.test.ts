import { describe, expect, it } from 'vitest';
import { applyBall, bucketOf, currentInnings, newGame, openOvers, oversText, pointsFor, runRate } from '../shared/cricket.ts';
import type { Ball, MatchInfo, MatchState } from '../shared/types.ts';
import { SEED_MATCHES } from '../server/seed.ts';
import { bowl } from '../server/simulator.ts';

const match = SEED_MATCHES[0];
const short: MatchInfo = { ...match, overs: 2 };

function seeded(seed: number) { // small repeatable random generator (mulberry32)
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Bowl a chosen delivery. */
function deliver(state: MatchState, change: Partial<Ball> = {}, m = match): MatchState {
  const dot = bowl(m, state, () => 0);
  return applyBall(m, state, { ...dot, ...change });
}
const run = (n: number): Partial<Ball> => ({ runs: n, batRuns: n });
const extra = (extraType: Ball['extraType'], bat = 0): Partial<Ball> => ({ extraType, extras: 1, batRuns: bat, runs: 1 + bat, isLegal: extraType === 'bye' || extraType === 'legbye' });
const wicket = (state: MatchState, wicketType: Ball['wicketType'] = 'bowled'): Partial<Ball> => ({ isWicket: true, wicketType, playerOut: currentInnings(state).striker });

describe('scoring', () => {
  it('counts only legal balls in the overs', () => {
    let s = newGame(match, 1, 0);
    s = deliver(s, run(4));
    s = deliver(s, extra('wide'));
    s = deliver(s, extra('noball', 4));
    s = deliver(s, extra('legbye'));
    const inn = currentInnings(s);
    expect(inn.runs).toBe(4 + 1 + 5 + 1);
    expect(oversText(inn.legalBalls)).toBe('0.2');
    expect(inn.extras).toEqual({ wide: 1, noball: 1, bye: 0, legbye: 1 });
    expect(inn.bowlers[0].runs).toBe(10); // the leg bye is not charged to the bowler
    expect(inn.batters[0].balls).toBe(3); // the wide was not faced
  });

  it('changes strike on odd runs and at the end of the over', () => {
    let s = newGame(match, 1, 0);
    const [a, b] = match.teams[0].players;
    s = deliver(s, run(1));
    expect(currentInnings(s).striker).toBe(b);
    for (let i = 0; i < 4; i++) s = deliver(s);
    s = deliver(s, run(1)); // last ball of the over: cross, then ends change
    expect(currentInnings(s).striker).toBe(b);
    expect(currentInnings(s).nonStriker).toBe(a);
    expect(currentInnings(s).overs[0]).toMatchObject({ runs: 2, complete: true });
  });

  it('brings in the next batter, and does not credit a run out to the bowler', () => {
    let s = newGame(match, 1, 0);
    s = deliver(s, wicket(s));
    s = deliver(s, wicket(s, 'run out'));
    const inn = currentInnings(s);
    expect(inn.wickets).toBe(2);
    expect(inn.bowlers[0].wickets).toBe(1);
    expect(inn.striker).toBe(match.teams[0].players[3]);
  });

  it('gives a free hit after a no-ball until a legal ball', () => {
    let s = deliver(newGame(match, 1, 0), extra('noball'));
    expect(s.freeHit).toBe(true);
    s = deliver(s, extra('wide'));
    expect(s.freeHit).toBe(true);
    expect(deliver(s).freeHit).toBe(false);
  });

  it('ends an innings when all out, sets a target, and ends the match when it is chased', () => {
    let s = deliver(newGame(short, 1, 0), run(4), short);
    for (let i = 0; i < 10; i++) s = deliver(s, wicket(s), short);
    expect(s.innings[0]).toMatchObject({ closed: true, wickets: 10 });
    expect(s.innings[1].target).toBe(5);
    s = deliver(s, run(4), short);
    s = deliver(s, run(1), short);
    expect(s.result).toBe('Chennai Comets won by 10 wickets');
  });

  it('knows a tie and a win by runs', () => {
    const play = (first: number, second: number) => {
      let s = deliver(newGame(short, 1, 0), run(first), short);
      while (s.innings.length === 1) s = deliver(s, {}, short);
      s = deliver(s, run(second), short);
      while (!s.result) s = deliver(s, {}, short);
      return s.result;
    };
    expect(play(2, 2)).toBe('Match tied');
    expect(play(3, 2)).toBe('Mumbai Meteors won by 1 run');
  });

  it('calculates run rate from balls, not from the overs text', () => {
    expect(runRate(26, 26)).toBe(6); // 4.2 overs
    expect(runRate(0, 0)).toBe(0);
  });
});

describe('predictions', () => {
  it('puts runs in the right bucket at the edges', () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketOf)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });
  it('scores 10 for exact, 3 for the bucket next to it, 0 for two away', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
  });
  it('opens the next over only, across overs, innings and games', () => {
    let s = newGame(short, 1, 0);
    expect(openOvers(short, s, 1)).toEqual([{ game: 1, innings: 1, over: 1 }]);
    s = deliver(s, extra('wide'), short); // even a wide starts the over
    expect(openOvers(short, s)).toEqual([{ game: 1, innings: 1, over: 2 }, { game: 1, innings: 2, over: 1 }]);
    while (!s.result) s = deliver(s, {}, short);
    expect(openOvers(short, s, 1)).toEqual([{ game: 2, innings: 1, over: 1 }]);
  });
});

describe('simulator', () => {
  // expect() is slow when called for every one of ~14,000 balls, so the per-ball checks are plain.
  const same = (a: unknown, b: unknown) => { if (a !== b) throw new Error(`${a} is not ${b}`); };

  it('plays 60 complete games in which every total adds up', () => {
    const random = seeded(7);
    let state = newGame(match, 1, 0);
    let seq = 0;
    const totals = new Map<string, number>();
    while (state.game <= 60) {
      const before = state;
      const ball = bowl(match, state, random);
      if (ball.game > 60) break;
      same(ball.seq, ++seq);
      state = applyBall(match, state, ball);
      const inn = state.innings[ball.innings - 1];
      const key = `${ball.game}/${ball.innings}`;
      totals.set(key, (totals.get(key) ?? 0) + ball.runs);

      // the score printed on the ball matches the scorecard
      same(ball.score.runs, inn.runs);
      same(ball.score.wickets, inn.wickets);
      same(ball.score.overs, oversText(inn.legalBalls));
      same(ball.score.runRate, runRate(inn.runs, inn.legalBalls));
      same(inn.runs, totals.get(key));
      if (inn.closed) {
        const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
        const e = inn.extras;
        expect(sum(inn.batters.map((b) => b.runs)) + e.wide + e.noball + e.bye + e.legbye).toBe(inn.runs);
        expect(sum(inn.overs.map((o) => o.runs))).toBe(inn.runs);
        expect(sum(inn.bowlers.map((b) => b.balls))).toBe(inn.legalBalls);
        expect(Math.max(...inn.bowlers.map((b) => b.balls))).toBeLessThanOrEqual(24);
        expect(inn.legalBalls).toBeLessThanOrEqual(120);
      }
      if (before.freeHit && ball.isWicket) expect(ball.wicketType).toBe('run out');
    }
    expect(totals.size).toBe(120);
  });
});
