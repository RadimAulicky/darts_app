// Plays the advice out at random and compares the results with the computed values.
// Run with: node simulate.test.js [0|1|2] (one case, or all; about 4 minutes in total)
require('../engine.js');
const assert = require('assert');
const D = globalThis.Darts;
const rnd = (() => { let a = 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })();
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const CASES = [[false, 60, 20], [true, 40, 20], [false, 101, 30]];
for (const [dbl, from, sd] of process.argv[2] ? [CASES[process.argv[2]]] : CASES) {
  const p = { sx: sd, sy: sd * 1.3, rho: 0.3, dx: 5, dy: -4 }, S = D.createSolver(p, dbl), memo = {};
  const N = 20000; let sum = 0, sq = 0, first = 0;
  for (let g = 0; g < N; g++) {
    let c = from, cost = 0;
    while (c > 0) {
      const s = c; cost++;
      for (let d = 3; d > 0 && c > 0; d--) {
        const a = (memo[[s, c, d]] ||= S.advise(s, c, d)).aim, u = gauss(), v = gauss();
        cost += 0.01;
        const l = D.apply(c, D.outcomeAt(a.x + p.dx + p.sx * u, a.y + p.dy + p.sy * (p.rho * u + Math.sqrt(1 - p.rho ** 2) * v)), dbl);
        if (l < 0) { c = s; break; }
        c = l;
      }
    }
    if (cost < 2) first++;
    sum += cost; sq += cost * cost;
  }
  const m = sum / N, se = Math.sqrt((sq / N - m * m) / N);
  console.log('simulated', m.toFixed(3), '+-', se.toFixed(3), 'computed', S.V[from].toFixed(3));
  const p1 = first / N, f1 = S.advise(from, from, 3).finish;
  console.log('  finished in the first visit', p1.toFixed(4), 'computed', f1.toFixed(4));
  assert(Math.abs(p1 - f1) < 0.015);
  assert(Math.abs(m - S.V[from]) < 4 * se + 0.02 * m);
}

