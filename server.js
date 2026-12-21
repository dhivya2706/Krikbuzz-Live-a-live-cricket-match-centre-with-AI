try { process.loadEnvFile(); } catch {}
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const G = require('./src/game'), ai = require('./src/ai');

const SECRET = process.env.SECRET || crypto.randomBytes(32).toString('hex');
const DB = process.env.DB_FILE || path.join(__dirname, 'data', 'db.jsonl');
const users = new Map(), balls = [], preds = new Map(), chats = [], hits = new Map(), overRuns = new Map();
let state = null;

fs.mkdirSync(path.dirname(DB), { recursive: true });
const save = (t, d) => fs.appendFileSync(DB, JSON.stringify({ t, d }) + '\n');
function addBall(b) {
  balls.push(b); state = G.apply(state, b);
  if (state.overComplete) overRuns.set(`${b.game}:${b.innings}:${b.over}`, state.overRuns);
}
if (fs.existsSync(DB)) for (const line of fs.readFileSync(DB, 'utf8').split('\n').filter(Boolean)) {
  const { t, d } = JSON.parse(line);
  if (t === 'user') users.set(d.email, d);
  if (t === 'ball') addBall(d);
  if (t === 'commentary' && balls[d.seq - 1]) balls[d.seq - 1].commentary = d.text;
  if (t === 'pred') preds.set(d.key, d);
  if (t === 'chat') chats.push(d);
}

const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function createUser(email, password, name, role) {
  const salt = crypto.randomBytes(16).toString('hex');
  const u = { id: crypto.randomUUID(), email, name, role, salt, pass: hash(password, salt) };
  users.set(email, u); save('user', u); return u;
}
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (ADMIN_EMAIL && ADMIN_PASSWORD && !users.has(ADMIN_EMAIL)) createUser(ADMIN_EMAIL, ADMIN_PASSWORD, 'Admin', 'admin');
const session = u => {
  const body = Buffer.from(JSON.stringify({ e: u.email, x: Date.now() + 864e5 })).toString('base64url');
  return { token: `${body}.${sign(body)}`, user: { id: u.id, email: u.email, name: u.name, role: u.role } };
};
function authed(req) {
  const [body, sig = ''] = (req.headers.authorization || '').replace('Bearer ', '').split('.');
  if (!body || sig.length !== 43 || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(body)))) return null;
  const t = JSON.parse(Buffer.from(body, 'base64url'));
  return t.x > Date.now() ? users.get(t.e) : null;
}

const fail = (code, msg) => { throw Object.assign(new Error(msg), { code }); };
const readBody = req => new Promise((ok, no) => {
  let s = '';
  req.on('data', c => { s += c; if (s.length > 1e4) req.destroy(); });
  req.on('end', () => { try { const j = JSON.parse(s || '{}'); j && typeof j === 'object' ? ok(j) : no(); } catch { no(Object.assign(new Error('Invalid JSON'), { code: 400 })); } });
});
const broadcast = msg => { const s = JSON.stringify(msg); for (const c of wss.clients) if (c.readyState === 1) c.send(s); };

let writing = false;
function bowl() {
  const b = { type: 'ball', seq: balls.length + 1, ...G.nextBall(state), at: Date.now() };
  b.commentary = ai.template(b);
  addBall(b);
  b.score = G.summary(state);
  save('ball', b); broadcast(b);
  if (!writing) { // AI upgrade runs after the ball has gone out; never blocks the feed
    writing = true;
    ai.commentary(b).then(text => {
      if (!text) return;
      b.commentary = text; save('commentary', { seq: b.seq, text });
      broadcast({ type: 'commentary', seq: b.seq, text });
    }).finally(() => writing = false);
  }
  return b;
}

