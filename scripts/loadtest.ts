// The brief's realtime test: N clients on a live link. Every ball must reach every client within one
// second, and a client that drops and reconnects must miss nothing.
// Usage: npm run loadtest -- https://your-app.example 50 40
import WebSocket from 'ws';

const [url = 'http://localhost:3000', clientsArg = '50', secondsArg = '40'] = process.argv.slice(2);
const N = Number(clientsArg), SECONDS = Number(secondsArg);
const socketUrl = `${url.replace(/^http/, 'ws').replace(/\/$/, '')}/ws?matchId=demo`;
const arrivals = new Map<number, number[]>(); // seq -> arrival time at each client
const seqs: number[][] = Array.from({ length: N }, () => []);
const drops = new Set<number>(); // clients that will drop and reconnect
let counting = false;

function connect(i: number, since?: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(since === undefined ? socketUrl : `${socketUrl}&since=${since}`);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const message = JSON.parse(String(raw));
      if (message.type !== 'ball' || !counting) return;
      seqs[i].push(message.seq);
      if (!drops.has(i)) arrivals.set(message.seq, [...(arrivals.get(message.seq) ?? []), Date.now()]);
    });
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (let i = 0; i < 5; i++) drops.add(i);
const sockets = await Promise.all(Array.from({ length: N }, (_, i) => connect(i)));
counting = true;
console.log(`${N} clients connected to ${socketUrl}`);
await sleep((SECONDS * 1000) / 3);
for (const i of drops) sockets[i].close();
await sleep((SECONDS * 1000) / 3);
for (const i of drops) sockets[i] = await connect(i, seqs[i].at(-1));
await sleep((SECONDS * 1000) / 3);
counting = false;
sockets.forEach((s) => s.close());

const steady = N - drops.size;
const all = [...arrivals.entries()].sort(([a], [b]) => a - b).slice(0, -1); // the final ball may have been cut off
const spreads = all.map(([, times]) => Math.max(...times) - Math.min(...times)).sort((a, b) => a - b);
const firstSeen = all.map(([, times]) => Math.min(...times));
const longestGap = Math.max(...firstSeen.slice(1).map((t, i) => t - firstSeen[i]));
const incomplete = all.filter(([, times]) => times.length !== steady).length;
const gaps = seqs.filter((s) => s.some((seq, i) => i > 0 && seq !== s[i - 1] + 1)).length;
const report = {
  balls: all.length, ballsNotSeenByEveryone: incomplete,
  fanOutMs: { median: spreads[Math.floor(spreads.length / 2)], worst: spreads.at(-1) },
  longestGapBetweenBallsMs: longestGap, clientsWithMissingOrOutOfOrderBalls: gaps, clientsThatReconnected: drops.size,
};
console.log(report);
const ok = all.length > 0 && !incomplete && !gaps && spreads.at(-1)! < 1000;
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
