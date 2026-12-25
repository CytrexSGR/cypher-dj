// The one feed of the sample pictures (GET /scope/samples, INTERFACES 6.6). The core has two tap slots; this feed gives them to the visible
// pictures and runs one request chain per point, at most one request every POLL_MS. A picture opened on purpose (`front`) comes before the ones
// that merely sit on the page, the newest first; a touch (promote) moves any picture to the front. Pictures of the same point share it. A picture
// without a slot is told who holds them. Nothing visible, or the tab hidden: no request, and the lease is given back.
//
// A consumer: {el, tap() -> point id | null, front?, draw(snapshot), envelope?(chunk)}. snapshot.state: 'live' (with silent, peak_db, rms_db,
// scope, stereo, spectrum), 'connecting', 'waiting' and 'busy' (with taps: the points that hold the slots), 'gone', 'still', 'unavailable', 'none'
// (no point). envelope gets the level over time of the point as it arrives: {tap, w, hop, n, data, slot?, ring?} (project/tap_envelope.ts).
import { containerName } from '../kanaele.js';

export const POLL_MS = 40;       // 25 a second: a picture is drawn at most 25 times a second
const CONNECT_MS = 80;           // the core has not filled a window yet
const QUIET_MS = 250;            // the point is gone or the core stands: look again, slowly
const AWAY_MS = 600;             // no ring, no answer, slots lent elsewhere
export const TAP_SLOTS = 2;

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** The scope window of an answer with the samples as floats in full scale units: {hz, note, cents, periods, span_ms, l, r}, or null. */
export function decodeScope(s) {
  if (!s) return null;
  const channel = (b64) => {
    const raw = bytes(b64), ints = new Int16Array(raw.buffer, 0, raw.length >> 1);
    return Float32Array.from(ints, (v) => (v / 32767) * s.scale);
  };
  return { hz: s.hz, note: s.note, cents: s.cents, periods: s.periods, span_ms: s.span_ms, l: channel(s.l), r: channel(s.r) };
}

/** Vectorscope pairs of an answer: Int8Array of (side, mid) pairs, empty when silent. */
const decodeVector = (b64) => new Int8Array(bytes(b64 ?? '').buffer);

const INSERT_NAME = { komp: 'COMP', eq: 'EQ', saett: 'SATURATOR', lim: 'LIMITER', host: 'PLUGIN', utility: 'UTILITY', bk: 'MODULAR', gate: 'GATE', mb: 'MULTIBAND',
  trans: 'TRANSIENT', bild: 'IMAGER' };
/** A point in words, for the picture and for the pictures that wait. */
export function tapText(id) {
  if (id === 'master') return 'MASTER';
  if (id === 'cue') return 'CUE';
  const [head, at] = String(id).split(':');
  const parts = head.split('/');
  if (parts[0] === 'ins') return `${at === 'in' ? 'BEFORE' : 'AFTER'} ${INSERT_NAME[parts[1]] ?? parts[1].toUpperCase()}`;
  if (head === 'pm') return at === 'pre' ? 'PRODUCTION MASTER IN' : 'PRODUCTION MASTER';
  const word = { spur: 'TRACK', grp: 'GROUP', ret: 'RETURN', strom: 'STREAM' }[parts[0]];
  if (word) return `${word} ${parts[1]}${at === 'pre' ? ' IN' : ''}`;
  const place = containerName(head);
  return place !== null ? `PLACE ${place}` : String(id);
}

