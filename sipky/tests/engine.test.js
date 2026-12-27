// Run with: node engine.test.js
require('../engine.js');
const assert = require('assert');
const D = globalThis.Darts;
const iso = s => ({ sx: s, sy: s, rho: 0, dx: 0, dy: 0 });

assert.equal(D.name(D.outcomeAt(0, 103)), 'Treble 20');
assert.equal(D.name(D.outcomeAt(166, 0)), 'Double 6');
assert.equal(D.name(D.outcomeAt(0, -50)), '3');
assert.equal(D.name(D.outcomeAt(-103, 0)), 'Treble 11');
for (let o = 1; o < 63; o++) if (o !== 61) { const c = D.centre(o); assert.equal(D.outcomeAt(c.x, c.y), o); }
assert.equal(D.apply(19, 19, false), 0);
assert.equal(D.apply(19, 19, true), -1);
assert.equal(D.apply(19, 18, true), -1);
assert.equal(D.apply(40, 40, true), 0);

for (const dbl of [false, true]) for (const s of [7, 12, 20, 30, 45]) {
  const t0 = Date.now(), S = D.createSolver(iso(s), dbl);
  S.solveTo(501);
  const t1 = Date.now(), row = [501, 200, 60, 40, 32, 19, 2].map(c => {
    const a = S.advise(c, c, 3);
    const w = D.describe(a.mean.x, a.mean.y);
    return c + ':' + w.title + (w.offset ? ' (' + w.offset + ')' : '');
  });
  console.log(dbl ? 'double-out' : 'straight', 'sd', s, (t1 - t0) + 'ms', 'V501', S.V[501].toFixed(2), row.join(' | '));
}

// Radim's examples.
for (const s of [7, 12, 20, 30]) assert.equal(D.name(D.createSolver(iso(s), false).advise(19, 19, 3).target), '19');
for (const s of [7, 12]) assert.equal(D.name(D.createSolver(iso(s), false).advise(200, 200, 3).target), 'Treble 20');

const rnd = (() => { let a = 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })();
const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());

// When this visit is the last, the advice finishes at least as often as usual.
for (const dbl of [false, true]) for (const c of [2, 19, 40, 57, 81, 100, 170]) {
  const S = D.createSolver(iso(15), dbl), a = S.advise(c, c, 3, false), b = S.advise(c, c, 3, true);
  assert(b.finish >= a.finish - 0.003, [dbl, c, a.finish, b.finish].join());
}
// Published result (Tibshirani, Price and Taylor, 2011): for pure scoring the best aim
// is treble 20 for a tight throw and moves over to treble 19 at a spread of about 16.4 mm.
for (const [s, want] of [[10, 20], [15, 20], [18, 19], [22, 19]]) {
  const S = D.createSolver(iso(s), false);
  let m = 0, at;
  for (let x = -60; x <= 30; x += 2) for (const [y0, y1] of [[90, 125], [-125, -80]]) for (let y = y0; y <= y1; y += 2) {
    const e = S.distribution(x, y).reduce((t, p, o) => t + p * D.VALUE[o], 0);
    if (e > m) { m = e; at = [x, y]; }
  }
  assert.equal(D.outcomeAt(...at) % 20 || 20, want, 'sd ' + s + ' at ' + at);
}

// 180 needs three treble 20s in a row.
{
  const S = D.createSolver(iso(3), false), a = S.advise(180, 180, 3, true), hit = S.distribution(0, 103)[60];
  assert.equal(a.target, 60);
  assert(Math.abs(a.finish - hit ** 3) < 0.01);
}
assert.equal(D.createSolver(iso(5), true).advise(170, 50, 1).target, 62);

// fit() recovers a known throw.
const T = Array.from({ length: 4000 }, () => ({ dx: 8 + 15 * gauss(), dy: -3 + 25 * gauss() })), f = D.fit(T);
assert(Math.abs(f.sx - 15) < 1 && Math.abs(f.sy - 25) < 1 && Math.abs(f.dx - 8) < 1 && Math.abs(f.dy + 3) < 1.5);
// Expected visits, checked against a brute-force search of every aim on a 4 mm grid.
for (const [sd, dbl, from, want] of [[11.9, false, 301, 4.5162], [11.9, true, 81, 2.6124], [20.4, false, 301, 6.6695], [38, false, 121, 4.8959]]) {
  const S = D.createSolver(iso(sd), dbl);
  S.solveTo(from);
  assert(Math.abs(S.V[from] / want - 1) < 0.001, [sd, dbl, from, S.V[from]].join());
}

// A few wild darts are recognised as such and don't stretch the spread.
{
  const near = D.halfDistance(iso(12)), wild = Array.from({ length: 200 }, (_, i) => { const s = i % 12 ? 12 : 60; return { dx: s * gauss(), dy: s * gauss() }; });
  const w = D.fit(wild), calm = D.fit(wild.map(t => t).filter((_, i) => i % 12));
  assert(w.tail > 0 && Math.abs(D.halfDistance(w) / near - 1) < 0.2, JSON.stringify(w));
  assert.equal(calm.tail, 0);
  // Half of the simulated darts land within the stated distance, with a tail too.
  const S = D.createSolver({ ...iso(20), tail: 0.25 }, false), r = D.halfDistance({ ...iso(20), tail: 0.25 });
  assert(Math.abs(S.distribution(0, 0).reduce((t, p, o) => t + p * (o > 0), 0) - (1 - (1 + (170 / 20) ** 2 * 0.25) ** -2)) < 0.002);
  assert(Math.abs(1 - (1 + (r / 20) ** 2 * 0.25) ** -2 - 0.5) < 1e-9);
}

console.log('all passed');
