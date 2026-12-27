{
const D = Darts, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const MAX_SCORE = 1001, MAX_THROWS = 400, MIN_THROWS = 10, HALF = 1.1774; // median distance / standard deviation
const PRESETS = [['Pro', 8], ['League', 14], ['Pub regular', 24], ['Beginner', 45]];
const IMPOSSIBLE = [163, 166, 169, 172, 173, 175, 176, 178, 179];

// ---------- State ----------
const store = createStore({
  onRemote(ids) { if (ids.includes('state')) undo = []; frozen.clear(); if (!player(sel())) S().sel = players()[0].id; renderAll(); ask(); },
  onStatus() { renderSaved(); }
});
let undo = [], view = 'play', advice = null, mult = 0, armed = '', picking = false, seated = [], startFrom = 501, startDouble = false;
const S = () => store.docs.state, G = () => S().game;
const players = () => Object.entries(store.docs).filter(([id, o]) => id.startsWith('p-') && !o.removed).map(([, o]) => o).sort((a, b) => (b.id === 'me') - (a.id === 'me') || a.name.localeCompare(b.name));
const player = id => { const o = store.docs['p-' + id]; return o && !o.removed ? o : null; };
const GONE = store.newPlayer('', 'Removed player');
const sel = () => S().sel;
const chosen = () => player(sel()) || players()[0];
const isMe = p => p.id === 'me' && p.name === 'Me';
const whose = p => isMe(p) ? 'Your' : p.name + '’s';
const seatPlayer = i => player(G().seats[i].p) || GONE;
const seat = () => G().seats[G().cur];
const thrower = () => seatPlayer(G().cur);
const over = () => G().seats.some(s => s.left === 0);

// ---------- Throw model ----------
const halfOf = D.halfDistance;
const cm = mm => (mm / 10).toFixed(1) + ' cm';
// Fitting looks at every dart, so the last answer for each player is kept.
const fits = new Map();
function fitted(p) {
  const t = p.throws, key = [t.length, t[0]?.k, t[t.length - 1]?.k].join(), was = fits.get(p.id);
  if (was?.key === key) return was.f;
  const f = D.fit(t);
  fits.set(p.id, { key, f });
  return f;
}
const measured = p => p.source === 'measured' && p.throws.length >= MIN_THROWS;
function model(p) {
  const f = measured(p) && fitted(p);
  if (f) return { sx: +f.sx.toFixed(1), sy: +f.sy.toFixed(1), rho: +f.rho.toFixed(2), dx: +f.dx.toFixed(1), dy: +f.dy.toFixed(1), tail: f.tail };
  const s = +(p.half / HALF).toFixed(2);
  return { sx: s, sy: s, rho: 0, dx: 0, dy: 0, tail: 0 };
}
// A new throw model takes a second to solve. During a game a player's model is only
// renewed between visits, and only once there is a good number of new darts.
const frozen = new Map();
function gameModel(p) {
  const key = p.source + p.half + measured(p), n = p.throws.length, was = frozen.get(p.id);
  if (was && was.key === key && (Math.abs(n - was.n) < Math.max(5, was.n / 4) || G().darts.length)) return was.m;
  const m = model(p);
  frozen.set(p.id, { key, n, m });
  return m;
}

// ---------- Engine calls ----------
// Up to four workers, so that several players are solved side by side. A throw stays with one worker.
const pool = [], POOL = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)), homes = new Map(), calls = new Map();
let inline = null, callId = 0;
function goInline() {
  if (inline) return;
  inline = createService();
  for (const w of pool) w.terminate();
  for (const id of calls.keys()) runInline(id);
}
function runInline(id) { setTimeout(() => { const c = calls.get(id); if (c) { calls.delete(id); c.done(inline(c.q)); } }, 20); }
function call(q, progress) {
  return new Promise(done => {
    const id = ++callId;
    calls.set(id, { q: { ...q, id }, done, progress });
    if (inline) { runInline(id); return; }
    const key = JSON.stringify([q.model, q.doubleOut]);
    if (!homes.has(key)) homes.set(key, homes.size % POOL);
    const n = homes.get(key);
    try {
      if (!pool[n]) {
        pool[n] = new Worker('worker.js');
        pool[n].onmessage = ({ data: m }) => {
          const c = calls.get(m.id);
          if (!c) return;
          if (m.progress) { c.progress?.(m.progress); return; }
          calls.delete(m.id); c.done(m.result);
        };
        pool[n].onerror = goInline;
      }
      pool[n].postMessage({ ...q, id });
    } catch { goInline(); }
  });
}
let askId = 0, pending = false;
const standings = new Map();
function standing(m, doubleOut, left, progress) {
  const key = JSON.stringify([m, doubleOut, left]);
  if (!standings.has(key)) {
    if (standings.size > 200) standings.clear();
    standings.set(key, call({ type: 'standing', model: m, doubleOut, start: left }, progress));
  }
  return standings.get(key);
}
async function ask() {
  const id = ++askId, g = G();
  if (view !== 'play') return;
  if (over()) { pending = false; advice = null; renderAdvice(); renderMarks(); return; }
  pending = true;
  $('target').classList.add('wait');
  const parts = {}, progress = k => p => {
    parts[k] = p;
    if (id === askId && pending) $('hint').textContent = 'Working out every score for this throw, ' + Math.round(100 * Math.min(...Object.values(parts))) + '%';
  };
  const base = { type: 'advise', model: gameModel(thrower()), doubleOut: g.doubleOut, start: g.visitStart, left: seat().left, darts: g.hand };
  const others = g.seats.filter((s, i) => i !== g.cur);
  // Everyone else throws once before the next visit, so all must still be standing.
  const all = await Promise.all(others.map((s, i) => standing(gameModel(player(s.p) || GONE), g.doubleOut, s.left, progress(i))));
  if (id !== askId) return;
  const rival = all.length ? all[0].map((_, k) => all.reduce((t, r) => t * r[k], 1)) : null;
  const a = await call({ ...base, mustFinish: S().must && !rival, rival }, progress('me'));
  if (id !== askId) return;
  pending = false; advice = a;
  renderAdvice(); renderMarks();
}
let avgId = 0;
async function askAverage() {
  const id = ++avgId, p = chosen(), a = await call({ type: 'average', model: model(p), doubleOut: false });
  if (id === avgId) $('avg').textContent = (isMe(p) ? 'With this throw you score' : 'With this throw ' + p.name + ' scores') + ' about ' + Math.round(a) + ' a visit when going for points.';
}

