// Darts aiming engine. No DOM; runs in a Web Worker, or in Node for the tests.
//
// Throw model: landing point = aim + drift + 2D noise (sx, sy, rho), in mm. With tail = 0
// the noise is normal. A larger tail means more wild darts: a Student t with 1/tail
// degrees of freedom.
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
  const DART = 0.01, SNAP = 0.004, SNAP_WIN = 0.002, NODES = 4096, LATER = 150;
  // The net for the search: its spacing in spreads, and how many places are followed up.
  const COARSE = 1, STARTS = 4;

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

  // Distance, in spreads, that holds a share u of the darts.
  function radius(u, tail) {
    return Math.sqrt(tail ? ((1 - u) ** (-2 * tail) - 1) / tail : -2 * Math.log(1 - u));
  }
  // Distance in mm that holds half of the darts.
  const halfDistance = m => radius(0.5, m.tail) * Math.sqrt((m.sx ** 2 + m.sy ** 2) / 2);

  function createSolver(p, doubleOut) {
    // Equal-weight spiral nodes for the noise.
    const nx = new Float64Array(NODES), ny = new Float64Array(NODES);
    const golden = Math.PI * (3 - Math.sqrt(5)), q = Math.sqrt(1 - p.rho * p.rho);
    for (let k = 0; k < NODES; k++) {
      const r = radius((k + 0.5) / NODES, p.tail), a = k * golden;
      const u = r * Math.cos(a), v = r * Math.sin(a);
      nx[k] = p.dx + p.sx * u;
      ny[k] = p.dy + p.sy * (p.rho * u + q * v);
    }
    function distribution(x, y) {
      const d = new Float64Array(63);
      for (let k = 0; k < NODES; k++) d[lookup(x + nx[k], y + ny[k])] += 1 / NODES;
      return d;
    }

    // Outcomes that always lead to the same score are counted together. Doubles only
    // stand apart when a double is needed to finish.
    const kindOf = new Uint8Array(63), KINDS = [];
    for (let o = 0; o < 63; o++) {
      let k = KINDS.findIndex(r => VALUE[r] === VALUE[o] && (!doubleOut || IS_DOUBLE[r] === IS_DOUBLE[o]));
      if (k < 0) k = KINDS.push(o) - 1;
      kindOf[o] = k;
    }
    const K = KINDS.length;

    // Aims with their chances of each kind, stored sparsely one after another: aim i
    // has entries start[i] to start[i + 1]. x and y are where the darts centre.
    // A search looks at every segment centre and a coarse net over the board, then
    // walks downhill on a 4 mm lattice from the best few. Lattice aims are worked out
    // when first needed.
    const LAT = 4, HALF_LAT = 54, WIDE = 2 * HALF_LAT + 1, REACH = 216;
    let O = new Uint8Array(1 << 15), P = new Float64Array(1 << 15), used = 0;
    const start = [0], lattice = new Int32Array(WIDE * WIDE).fill(-1), place = [], tally = new Float64Array(K);
    function addAim(x, y) {
      tally.fill(0);
      for (let k = 0; k < NODES; k++) tally[kindOf[lookup(x - p.dx + nx[k], y - p.dy + ny[k])]]++;
      if (used + K > O.length) {
        const o = new Uint8Array(O.length * 2), q2 = new Float64Array(O.length * 2);
        o.set(O); q2.set(P); O = o; P = q2;
      }
      for (let k = 0; k < K; k++) if (tally[k]) { O[used] = k; P[used++] = tally[k] / NODES; }
      return start.push(used) - 2;
    }
    const inReach = (i, j) => i >= 0 && j >= 0 && i < WIDE && j < WIDE && Math.hypot(i - HALF_LAT, j - HALF_LAT) * LAT <= REACH;
    function latticeAim(i, j) {
      const id = j * WIDE + i;
      if (lattice[id] < 0) { lattice[id] = addAim((i - HALF_LAT) * LAT, (j - HALF_LAT) * LAT); place[lattice[id]] = id; }
      return lattice[id];
    }
    const near = v => Math.round(v / LAT) + HALF_LAT;
    for (let o = 1; o < 63; o++) if (o !== 61) {
      const c = centre(o);
      place[addAim(c.x, c.y)] = near(c.y) * WIDE + near(c.x);
      if (o <= 20) { const x = c.x * 57 / 134.5, y = c.y * 57 / 134.5; place[addAim(x, y)] = near(y) * WIDE + near(x); }
    }
    const stride = Math.max(2, Math.round(Math.min(p.sx, p.sy) * COARSE / LAT));
    for (let j = HALF_LAT % stride; j < WIDE; j += stride) for (let i = HALF_LAT % stride; i < WIDE; i += stride) if (Math.hypot(i - HALF_LAT, j - HALF_LAT) * LAT <= R.d1 + 6) latticeAim(i, j);
    const COARSE_AIMS = start.length - 1;

    // V[s]: expected visits with s left at the start of a visit.
    // shared[d][c]: value with d darts in hand, where no bust is possible.
    const V = [0], shared = [null, [], []];
    // Every entry below is [value, slope, finish, aim]: the value, its derivative with
    // respect to V[start], the chance of finishing within this visit, and the aim used.
    const canBust = (c, d) => c <= 60 * d + 1;
    const val = new Float64Array(K), slope = new Float64Array(K), fin = new Float64Array(K);

    // Fill val/slope/fin with what follows each kind of outcome.
    function fill(c, next, x) {
      for (let k = 0; k < K; k++) {
        const left = apply(c, KINDS[k], doubleOut);
        const e = left === 0 ? [0, 0, 1] : left < 0 ? [x, 1, 0] : next(left);
        val[k] = e[0]; slope[k] = e[1]; fin[k] = e[2];
      }
    }
    const worth = i => { let e = 0; for (let k = start[i], z = start[i + 1]; k < z; k++) e += P[k] * val[O[k]]; return e; };
    const top = new Int32Array(STARTS), topV = new Float64Array(STARTS);
    const seen = new Int32Array(WIDE * WIDE);
    let search = 0;
    function best(dart = DART) {
      search++;
      topV.fill(Infinity);
      for (let i = 0; i < COARSE_AIMS; i++) {
        const e = worth(i);
        if (e >= topV[STARTS - 1]) continue;
        let j = STARTS - 1;
        for (; j > 0 && topV[j - 1] > e; j--) { topV[j] = topV[j - 1]; top[j] = top[j - 1]; }
        topV[j] = e; top[j] = i;
      }
      let b = topV[0], bi = top[0];
      for (let t = 0; t < STARTS; t++) {
        let at = place[top[t]], here = topV[t], from = -1;
        while (at !== from) {
          from = at;
          const i0 = at % WIDE, j0 = (at - i0) / WIDE;
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const id = from + dj * WIDE + di;
            // Each aim is looked at once per search, so walks that meet stop there.
            if (seen[id] === search || !inReach(i0 + di, j0 + dj)) continue;
            seen[id] = search;
            const i = lattice[id] < 0 ? latticeAim(i0 + di, j0 + dj) : lattice[id], e = worth(i);
            if (e < here - 1e-9) { here = e; at = id; if (e < b) { b = e; bi = i; } }
          }
        }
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
          for (const o of KINDS) { const l = apply(c, o, doubleOut); if (l > 0) get(d - 1, l); }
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
        let x = s > 3 ? V[s - 1] + 0.1 : 200, get;
        for (let it = 0; it < 60; it++) {
          get = visit(s, x);
          for (const o of KINDS) { const l = apply(s, o, doubleOut); if (l > 0) get(2, l); }
          fill(s, l => get(2, l), x);
          const [v, g] = best();
          const next = g > 0.9999999 ? x * 2 + 10 : (1 + v - g * x) / (1 - g);
          const done = Math.abs(next - x) < 1e-5;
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
        for (const o of KINDS) { const l = apply(s, o, doubleOut); if (l > 0) get(2, l); }
        fill(s, l => get(2, l), V[s]);
        // Follow the chosen aims through the visit; ends[c] is the chance of ending it on c.
        let now = new Map([[s, [1, best()[3]]]]), win = 0;
        const ends = new Map(), end = (c, q2) => ends.set(c, (ends.get(c) || 0) + q2);
        for (let d = 3; d > 0; d--) {
          const then = new Map();
          for (const [c, [q2, aim]] of now) for (let k = start[aim]; k < start[aim + 1]; k++) {
            const l = apply(c, KINDS[O[k]], doubleOut), r = q2 * P[k];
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
      const get = visit(s, bustCost, end), snap = end ? SNAP_WIN : SNAP;
      const next = new Float64Array(63), nextFin = new Float64Array(63);
      for (let o = 0; o < 63; o++) {
        const l = apply(c, o, doubleOut);
        const e = l === 0 ? [0, 0, 1] : l < 0 ? [bustCost, 1, 0] : get(darts - 1, l);
        next[o] = e[0]; nextFin[o] = e[2];
      }
      // The value of aiming so that the darts centre on x, y, from every `every`-th node.
      const at = (x, y, every = 1) => {
        let e = 0;
        for (let k = every >> 1; k < NODES; k += every) e += next[lookup(x - p.dx + nx[k], y - p.dy + ny[k])];
        return e * every / NODES + dart;
      };
      // A quick look at the whole board on a 4 mm grid, then a close look around the best places.
      const cell = 4, n = 109, o0 = -216, grid = new Float32Array(n * n).fill(NaN), spots = [];
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = o0 + i * cell, y = o0 + j * cell;
        if (Math.hypot(x, y) > 216) continue;
        const v = grid[j * n + i] = at(x, y, 4);
        spots.push({ v, x, y });
      }
      spots.sort((m, k) => m.v - k.v);
      const starts = [];
      for (const m of spots) {
        if (starts.length === 4) break;
        if (starts.every(k => Math.hypot(k.x - m.x, k.y - m.y) > 12)) starts.push(m);
      }
      let b = { v: Infinity };
      for (const m of starts) {
        let here = { ...m, v: at(m.x, m.y) };
        for (let h = 4; h >= 0.5; h /= 2) for (let go = 0; go < 6; go++) {
          const from = here;
          for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (i || j) {
            const x = from.x + i * h, y = from.y + j * h, v = at(x, y);
            if (v < here.v) here = { v, x, y };
          }
          if (here === from) break;
        }
        if (here.v < b.v) b = here;
      }
      // Segment centres are easier to aim at, so use one when it costs next to nothing.
      const list = [];
      for (let o = 1; o < 63; o++) if (o !== 61) {
        const m = centre(o);
        list.push({ o, x: m.x, y: m.y, v: at(m.x, m.y) });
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
      for (let k = 0; k < K; k++) val[k] = -VALUE[KINDS[k]];
      return -3 * best(0)[0];
    }
    return { solveTo, advise, V, finishTimes, standing, distribution, scoringAverage };
  }

  // Throw model from tracked darts [{dx, dy}] (landing minus target, in mm).
  // Tries tails from none to heavy and keeps the most believable. The penalty means
  // that a few odd darts are not enough to claim a heavy tail.
  const TAILS = [0, 0.04, 0.067, 0.1, 0.143, 0.2, 0.25, 0.333, 0.4], TAIL_PENALTY = 6;
  function fit(throws) {
    if (throws.length < 5) return null;
    const n = throws.length;
    let m = null;
    for (const tail of TAILS) { const t = fitWithTail(throws, tail); if (!m || t.score > m.score) m = t; }
    const { a, b, c, tail } = m, det = a * b - c * c;
    // Shrink the drift to zero when it could be chance. Wild darts say less about it.
    const know = n * (1 + 2 * tail) / (1 + 4 * tail);
    const t2 = know * (b * m.x * m.x - 2 * c * m.x * m.y + a * m.y * m.y) / det;
    const keep = t2 > 0 ? Math.max(0, 1 - 2 / t2) : 0;
    const rho = Math.max(-0.95, Math.min(0.95, c / Math.sqrt(a * b)));
    return { sx: Math.sqrt(a), sy: Math.sqrt(b), rho, dx: m.x * keep, dy: m.y * keep, tail, n };
  }
  // Most likely centre and spread for a given tail, by expectation maximisation:
  // darts far out get a small weight, so they don't stretch the spread.
  function fitWithTail(throws, tail) {
    const n = throws.length, w = new Float64Array(n).fill(1);
    let x = 0, y = 0, a = 0, b = 0, c = 0;
    const far = t => { const u = t.dx - x, v = t.dy - y; return (b * u * u - 2 * c * u * v + a * v * v) / (a * b - c * c); };
    for (let it = 0; it < 200; it++) {
      if (it && tail) throws.forEach((t, i) => { w[i] = (1 + 2 * tail) / (1 + far(t) * tail); });
      let sum = 0, x1 = 0, y1 = 0, xx = 0, yy = 0, xy = 0;
      throws.forEach((t, i) => { sum += w[i]; x1 += w[i] * t.dx; y1 += w[i] * t.dy; });
      x1 /= sum; y1 /= sum;
      throws.forEach((t, i) => { const u = t.dx - x1, v = t.dy - y1; xx += w[i] * u * u; yy += w[i] * v * v; xy += w[i] * u * v; });
      // Four pseudo-darts of round spread steady the shape when there are few darts.
      const round = (xx + yy) / (2 * (n - 1)), k = 4, f = n - 1 + k;
      const a1 = Math.max(4, (xx + k * round) / f), b1 = Math.max(4, (yy + k * round) / f);
      const c1 = Math.max(-0.95, Math.min(0.95, xy / f / Math.sqrt(a1 * b1))) * Math.sqrt(a1 * b1);
      const change = Math.abs(a1 - a) + Math.abs(b1 - b) + Math.abs(x1 - x) + Math.abs(y1 - y);
      x = x1; y = y1; a = a1; b = b1; c = c1;
      if (it && (!tail || change < 1e-4)) break;
    }
    let score = -TAIL_PENALTY * tail - n / 2 * Math.log(a * b - c * c);
    for (const t of throws) score -= tail ? (1 / tail + 2) / 2 * Math.log(1 + far(t) * tail) : far(t) / 2;
    return { x, y, a, b, c, tail, score };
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

  root.Darts = { describe, ORDER, R, VALUE, IS_DOUBLE, outcomeAt, centre, name, apply, createSolver, fit, halfDistance };
})(typeof self !== 'undefined' ? self : globalThis);