export function createTapFeed({ fetchJson, release, observe, hidden, onVisibility, onLeave, setTimer, clearTimer, now, holder }) {
  const views = new Set();
  const slots = Array.from({ length: TAP_SLOTS }, (_, i) => ({ holder: `${holder}-${i}`, tap: null, since: null, env: null, timer: null, busy: false,
    run: 0, held: false, snap: null }));
  let order = 0;

  const shown = () => (hidden() ? [] : [...views].filter((v) => v.visible));
  // the front pictures newest first, then the others in the order they came; a promoted picture is a front picture from then on
  const ranked = (list) => [...list].sort((a, b) => (a.front === b.front ? (a.front ? b.seq - a.seq : a.seq - b.seq) : (a.front ? -1 : 1)));

  const tell = (v, snap) => {
    const key = `${snap.state}|${snap.tap ?? ''}|${(snap.taps ?? []).join()}`;
    if (snap.state !== 'live' && key === v.key) return;   // a quiet picture is drawn once
    v.key = key;
    v.draw(snap);
  };

  function stopSlot(s) {
    if (s.timer !== null) { clearTimer(s.timer); s.timer = null; }
    s.run++;
    s.busy = false;
    s.since = null;
    s.env = null;
    s.snap = null;
  }
  // give the point back: only when no other point takes this slot (turning a holder to another point frees the old one in the server)
  function freeSlot(s) {
    stopSlot(s);
    s.tap = null;
    if (s.held) { s.held = false; release(`/scope/samples?release=1&holder=${s.holder}`); }
  }

  // the points the slots go to, the one that ranks highest first
  function wantedTaps(list) {
    const wanted = [];
    for (const v of list) {
      const t = v.tap();
      if (t !== null && t !== undefined && !wanted.includes(t) && wanted.length < TAP_SLOTS) wanted.push(t);
    }
    return wanted;
  }

  // The server has no tap for the point of this slot while a point of this page that ranks below it holds one: that one gives its tap back and
  // asks again later, after this one.
  function makeRoom(s) {
    const order = wantedTaps(ranked(shown()));
    const low = slots.find((o) => o !== s && o.snap !== null && o.snap.state !== 'busy' && order.indexOf(o.tap) > order.indexOf(s.tap));
    if (!low) return false;
    stopSlot(low);
    low.held = false;
    release(`/scope/samples?release=1&holder=${low.holder}`);
    low.snap = { state: 'busy', tap: low.tap, taps: [s.tap] };
    for (const v of shown()) if (v.tap() === low.tap) tell(v, low.snap);   // never the old data
    plan(low, AWAY_MS);
    return true;
  }

  function arrange() {
    const list = ranked(shown());
    const wanted = wantedTaps(list);
    const free = slots.filter((s) => !wanted.includes(s.tap));
    const fresh = wanted.filter((t) => !slots.some((s) => s.tap === t));
    for (const s of free) {
      const t = fresh.shift();
      if (t === undefined) { freeSlot(s); continue; }
      stopSlot(s);
      s.tap = t;
    }
    for (const v of list) {
      const t = v.tap();
      if (t === null || t === undefined) { tell(v, { state: 'none' }); continue; }
      const s = slots.find((x) => x.tap === t);
      if (!s) tell(v, { state: 'waiting', tap: t, taps: slots.filter((x) => x.tap !== null).map((x) => x.tap) });
      else if (v.point !== t) tell(v, s.snap ?? { state: 'connecting', tap: t });
      v.point = s ? t : null;
    }
    // asked in the order of their rank: the server lends a tap to whoever asks first
    for (const t of wanted) { const s = slots.find((x) => x.tap === t); if (s) plan(s, 0); }
  }

  function plan(s, ms) {
    if (s.timer === null && !s.busy && s.tap !== null) s.timer = setTimer(() => tick(s), ms);
  }

  async function tick(s) {
    s.timer = null;
    const tap = s.tap, mine = s.run, started = now();
    s.busy = true;
    s.held = true;
    let status = 0, j = null;
    const timeline = shown().some((v) => v.envelope && v.tap() === tap);
    const query = `${s.since === null ? '' : `&since=${s.since}`}${timeline ? `&env=${s.env ?? 0}` : ''}`;
    try {
      ({ status, j } = await fetchJson(`/scope/samples?tap=${encodeURIComponent(tap)}&holder=${s.holder}${query}`));
    } catch { j = null; }
    if (mine !== s.run) return;   // turned to another point or stopped meanwhile: this answer is old
    s.busy = false;
    if (status === 200 && j?.state === 'live' && j.env) {   // also with an unchanged window
      s.env = j.env.w;
      for (const v of shown()) if (v.envelope && v.tap() === tap) v.envelope({ tap, ...j.env, slot: j.slot, ring: j.ring });
    }
    let snap = null, wait = POLL_MS;
    if (status === 409) { snap = { state: 'busy', tap, taps: (j?.taps ?? []).map((t) => t.tap) }; wait = makeRoom(s) ? POLL_MS : AWAY_MS; s.since = null; }
    else if (status !== 200 || !j) { snap = { state: 'unavailable', tap }; wait = AWAY_MS; s.since = null; }
    else if (j.state === 'live') {
      if (!j.unchanged) {
        s.since = j.w;
        snap = { state: 'live', tap, silent: j.silent === true, peak_db: j.peak_db, rms_db: j.rms_db, scope: decodeScope(j.scope),
          stereo: j.stereo ? { ...j.stereo, vector: decodeVector(j.stereo.vector) } : null, spectrum: j.spectrum ?? null };
      }
    } else {
      s.since = null;
      snap = { state: j.state === 'starting' ? 'connecting' : j.state, tap };
      wait = j.state === 'starting' ? CONNECT_MS : j.state === 'unavailable' ? AWAY_MS : QUIET_MS;
    }
    if (snap !== null) {
      s.snap = snap;
      for (const v of shown()) if (v.tap() === tap) { v.point = tap; tell(v, snap); }
    }
    plan(s, Math.max(0, wait - (now() - started)));
  }

  function check() {
    if (hidden()) { for (const s of slots) freeSlot(s); for (const v of views) { v.point = null; v.key = ''; } return; }
    arrange();
  }

  onVisibility(check);
  onLeave?.(() => { for (const s of slots) freeSlot(s); });
  return {
    add(view) {
      const v = { ...view, front: view.front === true, seq: ++order, visible: false, was: false, key: '', point: null };
      views.add(v);
      const unobserve = observe(v.el, (on) => {
        v.visible = on;
        if (!on) { v.key = ''; v.point = null; }
        v.was ||= v.el.isConnected === true;
        if (v.was && v.el.isConnected === false) remove();   // the picture left the page: forget it
        else check();
      });
      function remove() {
        if (!views.delete(v)) return;
        unobserve?.();
        check();
      }
      return {
        remove,
        /** The picture was touched: it gets a slot before the others. */
        promote() { v.front = true; v.seq = ++order; if (views.has(v)) check(); },
        /** tap() answers something else now. */
        changed() { v.key = ''; v.point = null; if (views.has(v)) check(); },
      };
    },
  };
}