// ---------- Playing ----------
const short = o => o === 0 ? 'Miss' : o === 61 ? '25' : o === 62 ? 'Bull' : (o > 40 ? 'T' : o > 20 ? 'D' : '') + (((o - 1) % 20) + 1);
const sum = d => d.reduce((t, x) => t + D.VALUE[x.o], 0);
function remember() { undo.push(JSON.stringify(G())); if (undo.length > 60) undo.shift(); }
// Points, darts and best visit of one seat, from the visits themselves.
function tally(g, i) {
  let pts = 0, darts = 0, hi = 0;
  for (const v of g.log) if (v.s === i) { const p = v.b ? 0 : v.f - v.t; pts += p; hi = Math.max(hi, p); darts += v.total ? 3 : v.d.length; }
  if (g.cur === i && g.darts.length) { pts += g.visitStart - g.seats[i].left; darts += g.darts.length; }
  return { pts, darts, hi };
}
// A finished game, or one given up for a new one, goes into the results.
function record() {
  const g = G(), id = 'r-' + g.id, seats = g.seats.map((s, i) => ({ p: s.p, name: seatPlayer(i).name, left: s.left, ...tally(g, i) }));
  if (!seats.some(s => s.darts)) return [];
  store.docs[id] = { at: 0, when: Date.now(), from: g.from, doubleOut: g.doubleOut, win: g.seats.find(s => s.left === 0)?.p ?? null, seats };
  return [id];
}
function endVisit(t, bust, total) {
  const g = G(), s = seat();
  g.log.push({ s: g.cur, d: g.darts, f: g.visitStart, t, ...(bust && { b: true }), ...(total && { total: 1 }) });
  s.left = t; g.darts = []; g.hand = 3;
  if (t === 0) return record();
  g.cur = (g.cur + 1) % g.seats.length;
  g.visitStart = seat().left;
  return [];
}
// Where the thrower is aiming, or null when that isn't known.
function aimPoint() {
  const a = aimMode();
  return a.m === 'spot' ? a : a.m === 'marker' && advice && !pending ? advice.aim : null;
}
const aimMode = () => G().aims[seat().p] || { m: thrower().mode || 'marker' };
function score(o, at) {
  const g = G();
  if (over()) return;
  remember();
  const p = thrower(), aim = at && aimPoint(), ids = ['state'], dart = { o };
  if (at) { dart.x = Math.round(at.x); dart.y = Math.round(at.y); }
  if (aim) {
    dart.k = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    dart.dx = +(at.x - aim.x).toFixed(1); dart.dy = +(at.y - aim.y).toFixed(1);
    if (p !== GONE) { track(p, dart); ids.push('p-' + p.id); }
  }
  const left = D.apply(seat().left, o, g.doubleOut);
  g.darts.push(dart); g.hand--;
  $('note').textContent = left < 0 ? 'Bust. ' + (isMe(p) ? 'You stay' : p.name + ' stays') + ' on ' + g.visitStart + '.' : '';
  if (left < 0) endVisit(g.visitStart, true);
  else { seat().left = left; if (left === 0 || g.hand === 0) ids.push(...endVisit(left)); }
  changed(...ids);
}
function track(p, t) {
  p.throws.push({ k: t.k, dx: t.dx, dy: t.dy });
  if (p.throws.length > MAX_THROWS) p.throws.shift();
  if (p.throws.length === MIN_THROWS) p.source = 'measured';
}
const tracked = (p, k) => p.throws.some(t => t.k === k);
function untrack(p, k) { const i = p.throws.findIndex(t => t.k === k); if (i >= 0) p.throws.splice(i, 1); return i >= 0; }
function takeBack() {
  const u = undo.pop();
  if (!u) return;
  const now = G(), was = S().game = JSON.parse(u), ids = new Set(['state']);
  // Darts that no longer happened stop counting toward anyone's accuracy.
  const darts = g => [...g.log.flatMap(v => v.d.map(d => [d.k, g.seats[v.s].p])), ...g.darts.map(d => [d.k, g.seats[g.cur].p])].filter(d => d[0]);
  const kept = new Set(darts(was).map(d => d[0]));
  for (const [k, id] of darts(now)) if (!kept.has(k) && player(id) && untrack(player(id), k)) ids.add('p-' + id);
  if (!over() && store.docs['r-' + was.id] && !store.docs['r-' + was.id].removed) { store.docs['r-' + was.id] = { at: store.docs['r-' + was.id].at, removed: true }; ids.add('r-' + was.id); }
  $('note').textContent = ''; picking = false;
  changed(...ids);
}
function enterTotal(text) {
  const n = Number(text.trim()), g = G(), note = $('note'), left = g.visitStart - n;
  if (text.trim() === '' || !Number.isInteger(n) || n < 0 || n > 180 || IMPOSSIBLE.includes(n)) { note.textContent = 'Type a score that three darts can make, from 0 to 180.'; return; }
  if (left < 0 || (g.doubleOut && left === 1)) { note.textContent = 'That would be a bust. Enter 0 instead.'; return; }
  remember();
  note.textContent = ''; $('total-pts').value = '';
  changed('state', ...endVisit(left, false, true));
}
function begin(ids, from, doubleOut) {
  const done = over() ? [] : record();
  remember();
  S().game = store.newGame(ids, from, doubleOut);
  picking = false; $('note').textContent = '';
  view = 'play';
  changed('state', ...done);
  scrollTo(0, 0);
}
function changed(...ids) { store.save(...ids); renderAll(); ask(); }

