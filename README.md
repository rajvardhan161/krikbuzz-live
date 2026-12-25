# Krikbuzz Live

A live cricket match centre for phones: every ball in under a second, no missed balls after a dropped connection, over-by-over predictions, moderated fan chat, and an "Ask the match" that cannot make up a number.

**Live link:** https://krikbuzz-live-f9lg.onrender.com

| Test login | Email | Password |
|---|---|---|
| Fan | `fan@krikbuzz.live` | `fan-demo-2026` |
| Admin | `admin@krikbuzz.live` | `admin-demo-2026` |

The admin can start and pause the second match (Delhi v Kolkata). The `demo` match is always live. All teams and players are fictional.

## Run it

You need Node 24 or newer. Nothing else: without a `DATABASE_URL` the server uses an embedded Postgres.

```sh
npm install
cp .env.example .env     # optional: add an AI key
npm run build            # the web app
npm start                # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | Unit, contract and two-instance tests |
| `npm run typecheck` | TypeScript, strict |
| `npm run loadtest -- https://your-link 50 40` | 50 clients for 40 seconds: fan-out time, gaps, reconnect replay |
| `docker compose up --build` | Two instances with Redis, Postgres and a load balancer on port 8080 |
| `node scripts/verify-stack.ts` | With compose running: checks limits and locks across both instances |

## Deploy

One service serves the web app, the API and the WebSocket.

1. Create a Postgres database (Supabase works: use the **session pooler** connection string).
2. On Render choose **New > Blueprint**, select this repository, and fill in `DATABASE_URL`, `DATABASE_PASSWORD` and an AI key.
3. Point an uptime monitor at `/api/health` every 5 to 10 minutes. A free Render service sleeps after 15 quiet minutes; the server also calls itself, but only a monitor can wake it again.

## API

| Endpoint | Notes |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup`, `/login` | `{ token, user }`. Send the token as `Authorization: Bearer ...` |
| `GET /api/matches`, `/api/matches/:id` | List; full snapshot |
| `GET /api/matches/:id/balls?since=<seq>` | Every ball after `seq`. The last 6 games (about an hour) are kept |
| `WS /ws?matchId=<id>&since=<seq>` | Missed balls, then live ones. Also `commentary`, `chat`, `over`, `leaderboard`, `summary`, `status`, `presence` |
| `POST /api/matches/:id/predictions` | `{ innings, over, bucket }`. Overs count from 1. 409 if the over has started or you already predicted it |
| `GET /api/matches/:id/leaderboard` | |
| `GET`, `POST /api/matches/:id/chat` | 422 blocked by moderation, 429 over the limit |
| `POST /api/matches/:id/ask` | `{ answer, grounded, queries }` |
| `POST /api/matches/:id/simulate` | Admin only. `{ "action": "start" }` or `"stop"` |
| `GET /api/status` | Which instance is bowling, AI usage, connected fans |

## Feature status

| | Feature | Status |
|---|---|---|
| M1 | Sign up, log in, fan and admin roles | Done |
| M2 | Sequenced balls, scoreboard, full scorecard | Done |
| M3 | Fan-out and replay | Done. Live link, 50 clients: slowest delivery 387 ms and 732 ms in two runs, 5 reconnecting clients missed nothing |
| M4 | Predictions, locking, scoring, live leaderboard | Done |
| M5 | Realtime chat, rate limit, moderation | Done. A word list always runs; the AI check needs a key |
| M6a | Commentary on every ball | Done. See the note below |
| M6b | Ask the match | Done. Uses keyword routing if no AI is available |
| M7 | Mobile UI, loading, empty and error states, keyboard and screen reader | Done |
| G1 | Two instances with Redis | Done, runs with Docker Compose. The free live link has one instance |
| G2 | Innings summary with 3 highlights | Done |
| Bonus | Wicket notifications, offline scorecard, voice questions | Done. Voice needs a browser with speech recognition, such as Chrome |

**How commentary uses AI.** The demo match bowls about 34,000 balls a day, and free AI plans allow far fewer calls. So the AI writes reusable lines with placeholders such as `{striker}`, and the server fills them in from the ball. While fans are watching, live AI lines written for the exact ball replace some of these, within a daily budget. Each ball has a `commentarySource`: `ai-live`, `ai-phrase`, or `template` (hand-written, used until the AI has filled the phrase book).

## Limits worth knowing

- If an instance crashes, another takes over within about 8 seconds, so there is one longer gap between balls. A normal restart hands over straight away. With only one instance the match pauses until it is back.
- Predictions are open for the next two overs, so that a request sent just as an over ends is not refused. The app only offers the next one.
- A prediction for an over that is never bowled (the innings ended first) scores nothing.

## AI usage log

| Tool | Used for |
|---|---|
| Claude Code (Claude Opus 5.6) | Wrote most of the code, tests and documentation in this repository, from the problem statement |
| [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) skill | Style, palette, fonts and UI checklist. See [DESIGN.md](DESIGN.md) for what was used and what was not |
| Gemini / Groq / OpenRouter | Used by the running app for commentary, question routing, moderation and summaries |

Problems found by testing during the build, and what changed:

- One AI call per ball does not fit any free plan. This led to the phrase book and the daily budget.
- "Which over went for the most runs?" was answered with the top scorer when no AI was available. The keyword order was fixed and a test added.
- A crashed instance took 10 seconds to replace. The lease was shortened from 9 to 5 seconds.
- Fonts were missing offline. The service worker now also caches the files its style sheet refers to.
