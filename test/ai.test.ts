import { describe, expect, it, vi } from 'vitest';
import { ask, REFUSAL, routeByKeyword } from '../server/ai/ask.ts';
import { Commentator, phraseIsSafe } from '../server/ai/commentary.ts';
import { commentaryIsGrounded, numbersIn, supportedBy } from '../server/ai/grounding.ts';
import { isAbusive, locallyBlocked } from '../server/ai/moderation.ts';
import { inningsFacts } from '../server/ai/summary.ts';
import { loadConfig } from '../server/config.ts';
import { SEED_MATCHES } from '../server/seed.ts';
import { bowl } from '../server/simulator.ts';
import { applyBall, newGame } from '../shared/cricket.ts';
import type { Ball } from '../shared/types.ts';
import { fakeLlm, noLlm } from './helpers.ts';

const match = SEED_MATCHES[0];
const squad = match.teams.flatMap((t) => t.players);
let state = newGame(match, 1, 0);
let last: Ball | null = null;
for (let i = 0; i < 200; i++) { last = bowl(match, state); state = applyBall(match, state, last); }
const topScorer = [...state.innings.flatMap((i) => i.batters)].sort((a, b) => b.runs - a.runs)[0];

describe('ask the match', () => {
  const says = (queries: unknown) => fakeLlm(() => ({ queries }) as Record<string, unknown>);

  it('answers from the scorecard, not from the AI', async () => {
    const llm = fakeLlm(() => ({ queries: [{ name: 'top_scorer' }], answer: 'Sachin made 999' }));
    const { answer, grounded } = await ask(llm, match, state, last, 'who is the top scorer?');
    expect(answer).toContain(String(topScorer.runs));
    expect(answer).not.toContain('999');
    expect(grounded).toBe(true);
  });
  it('gives the same answer without AI', async () => {
    const result = await ask(noLlm, match, state, last, 'who is the top scorer?');
    expect(result).toMatchObject({ router: 'keywords', queries: ['top_scorer'] });
    expect(result.answer).toContain(String(topScorer.runs));
  });
  it('refuses when the AI finds no matching query, or asks for one that does not exist', async () => {
    expect((await ask(says([]), match, state, last, 'who will win?')).answer).toBe(REFUSAL);
    expect((await ask(says([{ name: 'constructor' }, { name: 'drop_table' }, null]), match, state, last, 'x')).answer).toBe(REFUSAL);
  });
  it('refuses players and overs that are not in the data', async () => {
    expect((await ask(says([{ name: 'player', player: 'Virat Kohli' }]), match, state, last, 'x')).answer).toBe(REFUSAL);
    expect((await ask(says([{ name: 'over_runs', over: 99 }]), match, state, last, 'x')).answer).toBe(REFUSAL);
  });
  it.each(['Who will win the match?', 'How many runs did Virat Kohli make?', 'What is the weather like?', 'who has the most runs in IPL history?', 'tell me a joke'])('keyword fallback refuses "%s"', (q) => {
    expect(routeByKeyword(q, match)).toEqual([]);
  });
  it.each([['What is the score?', 'score'], ['Who took the most wickets?', 'top_wicket_taker'], ['How is Aarav Kulkarni batting?', 'player'], ['runs in over 3', 'over_runs'], ['what is the run rate', 'run_rate'], ['Who got out last?', 'last_wicket'], ['Which over went for the most runs?', 'biggest_over']])('keyword fallback routes "%s"', (q, name) => {
    expect(routeByKeyword(q, match)[0]?.name).toBe(name);
  });
});

describe('grounding', () => {
  const four = { ...last!, isWicket: false, extraType: null, batRuns: 4, runs: 4, striker: squad[0], nonStriker: squad[1], bowler: squad[17], fielder: null } as Ball;
  const ok = (text: string, ball = four) => commentaryIsGrounded(text, ball, squad);

  it('reads numbers in digits and in words', () => {
    expect(numbersIn('made 45 with three sixes')).toEqual([45, 3, 6]);
  });
  it('accepts a line that matches the ball', () => {
    expect(ok('Aarav leans into the drive and that races away for four!')).toBe(true);
  });
  it.each([
    'Aarav brings up a wonderful fifty!', 'That takes the score to 87.', 'Smashed for six!', 'Gone! Caught in the deep!',
    'Karthik hammers that through the covers.', 'His third boundary of the over.', 'They need 24 from here.',
  ])('rejects an invented claim: "%s"', (text) => expect(ok(text)).toBe(false));

  it('keeps only phrases that fit any ball of their kind', () => {
    expect(phraseIsSafe('{striker} drills {bowler} past {region}!', 'four')).toBe(true);
    expect(phraseIsSafe('{striker} moves to 50 with a {shot}', 'four')).toBe(false);
    expect(phraseIsSafe('{fielder} throws it back', 'dot')).toBe(false); // no fielder on a dot ball
    expect(phraseIsSafe('{striker} is dismissed', 'dot')).toBe(false);
    expect(phraseIsSafe('What a shot', 'four')).toBe(false); // says nothing about the ball
  });
  it('checks a summary sentence against its fact', () => {
    const fact = 'Aarav Kulkarni top-scored with 45 off 30 balls.';
    expect(supportedBy('Kulkarni lit up the evening with 45 from 30.', fact, squad)).toBe(true);
    expect(supportedBy('Kulkarni hit 54 from 30.', fact, squad)).toBe(false);
    expect(supportedBy('Kulkarni and Raman shared 45.', fact, squad)).toBe(false);
    expect(inningsFacts(state, 1).highlights).toHaveLength(3);
  });
});

describe('moderation', () => {
  it.each(['you are a FUCKING joke', 'f u c k this', 'sh1t umpire', 'fuuuuck', 'tu chutiya hai'])('blocks "%s" without AI', (t) => expect(locallyBlocked(t)).toBe(true));
  it.each(['What a shot!', 'Scunthorpe fans here', 'Come on Mumbai!!!', 'that was a class innings', 'He is out for 100', 'Shiva and Randiv are here'])('allows "%s"', (t) => expect(locallyBlocked(t)).toBe(false));
  it('uses the AI verdict for what a list cannot see, and still works when the AI is down', async () => {
    expect(await isAbusive(fakeLlm(() => ({ block: true })), 'nobody would miss you')).toBe(true);
    expect(await isAbusive(noLlm, 'great over')).toBe(false);
  });
});

it('fills the phrase book soon after an AI outage at startup', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const llm = fakeLlm(() => (++calls <= 2 ? null : { four: ['{striker} drills {bowler} past {region}!'] }));
  const db = { query: async () => [] } as any;
  const commentator = new Commentator(llm, {} as any, db, loadConfig({}).ai);
  await commentator.start();
  await vi.advanceTimersByTimeAsync(29_000);
  expect(calls).toBe(1);
  await vi.advanceTimersByTimeAsync(2_000); // tries again after 30 s
  expect(calls).toBe(2);
  await vi.advanceTimersByTimeAsync(60_000); // then after a minute
  expect(commentator.status().phrases.four).toBe(1);
  commentator.stop();
  vi.useRealTimers();
});