// ---------- Drawing the board ----------
const pt = (r, a) => (r * Math.sin(a)).toFixed(2) + ' ' + (-r * Math.cos(a)).toFixed(2);
function wedge(r0, r1, i, fill) {
  const a = (i - .5) * Math.PI / 10, b = (i + .5) * Math.PI / 10;
  return `<path d="M${pt(r0, a)}L${pt(r1, a)}A${r1} ${r1} 0 0 1 ${pt(r1, b)}L${pt(r0, b)}A${r0} ${r0} 0 0 0 ${pt(r0, a)}" fill="${fill}"/>`;
}
{
  const R = D.R, dark = '#191a18', pale = '#efdfb4', red = '#d62839', green = '#118a55';
  let s = '<circle r="225" fill="#101110"/>';
  D.ORDER.forEach((n, i) => {
    const a = i % 2 ? pale : dark, b = i % 2 ? green : red;
    s += wedge(R.outer, R.t0, i, a) + wedge(R.t0, R.t1, i, b) + wedge(R.t1, R.d0, i, a) + wedge(R.d0, R.d1, i, b);
  });
  s += `<circle r="${R.outer}" fill="${green}"/><circle r="${R.bull}" fill="${red}"/><g fill="none" stroke="#c9ccc6" stroke-width=".9">`;
  for (const r of Object.values(R)) s += `<circle r="${r}"/>`;
  s += '<path d="' + D.ORDER.map((n, i) => { const a = (i - .5) * Math.PI / 10; return 'M' + pt(R.outer, a) + 'L' + pt(R.d1, a); }).join('') + '"/></g>';
  s += D.ORDER.map((n, i) => { const [x, y] = pt(198, i * Math.PI / 10).split(' '); return `<text x="${x}" y="${y}">${n}</text>`; }).join('');
  $('board').innerHTML = `<g id="scene">${s}<image id="heatmap" x="-178" y="-178" width="356" height="356" clip-path="url(#disc)" preserveAspectRatio="none"/><g id="marks"></g></g><circle id="hit" r="225" fill="transparent"/><clipPath id="disc"><circle r="${R.d1 + .5}"/></clipPath>`;
  document.querySelector('#loupe svg').innerHTML = '<use href="#scene"/><path id="cross" d="" stroke="#ffe02e" stroke-width=".7" fill="none"/>';
}
// Ellipse holding half the darts, from the covariance.
function ellipse(m, x, y, k = D.halfDistance({ sx: 1, sy: 1, tail: m.tail })) {
  const a = m.sx ** 2, b = m.sy ** 2, c = m.rho * m.sx * m.sy;
  const t = (a + b) / 2, d = Math.hypot((a - b) / 2, c), angle = Math.atan2(2 * c, a - b) / 2;
  return `cx="0" cy="0" rx="${(k * Math.sqrt(t + d)).toFixed(1)}" ry="${(k * Math.sqrt(Math.max(1, t - d))).toFixed(1)}" transform="translate(${x.toFixed(1)} ${(-y).toFixed(1)}) rotate(${(-angle * 180 / Math.PI).toFixed(1)})"`;
}
const ring = (m, x, y) => `<ellipse ${ellipse(m, x, y)} fill="#ffe02e" fill-opacity=".2" stroke="#111" stroke-width="3.4"/><ellipse ${ellipse(m, x, y)} fill="none" stroke="#ffe02e" stroke-width="1.6"/>`;
const cross = (x, y) => { const d = `M${x - 13} ${-y}h9m8 0h9M${x} ${-y - 13}v9m0 8v9`; return `<path d="${d}" stroke="#111" stroke-width="5.5"/><path d="${d}" stroke="#ffe02e" stroke-width="2.6"/><circle cx="${x}" cy="${-y}" r="1.8" fill="#ffe02e" stroke="#111" stroke-width=".8"/>`; };
// The visit being thrown or, before its first dart, the one just finished.
function shown() {
  const g = G(), last = g.log[g.log.length - 1];
  return g.darts.length || !last ? { s: g.cur, d: g.darts, f: g.visitStart } : { ...last, past: true };
}
const dot = (x, y, fill, r = 3.6) => `<circle cx="${x}" cy="${-y}" r="${r}" fill="${fill}" stroke="#111" stroke-width="1"/>`;
function renderMarks() {
  let s = '';
  if (view === 'play') {
    const v = shown(), p = seatPlayer(v.s), a = aimMode();
    if (advice) s = ring(gameModel(thrower()), advice.mean.x, advice.mean.y) + (a.m === 'spot' ? '' : cross(advice.aim.x, advice.aim.y));
    if (a.m === 'spot' && !over()) s += cross(a.x, a.y);
    s += v.d.filter(d => d.x !== undefined).map(d => dot(d.x, d.y, d.k && tracked(p, d.k) ? '#58c7ff' : '#fff', 4.4)).join('');
    drawHeat(S().heat && advice);
  } else {
    drawHeat(null);
    const p = chosen(), c = D.centre(S().target), n = p.throws.length, m = model(p);
    s = ring(m, c.x + m.dx, c.y + m.dy) + p.throws.map((t, i) => dot((c.x + t.dx).toFixed(1), +(c.y + t.dy).toFixed(1), i === n - 1 ? '#fff' : '#58c7ff', i === n - 1 ? 4.2 : 3.2)).join('') + cross(c.x, c.y);
  }
  $('marks').innerHTML = s;
}
function drawHeat(a) {
  const im = $('heatmap');
  if (!a) { im.removeAttribute('href'); return; }
  const n = a.n, cv = document.createElement('canvas'), x = cv.getContext('2d');
  cv.width = cv.height = n;
  const px = x.createImageData(n, n), v = Array.from(a.grid).filter(q => q === q).sort((p, q) => p - q);
  const lo = v[0], span = Math.max(1e-6, v[Math.floor(v.length * .6)] - lo);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const q = a.grid[j * n + i], k = ((n - 1 - j) * n + i) * 4;
    px.data[k] = 4; px.data[k + 1] = 20; px.data[k + 2] = 14;
    px.data[k + 3] = q === q ? 205 * Math.min(1, Math.sqrt(Math.max(0, q - lo) / span)) : 205;
  }
  x.putImageData(px, 0, 0);
  const from = a.o0 - a.cell / 2, size = n * a.cell;
  for (const [k, v2] of [['x', from], ['y', from], ['width', size], ['height', size], ['href', cv.toDataURL()]]) im.setAttribute(k, v2);
}

