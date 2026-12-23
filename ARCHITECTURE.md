# Architecture

```mermaid
flowchart LR
  F[Fans: mobile web client] -- REST --> API[Node server: auth, predictions, chat, ask]
  F <-- WebSocket /ws --> HUB[WebSocket hub]
  SIM[Ball simulator, 1 ball / 2.5 s] --> CORE[In-memory match state]
  API --> CORE
  CORE --> HUB
  CORE -- append events --> PG[(Postgres events table)]
  CORE -. per ball, async .-> LLM[LLM: commentary, moderation, intent]
  LLM -. commentary update .-> HUB
```

## How it works
- One Node process runs the REST API, the WebSocket hub and the simulator (`server.js`).
- Every delivery gets an increasing `seq`. The scoreboard (runs, wickets, legal overs, run rate) is rebuilt from balls by one pure function, `apply()` in `src/game.js`.
- A new ball is sent to all sockets first. Commentary is requested afterwards and arrives as a separate `commentary` message, so the AI never blocks the feed.
- **Reconnect:** the client connects with `?since=<last seq>`. The server sends every later ball synchronously before the socket joins the live broadcast, so there is no gap and the order is kept.
- **Predictions:** only the next over is open. One prediction per fan per over (unique key). An over is scored when it completes: 10 for the right bucket, 3 for the adjacent one.
- **AI guardrails:** commentary gets only the ball fields, and a line containing an unexpected number is discarded. "Ask the match" uses the model only to pick an intent; every number comes from stored data, and unknown questions are refused. Moderation is a word list plus an LLM check; blocked messages return 422.

## Data model
One append-only table, replayed into memory on start:

`events(id BIGSERIAL, t TEXT, d JSONB)` where `t` is `user`, `ball`, `commentary`, `pred` or `chat`.

| t | d |
|---|---|
| user | id, email, name, role, salt, scrypt hash |
| ball | seq, game, innings, over, ball, batter, bowler, runs, extra, wicket, commentary, at |
| pred | key (game:innings:over:user), userId, bucket |
| chat | name, text, at |

## Trade-offs
- Event log plus memory is simple and fast, but memory grows with every ball and the process is a single point of failure.
- No Redis yet, so one instance only (G1 not built).
- Passwords use scrypt; tokens are HMAC-signed with 24 h expiry. No refresh tokens or password reset.

## What breaks first at 100,000 fans
The single process: broadcast CPU and socket memory. Fix: several WebSocket instances with Redis pub/sub, one simulator leader, a real database with indexed tables, and batched or sampled chat fan-out.
