// Scene "code": the Strudel code of one stream, large, coloured, typed in live.
// Reads from the store: zustand.stroeme[strom] {text,name,rolle}, zustand.uhr {beat,taktart},
// zustand.letzte[0] (newest regie event, to notice a new pattern write while mounted).
import {
  diffPlan, stateAt, durationMs, cursorLine, lineCount, scrollFor, changedLines, KIND_VAR,
} from './code_diff.js';

const CODE_PX = 34;           // >= 30 px for a phone-sized view
const LINE_H = 50;
const HEAD_PX = 26;           // >= 22 px
const STAGE_H = 880;
const HEAD_H = 84;
const BAR_H = 10;
const PAD = 40;
const ROWS = Math.floor((STAGE_H - HEAD_H - BAR_H - 2 * PAD) / LINE_H);

const CSS = `
.sz-code{position:absolute;inset:0;background:var(--bg);color:var(--text);overflow:hidden;font-family:system-ui,sans-serif}
.sz-code-head{height:${HEAD_H}px;display:flex;align-items:center;gap:20px;padding:0 ${PAD}px;font-size:${HEAD_PX}px;letter-spacing:.06em;
  text-transform:uppercase;background:var(--panel);border-bottom:2px solid var(--line);white-space:nowrap;overflow:hidden}
.sz-code-head b{color:var(--a);font-weight:700}
.sz-code-head i{font-style:normal;color:var(--dim)}
.sz-code-beats{display:flex;gap:6px;height:${BAR_H}px;padding:0 ${PAD}px;margin-top:0;background:var(--panel)}
.sz-code-beats span{flex:1;background:var(--line);opacity:.5;transform-origin:50% 100%;will-change:transform,opacity}
.sz-code-view{position:absolute;left:0;right:0;top:${HEAD_H + BAR_H}px;bottom:0;overflow:hidden;padding:${PAD}px ${PAD}px 0}
.sz-code-pre{margin:0;font:${CODE_PX}px/${LINE_H}px ui-monospace,"JetBrains Mono","DejaVu Sans Mono",monospace;white-space:pre;
  will-change:transform;transform:translate3d(0,0,0)}
.sz-code-pre span.u{visibility:hidden}
.sz-code-pre span.d{will-change:opacity}
.sz-code-cur{display:inline-block;width:.6em;height:${CODE_PX}px;margin-left:1px;vertical-align:text-bottom;background:var(--a);
  animation:sz-code-blink 1s steps(1) infinite}
@keyframes sz-code-blink{50%{opacity:0}}
`;

const ease = (x) => 1 - Math.pow(1 - x, 3);

function strom(ereignis) {
  const f = ereignis && (ereignis.f || ereignis);
  return f && f.ziel && typeof f.ziel.strom === 'number' ? f.ziel.strom : null;
}
const feld = (e) => (e && (e.f || e)) || {};

// last text seen per stream (survives unmount), so a re-mount can still diff
const gesehen = new Map();

let S = null;

function build(root, ops) {
  // one span per same-kind run; per op a wrapper. Typed chars are revealed by class.
  const pre = root.pre;
  pre.textContent = '';
  const parts = [];
  for (const p of ops) {
    const wrap = document.createElement('span');
    wrap.className = p.op === 'del' ? 'd' : '';
    const chars = [];
    let i = 0;
    while (i < p.text.length) {
      let j = i;
      while (j < p.text.length && p.kinds[j] === p.kinds[i]) j++;
      const sp = document.createElement('span');
      sp.style.color = `var(${KIND_VAR[p.kinds[i]] || '--text'})`;
      sp.textContent = p.text.slice(i, j);
      if (p.op === 'add') sp.className = 'u';
      wrap.appendChild(sp);
      chars.push({ el: sp, from: i, to: j, on: p.op !== 'add' });
      i = j;
    }
    pre.appendChild(wrap);
    parts.push({ wrap, runs: chars, op: p.op, len: p.text.length, shown: p.op === 'add' ? 0 : p.len, gone: false, alpha: 1 });
  }
  const cur = document.createElement('span');
  cur.className = 'sz-code-cur';
  S.cur = cur;
  S.parts = parts;
}

function startPlan(alt, neu, t0) {
  S.ops = diffPlan(alt, neu);
  S.t = 0;
  S.delGone = !S.ops.some((p) => p.op === 'del');
  build(S.dom, S.ops);
  S.total = lineCount(S.ops, false);
  const ch = changedLines(S.ops);
  // start with the changed region in view
  S.scroll = ch ? scrollFor(Math.max(0, ch.first), ROWS, S.total, 0) : 0;
  S.scrollShown = S.scroll;
  S.curSlot = -1;
  S.finished = false;
  S.lastShown = null;
}

function setHeader(z, n) {
  const st = (z.stroeme && z.stroeme[n]) || {};
  const role = st.rolle || st.role || '';
  const name = st.name || '';
  const h = S.dom.head;
  h.textContent = '';
  const b = document.createElement('b'); b.textContent = `STREAM ${n}`;
  h.appendChild(b);
  if (role) { const i = document.createElement('i'); i.textContent = `· ${role}`; h.appendChild(i); }
  if (name) { const i = document.createElement('i'); i.textContent = `· ${name}`; h.appendChild(i); }
}

function newTarget(z, n, text) {
  const alt = gesehen.has(n) ? gesehen.get(n) : '';
  gesehen.set(n, text);
  S.strom = n;
  setHeader(z, n);
  startPlan(alt, text, 0);
}