// ---------- Tapping the board ----------
const loupe = $('loupe');
let press = null;
// The middle of the segment under a point; singles have an inner and an outer part.
function snap(x, y) {
  const o = D.outcomeAt(x, y);
  if (!o) return null;
  const c = D.centre(o), k = o <= 20 && Math.hypot(x, y) < 99 ? 57 / 134.5 : 1;
  return { m: 'spot', o: o === 61 ? 62 : o, x: +(c.x * k).toFixed(1), y: +(c.y * k).toFixed(1) };
}
function locate(e) {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform($('board').getScreenCTM().inverse());
  return { x: p.x, y: -p.y };
}
function showLoupe(e) {
  const p = press = { id: e.pointerId, ...locate(e) }, box = $('boardbox').getBoundingClientRect();
  const off = Math.hypot(p.x, p.y) > 225, o = D.outcomeAt(p.x, p.y), c = D.centre(S().target);
  loupe.hidden = false;
  const x = e.clientX - box.left, y = e.clientY - box.top, above = e.clientY > 165;
  loupe.style.left = Math.max(0, Math.min(box.width - 132, above ? x - 66 : x < box.width / 2 ? x + 44 : x - 176)) + 'px';
  loupe.style.top = (above ? y - 172 : y - 30) + 'px';
  loupe.firstElementChild.setAttribute('viewBox', `${p.x - 28} ${-p.y - 28} 56 56`);
  $('cross').setAttribute('d', `M${p.x - 6} ${-p.y}h12M${p.x} ${-p.y - 6}v12`);
  loupe.lastElementChild.textContent = off || (picking && !o) ? 'Cancel' : view !== 'play' ? Math.round(Math.hypot(p.x - c.x, p.y - c.y)) + ' mm off' : picking ? 'Aim: ' + D.name(snap(p.x, p.y).o) : D.name(o);
}
const hit = $('hit');
hit.addEventListener('pointerdown', e => {
  if (press || e.button || (view === 'play' && over())) return;
  hit.setPointerCapture(e.pointerId); showLoupe(e);
});
hit.addEventListener('pointermove', e => { if (press?.id === e.pointerId) showLoupe(e); });
hit.addEventListener('pointercancel', () => { press = null; loupe.hidden = true; });
hit.addEventListener('pointerup', e => {
  if (press?.id !== e.pointerId) return;
  const p = locate(e);
  press = null; loupe.hidden = true;
  if (Math.hypot(p.x, p.y) > 225) return;
  if (view === 'players') {
    const c = D.centre(S().target), q = chosen();
    track(q, { k: 'c' + Date.now().toString(36) + q.throws.length, dx: +(p.x - c.x).toFixed(1), dy: +(p.y - c.y).toFixed(1) });
    playerChanged(q);
  } else if (picking) {
    const a = snap(p.x, p.y);
    if (!a) return;
    picking = false; G().aims[seat().p] = a;
    store.save('state'); renderAll(); renderAdvice();
  } else score(D.outcomeAt(p.x, p.y), p);
});

