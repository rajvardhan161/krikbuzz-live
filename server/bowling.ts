// Runs the ball simulator: decides which instance bowls, and does everything that follows a ball.
import { bucketOf } from '../shared/cricket.ts';
import type { Ball } from '../shared/types.ts';
import type { LiveMatch } from './live.ts';
import type { Store } from './store.ts';
import type { Commentator } from './ai/commentary.ts';
import type { Summariser } from './ai/summary.ts';
import type { Push } from './push.ts';
import { bowl } from './simulator.ts';

const LEASE_SECONDS = 5; // how long after a crash another instance takes over
const MANAGE_EVERY_MS = 1500;

interface Deps { store: Store; matches: Map<string, LiveMatch>; commentator: Commentator; summariser: Summariser; push: Push; instance: string; ballMs: number }

export class Bowling {
  #deps: Deps;
  #timers = new Map<string, NodeJS.Timeout>(); // matches this instance is bowling
  #manager: NodeJS.Timeout | undefined;
  #managing = false;
  #stopped = false;

  constructor(deps: Deps) { this.#deps = deps; }

  async start() {
    await this.manage();
    this.#manager = setInterval(() => void this.manage(), MANAGE_EVERY_MS);
  }

  async stop() {
    this.#stopped = true;
    clearInterval(this.#manager);
    for (const id of [...this.#timers.keys()]) this.#halt(id);
    await this.#deps.store.releaseLeases(this.#deps.instance).catch(() => {});
  }

  isBowling(matchId: string) { return this.#timers.has(matchId); }

  /** For each live match: hold the lease and bowl, or stand by and stay in step with the database. */
  async manage() {
    if (this.#managing || this.#stopped) return;
    this.#managing = true;
    try {
      const { store, matches, instance } = this.#deps;
      for (const { id, status } of await store.matches()) {
        const live = matches.get(id);
        if (!live) continue;
        if (live.match.status !== status) await live.receive({ type: 'status', status });
        const mine = status === 'live' && (await store.acquireLease(`bowl:${id}`, instance, LEASE_SECONDS));
        if (this.#stopped) return;
        if (mine && !this.isBowling(id)) await this.#takeOver(live);
        if (!mine) {
          this.#halt(id);
          if (status === 'live' && Date.now() - live.lastBallAt > 3000) await live.catchUp();
        }
      }
    } catch (error) {
      console.error('[bowling] manage failed:', (error as Error).message);
    } finally {
      this.#managing = false;
    }
  }

  async #takeOver(live: LiveMatch) {
    await live.catchUp();
    // If the last instance died between saving a ball and scoring the over, finish that work now.
    for (const over of await this.#deps.store.unsettledOvers(live.match.id)) {
      const current = live.state.game === over.game ? live.state.innings[over.innings - 1]?.overs[over.over - 1] : null;
      if (!current || current.complete) await this.#deps.store.settleOver(live.match.id, over);
    }
    if (this.#stopped) return;
    console.log(`[bowling] ${this.#deps.instance} is bowling ${live.match.id} from seq ${live.state.seq}`);
    this.#schedule(live, Date.now());
  }

  #halt(id: string) {
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
  }

  #schedule(live: LiveMatch, due: number) {
    const id = live.match.id;
    const timer = setTimeout(async () => {
      let carryOn = true;
      try {
        carryOn = await this.#bowlOne(live);
      } catch (error) {
        // Nothing was sent to fans, so the next tick simply tries again.
        console.error('[bowling] ball failed:', (error as Error).message);
        await live.catchUp().catch(() => {});
      }
      if (this.#timers.get(id) !== timer) return; // halted meanwhile
      // Aim at a fixed rhythm: time spent saving the ball is not added to the gap.
      if (carryOn) this.#schedule(live, Math.max(due + this.#deps.ballMs, Date.now()));
      else this.#halt(id);
    }, Math.max(0, due - Date.now()));
    this.#timers.set(id, timer);
  }

  async #bowlOne(live: LiveMatch): Promise<boolean> {
    const { store, commentator } = this.#deps;
    const ball = bowl(live.match, live.state);
    commentator.describe(ball); // instant, no network
    if (!(await store.insertBall(ball))) { // save first, then tell the fans
      await live.catchUp();
      return true; // the lease check decides who carries on
    }
    await live.emit(ball);
    void this.#afterBall(live, ball).catch((e) => console.error('[bowling] after ball:', e.message));

    if (live.state.result && live.match.id !== 'demo') { // only the demo match loops
      await store.setStatus(live.match.id, 'finished');
      await live.emit({ type: 'status', status: 'finished' });
      return false;
    }
    return true;
  }

  /** Slower work. It never delays the next ball. */
  async #afterBall(live: LiveMatch, ball: Ball) {
    const { store, commentator, summariser, push } = this.#deps;
    const { state, match } = live;
    commentator.enqueue(live, ball);
    if (ball.isWicket) void push.wicket(match, ball);

    const innings = state.innings[ball.innings - 1];
    if (innings.overs[ball.over - 1].complete) {
      const over = { game: ball.game, innings: ball.innings, over: ball.over };
      const runs = await store.settleOver(match.id, over);
      await live.emit({ type: 'over', ...over, runs, bucket: bucketOf(runs) });
      await live.emit({ type: 'leaderboard', leaderboard: await store.leaderboard(match.id) });
    }
    if (innings.closed) {
      const summary = await summariser.summarise(live, state, ball.innings);
      await store.saveSummary(match.id, summary);
      await live.emit({ type: 'summary', summary });
      if (state.result) await store.pruneBalls(match.id, ball.game + 1);
    }
  }
}
