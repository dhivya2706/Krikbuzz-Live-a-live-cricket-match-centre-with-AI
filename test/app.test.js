const { test } = require('node:test'), assert = require('node:assert');
const { spawn } = require('child_process'), path = require('path'), os = require('os');
const G = require('../src/game');

test('wide is not a legal ball; scoring works', () => {
  const s = G.apply(null, { game: 1, innings: 1, over: 1, ball: 1, batter: 'A', bowler: 'B', runs: 1, extra: 'wd' });
  assert.equal(s.legal, 0); assert.equal(s.runs, 1);
  assert.equal(G.points('6-10', 7), 10); assert.equal(G.points('0-5', 7), 3); assert.equal(G.points('0-5', 12), 0);
});

test('API contract', async t => {
  const env = { ...process.env, PORT: '3999', LLM_API_KEY: '', DATABASE_URL: '', DB_FILE: path.join(os.tmpdir(), `kb-${Date.now()}.jsonl`) };
  const p = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env });
  t.after(() => p.kill());
  await new Promise(r => p.stdout.once('data', r));
  const call = (u, body, token) => fetch('http://localhost:3999' + u, body && { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
  assert.deepEqual(await (await call('/api/health')).json(), { status: 'ok' });
  const { token } = await (await call('/api/auth/signup', { email: 'a@b.co', password: 'secret1', name: 'A' })).json();
  assert.equal((await call('/api/matches/demo/simulate', {}, token)).status, 403);
  const { matches } = await (await call('/api/matches')).json();
  const { innings, over } = matches[0].score?.next || { innings: 1, over: 1 };
  const pred = { innings, over, bucket: '6-10' };
  assert.equal((await call('/api/matches/demo/predictions', { ...pred, over: over + 1 }, token)).status, 409);
  assert.equal((await call('/api/matches/demo/predictions', pred, token)).status, 200);
  assert.equal((await call('/api/matches/demo/predictions', pred, token)).status, 409);
  assert.equal((await call('/api/matches/demo/chat', { text: 'you idiot' }, token)).status, 422);
});
