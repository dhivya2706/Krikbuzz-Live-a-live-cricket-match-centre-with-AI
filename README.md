# Krikbuzz Live

## Run in VS Code
1. Install Node.js 20.12 or newer.
2. Unzip, then **File > Open Folder** > `krikbuzz-live`.
3. In the terminal (Ctrl+`): `npm install`
4. Copy `.env.example` to `.env`, set SECRET and ADMIN_PASSWORD, optionally LLM_API_KEY (free key from Groq).
5. `npm start` (or press F5), then open http://localhost:3000
6. Tests: `npm test`

## Design
- `server.js`: REST API, auth, WebSocket hub, predictions, chat. `src/game.js`: scoring and simulator. `src/ai.js`: LLM features.
- Storage: append-only `data/db.jsonl`, replayed on start. Delete `data/` to reset.
- Over numbers are 1-based. Admin account comes from `.env`; signups are always fans.

## Walkthrough answers
- **Reconnect:** the client sends its last `seq`; the server replays later balls synchronously before any live ball.
- **No invented stats:** the model only classifies the question; code computes every number from stored balls. Commentary with unknown numbers is rejected.
- **At 100,000 fans:** the single process breaks first (fan-out CPU, socket memory). Fix: several WebSocket instances with Redis pub/sub, one simulator, a real database, and batched chat.

## Not included yet
Redis scaling (G1), innings summary (G2), bonus features, Postgres/MongoDB, and deployment. The evaluation needs a live link: deploy to Render or Railway with a persistent disk for `data/`.