// ---------- Rendering ----------
const pct = p => p <= 0 ? '0%' : p < .01 ? '<1%' : p > .99 ? '>99%' : Math.round(p * 100) + '%';
const seg = (id, items, on) => { $(id).innerHTML = items.map(([v, l]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${v === on}">${esc(l)}</button>`).join(''); };
const avg3 = (pts, darts) => darts ? (pts / darts * 3).toFixed(1) : '–';
function renderAdvice() {
  if (view !== 'play') return;
  const g = G(), a = advice, t = $('target'), p = thrower();
  t.classList.toggle('wait', pending);
  $('bars').innerHTML = $('others').textContent = $('odds-line').textContent = '';
  for (const i of ['f-dart', 'f-visit', 'f-more']) $(i).textContent = '–';
  if (over()) {
    const n = tally(g, g.cur).darts, many = g.seats.length > 1;
    $('say').textContent = many ? 'Game over' : 'Finished';
    t.textContent = many ? (isMe(p) ? 'You win' : p.name + ' wins') : n + (n === 1 ? ' dart' : ' darts');
    $('hint').textContent = (many ? 'Finished with ' + n + ' darts, average ' + avg3(tally(g, g.cur).pts, n) + '. ' : '') + 'Undo takes back the last dart.';
    return;
  }
  if (picking) {
    $('say').textContent = isMe(p) ? 'Your target' : whose(p) + ' target'; t.textContent = 'Tap it';
    $('hint').textContent = 'Tap the board where ' + (isMe(p) ? 'you are' : p.name + ' is') + ' aiming. Then tap where the dart lands.';
    return;
  }
  $('say').textContent = g.seats.length > 1 && !isMe(p) ? p.name + ', aim at' : 'Aim at';
  if (!a) { t.textContent = '…'; return; }
  const w = D.describe(a.mean.x, a.mean.y), m = gameModel(p);
  t.textContent = w.title;
  let h = w.offset ? w.offset + '.' : 'Right in the middle' + (/^\d/.test(w.title) ? w.inner ? ' of the inner part.' : ' of the big outer part.' : '.');
  if (Math.hypot(m.dx, m.dy) >= 3) h += ' The marker is shifted to cancel ' + (isMe(p) ? 'your' : 'their') + ' drift.';
  if (S().must && g.seats.length === 1 && !a.last) h += ' You can’t finish from here this visit, so this is the usual advice.';
  if (!pending) $('hint').textContent = h;
  $('f-dart').textContent = pct(a.win); $('f-visit').textContent = pct(a.finish);
  $('odds-line').textContent = a.versus ? pct(a.beat) + (isMe(p) ? ' chance you win' : ' chance ' + p.name + ' wins') : '';
  const more = a.versus || a.last ? null : a.visits - .01 * g.hand + 1;
  $('f-more').textContent = more ? '~' + more.toFixed(1) : '–';
  $('f-more-l').textContent = more ? 'visits to finish, with this one' : 'last visit';
  const rows = a.dist.map((q, o) => ({ p: q, o, left: D.apply(seat().left, o, g.doubleOut) })).filter(r => r.p > .015).sort((x, y) => y.p - x.p).slice(0, 6);
  const top = rows[0]?.p || 1;
  $('bars').innerHTML = rows.map(r => `<div class="${r.left === 0 ? 'win' : r.left < 0 ? 'bust' : ''}"><span>${D.name(r.o)}${r.left < 0 ? ', bust' : ''}</span><i style="width:${(100 * r.p / top).toFixed(1)}%"></i><span>${pct(r.p)}</span></div>`).join('');
  const others = a.options.filter(o => D.name(o.o) !== w.title).slice(0, 3);
  $('others').textContent = others.map(o => D.name(o.o) + (a.last || a.versus ? ' (' + (o.cost < .005 ? 'as good' : Math.round(o.cost * 100) + '% less chance') + ')' : o.cost < .02 ? ' (almost as good)' : ' (+' + o.cost.toFixed(2) + ' visits)')).join(', ') + '.';
}
function renderAll() {
  $('tab-play').setAttribute('aria-pressed', view !== 'players'); $('tab-players').setAttribute('aria-pressed', view === 'players');
  for (const [id, on] of [['setup', view === 'setup'], ['top', view !== 'setup'], ['boardbox', view !== 'setup'], ['panel', view !== 'setup'],
    ['play-top', view === 'play'], ['play-panel', view === 'play'], ['game', view === 'play'], ['group', view === 'players'], ['players-top', view === 'players'], ['players-panel', view === 'players']]) $(id).hidden = !on;
  if (view === 'setup') renderSetup();
  if (view === 'players') { $('seats').hidden = true; renderPlayers(); renderMarks(); }
  if (view === 'play') { renderPlay(); renderMarks(); renderAdvice(); }
  renderSaved();
}
function renderPlay() {
  const g = G(), done = over(), many = g.seats.length > 1, p = thrower(), left = seat().left;
  $('left-l').textContent = many ? (isMe(p) ? 'You' : p.name) : 'Left';
  if (document.activeElement !== $('left')) $('left').value = left;
  $('left').classList.toggle('long', left > 999);
  $('left').disabled = done;
  $('pips').innerHTML = [1, 2, 3].map(n => `<button type="button" data-n="${n}" class="${n <= g.hand && !done ? 'on' : ''}" aria-pressed="${n === g.hand}" aria-label="${n} ${n === 1 ? 'dart' : 'darts'} in hand"><svg viewBox="0 0 24 24"><path d="M2 22 11 13M10 11l3 3 4-3 5-1-4-4 0-4-5 4z"/></svg></button>`).join('');
  $('seats').hidden = !many;
  if (!$('seats').contains(document.activeElement)) $('seats').innerHTML = !many ? '' : g.seats.map((s, i) => { const q = tally(g, i); return `<label class="${i === g.cur ? 'now' : ''}"><span>${esc(seatPlayer(i).name)}</span><input type="text" inputmode="numeric" maxlength="4" autocomplete="off" data-i="${i}" value="${s.left}" ${done ? 'disabled' : ''} aria-label="${esc(seatPlayer(i).name)}, points left"><span>avg ${avg3(q.pts, q.darts)}</span></label>`; }).join('');

  const v = shown(), q = seatPlayer(v.s);
  $('visit').innerHTML = [0, 1, 2].map(i => {
    const d = v.d[i];
    if (!d) return `<button type="button" disabled class="none">${v.total ? '' : '–'}</button>`;
    const on = !!d.k && tracked(q, d.k);
    return `<button type="button" data-i="${i}" ${d.k ? `aria-pressed="${on}"` : 'disabled'} aria-label="${D.name(d.o)}, ${on ? 'counts toward accuracy' : 'not tracked'}"><i></i>${short(d.o)}</button>`;
  }).join('') + `<strong>${v.b ? 'Bust' : v.total ? v.f - v.t : sum(v.d)}</strong>`;
  const can = v.d.some(d => d.k), name = isMe(q) ? 'you' : q.name;
  $('visit-note').textContent = (v.past && many ? (isMe(q) ? 'Your' : whose(q)) + ' last visit. ' : '') + (can ? 'A yellow dot counts toward ' + (isMe(q) ? 'your' : whose(q)) + ' accuracy. Tap a dart to leave it out.' : v.d.length ? 'Not counted toward accuracy.' : v.past ? '' : 'Tap the board where each dart lands.');

  const a = aimMode();
  $('aiming').hidden = done;
  $('aim-l').textContent = 'Where ' + (isMe(p) ? 'are you' : 'is ' + p.name) + ' aiming?';
  seg('aim', [['marker', 'At the marker'], ['spot', a.m === 'spot' ? D.name(a.o) : 'Somewhere else'], ['none', 'Not sure']], picking ? 'spot' : a.m);
  $('over').hidden = !done; $('again').textContent = many ? 'Play again, next player starts' : 'Play again';
  $('undo').disabled = !undo.length; $('miss').disabled = done;
  $('total-toggle').disabled = done || g.darts.length > 0;
  if (done || g.darts.length) $('total').hidden = true;
  $('total-toggle').setAttribute('aria-expanded', !$('total').hidden);
  seg('mult', [[0, 'Single'], [20, 'Double'], [40, 'Treble']], mult);
  $('nums').innerHTML = [...Array(20).keys()].map(i => i + 1).concat(25).map(n => `<button type="button" data-n="${n}" ${done || (n === 25 && mult === 40) ? 'disabled' : ''}>${n === 25 && mult === 20 ? 'Bull' : n}</button>`).join('');
  $('odds').hidden = done; document.querySelector('.figs').hidden = done;
  $('f-more').parentElement.hidden = many;
  $('heat').checked = S().heat; $('must').checked = S().must; $('must-box').hidden = many;
  seg('outs', [['any', 'Finish on anything'], ['double', 'Finish on a double']], g.doubleOut ? 'double' : 'any');
  const mine = tally(g, 0);
  $('log-title').textContent = !g.log.length && !g.darts.length ? 'No darts thrown yet.' : many ? 'Visits' : 'Average ' + avg3(mine.pts, mine.darts) + ' for three darts';
  $('log').innerHTML = g.log.map(w => `<li><b>${w.b ? '0' : w.f - w.t}</b><span>${many ? esc(seatPlayer(w.s).name) + ': ' : ''}${w.total ? 'total' : w.d.map(d => short(d.o)).join(', ')}${w.b ? ', bust' : ''}</span><b>${w.t}</b></li>`).reverse().join('');
}
function renderSetup() {
  seated = seated.filter(player);
  $('pick').innerHTML = players().map(p => { const n = seated.indexOf(p.id) + 1; return `<button type="button" data-v="${esc(p.id)}" aria-pressed="${n > 0}">${n ? `<b>${n}</b>` : ''}${esc(p.name)}</button>`; }).join('');
  const usual = [301, 501, 701].includes(startFrom);
  seg('starts', [[301, '301'], [501, '501'], [701, '701'], [0, 'Other']], usual ? startFrom : 0);
  $('custom-box').hidden = usual;
  seg('setup-outs', [['any', 'Anything'], ['double', 'A double']], startDouble ? 'double' : 'any');
  $('start').disabled = !seated.length;
}
// Totals over all games, with the one in progress.
function totals() {
  const t = {}, add = (s, won, ended) => { const q = t[s.p] ||= { pts: 0, darts: 0, hi: 0, games: 0, won: 0 }; q.pts += s.pts; q.darts += s.darts; q.hi = Math.max(q.hi, s.hi); if (ended) { q.games++; if (won) q.won++; } };
  for (const r of results()) for (const s of r.seats) add(s, r.win === s.p, r.win && r.seats.length > 1);
  const now = store.docs['r-' + G().id];
  if (!now || now.removed) G().seats.forEach((s, i) => add({ p: s.p, ...tally(G(), i) }));
  return t;
}
const results = () => Object.entries(store.docs).filter(([id, r]) => id.startsWith('r-') && !r.removed).map(([, r]) => r).sort((a, b) => b.when - a.when);
function renderPlayers() {
  const all = players(), p = chosen(), n = p.throws.length, need = MIN_THROWS - n;
  $('who').innerHTML = all.map(q => `<button type="button" data-v="${esc(q.id)}" aria-pressed="${q === p}">${esc(q.name)}</button>`).join('') + `<button type="button" data-v="+" aria-expanded="${!$('add').hidden}">Add a friend</button>`;
  $('cal-title').textContent = isMe(p) ? 'Your darts' : p.name;
  $('cal-hint').textContent = n === 0 ? 'Darts tapped during games show up here. To measure faster, throw at the ' + (S().target === 62 ? 'bull' : D.name(S().target).toLowerCase()) + ' and tap where each one lands. Ten is enough to start.'
    : n + (n === 1 ? ' dart' : ' darts') + ' tracked. ' + (need > 0 ? need + ' more and the app uses the real spread.' : n < 30 ? 'Thirty gives a steadier result.' : 'More darts still sharpen it.');
  $('cal-undo').disabled = $('cal-clear').disabled = !n;
  $('cal-clear').textContent = armed === 'clear' ? 'Tap again to clear ' + n : 'Clear all darts';
  $('throw-l').textContent = whose(p) + ' throw';
  const real = measured(p), f = real && fitted(p), you = isMe(p);
  seg('source', [['measured', 'From tracked darts'], ['estimate', 'Estimate']], real ? 'measured' : 'estimate');
  $('source').firstElementChild.disabled = need > 0;
  $('estimate').hidden = real; $('measured').hidden = !real;
  if (real) {
    const drift = Math.hypot(f.dx, f.dy), dir = [Math.abs(f.dx) >= 1 && Math.round(Math.abs(f.dx)) + ' mm ' + (f.dx < 0 ? 'left' : 'right'), Math.abs(f.dy) >= 1 && Math.round(Math.abs(f.dy)) + ' mm ' + (f.dy < 0 ? 'below' : 'above')].filter(Boolean).join(' and ') + (Math.abs(f.dy) >= 1 ? '' : ' of');
    $('measured').innerHTML = `<div class="figs"><p><b>${cm(halfOf(f))}</b><span>half the darts land this close to their centre</span></p><p><b>${cm(halfOf({ ...f, sy: f.sx }))}</b><span>half-spread sideways</span></p><p><b>${cm(halfOf({ ...f, sx: f.sy }))}</b><span>half-spread up and down</span></p></div><p class="more">${drift >= 1 ? 'On average ' + (you ? 'your' : 'the') + ' darts land ' + dir + ' the target.' : 'No clear drift to one side.'} With ${n} darts the spread is known to about ${Math.round(100 / (2 * Math.sqrt(n - 1)))}% either way.${f.tail ? ' Now and then a dart goes well wide. The app plans for that without treating every dart as less accurate.' : ''}</p>`;
  }
  if (document.activeElement !== $('spread')) $('spread').value = p.half;
  $('spread-v').textContent = cm(p.half);
  seg('presets', PRESETS.map(([l, v]) => [v, l]), p.half);

  const t = totals(), rank = q => t[q.id]?.darts ? t[q.id].pts / t[q.id].darts : -1;
  $('everyone').innerHTML = [...all].sort((a, b) => rank(b) - rank(a)).map(q => { const w = t[q.id]; return `<tr><td><button type="button" data-v="${esc(q.id)}">${esc(q.name)}</button></td><td>${w ? avg3(w.pts, w.darts) : '–'}</td><td>${w?.games ? w.won + ' of ' + w.games : '–'}</td><td>${q.throws.length >= MIN_THROWS ? cm(halfOf(fitted(q))) : '–'}</td></tr>`; }).join('');
  const day = w => new Date(w).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const list = results();
  $('results').innerHTML = list.length ? list.slice(0, 20).map(r => {
    const nm = s => esc(player(s.p)?.name || s.name), win = r.seats.find(s => s.p === r.win);
    return `<li>${esc(day(r.when))}, ${+r.from}: ${win ? `<strong>${nm(win)} ${r.seats.length > 1 ? 'won' : 'finished in ' + +win.darts + ' darts'}</strong>` : 'not finished'}<small>${r.seats.map(s => nm(s) + ' averaged ' + avg3(s.pts, s.darts)).join(', ')}</small></li>`;
  }).join('') : '<li>Finished games appear here.</li>';
  $('edit-l').textContent = 'Edit ' + (you ? 'me' : p.name);
  if (document.activeElement !== $('name')) $('name').value = p.name;
  const playing = G().seats.some(s => s.p === p.id) && !over();
  $('remove').disabled = playing || all.length < 2;
  $('remove').textContent = playing ? 'Can’t remove while playing' : armed === 'remove' ? 'Tap again to remove ' + p.name : 'Remove player';
}
function renderSaved() {
  $('saved').textContent = store.status === 'cloud' ? 'Saved to your account. Only you can see these players and games.' : store.status === 'failed' ? 'Couldn’t save to your account, so this is kept in this browser for now.' : 'Saved in this browser.';
}

// ---------- Controls ----------
const pick = (id, fn) => $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) { const k = [...$(id).children].indexOf(b); fn(b.dataset.v ?? b.dataset.n ?? b.dataset.i); if (k >= 0) $(id).children[k]?.focus({ preventScroll: true }); } });
function show(v) {
  view = v; picking = false; armed = ''; $('note').textContent = '';
  if (v === 'play') frozen.clear();
  if (v === 'setup') { seated = G().seats.map(s => s.p).filter(player); startFrom = G().from; startDouble = G().doubleOut; $('custom').value = startFrom; $('setup-note').textContent = ''; }
  renderAll(); if (v === 'play') ask(); if (v === 'players') askAverage();
  scrollTo(0, 0);
}
function arm(what, act) {
  if (armed !== what) { armed = what; setTimeout(() => { if (armed === what) { armed = ''; if (view === 'players') renderPlayers(); } }, 4000); renderPlayers(); return; }
  armed = ''; act();
}
function playerChanged(p) { store.save('p-' + p.id); renderAll(); askAverage(); }
function addPlayer(box, note) {
  const name = box.value.trim().replace(/\s+/g, ' ');
  if (!name) { note.textContent = 'Type a name first.'; return null; }
  if (players().some(p => p.name.toLowerCase() === name.toLowerCase())) { note.textContent = 'There is already a player called ' + name + '.'; return null; }
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  store.docs['p-' + id] = store.newPlayer(id, name);
  store.save('p-' + id);
  box.value = ''; note.textContent = '';
  return id;
}
$('tab-play').addEventListener('click', () => show('play'));
$('tab-players').addEventListener('click', () => show('players'));
for (const id of ['new', 'over-new']) $(id).addEventListener('click', () => show('setup'));
$('cancel').addEventListener('click', () => show('play'));
$('again').addEventListener('click', () => { const g = G(), ids = g.seats.map(s => s.p).filter(player); if (!ids.length) { show('setup'); return; } begin([...ids.slice(1), ids[0]], g.from, g.doubleOut); });

