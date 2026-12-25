import { randomUUID } from 'node:crypto';
import { createApp } from './app.ts';
import { localBus, redisBus } from './bus.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';

const config = loadConfig();
const instance = randomUUID().slice(0, 8);
const db = await openDb(config.databaseUrl);
const bus = config.redisUrl ? await redisBus(config.redisUrl, instance) : localBus();
const app = await createApp(config, db, bus, instance);
console.log(`Krikbuzz Live on http://localhost:${await app.start(config.port)} (instance ${instance})`);

// Free hosts put a service to sleep after 15 quiet minutes. The demo match must stay live.
if (config.publicUrl) {
  setInterval(() => void fetch(`${config.publicUrl}/api/health`).catch(() => {}), 10 * 60_000);
}

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    void app.stop().finally(() => process.exit(0));
  });
}
process.on('unhandledRejection', (reason) => console.error('[unhandled]', reason));
