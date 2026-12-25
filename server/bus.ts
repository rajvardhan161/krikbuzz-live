// Carries messages between server instances. With one instance there is nobody else to tell.
import { Redis } from 'ioredis';
import type { LiveMessage } from '../shared/types.ts';

export type BusMessage = LiveMessage | { type: 'instance-fans'; instance: string; fans: number };
export type BusHandler = (matchId: string, message: BusMessage) => void;

export interface Bus {
  publish(matchId: string, message: BusMessage): void;
  onMessage(handler: BusHandler): void; // messages from OTHER instances only
  redis: Redis | null;
  close(): Promise<void>;
}

export const localBus = (): Bus => ({ publish() {}, onMessage() {}, redis: null, async close() {} });

const CHANNEL = 'krikbuzz:live';

export async function redisBus(url: string, instance: string): Promise<Bus> {
  const pub = new Redis(url, { maxRetriesPerRequest: 1 });
  const sub = new Redis(url); // a subscribed connection cannot run other commands
  for (const connection of [pub, sub]) connection.on('error', (e) => console.error('[redis]', e.message));
  let handler: BusHandler = () => {};
  sub.on('message', (_channel, raw) => {
    const { origin, matchId, message } = JSON.parse(raw);
    if (origin !== instance) handler(matchId, message);
  });
  await sub.subscribe(CHANNEL);
  return {
    publish(matchId, message) {
      // Fire and forget: a lost message is repaired from the database (see LiveMatch.catchUp).
      pub.publish(CHANNEL, JSON.stringify({ origin: instance, matchId, message })).catch(() => {});
    },
    onMessage(h) { handler = h; },
    redis: pub,
    async close() { pub.disconnect(); sub.disconnect(); },
  };
}
