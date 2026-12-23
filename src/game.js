const TEAMS = [
  ['Chennai Chargers', ['Arun','Vikram','Sanjay','Karthik','Ravi','Imran','Deepak','Suresh','Mani','Joseph','Naveen']],
  ['Mumbai Mariners', ['Rohan','Aditya','Nikhil','Farhan','Kunal','Yash','Harsh','Sameer','Pranav','Tushar','Ishan']]];
const BUCKETS = ['0-5', '6-10', '11+'];
const bucketOf = r => r <= 5 ? '0-5' : r <= 10 ? '6-10' : '11+';
const points = (guess, runs) => [10, 3, 0][Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketOf(runs)))];

// Scoreboard is rebuilt purely from stored balls, so restarts lose nothing.
function apply(s, b) {
  if (!s || s.game !== b.game || s.innings !== b.innings)
    s = { game: b.game, innings: b.innings, target: s && s.game === b.game ? s.runs + 1 : null, lastOver: 0,
      runs: 0, wickets: 0, legal: 0, overRuns: 0, crease: [0, 1], next: 2, bat: {}, bowl: {}, fours: 0, sixes: 0 };
  if (s.lastOver !== b.over) { s.overRuns = 0; s.lastOver = b.over; }
  const p = s.bat[b.batter] ||= { runs: 0, balls: 0, fours: 0, sixes: 0 };
  const w = s.bowl[b.bowler] ||= { runs: 0, wickets: 0 };
  const offBat = b.extra === 'wd' ? 0 : b.runs - (b.extra === 'nb' ? 1 : 0);
  p.runs += offBat; if (b.extra !== 'wd') p.balls++;
  s.runs += b.runs; s.overRuns += b.runs; w.runs += b.runs;
  if (offBat === 4) { s.fours++; p.fours++; }
  if (offBat === 6) { s.sixes++; p.sixes++; }
  if (!b.extra) s.legal++;
  if (offBat % 2) s.crease.reverse();
  if (b.wicket) { s.wickets++; w.wickets++; s.crease[0] = s.next++; }
  const overEnd = !b.extra && s.legal % 6 === 0;
  if (overEnd) s.crease.reverse();
  s.done = s.legal === 120 || s.wickets === 10 || (s.target !== null && s.runs >= s.target);
  s.overComplete = overEnd || s.done;
  return s;
}

function nextBall(s, rand = Math.random) {
  let game = s ? s.game : 1, innings = s ? s.innings : 1;
  if (s?.done) { if (innings === 1) innings = 2; else { game++; innings = 1; } s = null; }
  const legal = s?.legal ?? 0, over = Math.floor(legal / 6) + 1;
  const batting = innings - 1, x = rand();
  const b = { game, innings, over, ball: legal % 6 + 1,
    batter: TEAMS[batting][1][s ? s.crease[0] : 0],
    bowler: TEAMS[1 - batting][1][10 - (over - 1) % 5], runs: 0, extra: null, wicket: false };
  if (x < 0.04) { b.extra = 'wd'; b.runs = 1; }
  else if (x < 0.05) { b.extra = 'nb'; b.runs = 1; }
  else if (x < 0.10) b.wicket = true;
  else b.runs = x < 0.42 ? 0 : x < 0.72 ? 1 : x < 0.80 ? 2 : x < 0.81 ? 3 : x < 0.93 ? 4 : 6;
  return b;
}

// Only one over is open for predictions: the next one.
const nextOver = s => !s ? { game: 1, innings: 1, over: 1 }
  : !s.done && s.lastOver < 20 ? { game: s.game, innings: s.innings, over: s.lastOver + 1 }
  : s.innings === 1 ? { game: s.game, innings: 2, over: 1 } : { game: s.game + 1, innings: 1, over: 1 };

const summary = s => s && ({ next: nextOver(s), game: s.game, innings: s.innings, team: TEAMS[s.innings - 1][0],
  runs: s.runs, wickets: s.wickets, overs: `${Math.floor(s.legal / 6)}.${s.legal % 6}`,
  runRate: s.legal ? +(s.runs * 6 / s.legal).toFixed(2) : 0, target: s.target, done: s.done });

module.exports = { TEAMS, BUCKETS, bucketOf, points, apply, nextBall, nextOver, summary };
