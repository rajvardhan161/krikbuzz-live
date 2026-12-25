// Decides what happens on the next ball. Pure: state + random numbers in, one ball out.
import { currentInnings, oversText, readyForNextBall, runRate } from '../shared/cricket.ts';
import type { Ball, ExtraType, MatchInfo, MatchState, WicketType } from '../shared/types.ts';

type Outcome = { weight: number; bat?: number; extra?: ExtraType; wicket?: true };

const OUTCOMES: Outcome[] = [
  { weight: 32, bat: 0 },
  { weight: 35, bat: 1 },
  { weight: 7, bat: 2 },
  { weight: 1, bat: 3 },
  { weight: 11, bat: 4 },
  { weight: 5, bat: 6 },
  { weight: 3, extra: 'wide' },
  { weight: 1, extra: 'noball' },
  { weight: 1, extra: 'bye' },
  { weight: 1, extra: 'legbye' },
  { weight: 5, wicket: true },
];

const SHOTS: Record<number, string[]> = {
  0: ['forward defence', 'back-foot block', 'leave', 'mistimed drive'],
  1: ['push', 'nudge', 'glance', 'dab'],
  2: ['clip', 'flick', 'chip'],
  3: ['punch', 'late cut'],
  4: ['cover drive', 'square cut', 'pull', 'straight drive', 'sweep'],
  6: ['lofted drive', 'slog sweep', 'hook', 'helicopter shot'],
};
const REGIONS = ['cover', 'mid-wicket', 'long-on', 'long-off', 'fine leg', 'point', 'square leg', 'third man'];
const WICKETS: WicketType[] = ['caught', 'caught', 'caught', 'bowled', 'bowled', 'lbw', 'run out', 'stumped'];

const pick = <T>(items: T[], random: () => number) => items[Math.floor(random() * items.length)];

function pickOutcome(random: () => number): Outcome {
  let roll = random() * OUTCOMES.reduce((sum, o) => sum + o.weight, 0);
  for (const outcome of OUTCOMES) if ((roll -= outcome.weight) < 0) return outcome;
  return OUTCOMES[0];
}

export function bowl(match: MatchInfo, before: MatchState, random: () => number = Math.random): Ball {
  const state = readyForNextBall(match, before);
  const inn = currentInnings(state);
  const over = Math.floor(inn.legalBalls / 6) + 1;
  const fielding = match.teams.find((t) => t.name === inn.bowlingTeam)!.players;
  // Five bowlers in rotation: nobody bowls two overs in a row or more than four in a T20.
  const bowler = fielding[6 + ((over - 1) % 5)];

  const outcome = pickOutcome(random);
  // On a free hit only a run out can dismiss the batter.
  const wicketType = !outcome.wicket ? null : state.freeHit ? 'run out' : pick(WICKETS, random);
  const extraType = outcome.extra ?? null;
  const batRuns = extraType === 'noball' ? pick([0, 0, 1, 4], random) : outcome.bat ?? 0;
  const extras = extraType ? 1 : 0;
  const runs = batRuns + extras;
  const isLegal = extraType !== 'wide' && extraType !== 'noball';

  const legalBalls = inn.legalBalls + (isLegal ? 1 : 0);
  const hit = !extraType && !wicketType;
  return {
    type: 'ball', seq: before.seq + 1, matchId: match.id, game: state.game, innings: inn.number,
    over, ball: (inn.legalBalls % 6) + 1,
    battingTeam: inn.battingTeam, bowlingTeam: inn.bowlingTeam,
    striker: inn.striker, nonStriker: inn.nonStriker, bowler,
    runs, batRuns, extras, extraType, isLegal,
    isWicket: wicketType !== null, wicketType, playerOut: wicketType ? inn.striker : null,
    fielder: wicketType === 'stumped' ? fielding[0]
      : wicketType === 'caught' || wicketType === 'run out' ? pick(fielding.filter((p) => p !== bowler), random) : null,
    shot: hit ? pick(SHOTS[batRuns], random) : null,
    region: hit && batRuns > 0 ? pick(REGIONS, random) : null,
    score: {
      runs: inn.runs + runs, wickets: inn.wickets + (wicketType ? 1 : 0),
      overs: oversText(legalBalls), runRate: runRate(inn.runs + runs, legalBalls),
    },
    commentary: '', commentarySource: 'template', ts: Date.now(),
  };
}
