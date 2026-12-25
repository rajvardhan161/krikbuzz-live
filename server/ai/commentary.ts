// One line of commentary for every ball.
//
//  1. describe()  runs before the ball is sent. It picks a line the AI wrote earlier for this kind of
//     ball and fills in the names from the ball data. It is instant and needs no network.
//  2. enqueue()   runs after the ball is sent. While fans are watching, recent balls go to the AI in one
//     batch and the better lines replace the first ones. A daily budget protects the free quota.
//
// The phrase book is needed because the demo bowls ~34,000 balls a day, far beyond any free AI plan.
import type { Ball } from '../../shared/types.ts';
import type { Config } from '../config.ts';
import type { Db } from '../db.ts';
import type { LiveMatch } from '../live.ts';
import type { Store } from '../store.ts';
import { commentaryIsGrounded, numbersIn } from './grounding.ts';
import type { Llm } from './llm.ts';

// Used only until the AI has written its own lines, or if no AI key is configured.
const TEMPLATES: Record<string, string[]> = {
  dot: ['{bowler} keeps it tight and {striker} finds no gap.', 'Good ball from {bowler}. Nothing doing for {striker}.'],
  single: ['{striker} works it towards {region} and jogs through.', 'Easy single to {region} for {striker}.'],
  runs: ['{striker} finds space near {region} and they run hard.', 'Placed towards {region} by {striker}, sharp running.'],
  four: ['Cracking {shot} from {striker}! It races past {region} to the rope.', '{striker} finds the fence at {region} with a crisp {shot}.'],
  six: ['Into the crowd! {striker} sends {bowler} sailing over {region}.', 'What a hit! {striker} clears {region} with a {shot}.'],
  wide: ['{bowler} strays down the wrong line. Wide called.', 'Too far from {striker}. The umpire signals wide.'],
  noball: ['{bowler} oversteps. No-ball, and a free hit to come.', 'No-ball from {bowler}! {striker} gets a free hit.'],
  bye: ['It beats everyone and they steal a bye.', 'Past {striker} and the keeper. They sneak a bye.'],
  legbye: ['Off the pads of {striker}, and they take a leg bye.', '{bowler} hits the pads. Leg bye taken.'],
  bowled: ['Timber! {bowler} crashes through the defence of {striker}.', 'Bowled him! {striker} is beaten by {bowler}.'],
  caught: ['Up in the air and taken! {fielder} holds on, {striker} is gone.', '{striker} picks out {fielder}. {bowler} has the wicket.'],
  lbw: ['Big appeal, and the finger goes up! {striker} is trapped by {bowler}.', 'Plumb! {bowler} pins {striker} in front.'],
  'run out': ['Direct work from {fielder} and {striker} is run out!', 'A mix-up, and {fielder} makes {striker} pay. Run out!'],
  stumped: ['{striker} leaves the crease and {fielder} whips off the bails!', 'Beaten in flight! {fielder} stumps {striker} off {bowler}.'],
};

const DESCRIPTION: Record<string, string> = {
  dot: 'no run scored, not out', single: 'the batter hit it and ran a single', runs: 'the batter hit it and they ran two or three (never say how many)',
  four: 'the batter hit a four', six: 'the batter hit a six', wide: 'the ball was called wide', noball: 'the bowler bowled a no-ball, so a free hit follows',
  bye: 'a bye was run, the bat was not involved', legbye: 'a leg bye was run off the pads', bowled: 'the striker was bowled', caught: 'the striker was caught by {fielder}',
  lbw: 'the striker was out lbw', 'run out': 'the striker was run out by {fielder}', stumped: 'the striker was stumped by the keeper {fielder}',
};

// Which facts exist for each kind of ball. A line may not ask for a fact that will be missing.
const HAS_REGION = ['single', 'runs', 'four', 'six'];
const HAS_SHOT = ['four', 'six'];
const HAS_FIELDER = ['caught', 'run out', 'stumped'];
export const placeholdersFor = (kind: string) => ['striker', 'bowler',
  ...(HAS_REGION.includes(kind) ? ['region'] : []), ...(HAS_SHOT.includes(kind) ? ['shot'] : []), ...(HAS_FIELDER.includes(kind) ? ['fielder'] : [])];