pick('pick', v => { const i = seated.indexOf(v); if (i >= 0) seated.splice(i, 1); else seated.push(v); renderSetup(); });
$('setup-add').addEventListener('submit', e => { e.preventDefault(); const id = addPlayer($('setup-name'), $('setup-note')); if (id) { seated.push(id); renderSetup(); } });
pick('starts', v => { startFrom = +v || (Number($('custom').value) || 101); if (!+v && [301, 501, 701].includes(startFrom)) startFrom = 101; $('custom').value = startFrom; renderSetup(); });
pick('setup-outs', v => { startDouble = v === 'double'; renderSetup(); });
$('custom').addEventListener('input', () => { startFrom = $('custom').value.trim() === '' ? 0 : Number($('custom').value); });
$('start').addEventListener('click', () => {
  const low = startDouble ? 2 : 1;
  if (!Number.isInteger(startFrom) || startFrom < low || startFrom > MAX_SCORE) { $('setup-note').textContent = `The starting score must be a whole number from ${low} to ${MAX_SCORE}.`; return; }
  begin([...seated], startFrom, startDouble);
});

$('undo').addEventListener('click', takeBack);
$('miss').addEventListener('click', () => { picking = false; const known = !!aimPoint(); score(0); if (known && !$('note').textContent) $('note').textContent = 'Scored, but not tracked. If you saw it hit the black ring, undo and tap the spot there.'; });
$('pad-toggle').addEventListener('click', () => { const p = $('pad'); p.hidden = !p.hidden; $('pad-toggle').setAttribute('aria-expanded', !p.hidden); });
$('total-toggle').addEventListener('click', () => { const t = $('total'); t.hidden = !t.hidden; $('total-toggle').setAttribute('aria-expanded', !t.hidden); if (!t.hidden) $('total-pts').focus(); });
$('total').addEventListener('submit', e => { e.preventDefault(); enterTotal($('total-pts').value); });
pick('mult', v => { mult = +v; renderPlay(); });
pick('nums', v => { const n = +v, m = mult; mult = 0; picking = false; score(n === 25 ? (m ? 62 : 61) : n + m); });
pick('pips', v => { if (over() || +v === G().hand) return; remember(); G().hand = +v; changed('state'); });
pick('aim', v => {
  picking = v === 'spot';
  if (!picking) { G().aims[seat().p] = { m: v }; const p = thrower(); if (p !== GONE && p.mode !== v) { p.mode = v; store.save('p-' + p.id); } }
  store.save('state'); renderAll();
});
pick('visit', i => {
  const v = shown(), p = seatPlayer(v.s), d = v.d[+i];
  if (!d?.k || p === GONE) return;
  if (!untrack(p, d.k)) track(p, d);
  store.save('p-' + p.id); renderAll();
});
pick('outs', v => {
  const g = G();
  if (g.doubleOut === (v === 'double')) return;
  remember();
  g.doubleOut = v === 'double';
  // Nobody can finish a double from 1.
  if (g.doubleOut) { for (const s of g.seats) if (s.left === 1) s.left = 2; g.visitStart = Math.max(2, g.visitStart); }
  changed('state');
});
for (const k of ['heat', 'must']) $(k).addEventListener('change', e => { S()[k] = e.target.checked; store.save('state'); if (k === 'must') ask(); else renderMarks(); });

