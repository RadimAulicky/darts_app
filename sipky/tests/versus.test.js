// The two-player advice. Run with: node tests/versus.test.js
require('../engine.js');
const assert = require('assert');
const D = globalThis.Darts;
const iso = s => ({ sx: s, sy: s, rho: 0, dx: 0, dy: 0 });
let a0 = 7;
const rnd = () => { a0 = (a0 + 0x6D2B79F5) | 0; let t = Math.imul(a0 ^ a0 >>> 15, 1 | a0); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

for (const dbl of [false, true]) {
  let t = Date.now();
  const S = D.createSolver(iso(20), dbl); S.solveTo(501);
  const t1 = Date.now(), f = S.finishTimes(501), t2 = Date.now();
  const total = f.reduce((x, y) => x + y, 0), mean = f.reduce((x, y, i) => x + y * (i + 1), 0);
  console.log('solve', t1 - t, 'ms, finish times', t2 - t1, 'ms, total', total.toFixed(6), 'mean', mean.toFixed(3), 'V', S.V[501].toFixed(3));
  assert(Math.abs(total - 1) < 1e-3);
  // V also holds 0.01 for each dart, at most 3 a visit.
  assert(S.V[501] - mean > 0 && S.V[501] - mean < 0.031 * mean);

  // An opponent who cannot miss next visit: the same choice as "must finish".
  const sure = [1, ...Array(150).fill(0)];
  for (const c of [19, 40, 60, 100]) {
    const v = S.advise(c, c, 3, false, null, sure), m = S.advise(c, c, 3, true);
    assert(Math.abs(v.finish - m.finish) < 1e-3 && Math.abs(v.beat - v.finish) < 2e-3);
  }
  // An opponent who never finishes: a certain win.
  assert(S.advise(60, 60, 3, false, null, Array(151).fill(1)).beat > 0.99);
  // Never worse than the solo aim, and falling as the opponent gets closer.
  let was = 0;
  for (const o of [2, 60, 170, 301, 501]) {
    const b = S.advise(121, 121, 3, false, null, S.standing(o)).beat;
    assert(b >= was - 0.002, 'opponent on ' + o); was = b;
  }
  t = Date.now(); const q = S.standing(501); S.advise(501, 501, 3, false, null, q); console.log('one answer', Date.now() - t, 'ms');
}

// Play it out: this visit by the two-player advice, everything after by the solo advice.
for (const [me, them, dbl] of [[60, 40, false], [40, 32, true]]) {
  const M = D.createSolver(iso(20), dbl), T = D.createSolver(iso(14), dbl), rival = T.standing(them), memo = {}, N = 40000;
  const draw = d => { let u = rnd(), o = 0; while (o < 62 && (u -= d[o]) > 0) o++; return o; };
  const visit = (S, s, tag, r) => {
    let c = s;
    for (let d = 3; d > 0; d--) {
      const l = D.apply(c, draw((memo[tag + [s, c, d]] ||= S.advise(s, c, d, false, null, r)).dist), dbl);
      if (l < 0) return s;
      if (l === 0) return 0;
      c = l;
    }
    return c;
  };
  let wins = 0;
  for (let g = 0; g < N; g++) {
    let m = visit(M, me, 'v', rival), t = them;
    while (m) { t = visit(T, t, 't'); if (!t) break; m = visit(M, m, 'm'); }
    if (m === 0) wins++;
  }
  const want = M.advise(me, me, 3, false, null, rival), solo = M.advise(me, me, 3);
  console.log(me, 'v', them, 'won', (wins / N).toFixed(4), 'computed', want.beat.toFixed(4), D.describe(want.mean.x, want.mean.y), 'solo aim', D.name(solo.target));
  assert(Math.abs(wins / N - want.beat) < 0.012);
}
console.log('all passed');