export const KINDS = Object.keys(TEMPLATES);
const PHRASES_WANTED = 40; // per kind

export function kindOf(ball: Ball): string {
  if (ball.wicketType) return ball.wicketType;
  if (ball.extraType) return ball.extraType;
  return { 0: 'dot', 1: 'single', 4: 'four', 6: 'six' }[ball.batRuns] ?? 'runs';
}

const fill = (phrase: string, ball: Ball) =>
  phrase.replace(/\{(\w+)\}/g, (_, key) => String(ball[key as keyof Ball] ?? 'the field'));

/** An AI phrase is kept only if it has no numbers and works for any ball of its kind. */
export function phraseIsSafe(phrase: string, kind: string): boolean {
  if (/[<>]/.test(phrase)) return false;
  const allowed = placeholdersFor(kind);
  const used = [...phrase.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
  if (used.length === 0 || used.some((u) => !allowed.includes(u))) return false;
  const bare = phrase.replace(/\{\w+\}/g, 'X');
  const numbers = numbersIn(bare).filter((n) => !(kind === 'four' && n === 4) && !(kind === 'six' && n === 6));
  if (/[{}]/.test(bare) || numbers.length > 0) return false;
  // Check it like any other line, against a sample ball of this kind.
  return commentaryIsGrounded(bare, sampleBall(kind), []);
}

function sampleBall(kind: string): Ball {
  const batRuns = { single: 1, runs: 2, four: 4, six: 6 }[kind] ?? 0;
  const extraType = ['wide', 'noball', 'bye', 'legbye'].includes(kind) ? kind : null;
  const isWicket = ['bowled', 'caught', 'lbw', 'run out', 'stumped'].includes(kind);
  return { batRuns, runs: batRuns + (extraType ? 1 : 0), extraType, isWicket, striker: 'X', nonStriker: 'X', bowler: 'X', fielder: 'X' } as Ball;
}

export class Commentator {
  #llm: Llm; #store: Store; #db: Db; #ai: Config['ai'];
  #phrases = new Map<string, string[]>();
  #recent: string[] = []; // phrases used lately, to avoid repeating them
  #waiting = new Map<string, { live: LiveMatch; balls: Ball[] }>();
  #timers: NodeJS.Timeout[] = [];
  #fillTimer?: NodeJS.Timeout;
  #stopped = false;
  #budget = { day: '', used: 0 };

  constructor(llm: Llm, store: Store, db: Db, ai: Config['ai']) { this.#llm = llm; this.#store = store; this.#db = db; this.#ai = ai; }

  async start() {
    for (const { kind, text } of await this.#db.query<{ kind: string; text: string }>(`SELECT kind, text FROM phrases`)) this.#remember(kind, text);
    if (!this.#llm.enabled) return;
    this.#timers.push(setInterval(() => void this.#improveWaiting().catch(logError), this.#ai.commentaryGapMs));
    void this.#keepPhraseBookFull(30_000);
  }

  stop() { this.#stopped = true; this.#timers.forEach(clearInterval); clearTimeout(this.#fillTimer); }

  /** Tops up every 10 minutes. If the AI is unavailable, tries again after 30 s, then 1 min, 2 min and so on. */
  async #keepPhraseBookFull(retryMs: number) {
    const ok = await this.#fillPhraseBook().catch((error) => { logError(error); return false; });
    if (this.#stopped) return;
    const wait = ok ? 10 * 60_000 : Math.min(retryMs, 10 * 60_000);
    this.#fillTimer = setTimeout(() => void this.#keepPhraseBookFull(ok ? 30_000 : retryMs * 2), wait);
  }

  status() {
    return { phrases: Object.fromEntries(KINDS.map((k) => [k, this.#phrases.get(k)?.length ?? 0])), callsToday: this.#budget.used, callsPerDay: this.#ai.commentaryCallsPerDay };
  }

  #remember(kind: string, text: string) { this.#phrases.set(kind, [...(this.#phrases.get(kind) ?? []), text]); }

  /** Step 1: give the ball a line right now. */
  describe(ball: Ball) {
    const kind = kindOf(ball);
    const written = this.#phrases.get(kind);
    const options = written ?? TEMPLATES[kind];
    const unused = options.filter((p) => !this.#recent.includes(p));
    const phrase = (unused.length ? unused : options)[Math.floor(Math.random() * (unused.length || options.length))];
    this.#recent = [...this.#recent, phrase].slice(-60);
    ball.commentary = fill(phrase, ball);
    ball.commentarySource = written ? 'ai-phrase' : 'template';
  }

  /** Step 2: queue the ball for a live AI line. */
  enqueue(live: LiveMatch, ball: Ball) {
    if (!this.#llm.enabled || !live.isWatched()) return;
    const entry = this.#waiting.get(live.match.id) ?? { live, balls: [] };
    entry.balls = [...entry.balls, ball].slice(-6);
    this.#waiting.set(live.match.id, entry);
  }

  spend(): boolean {
    const day = new Date().toISOString().slice(0, 10);
    if (this.#budget.day !== day) this.#budget = { day, used: 0 };
    if (this.#budget.used >= this.#ai.commentaryCallsPerDay) return false;
    this.#budget.used += 1;
    return true;
  }

  async #improveWaiting() {
    for (const [id, { live, balls }] of [...this.#waiting]) {
      this.#waiting.delete(id);
      if (!this.spend()) continue;
      const answer = await this.#llm.json({
        timeoutMs: 10_000, maxTokens: 1500,
        system: 'You are a lively cricket commentator. For each ball write ONE line of at most 20 words, using only the facts given for that ball. '
          + 'Never mention scores, totals, milestones, records, earlier balls or what comes next. Never add a number that is not in the facts. '
          + 'Reply as JSON: {"lines":[{"seq":1,"text":"..."}]}',
        user: JSON.stringify(balls.map((b) => ({
          seq: b.seq, striker: b.striker, bowler: b.bowler, result: DESCRIPTION[kindOf(b)].replace('{fielder}', b.fielder ?? ''),
          runs: b.runs, shot: b.shot ?? undefined, region: b.region ?? undefined,
        }))),
      });
      const lines = Array.isArray(answer?.lines) ? answer.lines : [];
      const squad = live.match.teams.flatMap((t) => t.players);
      for (const line of lines) {
        const ball = balls.find((b) => b.seq === line?.seq);
        if (!ball || typeof line.text !== 'string' || !commentaryIsGrounded(line.text, ball, squad)) continue;
        await this.#store.setCommentary(id, ball.seq, line.text, 'ai-live');
        await live.emit({ type: 'commentary', ballSeq: ball.seq, text: line.text, source: 'ai-live' });
      }
    }
  }

  /** Ask the AI for reusable lines, for the four kinds of ball that have the fewest. False if the AI did not answer. */
  async #fillPhraseBook(): Promise<boolean> {
    for (let round = 0; round < 4; round += 1) {
      const count = (k: string) => this.#phrases.get(k)?.length ?? 0;
      const kinds = KINDS.filter((k) => count(k) < PHRASES_WANTED).sort((a, b) => count(a) - count(b)).slice(0, 4);
      if (kinds.length === 0 || !this.spend()) return true;
      const answer = await this.#llm.json({
        timeoutMs: 40_000, maxTokens: 5000,
        system: 'You write reusable cricket commentary lines. Each line is at most 18 words and describes one ball of the given kind. '
          + 'Use placeholders in curly braces for the facts, only the ones listed for that kind, and use {striker} or {bowler} in every line. '
          + 'Never write a digit, a number word, a score, a milestone, a record, or anything about earlier or later balls. Do not use pronouns for players. '
          + 'Vary the wording and energy. Reply as JSON: {"<kind>":["line", ...], ...} with 12 lines per kind.',
        user: JSON.stringify(kinds.map((kind) => ({ kind, meaning: DESCRIPTION[kind], placeholders: placeholdersFor(kind).map((p) => `{${p}}`) }))),
      });
      if (!answer) return false;
      for (const kind of kinds) {
        for (const text of Array.isArray(answer[kind]) ? (answer[kind] as unknown[]) : []) {
          if (typeof text !== 'string' || !phraseIsSafe(text, kind) || this.#phrases.get(kind)?.includes(text)) continue;
          await this.#db.query(`INSERT INTO phrases (kind, text) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [kind, text]);
          this.#remember(kind, text);
        }
      }
    }
    return true;
  }
}

const logError = (error: Error) => console.error('[commentary]', error.message);
