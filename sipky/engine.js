// Darts aiming engine. No DOM; runs in a Web Worker, or in Node for the tests.
//
// Throw model: landing point = aim + drift + 2D normal noise (sx, sy, rho), in mm.
// Game model: minimise the expected number of visits (3-dart turns) to finish.
// A bust ends the visit and restores the score the visit started with.
// A cost of 0.01 visit per dart breaks ties toward finishing sooner.
// Against an opponent, the current visit is chosen to maximise the chance of winning.
// Later visits, and the opponent, are assumed to go for the fewest visits. The advice
// is worked out again every dart, so it keeps up as both scores change.
(function (root) {
  const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  // Radii in mm: inner bull, outer bull, treble in/out, double in/out.
  const R = { bull: 6.35, outer: 15.9, t0: 99, t1: 107, d0: 162, d1: 170 };
  const DART = 0.01, SNAP = 0.01, NODES = 1024, LATER = 150;

  // Outcome ids: 0 miss, 1-20 single, 21-40 double, 41-60 treble, 61 outer bull, 62 bull.
  const VALUE = [], IS_DOUBLE = [];
  for (let o = 0; o < 63; o++) {
    VALUE[o] = o === 0 ? 0 : o === 61 ? 25 : o === 62 ? 50 : (((o - 1) % 20) + 1) * (1 + Math.floor((o - 1) / 20));
    IS_DOUBLE[o] = (o > 20 && o <= 40) || o === 62;
  }

  // x to the right, y up, origin at the bull.
  function outcomeAt(x, y) {
    const r = Math.hypot(x, y);
    if (r <= R.bull) return 62;
    if (r <= R.outer) return 61;
    if (r > R.d1) return 0;
    const turn = Math.atan2(x, y) / (2 * Math.PI);
    const n = ORDER[((Math.round(turn * 20) % 20) + 20) % 20];
    if (r >= R.d0) return 20 + n;
    if (r >= R.t0 && r <= R.t1) return 40 + n;
    return n;
  }

  function centre(o) {
    if (o === 0) return { x: 0, y: 200 };
    if (o >= 61) return { x: 0, y: 0 };
    const a = ORDER.indexOf(((o - 1) % 20) + 1) * Math.PI / 10;
    const r = o <= 20 ? (R.t1 + R.d0) / 2 : o <= 40 ? (R.d0 + R.d1) / 2 : (R.t0 + R.t1) / 2;
    return { x: r * Math.sin(a), y: r * Math.cos(a) };
  }

  function name(o) {
    if (o === 0) return 'Miss';
    if (o === 61) return 'Outer bull';
    if (o === 62) return 'Bull';
    const n = ((o - 1) % 20) + 1;
    return o <= 20 ? String(n) : (o <= 40 ? 'Double ' : 'Treble ') + n;
  }

  // Half-millimetre lookup table of outcomes.
  const SIDE = 801, HALF = 400;
  const LUT = new Uint8Array(SIDE * SIDE);
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) LUT[j * SIDE + i] = outcomeAt((i - HALF) / 2, (j - HALF) / 2);
  function lookup(x, y) {
    const i = Math.round(x * 2) + HALF, j = Math.round(y * 2) + HALF;
    return i < 0 || j < 0 || i >= SIDE || j >= SIDE ? 0 : LUT[j * SIDE + i];
  }

  // Result of scoring outcome o on c: 0 wins, -1 is a bust, otherwise the new score.
  function apply(c, o, doubleOut) {
    const left = c - VALUE[o];
    if (left < 0) return -1;
    if (left === 0) return !doubleOut || IS_DOUBLE[o] ? 0 : -1;
    return doubleOut && left === 1 ? -1 : left;
  }

  function createSolver(p, doubleOut) {
    // Equal-weight spiral nodes for the 2D normal distribution.
    const nx = new Float64Array(NODES), ny = new Float64Array(NODES);
    const golden = Math.PI * (3 - Math.sqrt(5)), q = Math.sqrt(1 - p.rho * p.rho);
    for (let k = 0; k < NODES; k++) {
      const r = Math.sqrt(-2 * Math.log(1 - (k + 0.5) / NODES)), a = k * golden;
      const u = r * Math.cos(a), v = r * Math.sin(a);
      nx[k] = p.dx + p.sx * u;
      ny[k] = p.dy + p.sy * (p.rho * u + q * v);
    }
    function distribution(x, y) {
      const d = new Float64Array(63);
      for (let k = 0; k < NODES; k++) d[lookup(x + nx[k], y + ny[k])] += 1 / NODES;
      return d;
    }

    // Candidate aims: every segment centre, plus a grid as fine as the spread needs.
    const cands = [];
    const add = (x, y, o) => cands.push({ x, y, o });
    for (let o = 1; o < 63; o++) {
      const c = centre(o);
      if (o !== 61) add(c.x - p.dx, c.y - p.dy, o);
      if (o <= 20) add(c.x * 57 / 134.5 - p.dx, c.y * 57 / 134.5 - p.dy, 0);
    }
    const step = Math.max(8, Math.min(p.sx, p.sy) / 2);
    for (let x = -176; x <= 176; x += step) for (let y = -176; y <= 176; y += step)
      if (Math.hypot(x, y) <= 176) add(x - p.dx, y - p.dy, 0);
    // Sparse distributions, packed.
    const start = new Int32Array(cands.length + 1), outs = [], probs = [];
    cands.forEach((c, i) => {
      const d = distribution(c.x, c.y);
      for (let o = 0; o < 63; o++) if (d[o] > 0) { outs.push(o); probs.push(d[o]); }
      start[i + 1] = outs.length;
    });
    const O = Uint8Array.from(outs), P = Float64Array.from(probs);

    // V[s]: expected visits with s left at the start of a visit.
    // shared[d][c]: value with d darts in hand, where no bust is possible.
    const V = [0], shared = [null, [], []];
    // Every entry below is [value, slope, finish, aim]: the value, its derivative with
    // respect to V[start], the chance of finishing within this visit, and the aim used.
    const canBust = (c, d) => c <= 60 * d + 1;
    const val = new Float64Array(63), slope = new Float64Array(63), fin = new Float64Array(63);

    // Fill val/slope with the value after each outcome.
    function fill(c, next, x) {
      for (let o = 0; o < 63; o++) {
        const left = apply(c, o, doubleOut);
        const e = left === 0 ? [0, 0, 1] : left < 0 ? [x, 1, 0] : next(left);
        val[o] = e[0]; slope[o] = e[1]; fin[o] = e[2];
      }
    }
    function best(dart = DART) {
      let b = Infinity, bi = 0;
      for (let i = 0; i < cands.length; i++) {
        let e = 0;
        for (let k = start[i]; k < start[i + 1]; k++) e += P[k] * val[O[k]];
        if (e < b - 1e-12) { b = e; bi = i; }
      }
      let g = 0, f = 0;
      for (let k = start[bi]; k < start[bi + 1]; k++) { g += P[k] * slope[O[k]]; f += P[k] * fin[O[k]]; }
      return [b + dart, g, f, bi];
    }

    // Values inside a visit that began on s, if V[s] were x. With "end",
    // the cost of ending the visit on c is end(c) instead of V[c].
    function visit(s, x, end) {
      const w = [null, new Map(), new Map()];
      const get = (d, c) => {
        if (d === 0) return end ? [end(c), 0, 0] : c === s ? [x, 1, 0] : [V[c], 0, 0];
        if (!end && c < s && !canBust(c, d)) return shared[d][c];
        let r = w[d].get(c);
        if (!r) {
          // Resolve the next level first: fill() uses shared buffers.
          for (let o = 0; o < 63; o++) { const l = apply(c, o, doubleOut); if (l > 0) get(d - 1, l); }
          fill(c, l => get(d - 1, l), x);
          r = best(end ? DART / 100 : DART);
          w[d].set(c, r);
        }
        return r;
      };
      return get;
    }

    function solveTo(max, progress) {
      for (let s = V.length; s <= max; s++) {
        if (progress && s % 10 === 0) progress(s / max);
        if (doubleOut && s === 1) { V[1] = Infinity; continue; }
        let x = (s > 2 ? V[s - 1] : 200) + 2, get;
        for (let it = 0; it < 60; it++) {
          get = visit(s, x);
          for (let o = 0; o < 63; o++) { const l = apply(s, o, doubleOut); if (l > 0) get(2, l); }
          fill(s, l => get(2, l), x);
          const [v, g] = best();
          const next = g > 0.9999999 ? x * 2 + 10 : (1 + v - g * x) / (1 - g);
          const done = Math.abs(next - x) < 1e-7;
          x = next;
          if (done) break;
        }
        V[s] = x;
        get = visit(s, x);
        for (const d of [1, 2]) { const e = get(d, s); shared[d][s] = [e[0], 0, e[2], e[3]]; }
      }
    }

    // times[s][i]: chance of finishing in visit i + 1 from s, going for the fewest visits.
    const times = [];
    function finishTimes(max) {
      solveTo(max);
      for (let s = times.length; s <= max; s++) {
        const f = times[s] = new Float64Array(LATER);
        if (s === 0 || (doubleOut && s === 1)) continue;
        const get = visit(s, V[s]);
        for (let o = 0; o < 63; o++) { const l = apply(s, o, doubleOut); if (l > 0) get(2, l); }
        fill(s, l => get(2, l), V[s]);
        // Follow the chosen aims through the visit; ends[c] is the chance of ending it on c.
        let now = new Map([[s, [1, best()[3]]]]), win = 0;
        const ends = new Map(), end = (c, q2) => ends.set(c, (ends.get(c) || 0) + q2);
        for (let d = 3; d > 0; d--) {
          const then = new Map();
          for (const [c, [q2, aim]] of now) for (let k = start[aim]; k < start[aim + 1]; k++) {
            const l = apply(c, O[k], doubleOut), r = q2 * P[k];
            if (l === 0) win += r;
            else if (l < 0) end(s, r);
            else if (d === 1) end(l, r);
            else { const e = then.get(l); if (e) e[0] += r; else then.set(l, [r, get(d - 1, l)[3]]); }
          }
          now = then;
        }
        f[0] = win;
        for (let i = 1; i < LATER; i++) for (const [c, r] of ends) f[i] += r * times[c][i - 1];
      }
      return times[max];
    }
    // standing[k]: chance of still not having finished s after k visits.
    function standing(s) {
      const f = finishTimes(s), r = [1];
      for (let i = 0; i < LATER; i++) r.push(Math.max(0, r[i] - f[i]));
      return r;
    }

    // Best aim for score c, with `darts` in hand, in a visit that began on s.
    // mustFinish: there will be no other visit, so only finishing now counts.
    // rival: the opponent's standing(), to go for the best chance of winning.
    function advise(s, c, darts, mustFinish, progress, rival) {
      solveTo(Math.max(s, c), progress);
      const last = !rival && !!mustFinish && c <= 60 * darts;
      if (rival) finishTimes(s);
      // Chance of not winning from here on. The sliver of V gives hopeless positions a sensible aim.
      const lose = l => {
        let w = 0;
        if (rival) for (let i = 0; i < LATER; i++) w += times[l][i] * rival[i + 1];
        return 1 - w + V[l] / 1e5;
      };
      const memo = new Map(), end = rival || last ? l => { if (!memo.has(l)) memo.set(l, lose(l)); return memo.get(l); } : null;
      const bustCost = end ? end(s) : V[s], dart = end ? DART / 100 : DART;
      const get = visit(s, bustCost, end), snap = end ? 0.004 : SNAP;
      const next = new Float64Array(63), nextFin = new Float64Array(63);
      for (let o = 0; o < 63; o++) {
        const l = apply(c, o, doubleOut);
        const e = l === 0 ? [0, 0, 1] : l < 0 ? [bustCost, 1, 0] : get(darts - 1, l);
        next[o] = e[0]; nextFin[o] = e[2];
      }
      const at = (x, y) => {
        let e = 0;
        for (let k = 0; k < NODES; k++) e += next[lookup(x + nx[k], y + ny[k])];
        return e / NODES + dart;
      };
      // Value of every aim on a 4 mm grid; x, y are where the darts centre.
      const cell = 4, n = 89, o0 = -176, grid = new Float32Array(n * n).fill(NaN);
      let b = { v: Infinity };
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = o0 + i * cell, y = o0 + j * cell;
        if (Math.hypot(x, y) > 176) continue;
        const v = grid[j * n + i] = at(x - p.dx, y - p.dy);
        if (v < b.v) b = { v, x, y };
      }
      for (let h = 2; h >= 0.5; h /= 2) {
        const m = b;
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
          const x = m.x + i * h, y = m.y + j * h, v = at(x - p.dx, y - p.dy);
          if (v < b.v) b = { v, x, y };
        }
      }
      // Segment centres are easier to aim at, so use one when it costs next to nothing.
      const list = [];
      for (let o = 1; o < 63; o++) if (o !== 61) {
        const m = centre(o);
        list.push({ o, x: m.x, y: m.y, v: at(m.x - p.dx, m.y - p.dy) });
      }
      list.sort((m, k) => m.v - k.v);
      const exact = list[0].v > b.v + snap;
      const pick = exact ? { ...b, o: outcomeAt(b.x, b.y) } : list[0];
      const dist = distribution(pick.x - p.dx, pick.y - p.dy);
      return {
        target: pick.o, exact, mean: { x: pick.x, y: pick.y },
        aim: { x: pick.x - p.dx, y: pick.y - p.dy },
        // Visits still to come after this one, without the per-dart cost.
        visits: pick.v, last, versus: !!rival,
        // Only against an opponent; the slivers above are too small to matter.
        beat: rival ? Math.max(0, Math.min(1, 1 - pick.v)) : null, dist: Array.from(dist),
        finish: dist.reduce((t, q2, o) => t + q2 * nextFin[o], 0),
        win: dist.reduce((t, q2, o) => t + (apply(c, o, doubleOut) === 0 ? q2 : 0), 0),
        bust: dist.reduce((t, q2, o) => t + (apply(c, o, doubleOut) < 0 ? q2 : 0), 0),
        options: list.slice(0, 6).map(m => ({ o: m.o, cost: m.v - pick.v })),
        grid, n, cell, o0
      };
    }
    // Best average for three darts thrown only to score.
    function scoringAverage() {
      let m = 0;
      for (let i = 0; i < cands.length; i++) {
        let e = 0;
        for (let k = start[i]; k < start[i + 1]; k++) e += P[k] * VALUE[O[k]];
        m = Math.max(m, e);
      }
      return 3 * m;
    }
    return { solveTo, advise, V, finishTimes, standing, distribution, scoringAverage };
  }

  // Throw model from calibration darts [{dx, dy}] (landing minus target, in mm).
  function fit(throws) {
    const n = throws.length;
    if (n < 5) return null;
    let mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
    for (const t of throws) { mx += t.dx / n; my += t.dy / n; }
    for (const t of throws) { xx += (t.dx - mx) ** 2; yy += (t.dy - my) ** 2; xy += (t.dx - mx) * (t.dy - my); }
    // Four pseudo-darts of round spread steady the shape when there are few darts.
    const round = (xx + yy) / (2 * (n - 1)), k = 4, f = n - 1 + k;
    const a = Math.max(4, (xx + k * round) / f), b = Math.max(4, (yy + k * round) / f), c = xy / f;
    const rho = Math.max(-0.95, Math.min(0.95, c / Math.sqrt(a * b)));
    // Shrink the drift to zero when it could be chance.
    const det = a * b * (1 - rho * rho), cc = rho * Math.sqrt(a * b);
    const t2 = n * (b * mx * mx - 2 * cc * mx * my + a * my * my) / det;
    const keep = t2 > 0 ? Math.max(0, 1 - 2 / t2) : 0;
    return { sx: Math.sqrt(a), sy: Math.sqrt(b), rho, dx: mx * keep, dy: my * keep, n };
  }

  // Words for an aim point: the segment it belongs to and the offset from its middle.
  function describe(x, y) {
    const r = Math.hypot(x, y);
    let title, m;
    if (r < 24) { title = 'Bull'; m = { x: 0, y: 0 }; }
    else {
      const o = outcomeAt(x * 130 / r, y * 130 / r), n = o;
      if (r > 150) { title = 'Double ' + n; m = centre(20 + n); }
      else if (r > 87 && r < 119) { title = 'Treble ' + n; m = centre(40 + n); }
      else {
        title = String(n); m = centre(o);
        if (r < 90) m = { x: m.x * 57 / 134.5, y: m.y * 57 / 134.5 };
      }
    }
    const h = Math.round(x - m.x), v = Math.round(y - m.y), parts = [];
    if (Math.abs(h) >= 3) parts.push(Math.abs(h) + ' mm ' + (h < 0 ? 'left' : 'right'));
    if (Math.abs(v) >= 3) parts.push(Math.abs(v) + ' mm ' + (v < 0 ? 'below' : 'above'));
    const offset = parts.length ? parts.join(' and ') + (Math.abs(v) >= 3 ? '' : ' of') + ' its middle' : '';
    return { title, offset, inner: r >= 24 && r <= 87 };
  }

  root.Darts = { describe, ORDER, R, VALUE, IS_DOUBLE, outcomeAt, centre, name, apply, createSolver, fit };
})(typeof self !== 'undefined' ? self : globalThis);
