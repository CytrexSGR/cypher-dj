// Scene `mix`: full-width spectrum (one canvas, 29 bands), large channel level bands with readable names, master meter.
// Reads zustand.spektrum (29 dB values), zustand.pegel, zustand.stroeme. Own styles are prefixed .sz-mix; colours only from the contract variables.
import { mixWill } from './mix_ausloeser.js';
import { stromVonKanal } from '../../kanaele.js';

const BAENDER = 29, ERSTES_I = -16, MIN_DB = -90, MAX_DB = 6;
const MARKEN = [2, 5, 8, 11, 14, 17, 20, 23, 26, 28];   // one octave apart, copied from spectrum.js
const bandHz = (i) => 1000 * 2 ** ((i + ERSTES_I) / 3);
const bandText = (i) => { const f = bandHz(i); return f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`; };
const FRAME_MS = 1000 / 30;

const CSS = `
.sz-mix{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--bg);color:var(--text);font-family:system-ui,sans-serif}
.sz-mix .sz-kopf{padding:24px 48px 0;font-size:28px;letter-spacing:.12em;color:var(--dim);text-transform:uppercase}
.sz-mix canvas{display:block;width:1920px;height:520px;flex:none}
.sz-mix .sz-kanaele{display:flex;gap:24px;padding:0 48px 24px;flex:1;min-height:0;align-items:stretch}
.sz-mix .sz-kanal{flex:1;min-width:0;background:var(--panel);border:2px solid var(--line);border-radius:14px;padding:14px 18px;display:flex;flex-direction:column;justify-content:flex-end;gap:10px;position:relative;overflow:hidden}
.sz-mix .sz-kanal.master{flex:0 0 300px;border-color:var(--a)}
.sz-mix .sz-pegel{position:absolute;left:0;bottom:0;width:100%;height:0;background:var(--a);opacity:.28}
.sz-mix .sz-kanal.master .sz-pegel{background:var(--b)}
.sz-mix .sz-name{position:relative;font-size:30px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sz-mix .sz-wert{position:relative;font-size:24px;color:var(--dim);font-family:ui-monospace,"JetBrains Mono","DejaVu Sans Mono",monospace}
`;

const ZEIT = (ms) => Math.min(1, ms / 250);
const dbAnteil = (db, min = -60) => (Number.isFinite(db) ? Math.max(0, Math.min(1, (db - min) / -min)) : 0);

function kanalName(kanal, stroeme) {
  for (const s of Object.values(stroeme ?? {})) {
    if (s?.kanal === kanal) return [s.name, s.rolle].filter(Boolean).join(' · ') || kanal;
  }
  const m = /^erz\/(\d+)$/.exec(kanal);
  if (m) return `Stream ${m[1]}`;
  return String(kanal).replace('/', ' ').replace(/^./, (c) => c.toUpperCase());
}

let st = null;

export default {
  id: 'mix',
  will: mixWill,
  mount(el, zustand) {
    const stil = document.createElement('style'); stil.textContent = CSS;
    const wurzel = document.createElement('div'); wurzel.className = 'sz-mix';
    const kopf = document.createElement('div'); kopf.className = 'sz-kopf'; kopf.textContent = 'Mix';
    const leinwand = document.createElement('canvas'); leinwand.width = 1920; leinwand.height = 520;
    const kanaele = document.createElement('div'); kanaele.className = 'sz-kanaele';
    wurzel.append(stil, kopf, leinwand, kanaele);
    el.appendChild(wurzel);
    const cs = getComputedStyle(el);
    const farbe = (n) => cs.getPropertyValue(n).trim() || '#888';
    st = { el, wurzel, leinwand, ctx: leinwand.getContext('2d'), kanaele, zeilen: new Map(), glatt: new Float32Array(BAENDER).fill(MIN_DB),
      acc: 0, f: { a: farbe('--a'), b: farbe('--b'), dim: farbe('--dim'), line: farbe('--line'), text: farbe('--text'), warn: farbe('--warn') } };
    this.update(zustand, FRAME_MS);
  },
  update(zustand, dtMs) {
    if (!st) return;
    st.acc += dtMs;
    if (st.acc < FRAME_MS - 1) return;
    const dt = st.acc; st.acc = 0;
    zeichneSpektrum(zustand?.spektrum, dt);
    zeichneKanaele(zustand);
  },
  unmount() {
    if (st) st.wurzel.remove();
    st = null;
  },
};

function zeichneSpektrum(sp, dt) {
  const { ctx, leinwand, glatt, f } = st;
  const B = leinwand.width, H = leinwand.height, LAB = 40, P = H - LAB, slot = B / BAENDER;
  const k = 1 - Math.exp(-dt / 60);   // eased follow, no jitter
  for (let i = 0; i < BAENDER; i++) {
    const ziel = sp && Number.isFinite(sp[i]) ? Math.max(MIN_DB, Math.min(MAX_DB, sp[i])) : MIN_DB;
    glatt[i] += (ziel - glatt[i]) * k;
  }
  ctx.clearRect(0, 0, B, H);
  ctx.strokeStyle = f.line; ctx.lineWidth = 1;
  for (const db of [-60, -40, -20, 0]) {
    const y = P - ((db - MIN_DB) / (MAX_DB - MIN_DB)) * P;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(B, y); ctx.stroke();
  }
  const grad = ctx.createLinearGradient(0, 0, 0, P);
  grad.addColorStop(0, f.b); grad.addColorStop(0.45, f.a); grad.addColorStop(1, f.a);
  ctx.fillStyle = grad;
  for (let i = 0; i < BAENDER; i++) {
    const h = ((glatt[i] - MIN_DB) / (MAX_DB - MIN_DB)) * P;
    if (h > 0.5) ctx.fillRect(i * slot + 4, P - h, slot - 8, h);
  }
  ctx.fillStyle = f.dim; ctx.font = '24px system-ui, sans-serif'; ctx.textBaseline = 'top';
  for (const i of MARKEN) {
    const t = bandText(i), w = ctx.measureText(t).width;
    ctx.fillText(t, Math.max(0, Math.min(i * slot, B - w - 2)), P + 8);
  }
}

function zeichneKanaele(zustand) {
  const pegel = zustand?.pegel ?? {};
  const aktiv = Object.keys(pegel).filter((k) => k !== 'master' && stromVonKanal(k) !== null).sort();
  const schluessel = [...aktiv, 'master'];
  for (const [k, z] of st.zeilen) if (!schluessel.includes(k)) { z.wurzel.remove(); st.zeilen.delete(k); }
  for (const k of schluessel) {
    let z = st.zeilen.get(k);
    if (!z) {
      const wurzel = document.createElement('div'); wurzel.className = 'sz-kanal' + (k === 'master' ? ' master' : '');
      const balken = document.createElement('div'); balken.className = 'sz-pegel';
      const name = document.createElement('div'); name.className = 'sz-name';
      const wert = document.createElement('div'); wert.className = 'sz-wert';
      wurzel.append(balken, name, wert);
      st.kanaele.appendChild(wurzel);
      z = { wurzel, balken, name, wert, h: 0 };
      st.zeilen.set(k, z);
    }
    const p = pegel[k] ?? (k === 'master' ? summe(pegel, aktiv) : null);
    const db = p ? Math.max(Number.isFinite(p.l) ? p.l : -90, Number.isFinite(p.r) ? p.r : -90) : -90;
    z.h += (dbAnteil(db) - z.h) * 0.35;
    z.balken.style.height = `${(z.h * 100).toFixed(1)}%`;
    z.name.textContent = k === 'master' ? 'Master' : kanalName(k, zustand?.stroeme);
    z.wert.textContent = db <= -80 ? '-inf dB' : `${db.toFixed(1)} dB`;
  }
  // keep master last
  const m = st.zeilen.get('master'); if (m && m.wurzel !== st.kanaele.lastChild) st.kanaele.appendChild(m.wurzel);
}

function summe(pegel, aktiv) {
  let l = -90, r = -90;
  for (const k of aktiv) { const p = pegel[k]; if (p) { l = Math.max(l, p.l ?? -90); r = Math.max(r, p.r ?? -90); } }
  return { l, r };
}