function predict(u, { innings, over, bucket }) {
  if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 1 || over > 20 || !G.BUCKETS.includes(bucket)) fail(400, 'Invalid prediction');
  let game = state?.game || 1;
  const newGame = state?.done && state.innings === 2;
  if (newGame) game++;
  else if (state) {
    const last = balls.at(-1);
    if ((innings - 1) * 20 + over <= (last.innings - 1) * 20 + last.over) fail(409, 'That over is locked');
  }
  const key = `${game}:${innings}:${over}:${u.id}`;
  if (preds.has(key)) fail(409, 'You already predicted this over');
  const p = { key, game, innings, over, bucket, userId: u.id, name: u.name };
  preds.set(key, p); save('pred', p);
  return { innings, over, bucket };
}
function leaderboard() {
  const table = {};
  for (const p of preds.values()) {
    const row = table[p.userId] ||= { userId: p.userId, name: p.name, points: 0 };
    const runs = overRuns.get(`${p.game}:${p.innings}:${p.over}`);
    if (runs !== undefined) row.points += G.points(p.bucket, runs);
  }
  return Object.values(table).sort((a, b) => b.points - a.points).slice(0, 50);
}

async function route(req, url) {
  const p = url.pathname, post = req.method === 'POST';
  if (p === '/api/health') return { status: 'ok' };
  if (post && (p === '/api/auth/signup' || p === '/api/auth/login')) {
    const { email, password, name } = await readBody(req);
    if (typeof email !== 'string' || typeof password !== 'string' || !email.includes('@') || password.length < 6) fail(400, 'Enter a valid email and a password of 6+ characters');
    const u = users.get(email);
    if (p.endsWith('login')) {
      if (!u || hash(password, u.salt) !== u.pass) fail(401, 'Wrong email or password');
      return session(u);
    }
    if (u) fail(409, 'Email already registered');
    return session(createUser(email, password, String(name || 'Fan').slice(0, 30), 'fan'));
  }
  if (p === '/api/matches') return { matches: [{ id: 'demo', teams: G.TEAMS.map(t => t[0]), status: 'live', seq: balls.length, score: G.summary(state) }] };
  const [, id, action] = p.match(/^\/api\/matches\/([^/]+)\/(\w+)$/) || [];
  if (id !== 'demo') fail(404, 'Not found');
  if (!post && action === 'balls') return { balls: balls.slice(Math.max(0, +url.searchParams.get('since') || 0)) };
  if (!post && action === 'leaderboard') return { leaderboard: leaderboard() };
  if (!post && action === 'chat') return { messages: chats.slice(-50) };
  if (!post) fail(404, 'Not found');
  const u = authed(req) || fail(401, 'Please log in');
  if (action === 'simulate') { if (u.role !== 'admin') fail(403, 'Admin only'); return { ball: bowl() }; }
  const body = await readBody(req);
  if (action === 'predictions') return predict(u, body);
  const text = String((action === 'chat' ? body.text : body.question) || '').trim();
  if (!text || text.length > 300) fail(400, 'Write 1 to 300 characters');
  if (action === 'ask') return { answer: await ai.ask(text, state) };
  if (action === 'chat') {
    const recent = (hits.get(u.id) || []).filter(t => Date.now() - t < 10000);
    if (recent.length >= 5) fail(429, 'Slow down: 5 messages per 10 seconds');
    hits.set(u.id, [...recent, Date.now()]);
    if (await ai.isAbusive(text)) fail(422, 'Message blocked by moderation');
    const m = { type: 'chat', name: u.name, text, at: Date.now() };
    chats.push(m); save('chat', m); broadcast(m);
    return m;
  }
  fail(404, 'Not found');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(__dirname, 'public', 'index.html')).pipe(res);
  }
  let code = 200, out;
  try { out = await route(req, url); }
  catch (e) { code = e.code >= 400 ? e.code : 500; out = { error: code === 500 ? 'Server error' : e.message }; if (code === 500) console.error(e); }
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(out));
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });
wss.on('connection', (ws, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  if (q.get('matchId') !== 'demo') return ws.close(1008, 'Unknown match');
  ws.on('error', () => {});
  // Synchronous replay: no live ball can slip in between these sends.
  if (q.has('since')) for (const b of balls.slice(Math.max(0, +q.get('since') || 0))) ws.send(JSON.stringify(b));
});
server.listen(process.env.PORT || 3000, () => console.log(`Krikbuzz Live on http://localhost:${server.address().port}`));
setInterval(bowl, Math.min(+process.env.BALL_MS || 2500, 3000));
