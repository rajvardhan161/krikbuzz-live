// The scoring engine. Pure functions, no I/O, used by the server AND the browser,
// so the scoreboard can never disagree between the two.
import type { Ball, Bucket, Innings, MatchInfo, MatchState, OverRef } from './types.ts';

export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];

/** 26 legal balls -> "4.2". Wides and no-balls are never counted. */
export const oversText = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

export const runRate = (runs: number, legalBalls: number) =>
  legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;

export const bucketOf = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** 10 for the right bucket, 3 for the bucket next to it, otherwise 0. */
export function pointsFor(predicted: Bucket, actual: Bucket): number {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

function openInnings(match: MatchInfo, game: number, number: number, target: number | null): Innings {
  // Teams take turns to bat first from game to game.
  const first = (game + 1) % 2;
  const batting = match.teams[number === 1 ? first : 1 - first];
  const bowling = match.teams[number === 1 ? 1 - first : first];
  return {
    number, battingTeam: batting.name, bowlingTeam: bowling.name,
    runs: 0, wickets: 0, legalBalls: 0,
    extras: { wide: 0, noball: 0, bye: 0, legbye: 0 },
    batters: batting.players.slice(0, 2).map(newBatter),
    bowlers: [], overs: [], fallOfWickets: [],
    striker: batting.players[0], nonStriker: batting.players[1],
    target, closed: false,
  };
}

const newBatter = (name: string) => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, howOut: null as string | null });

export function newGame(match: MatchInfo, game: number, seq: number): MatchState {
  return { matchId: match.id, seq, game, innings: [openInnings(match, game, 1, null)], freeHit: false, result: null };
}

export const currentInnings = (state: MatchState) => state.innings[state.innings.length - 1];

/** The state the next ball is bowled in: a finished game rolls over to a fresh one. */
export const readyForNextBall = (match: MatchInfo, state: MatchState) =>
  state.result ? newGame(match, state.game + 1, state.seq) : state;

/** Apply one ball. Returns a new state and never changes the one passed in. */
export function applyBall(match: MatchInfo, previous: MatchState, ball: Ball): MatchState {
  const state = structuredClone(ball.game === previous.game ? previous : newGame(match, ball.game, previous.seq));
  const inn = currentInnings(state);
  const squad = match.teams.find((t) => t.name === inn.battingTeam)!.players;

  state.seq = ball.seq;
  inn.runs += ball.runs;
  if (ball.extraType) inn.extras[ball.extraType] += ball.extras;
  if (ball.isLegal) inn.legalBalls += 1;

  const batter = inn.batters.find((b) => b.name === ball.striker)!;
  if (ball.extraType !== 'wide') batter.balls += 1; // a no-ball counts as faced, a wide does not
  batter.runs += ball.batRuns;
  if (ball.batRuns === 4) batter.fours += 1;
  if (ball.batRuns === 6) batter.sixes += 1;

  let bowler = inn.bowlers.find((b) => b.name === ball.bowler);
  if (!bowler) inn.bowlers.push((bowler = { name: ball.bowler, balls: 0, runs: 0, wickets: 0 }));
  if (ball.isLegal) bowler.balls += 1;
  if (ball.extraType !== 'bye' && ball.extraType !== 'legbye') bowler.runs += ball.runs; // byes are not the bowler's fault

  let over = inn.overs[ball.over - 1];
  if (!over) inn.overs.push((over = { over: ball.over, runs: 0, wickets: 0, complete: false }));
  over.runs += ball.runs;

  // Batters cross when they physically run an odd number.
  const ran = ball.extraType === 'wide' ? 0 : ball.extraType === 'noball' ? ball.batRuns : ball.runs;
  if (ran % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];

  if (ball.isWicket && ball.playerOut) {
    inn.wickets += 1;
    over.wickets += 1;
    if (ball.wicketType !== 'run out') bowler.wickets += 1;
    const out = inn.batters.find((b) => b.name === ball.playerOut)!;
    out.out = true;
    out.howOut = howOut(ball);
    inn.fallOfWickets.push({ wicket: inn.wickets, score: inn.runs, overs: oversText(inn.legalBalls), player: ball.playerOut });
    const next = squad[inn.wickets + 1];
    if (next) {
      inn.batters.push(newBatter(next));
      if (inn.striker === ball.playerOut) inn.striker = next;
      else inn.nonStriker = next;
    }
  }

  // After a no-ball the next ball is a free hit, and it stays one until a legal ball is bowled.
  state.freeHit = ball.extraType === 'noball' || (state.freeHit && !ball.isLegal);

  const overDone = ball.isLegal && inn.legalBalls % 6 === 0;
  if (overDone) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];

  const chased = inn.target !== null && inn.runs >= inn.target;
  if (inn.wickets === 10 || inn.legalBalls === match.overs * 6 || chased) {
    inn.closed = true;
    if (inn.number === 1) state.innings.push(openInnings(match, state.game, 2, inn.runs + 1));
    else state.result = resultText(state);
    state.freeHit = false;
  }
  over.complete = overDone || inn.closed;
  return state;
}

function howOut(ball: Ball): string {
  switch (ball.wicketType) {
    case 'caught': return `c ${ball.fielder} b ${ball.bowler}`;
    case 'stumped': return `st ${ball.fielder} b ${ball.bowler}`;
    case 'run out': return `run out (${ball.fielder})`;
    case 'lbw': return `lbw b ${ball.bowler}`;
    default: return `b ${ball.bowler}`;
  }
}

function resultText(state: MatchState): string {
  const [first, second] = state.innings;
  if (second.runs > first.runs) {
    const left = 10 - second.wickets;
    return `${second.battingTeam} won by ${left} wicket${left === 1 ? '' : 's'}`;
  }
  if (second.runs === first.runs) return 'Match tied';
  const margin = first.runs - second.runs;
  return `${first.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
}

/** Overs a fan may predict right now: the next `count` overs that have not started. The first is "the next over". */
export function openOvers(match: MatchInfo, state: MatchState, count = 2): OverRef[] {
  const live = readyForNextBall(match, state);
  const inn = currentInnings(live);
  let ref: OverRef = { game: live.game, innings: inn.number, over: Math.floor(inn.legalBalls / 6) + 1 };
  const following = (r: OverRef): OverRef =>
    r.over < match.overs ? { ...r, over: r.over + 1 }
      : r.innings === 1 ? { game: r.game, innings: 2, over: 1 }
        : { game: r.game + 1, innings: 1, over: 1 };
  if (inn.overs[ref.over - 1]) ref = following(ref); // the current over has already started
  const open = [ref];
  while (open.length < count) open.push(following(open[open.length - 1]));
  return open;
}
