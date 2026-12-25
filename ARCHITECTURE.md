# Architecture

```mermaid
flowchart LR
  subgraph phone[Browser]
    UI[React app] --- Engine1[Scoring engine]
    UI --- SW[Service worker]
  end
  subgraph server[Node instance, one or more]
    API[REST API]
    Hub[WebSocket hub<br/>state and balls in memory]
    Sim[Ball simulator<br/>on one instance only]
    AI[AI layer<br/>and its checks]
    Engine2[Scoring engine]
  end
  UI -- REST --> API
  Hub -- balls --> UI
  Sim -- 1. save --> DB[(Postgres)]
  Sim -- 2. send --> Hub
  Hub <-- other instances --> Redis[(Redis pub/sub)]
  API --> DB
  Sim -. after the ball .-> AI
  AI --> LLM[Gemini / Groq / OpenRouter]
  AI -. better line .-> Hub
```

| Where | What |
|---|---|
| `shared/cricket.ts` | Scoring rules as pure functions. The server and the browser run the same file |
| `server/simulator.ts` | Decides the next ball |
| `server/bowling.ts` | Chooses the instance that bowls, saves and sends each ball, scores overs |
| `server/live.ts` | The hub: fan-out, replay, gap repair |
| `server/store.ts` | All SQL for matches, predictions and chat |
| `server/ai/` | Commentary, Ask, moderation, summaries, and the grounding checks |
| `web/src/useMatch.ts` | Live state in the browser: snapshot, replay, reconnect |

## Data model

| Table | Key | Notes |
|---|---|---|
| `users` | `id`, unique `email` | `role` is `fan` or `admin`. Passwords are salted scrypt hashes |
| `matches` | `id` | `head_seq`, `game`, `innings`, `over_no`: the position of the last ball |
| `balls` | (`match_id`, `seq`) | The source of truth. The scorecard is calculated from these |
| `predictions` | unique (`match_id`, `game`, `innings`, `over_no`, `user_id`) | `points` is empty until the over ends |
| `chat_messages`, `summaries`, `phrases`, `push_subscriptions`, `settings` | | |
| `leases` | `name` | Which instance bowls which match |

The demo match loops. Each loop is a new `game`, while `seq` keeps increasing.

## The life of a ball

1. The simulator works out the ball from the current state and adds a commentary line from the phrase book. No network is involved.
2. **Save.** One SQL statement moves `matches.head_seq` from `seq - 1` to `seq` and inserts the ball. If the head is not at `seq - 1`, nothing happens. So a number can never be skipped or used twice, even if two servers bowl at the same moment.
3. **Send.** The ball goes to every fan on this instance, and through Redis to the others. It is turned into text once, not once per fan.
4. **Afterwards**, without holding up the next ball: score the over, update the leaderboard, notify about wickets, ask the AI for a better line.

Saving first costs one database round trip before fans see the ball. In return, a fan can never see a ball that a later replay does not contain.

## How a reconnecting fan gets the missed balls

The browser remembers the `seq` of its last ball and reconnects with `?since=<seq>`. The hub holds every replayable ball in memory. It sends the missed ones and adds the fan to the live list **in one synchronous block**. Node runs one thing at a time, so no live ball can get in between. The result is every missed ball, in order, before any live one.

Around that:

- The browser ignores a `seq` it already has. If it ever sees a gap, it loads a new snapshot.
- If the fan was away longer than the server keeps balls, `hello.oldestSeq` shows this and the browser loads a new snapshot.
- Phones often lose a connection without noticing. The server speaks at least every 5 seconds, so 12 seconds of silence means reconnect.
- Retries wait longer each time, with a random part, so that fans do not all return at once.
- If Redis loses a message, the instance sees the gap in `seq` and reads the missing balls from Postgres. A test drops 40% of messages and checks that fans still get every ball.

## Why predictions cannot be late or double

- **Late:** the insert reads the match row with `FOR SHARE` and requires the predicted over to be after the current position. Saving a ball updates the same row, so the two wait for each other and Postgres decides which came first. No clocks are compared.
- **Double:** a unique constraint, so it holds across instances and parallel requests.
- **Scoring** only touches rows without points, so running it twice is harmless. An instance that takes over after a crash scores any over that was left.

## How the AI is stopped from inventing statistics

The rule is that AI text is never trusted to carry a fact.

- **Ask the match:** the AI does not write the answer. It picks from a fixed list of queries, such as `top_scorer` or `over_runs`. The code runs the query on the scorecard and writes the sentence. Asking for something that is not on the list, or a player who is not in the squads, gives a refusal. A prompt injection can at most choose a different true sentence.
- **Commentary phrases:** contain placeholders, not facts. A phrase with a number, or with a placeholder its kind of ball does not have, is thrown away.
- **Live commentary:** each line is checked against its ball. An unknown number, a player who was not involved, a wrong outcome, or a claim one ball cannot prove ("his fifty", "third boundary") means the line is dropped and the first one stays.
- **Summaries:** the code picks the highlights. The AI rewords them, and each sentence is compared with the fact it came from.

These checks are strict on purpose and reject some good lines. They cover numbers, names and outcomes, but not every shade of meaning: "a lazy shot" would pass.

If the AI is slow or down, commentary keeps its first line, Ask uses keywords, and chat uses the word list. Moderation waits at most 1.5 seconds. After that a message the word list allowed is posted, which favours a working chat over a perfect filter.

## What breaks first at 100,000 fans

One ball every 2.5 seconds to 100,000 fans is 40,000 messages a second, about 30 MB/s before protocol overhead.

1. **The sending loop on one instance breaks first.** Node sends to each socket in turn on one thread, and each connection takes memory. I would plan for roughly 10,000 fans per instance and measure before relying on it, so 10 to 15 instances. Fan-out through Redis already works this way: Redis sends each ball once per instance, not once per fan.
2. **Everyone reconnecting at once**, for example after a deploy. Replays come from memory and retries are spread out. Next steps: restart instances one at a time, and serve the snapshot from a CDN with a one-second cache.
3. **Chat.** Its cost is messages times fans. It needs rooms or sampling well before 100,000.
4. **The leaderboard** is recalculated from all predictions after each over. It should become a running total per fan, or a Redis sorted set.
5. **Postgres** is not the problem for balls: there is one write per ball however many fans there are. Predictions arrive in bursts before an over and would need a larger connection pool or a queue.

## Trade-offs

| Choice | Instead of | Because |
|---|---|---|
| One service for web, API and WebSocket | Separate hosting | One link, no CORS or second deployment. The parts can be split later |
| Plain `ws` | Socket.IO | The contract asks for plain WebSocket messages, and replay by `seq` is stricter than Socket.IO's recovery |
| Balls in memory for replay | Reading the database | A reconnect storm does not reach Postgres. It costs a few MB per match |
| A lease in Postgres to choose the bowler | Redis lock | It works without Redis, and the `head_seq` check keeps the data right even if two instances both think they hold it |
| The browser calculates the scorecard | Sending it with each ball | Small messages, and the same code on both sides cannot disagree |
| Embedded Postgres for development and tests | Mocks | The tests run the real SQL, including locks, with no setup |
| Tokens last 7 days with no revocation list | Refresh tokens | Simpler. The role is read from the database on each request, so removing admin rights works at once |
