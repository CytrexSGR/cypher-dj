// The one feed of the live pictures: a single poll of GET /scope/live for every VISIBLE picture together. No picture visible or the tab hidden:
// no poll, and what was read is dropped (a picture never shows old data). A consumer is {el, channel() -> ring channel name | null, draw(snapshot)};
// snapshot = {state, buf, cap, stride, head, step}: point i (head - cap <= i < head) starts at buf[(i % cap) * stride]: peak, then the six bands,
// each byte 255 * sqrt(amplitude). state: 'live' | 'still' (the ring does not move) | 'off' (no ring, no answer) | 'missing' (no ring channel).
export const WINDOW_MS = 4000;
const POLL_MS = 40;            // 25 per second, so a picture is drawn at most 25 times per second
const IDLE_MS = 500;           // no ring or no answer: look again, slowly
const STILL_MS = 600;          // the write counter did not move for this long: the picture goes quiet
const EMPTY = new Uint8Array(0);

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const quiet = (state) => ({ state, buf: EMPTY, cap: 0, stride: 1, head: 0, step: 1 });

export function createScopeFeed({ fetchJson, observe, hidden, onVisibility, setTimer, clearTimer, now }) {
  const views = new Set();
  const data = new Map();   // channel -> {buf, cap, stride, head, step}
  let timer = null, busy = false, since = null, moved = 0, run = 0;

  const shown = () => (hidden() ? [] : [...views].filter((v) => v.visible && v.channel() !== null));
  const forget = () => { data.clear(); since = null; };
  function stop() {
    if (timer !== null) { clearTimer(timer); timer = null; }
    run++;
    forget();
  }
  function plan(ms) {
    if (timer === null && !busy) timer = setTimer(tick, ms);
  }
  function check() {
    if (shown().length === 0) stop(); else plan(0);
  }

  function put(channel, j, b64) {
    const stride = j.stride, cap = Math.round(WINDOW_MS / j.step_ms), add = bytes(b64);
    const n = Math.floor(add.length / stride), head = j.w / j.step_ms, start = head - n;
    let d = data.get(channel);
    if (!d || d.stride !== stride || d.cap !== cap || head < d.head) d = { buf: new Uint8Array(cap * stride), cap, stride, head: start, step: j.step_ms };
    for (let i = Math.max(d.head, start - cap); i < start; i++) d.buf.fill(0, (i % cap) * stride, (i % cap + 1) * stride);   // a gap is silence
    for (let i = 0; i < n; i++) d.buf.set(add.subarray(i * stride, (i + 1) * stride), ((start + i) % cap) * stride);
    d.head = head;
    data.set(channel, d);
  }

  async function tick() {
    timer = null;
    const list = shown();
    if (list.length === 0) return stop();
    const channels = [...new Set(list.map((v) => v.channel()))].sort();
    const mine = run;
    let j = null;
    busy = true;
    try {
      j = await fetchJson(`/scope/live?channels=${channels.map(encodeURIComponent).join(',')}${since === null ? '' : `&since=${since}`}`);
    } catch { j = null; }
    busy = false;
    if (mine !== run) return check();   // stopped or restarted meanwhile: this answer is old
    let state = 'live', missing = {};
    if (!j || j.empty !== false) { state = 'off'; forget(); }
    else {
      if (j.restart) data.clear();
      if (since === null || j.w !== since) moved = now();
      since = j.w;
      missing = j.missing ?? {};
      if (now() - moved >= STILL_MS) { state = 'still'; data.clear(); }
      else for (const [c, b64] of Object.entries(j.channels)) put(c, j, b64);
    }
    for (const v of shown()) {
      const c = v.channel(), d = data.get(c);
      v.draw(missing[c] ? quiet('missing') : state === 'live' && d ? { state, ...d } : quiet(state));
    }
    if (shown().length === 0) return stop();
    plan(state === 'off' ? IDLE_MS : POLL_MS);
  }

  onVisibility(check);
  return {
    add(view) {
      const v = { ...view, visible: false, was: false };
      views.add(v);
      const unobserve = observe(v.el, (on) => {
        v.visible = on;
        v.was ||= v.el.isConnected === true;
        if (v.was && v.el.isConnected === false) remove();   // the picture left the page: forget it
        else check();
      });
      function remove() {
        if (!views.delete(v)) return;
        unobserve?.();
        check();
      }
      return remove;
    },
  };
}

let page = null;
/** The feed of this page; null where there is no browser that can tell what is visible. */
export function pageFeed() {
  if (page !== null || typeof globalThis.IntersectionObserver !== 'function') return page;
  const watched = new Map();
  const io = new IntersectionObserver((entries) => { for (const e of entries) watched.get(e.target)?.(e.isIntersecting); });
  page = createScopeFeed({
    fetchJson: async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); },
    observe: (el, cb) => { watched.set(el, cb); io.observe(el); return () => { watched.delete(el); io.unobserve?.(el); }; },
    hidden: () => document.hidden,
    onVisibility: (cb) => document.addEventListener('visibilitychange', cb),
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (h) => clearTimeout(h), now: () => performance.now(),
  });
  return page;
}
