// The WebSocket hub. One LiveMatch per match per server instance. It keeps the current state and
// every replayable ball in memory, so a replay does not touch the database.
import type { WebSocket } from 'ws';
import { applyBall, newGame } from '../shared/cricket.ts';
import type { Ball, LiveMessage, MatchInfo, MatchState } from '../shared/types.ts';
import type { Bus, BusMessage } from './bus.ts';
import { KEEP_GAMES, Store } from './store.ts';

const MAX_BUFFERED_BYTES = 4_000_000;

export class LiveMatch {
  match: MatchInfo;
  state: MatchState;
  balls: Ball[] = []; // every ball of the last KEEP_GAMES games, no gaps
  clients = new Set<WebSocket>();
  lastRead = 0; // last time someone read this match over REST
  lastBallAt = Date.now();
  #fansElsewhere = new Map<string, { fans: number; at: number }>();
  #queue: Promise<void> = Promise.resolve();
  #store: Store;
  #bus: Bus;

  constructor(match: MatchInfo, store: Store, bus: Bus) {
    this.match = match;
    this.state = newGame(match, 1, 0);
    this.#store = store;
    this.#bus = bus;
  }

  async load() {
    for (const ball of await this.#store.ballsAfter(this.match.id, 0)) {
      if (this.balls.length === 0) this.state = newGame(this.match, ball.game, ball.seq - 1);
      this.#append(ball);
    }
  }

  /** Send a message to every fan on this instance and to the other instances. */
  emit(message: LiveMessage): Promise<void> {
    this.#bus.publish(this.match.id, message);
    return this.receive(message);
  }

  /** Handle a message from this instance or from the bus. */
  async receive(message: BusMessage): Promise<void> {
    if (message.type === 'ball') return this.#enqueue(() => this.#receiveBall(message));
    if (message.type === 'instance-fans') {
      this.#fansElsewhere.set(message.instance, { fans: message.fans, at: Date.now() });
      return;
    }
    if (message.type === 'status') this.match = { ...this.match, status: message.status };
    if (message.type === 'commentary') {
      const ball = this.balls.find((b) => b.seq === message.ballSeq);
      if (ball) Object.assign(ball, { commentary: message.text, commentarySource: message.source });
    }
    this.#broadcast(message);
  }

  /** Pull anything we have not seen from the database. Repairs a gap if the bus dropped a message. */
  catchUp(): Promise<void> {
    return this.#enqueue(async () => {
      for (const ball of await this.#store.ballsAfter(this.match.id, this.state.seq)) this.#deliver(ball);
    });
  }

  // Balls are handled one at a time, so an async gap repair cannot reorder them.
  #enqueue(job: () => Promise<void> | void): Promise<void> {
    const run = this.#queue.then(job);
    this.#queue = run.catch((error) => console.error(`[live ${this.match.id}]`, error.message));
    return run;
  }

  async #receiveBall(ball: Ball) {
    if (ball.seq <= this.state.seq) return; // already have it
    if (ball.seq > this.state.seq + 1) {
      for (const missed of await this.#store.ballsAfter(this.match.id, this.state.seq)) this.#deliver(missed);
      return;
    }
    this.#deliver(ball);
  }

  #deliver(ball: Ball) {
    if (ball.seq !== this.state.seq + 1) return;
    this.#append(ball);
    this.lastBallAt = Date.now();
    this.#broadcast(ball);
  }

  #append(ball: Ball) {
    if (ball.game !== this.state.game) this.balls = this.balls.filter((b) => b.game > ball.game - KEEP_GAMES);
    this.state = applyBall(this.match, this.state, ball);
    this.balls.push(ball);
  }

  #broadcast(message: LiveMessage) {
    const text = JSON.stringify(message); // serialise once, not once per fan
    for (const socket of this.clients) {
      // A fan who cannot keep up is dropped; their client reconnects with its last seq and catches up.
      if (socket.bufferedAmount > MAX_BUFFERED_BYTES) socket.terminate();
      else socket.send(text);
    }
  }

  ballsSince(since: number): Ball[] {
    if (this.balls.length === 0) return [];
    // No gaps in seq, so the position in the array can be calculated instead of searched for.
    return this.balls.slice(Math.max(0, since - this.balls[0].seq + 1));
  }

  /**
   * Add a fan. The replay and the `clients.add` happen in one synchronous block, and Node runs one
   * thing at a time, so no live ball can slip in between: missed balls always arrive first.
   */
  join(socket: WebSocket, since: number | null) {
    this.#sendTo(socket, { type: 'hello', matchId: this.match.id, headSeq: this.state.seq, oldestSeq: this.balls[0]?.seq ?? 0, status: this.match.status });
    if (since !== null) for (const ball of this.ballsSince(since)) this.#sendTo(socket, ball);
    this.clients.add(socket);
    socket.on('close', () => this.clients.delete(socket));
  }

  #sendTo(socket: WebSocket, message: LiveMessage) { socket.send(JSON.stringify(message)); }

  fans(): number {
    let total = this.clients.size;
    for (const [instance, entry] of this.#fansElsewhere) {
      if (Date.now() - entry.at > 15_000) this.#fansElsewhere.delete(instance);
      else total += entry.fans;
    }
    return total;
  }

  announceFans(instance: string) {
    this.#bus.publish(this.match.id, { type: 'instance-fans', instance, fans: this.clients.size });
    this.#broadcast({ type: 'presence', fans: this.fans() });
  }

  isWatched() { return this.fans() > 0 || Date.now() - this.lastRead < 60_000; }
}