// Typing a score corrects it. On someone's own turn that starts their visit afresh.
function correct(box, i) {
  const g = G(), n = Number(box.value.trim()), was = g.seats[i].left, low = g.doubleOut ? 2 : 1;
  $('note').textContent = '';
  if (box.value.trim() === '' || n === was) { box.value = was; return; }
  if (!Number.isInteger(n) || n < low || n > MAX_SCORE) { $('note').textContent = `Type a whole number from ${low} to ${MAX_SCORE}.`; box.value = was; return; }
  remember();
  g.seats[i].left = n;
  if (i === g.cur) { g.visitStart = n; g.darts = []; g.hand = 3; }
  if (g.seats.length === 1 && !g.log.length) g.from = n;
  changed('state');
}
const keys = (box, i) => e => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = G().seats[i(e)].left; e.target.blur(); } };
$('left').addEventListener('focus', () => $('left').select());
$('left').addEventListener('keydown', keys($('left'), () => G().cur));
$('left').addEventListener('blur', () => { if (!over()) correct($('left'), G().cur); });
$('seats').addEventListener('focusin', e => e.target.select?.());
$('seats').addEventListener('keydown', keys(null, e => +e.target.dataset.i));
$('seats').addEventListener('focusout', e => { if (e.target.dataset.i && !over() && +e.target.dataset.i < G().seats.length) correct(e.target, +e.target.dataset.i); });

