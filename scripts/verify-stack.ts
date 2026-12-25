// Checks that need real Postgres and Redis. Run while `docker compose up` is running.
const call = async (port: number, path: string, body: unknown, token?: string) => {
  const r = await fetch(`http://localhost:${port}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};
const signup = async () => (await call(8081, '/auth/signup', { email: `v${Date.now()}${Math.random()}@test.dev`, password: 'password123', name: 'Verify' })).body.token;
let ok = true;
const check = (name: string, pass: boolean, detail: unknown) => { ok &&= pass; console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(detail)); };

const a = await signup();
const chat = await Promise.all(Array.from({ length: 10 }, (_, i) => call(i % 2 ? 8081 : 8082, '/matches/demo/chat', { text: `hello ${i}` }, a)));
check('rate limit is shared by both instances', chat.filter((r) => r.status === 201).length === 5, chat.map((r) => r.status));

const { openOvers } = (await (await fetch('http://localhost:8081/api/matches/demo')).json()) as any;
const same = await Promise.all(Array.from({ length: 10 }, (_, i) => call(i % 2 ? 8081 : 8082, '/matches/demo/predictions', { ...openOvers[1], bucket: '6-10' }, a)));
check('one prediction per over across instances', same.filter((r) => r.status === 201).length === 1, same.map((r) => r.status));
process.exit(ok ? 0 : 1);

export {}; // makes this file a module, which allows top-level await