/** observe(el, cb) -> stop, over one IntersectionObserver, for any number of callbacks on one element (the two spectra of an EQ face share it). */
export function sharedObserver(Observer) {
  const watched = new Map();   // element -> {calls, on (null until the first report)}
  const io = new Observer((entries) => {
    for (const e of entries) {
      const w = watched.get(e.target);
      if (!w) continue;
      w.on = e.isIntersecting;
      for (const cb of [...w.calls]) cb(w.on);
    }
  });
  return (el, cb) => {
    let w = watched.get(el);
    if (!w) { watched.set(el, w = { calls: new Set(), on: null }); w.calls.add(cb); io.observe(el); }
    else {
      w.calls.add(cb);
      if (w.on !== null) queueMicrotask(() => { if (w.calls.has(cb)) cb(w.on); });   // the browser reports only changes
    }
    return () => {
      w.calls.delete(cb);
      if (w.calls.size === 0 && watched.get(el) === w) { watched.delete(el); io.unobserve?.(el); }
    };
  };
}

let page = null;
/** The feed of this page; null where there is no browser that can tell what is visible. */
export function pageTapFeed() {
  if (page !== null || typeof globalThis.IntersectionObserver !== 'function') return page;
  const id = Math.random().toString(36).slice(2, 10);
  page = createTapFeed({
    fetchJson: async (url) => { const r = await fetch(url); return { status: r.status, j: await r.json() }; },
    release: (url) => { fetch(url, { keepalive: true }).catch(() => {}); },
    observe: sharedObserver(globalThis.IntersectionObserver),
    hidden: () => document.hidden,
    onVisibility: (cb) => document.addEventListener('visibilitychange', cb),
    onLeave: (cb) => window.addEventListener('pagehide', cb),
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h), now: () => performance.now(), holder: `page-${id}`,
  });
  return page;
}