pick('who', v => {
  if (v === '+') { $('add').hidden = !$('add').hidden; renderPlayers(); if (!$('add').hidden) $('add-name').focus(); return; }
  select(v);
});
function select(id) { S().sel = id; armed = ''; store.save('state'); renderAll(); askAverage(); }
$('add').addEventListener('submit', e => { e.preventDefault(); const id = addPlayer($('add-name'), $('note')); if (id) { $('add').hidden = true; select(id); } });
$('everyone').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { select(b.dataset.v); scrollTo(0, 0); } });
pick('source', v => { chosen().source = v; playerChanged(chosen()); });
pick('presets', v => { chosen().half = +v; playerChanged(chosen()); });
$('cal-target').innerHTML = [62, 60, 59, 58, 57, 40, 36, 32].map(o => `<option value="${o}">${D.name(o)}${o === 62 ? ' (best for measuring)' : ''}</option>`).join('');
$('cal-target').value = S().target;
$('cal-target').addEventListener('change', e => { S().target = +e.target.value; store.save('state'); renderPlayers(); renderMarks(); });
$('cal-undo').addEventListener('click', () => { const p = chosen(); p.throws.pop(); playerChanged(p); });
$('cal-clear').addEventListener('click', () => arm('clear', () => { const p = chosen(); p.throws = []; p.source = 'estimate'; playerChanged(p); }));
$('remove').addEventListener('click', () => arm('remove', () => {
  const id = 'p-' + chosen().id;
  store.docs[id] = { at: store.docs[id].at, removed: true };
  store.save(id); select(players()[0].id);
}));
$('name').addEventListener('change', () => {
  const p = chosen(), name = $('name').value.trim().replace(/\s+/g, ' ');
  $('note').textContent = '';
  if (!name || players().some(q => q !== p && q.name.toLowerCase() === name.toLowerCase())) { $('note').textContent = name ? 'There is already a player called ' + name + '.' : 'A player needs a name.'; $('name').value = p.name; return; }
  p.name = name; playerChanged(p);
});
let slide = 0;
$('spread').addEventListener('input', e => { chosen().half = +e.target.value; renderPlayers(); renderMarks(); clearTimeout(slide); slide = setTimeout(() => playerChanged(chosen()), 250); });

// On wide screens the game and the group's scores sit under the board; on a phone they come last.
const wide = matchMedia('(min-width:680px)');
const place = () => { for (const [id, home] of [['game', 'play-low'], ['group', 'players-low']]) $(wide.matches ? 'boardbox' : home).append($(id)); };
wide.addEventListener('change', place);
place(); renderAll(); ask();
}
