// Everything the app remembers, as small documents so that two devices rarely collide:
//   state     the game in progress and the settings
//   p-<id>    a player: name, tracked darts, spread
//   r-<id>    the result of one game
// Kept in this browser and, when signed in, in the viewer's private part of the database.
// Each document carries `at`; the newer copy wins. Removed ones stay as { removed: true }.
const createStore = (() => {
  const KEY = 'sipky2', OLD_KEY = 'sipky';
  const clone = o => JSON.parse(JSON.stringify(o));

  function newPlayer(id, name, at = 0) {
    return { at, id, name, throws: [], source: 'estimate', half: 24, mode: 'marker' };
  }
  function newGame(ids, from, doubleOut) {
    return {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), from, doubleOut,
      seats: ids.map(p => ({ p, left: from })), cur: 0, visitStart: from, darts: [], hand: 3, log: [], aims: {}
    };
  }
  function fresh() {
    return {
      state: { v: 2, at: 0, game: newGame(['me'], 501, false), heat: false, must: false, target: 62, sel: 'me' },
      'p-me': newPlayer('me', 'Me')
    };
  }

  // The first version kept one player, one game and an optional opponent in a single document.
  function migrate(o) {
    if (!o || !o.game || !Number.isInteger(o.game.left) || !Array.isArray(o.throws)) return null;
    const at = o.at || 1, g = o.game, me = newPlayer('me', 'Me', at), out = { 'p-me': me };
    me.throws = o.throws.map((t, i) => ({ k: 'v1-' + i, dx: t.dx, dy: t.dy }));
    me.source = o.source === 'measured' ? 'measured' : 'estimate';
    me.half = o.half || 24;
    const game = newGame(['me'], g.from, !!o.doubleOut);
    game.id = 'v1';
    game.seats[0].left = g.left;
    if (o.versus) {
      const p = out['p-opponent'] = newPlayer('opponent', 'Opponent', at);
      p.half = { Pro: 8, League: 14, 'Pub regular': 24, Beginner: 45 }[o.rival] || me.half;
      game.seats.push({ p: 'opponent', left: g.them ?? g.from });
      game.cur = g.turn === 'them' && g.left ? 1 : 0;
    }
    const darts = d => (d || []).map(o2 => ({ o: o2 }));
    game.darts = darts(g.darts); game.hand = g.hand;
    game.visitStart = game.cur ? game.seats[1].left : g.visitStart;
    game.log = (g.log || []).filter(v => !v.them || o.versus).map(v => v.them ? { s: 1, d: [], f: v.f, t: v.t, total: 1 } : { s: 0, d: darts(v.d), f: v.f, t: v.t, b: !!v.b });
    game.aims = { me: { m: o.learn ? 'marker' : 'none' } };
    out.state = { ...fresh().state, at, game, heat: !!o.heat, must: !!o.must, target: o.target || 62 };
    return out;
  }

  const valid = (id, o) => !!o && typeof o === 'object' && Number.isFinite(o.at) && (o.removed ||
    (id === 'state' ? o.v === 2 && Array.isArray(o.game?.seats) && o.game.seats.length > 0 && Array.isArray(o.game.log) && Array.isArray(o.game.darts)
      : id.startsWith('p-') ? Array.isArray(o.throws) && typeof o.name === 'string'
      : id.startsWith('r-') ? Array.isArray(o.seats) : false));

  return function createStore({ onRemote, onStatus }) {
    let docs = null, isNew = false, old = null, cloud = null, timer = 0, busy = false, status = 'local';
    const dirty = new Set();
    try {
      const o = JSON.parse(localStorage.getItem(KEY));
      if (o && valid('state', o.state)) docs = o;
      else docs = migrate(JSON.parse(localStorage.getItem(OLD_KEY)));
    } catch { /* no storage */ }
    if (!docs) { docs = fresh(); isNew = true; }

    const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(docs)); } catch { /* the cloud copy may still work */ } };
    const setStatus = s => { status = s; onStatus(s); };
    function schedule() { clearTimeout(timer); if (cloud && dirty.size) timer = setTimeout(flush, 700); }
    async function flush() {
      if (busy) return;
      busy = true;
      // The old document is kept as it was, in case the conversion ever needs checking.
      if (old) { try { await cloud.doc('backup-v1').set(old); old = null; } catch { busy = false; setStatus('failed'); return; } }
      // The state goes last: until then an old combined document is still there to convert again.
      for (const id of [...dirty].sort((a, b) => (a === 'state') - (b === 'state'))) {
        dirty.delete(id);
        try { await cloud.doc(id).set(clone(docs[id])); if (status !== 'cloud') setStatus('cloud'); }
        catch { dirty.add(id); setStatus('failed'); break; }
      }
      busy = false;
      if (status === 'cloud') schedule();
    }
    function save(...ids) {
      for (const id of ids) { docs[id].at = Math.max(Date.now(), docs[id].at + 1); dirty.add(id); }
      keep(); schedule();
    }

    function receive(snap) {
      // Writing waits for the first real answer, so a slow load never overwrites saved data.
      if (snap.metadata?.fromCache) return;
      const first = !cloud, seen = {}, changed = [], stored = new Set(snap.docs.map(d => d.id));
      for (const d of snap.docs) {
        const o = d.data();
        if (d.id === 'state' && o && o.v !== 2) {
          const m = migrate(o);
          for (const [id, q] of Object.entries(m || {})) if (!seen[id] || seen[id].at < q.at) { seen[id] = q; if (id === 'state' || !stored.has(id)) dirty.add(id); }
          if (m && !stored.has('backup-v1')) old = clone(o);
        } else if (valid(d.id, o) && !(seen[d.id]?.at > o.at)) seen[d.id] = o;
      }
      for (const [id, o] of Object.entries(seen)) {
        const mine = docs[id];
        if (mine && o.at <= mine.at && !(first && isNew)) continue;
        const copy = clone(o);
        // Darts marked on a new device before its first load are added to the saved ones.
        if (first && isNew && mine?.throws?.length && copy.throws) { copy.throws.push(...mine.throws); copy.at = Date.now(); dirty.add(id); }
        docs[id] = copy; changed.push(id);
      }
      if (first) for (const id of Object.keys(docs)) if (docs[id].at > (seen[id]?.at || 0)) dirty.add(id);
      cloud = collection; isNew = false;
      setStatus('cloud');
      if (changed.length) { keep(); onRemote(changed); }
      schedule();
    }
    let collection = null;
    (async () => {
      try {
        const [db, user] = await Promise.all([window.claude?.use('db'), window.claude?.use('user')]);
        const id = await user?.id();
        if (!db || !id) return;
        collection = db.collection('data/users/' + id);
        collection.onSnapshot(receive, () => { cloud = null; setStatus('failed'); });
      } catch { /* stays in this browser */ }
    })();
    keep();
    return { get docs() { return docs; }, get status() { return status; }, save, newPlayer, newGame };
  };
})();