export default {
  id: 'code',

  will(ereignis) {
    const e = ereignis || {};
    const f = feld(e);
    if ((e.a === 'regie' || e.art) && f.art === 'muster') return 90;
    if (e.a === 'ansage' && f.ziel && typeof f.ziel.strom === 'number') return 60;
    return 0;
  },

  mount(el, zustand, ereignis) {
    const style = document.createElement('style');
    style.textContent = CSS;
    const root = document.createElement('div');
    root.className = 'sz-code';
    const head = document.createElement('div'); head.className = 'sz-code-head';
    const beats = document.createElement('div'); beats.className = 'sz-code-beats';
    const bs = [];
    for (let i = 0; i < 4; i++) { const s = document.createElement('span'); beats.appendChild(s); bs.push(s); }
    const view = document.createElement('div'); view.className = 'sz-code-view';
    const pre = document.createElement('pre'); pre.className = 'sz-code-pre';
    view.appendChild(pre);
    root.append(head, beats, view);
    el.append(style, root);
    S = { el, style, root, dom: { head, pre, beats: bs }, ops: [], parts: [], strom: null, newest: null, beatSeen: -1, beatT: 0 };
    S.dom.pre = pre;

    const f = feld(ereignis);
    let n = strom(ereignis);
    const st = n != null && zustand.stroeme ? zustand.stroeme[n] : null;
    // text: the event's own text wins (art muster), else the store's current text for that stream
    let text = typeof f.text === 'string' ? f.text : (st && typeof st.text === 'string' ? st.text : '');
    if (n == null) {
      const keys = Object.keys(zustand.stroeme || {});
      n = keys.length ? Number(keys[0]) : 0;
      const s0 = (zustand.stroeme || {})[n];
      if (s0 && typeof s0.text === 'string') text = s0.text;
    }
    // ansage without text: show the stream's code as it is, no typing
    if (typeof f.text !== 'string') gesehen.set(n, text);
    S.newest = (zustand.letzte && zustand.letzte[0]) || null;
    newTarget(zustand, n, text);
  },

  update(zustand, dtMs) {
    if (!S) return;
    // a new pattern write for this or another stream while mounted
    const nw = zustand.letzte && zustand.letzte[0];
    if (nw && nw !== S.newest) {
      S.newest = nw;
      const f = feld(nw);
      if (f.art === 'muster' && typeof f.text === 'string' && strom(nw) != null) {
        const n = strom(nw);
        if (n === S.strom && gesehen.get(n) === f.text) { /* same text, nothing to do */ }
        else newTarget(zustand, n, f.text);
      }
    }

    S.t += dtMs;
    const st = stateAt(S.ops, S.t);
    const parts = S.parts;
    let cursorRun = null;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i], s = st.parts[i];
      if (p.op === 'add') {
        if (s.shown !== p.shown) {
          for (const r of p.runs) {
            const on = r.to <= s.shown || (r.from < s.shown);
            if (on !== r.on) { r.on = on; r.el.className = on ? '' : 'u'; }
          }
          p.shown = s.shown;
          if (st.cursor && st.cursor.op === i) cursorRun = p;
        }
      } else if (p.op === 'del' && !p.gone) {
        if (s.alpha !== p.alpha) { p.alpha = s.alpha; p.wrap.style.opacity = String(s.alpha); }
        if (s.alpha <= 0) { p.gone = true; p.wrap.style.display = 'none'; }
      }
    }
    if (!S.delGone && parts.every((p) => p.op !== 'del' || p.gone)) S.delGone = true;

    // cursor: place after the last typed char of the op being typed (move one DOM node)
    if (st.cursor) {
      const p = parts[st.cursor.op];
      let host = null;
      const at = st.cursor.at;
      for (const r of p.runs) if (r.from < at || at === 0) host = r;
      const key = st.cursor.op + ':' + (host ? host.from : -1) + ':' + at;
      if (key !== S.curKey) {
        S.curKey = key;
        if (host && at > 0) host.el.after(S.cur); else p.wrap.prepend(S.cur);
      }
      if (st.done && !S.finished) S.finished = true;
    }

    // scroll so the cursor line stays in view; transform only
    const cl = cursorLine(S.ops, st.cursor, S.delGone);
    const total = lineCount(S.ops, S.delGone);
    S.scroll = scrollFor(cl, ROWS, total, S.scroll);
    S.scrollShown += (S.scroll - S.scrollShown) * Math.min(1, dtMs / 220);
    const y = -Math.round(S.scrollShown * LINE_H * 4) / 4;
    if (y !== S.lastY) { S.lastY = y; S.dom.pre.style.transform = `translate3d(0,${y}px,0)`; }

    // beat bar: current beat segment pulses
    const u = zustand.uhr || {};
    const per = (u.taktart && u.taktart[0]) || 4;
    const beat = Math.floor(Number(u.beat) || 0);
    if (beat !== S.beatSeen) { S.beatSeen = beat; S.beatT = 0; } else S.beatT += dtMs;
    const pulse = Math.max(0, 1 - S.beatT / 350);
    const cur = ((beat % per) + per) % per;
    const bs = S.dom.beats;
    for (let i = 0; i < bs.length; i++) {
      bs[i].style.display = i < per ? '' : 'none';
      const on = i === cur;
      bs[i].style.background = on ? 'var(--a)' : 'var(--line)';
      bs[i].style.opacity = on ? String(0.55 + 0.45 * pulse) : (i === 0 ? '0.8' : '0.45');
      bs[i].style.transform = on ? `scaleY(${1 + 0.6 * ease(pulse)})` : 'scaleY(1)';
    }
  },

  unmount() {
    if (!S) return;
    S.root.remove();
    S.style.remove();
    S = null;
  },
};
