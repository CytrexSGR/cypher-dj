// Broadcast scene "regler": one big control (knob ring or vertical fader), its value with unit, the ramp as a curve from now to the end bar
// with a moving dot, the source tag (ANDREAS / CYPHER) and up to three smaller recent controls at the side. Read-only: the only network call
// is one GET /graph/plaetze for the knob names. Colours come from the contract CSS variables, local styles are prefixed .sz-regler.
import { reglerInfo, fxInfo, colorName, formatWert, normiere, knopfNamen, sauber } from './controls_names.js';

const B = 1920, H = 880, FPS_MS = 1000 / 30;
const ARTEN = ['regler', 'fx', 'klang', 'graph'];
const MONO = 'ui-monospace, "JetBrains Mono", "DejaVu Sans Mono", monospace';
const TEXT = 'system-ui, sans-serif';
const CSS = `.sz-regler{position:absolute;inset:0;background:var(--bg);color:var(--text);overflow:hidden}
.sz-regler canvas{display:block;width:100%;height:100%}`;

const quelleVon = (f) => (f?.quelle === 'andreas' || f?.halter === 'andreas' ? 'andreas' : 'cypher');
const ev = (e) => (e && e.f && typeof e.f === 'object' ? e.f : e);
const istRegie = (e) => e && (e.a === 'regie' || (e.a === undefined && typeof e.art === 'string'));

let s = null;   // state of the mounted scene (null = unmounted)

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => x * x * (3 - 2 * x);

function ctxVon(z) {
  return { stroeme: z?.stroeme ?? {}, knopfName: s?.knopf ?? null };
}

/** Control card (what is drawn) from a regie event f. Returns null when the event carries nothing drawable. */
function karte(f, z, beatNow) {
  const ziel = f.ziel ?? {};
  const pfad = typeof ziel.pfad === 'string' ? ziel.pfad : (typeof f.pfad === 'string' ? f.pfad : null);
  let info = pfad ? reglerInfo(pfad, ctxVon(z)) : null;
  let schluessel = pfad;
  if (!info && f.art === 'fx') {
    info = f.param && /colou?r/i.test(String(f.param)) ? { kind: 'knob', unit: '%', min: 0, max: 1, faktor: 100, dez: 0, label: 'Amount', name: colorName(z?.regler?.['color/art']?.wert) } : fxInfo(ziel.einheit, null, f.param);
    schluessel = `fx:${ziel.einheit ?? ''}:${f.param ?? ''}`;
  }
  if (!info) {
    const t = sauber(f.label) ?? (f.art === 'klang' ? 'Sound' : f.art === 'graph' ? 'Graph' : 'Control');
    info = { kind: 'knob', unit: '%', min: 0, max: 1, faktor: 100, dez: 0, label: t, name: t };
    schluessel = `${f.art}:${t}`;
  }
  const nach = typeof f.nach === 'number' ? f.nach : (typeof f.wert === 'number' ? f.wert : z?.regler?.[pfad]?.wert);
  if (typeof nach !== 'number') return null;
  const live = pfad ? z?.regler?.[pfad] : null;
  const von = typeof f.von === 'number' ? f.von : nach;
  const takte = typeof f.takte === 'number' && f.takte > 0 ? f.takte : 0;
  const start = typeof f.ab_beat === 'number' ? f.ab_beat : beatNow;
  const proTakt = z?.uhr?.taktart?.[0] || 4;
  return { schluessel, pfad, info, von, nach, takte, start, ende: start + takte * proTakt, takt0: z?.uhr?.takt ?? 0,
    quelle: quelleVon(f), liveWert0: live?.wert, liveBeat0: live?.beat, disp: von, neu: s?.jetzt ?? 0 };
}

function beatJetzt(z) {
  const u = z?.uhr;
  if (!u || typeof u.beat !== 'number') return 0;
  if (u.beat !== s.letzterBeat) { s.letzterBeat = u.beat; s.letzterBeatT = s.jetzt; }
  const ms = 60000 / (u.bpm || 120);
  return u.beat + clamp01((s.jetzt - s.letzterBeatT) / ms);
}

function wertJetzt(k, z, beat) {
  const live = k.pfad ? z?.regler?.[k.pfad] : null;
  if (live && typeof live.wert === 'number' && (live.wert !== k.liveWert0 || live.beat !== k.liveBeat0)) { k.live = true; return live.wert; }
  if (k.takte > 0) return k.von + (k.nach - k.von) * clamp01((beat - k.start) / (k.ende - k.start));
  return k.nach;
}

function aufnehmen(f, z, beat) {
  const k = karte(f, z, beat);
  if (!k) return;
  if (s.haupt && s.haupt.schluessel === k.schluessel) { k.disp = s.haupt.disp; s.haupt = k; return; }
  if (s.haupt) s.zuletzt = [s.haupt, ...s.zuletzt.filter((x) => x.schluessel !== s.haupt.schluessel)].slice(0, 3);
  s.zuletzt = s.zuletzt.filter((x) => x.schluessel !== k.schluessel);
  s.haupt = k;
}

function farbe(name) { return s.farben[name] || 'currentColor'; }

// ---------- drawing ----------
function schrift(g, px, gewicht, fam, text, maxB) {
  let p = px;
  g.font = `${gewicht} ${p}px ${fam}`;
  while (maxB && g.measureText(text).width > maxB && p > 18) { p -= 2; g.font = `${gewicht} ${p}px ${fam}`; }
}
function pille(g, x, y, quelle, px) {
  const t = quelle === 'andreas' ? 'ANDREAS' : 'CYPHER';
  const c = farbe(quelle === 'andreas' ? '--b' : '--a');
  g.font = `700 ${px}px ${TEXT}`;
  const w = g.measureText(t).width + px * 1.1, h = px * 1.5;
  g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 3;
  g.beginPath(); g.roundRect(x, y, w, h, h / 2); g.stroke();
  g.textBaseline = 'middle'; g.fillText(t, x + px * 0.55, y + h / 2 + 1);
  return w;
}
function ring(g, cx, cy, r, k, norm, dicke) {
  const a0 = Math.PI * 0.75, sweep = Math.PI * 1.5;
  const bip = k.info.min < 0 && k.info.max > 0 && !k.info.db;
  const nz = bip ? normiere(k.info, 0) : 0;
  g.lineCap = 'round'; g.lineWidth = dicke;
  g.strokeStyle = farbe('--line'); g.beginPath(); g.arc(cx, cy, r, a0, a0 + sweep); g.stroke();
  const c = farbe(k.quelle === 'andreas' ? '--b' : '--a');
  g.strokeStyle = c; g.beginPath();
  const x0 = a0 + sweep * nz, x1 = a0 + sweep * norm;
  g.arc(cx, cy, r, Math.min(x0, x1), Math.max(x0, x1) + 0.001); g.stroke();
  const ax = a0 + sweep * norm;
  g.fillStyle = farbe('--text'); g.beginPath(); g.arc(cx + Math.cos(ax) * r, cy + Math.sin(ax) * r, dicke * 0.6, 0, 7); g.fill();
}
function fader(g, x, y, h, k, norm) {
  const c = farbe(k.quelle === 'andreas' ? '--b' : '--a');
  g.fillStyle = farbe('--line'); g.beginPath(); g.roundRect(x - 14, y, 28, h, 14); g.fill();
  g.fillStyle = c; const fy = y + h * (1 - norm); g.beginPath(); g.roundRect(x - 14, fy, 28, y + h - fy, 14); g.fill();
  g.strokeStyle = farbe('--dim'); g.lineWidth = 3;
  for (let i = 0; i <= 10; i++) { const ty = y + (h * i) / 10; g.beginPath(); g.moveTo(x + 40, ty); g.lineTo(x + (i % 5 === 0 ? 76 : 62), ty); g.stroke(); }
  g.fillStyle = farbe('--text'); g.beginPath(); g.roundRect(x - 62, fy - 22, 124, 44, 10); g.fill();
  g.fillStyle = farbe('--bg'); g.fillRect(x - 40, fy - 2, 80, 4);
}
function kurve(g, k, beat, z, x, y, w, h) {
  g.fillStyle = farbe('--panel'); g.beginPath(); g.roundRect(x, y, w, h, 16); g.fill();
  const px = x + 70, pw = w - 140, py = y + 60, ph = h - 130;
  const lo = Math.min(k.von, k.nach), hi = Math.max(k.von, k.nach), span = hi - lo || 1;
  const yv = (v) => (hi === lo ? py + ph / 2 : py + ph * (1 - (v - lo) / span));
  g.strokeStyle = farbe('--line'); g.lineWidth = 2;
  for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(px, py + (ph * i) / 4); g.lineTo(px + pw, py + (ph * i) / 4); g.stroke(); }
  const p = k.takte > 0 ? clamp01((beat - k.start) / (k.ende - k.start)) : 1;
  const c = farbe(k.quelle === 'andreas' ? '--b' : '--a');
  const ax = px, ay = yv(k.von), bx = k.takte > 0 ? px + pw : px + pw * 0.5, by = yv(k.nach);
  g.lineWidth = 6; g.lineCap = 'round';
  g.strokeStyle = farbe('--dim'); g.setLineDash([14, 12]); g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); if (k.takte === 0) g.lineTo(px + pw, by); g.stroke(); g.setLineDash([]);
  const dx = k.takte > 0 ? ax + (bx - ax) * p : bx, dy = k.takte > 0 ? ay + (by - ay) * p : by;
  g.strokeStyle = c; g.beginPath(); g.moveTo(ax, ay); if (k.takte === 0) g.lineTo(bx, ay); g.lineTo(dx, k.takte > 0 ? dy : by); g.stroke();
  g.fillStyle = c; g.beginPath(); g.arc(dx, dy, 16, 0, 7); g.fill();
  g.strokeStyle = farbe('--bg'); g.lineWidth = 4; g.beginPath(); g.arc(dx, dy, 16, 0, 7); g.stroke();
  g.fillStyle = farbe('--dim'); g.font = `500 26px ${TEXT}`; g.textBaseline = 'alphabetic';
  g.textAlign = 'left'; g.fillText(k.takte > 0 ? 'NOW' : 'STEP', px, y + h - 22);
  g.textAlign = 'right'; g.fillText(k.takte > 0 ? `BAR ${k.takt0 + Math.round(k.takte) + 1}  ·  +${Math.round(k.takte)} bars` : 'instant', px + pw, y + h - 22);
  g.textAlign = 'left'; g.fillStyle = farbe('--text'); g.font = `600 28px ${MONO}`;
  g.fillText(formatWert(k.info, k.von), px, y + 40);
  g.textAlign = 'right'; g.fillText(`${formatWert(k.info, k.nach)}`, px + pw, y + 40); g.textAlign = 'left';
}
function klein(g, k, x, y, w, h) {
  g.fillStyle = farbe('--panel'); g.beginPath(); g.roundRect(x, y, w, h, 16); g.fill();
  g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.fillStyle = farbe('--dim');
  schrift(g, 26, 500, TEXT, k.info.name, w - 40); g.fillText(k.info.name, x + 20, y + 44);
  g.fillStyle = farbe('--text'); g.font = `700 52px ${MONO}`; g.fillText(formatWert(k.info, k.disp), x + 20, y + 112);
  const n = normiere(k.info, k.disp), c = farbe(k.quelle === 'andreas' ? '--b' : '--a');
  g.fillStyle = farbe('--line'); g.beginPath(); g.roundRect(x + 20, y + h - 52, w - 40, 22, 11); g.fill();
  g.fillStyle = c; g.beginPath(); g.roundRect(x + 20, y + h - 52, Math.max(22, (w - 40) * n), 22, 11); g.fill();
}

function zeichne(z) {
  const g = s.g;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, B, H);
  g.fillStyle = farbe('--bg'); g.fillRect(0, 0, B, H);
  const k = s.haupt;
  if (!k) return;
  const beat = s.beat;
  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.fillStyle = farbe('--text'); schrift(g, 56, 700, TEXT, k.info.name, 1180); g.fillText(k.info.name, 80, 130);
  pille(g, 80, 160, k.quelle, 30);
  const norm = normiere(k.info, k.disp);
  if (k.info.kind === 'fader') fader(g, 230, 260, 520, k, norm); else ring(g, 330, 500, 190, k, norm, 36);
  g.fillStyle = farbe('--text'); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  schrift(g, 120, 700, MONO, formatWert(k.info, k.disp), 640); g.fillText(formatWert(k.info, k.disp), 620, 330);
  g.fillStyle = farbe('--dim'); g.font = `500 32px ${TEXT}`; g.fillText(k.info.label, 620, 380);
  if (k.info.schalter) return zeichneSeite(g);
  kurve(g, k, beat, z, 620, 420, 660, 400);
  zeichneSeite(g);
}
function zeichneSeite(g) {
  s.zuletzt.slice(0, 3).forEach((k, i) => klein(g, k, 1360, 80 + i * 270, 500, 240));
}

export default {
  id: 'regler',

  will(ereignis, z) {
    const f = ev(ereignis);
    if (!f) return 0;
    if (ereignis.a === '/e/regler') return f.halter === 'andreas' && f.pfad !== 'spektrum/kanal' ? 60 : 0;   // a human move; Cypher's ticks arrive as regie
    if (!istRegie(ereignis) || !ARTEN.includes(f.art)) return 0;
    if (f.ziel?.pfad === 'spektrum/kanal') return 0;
    return 70 + (typeof f.takte === 'number' && f.takte >= 8 ? 15 : 0);
  },

  mount(el, z, ereignis) {
    const stil = document.createElement('style'); stil.textContent = CSS;
    const wurzel = document.createElement('div'); wurzel.className = 'sz-regler';
    const cv = document.createElement('canvas'); cv.width = B; cv.height = H;
    wurzel.appendChild(cv); el.appendChild(stil); el.appendChild(wurzel);
    const cs = getComputedStyle(el);
    const farben = {};
    for (const n of ['--bg', '--panel', '--line', '--text', '--dim', '--a', '--b']) farben[n] = cs.getPropertyValue(n).trim();
    s = { stil, wurzel, g: cv.getContext('2d'), farben, haupt: null, zuletzt: [], jetzt: 0, acc: FPS_MS, letzterBeat: null, letzterBeatT: 0, beat: 0,
      gesehen: z?.letzte?.[0] ?? null, knopf: null, tot: false };
    s.beat = beatJetzt(z);
    const e = ereignis && ev(ereignis);
    if (e) {
      if (ereignis.a === '/e/regler') aufnehmen({ quelle: quelleVon(e), ziel: { pfad: e.pfad }, nach: e.wert }, z, s.beat);
      else aufnehmen(e, z, s.beat);
    }
    // knob names of the Baukasten graphs: one read-only GET, optional
    if (typeof fetch === 'function') {
      const eigener = s;
      fetch('/graph/plaetze').then((r) => (r.ok ? r.json() : null)).then((j) => {
        if (j && s === eigener) {
          eigener.knopf = knopfNamen(j);
          for (const k of [eigener.haupt, ...eigener.zuletzt]) if (k?.pfad) { const i = reglerInfo(k.pfad, ctxVon(z)); if (i) k.info = i; }
        }
      }).catch(() => {});
    }
    zeichne(z);
  },

  update(z, dtMs) {
    if (!s) return;
    s.jetzt += dtMs;
    s.beat = beatJetzt(z);
    const neu = z?.letzte?.[0];
    if (neu && neu !== s.gesehen) {   // a newer regie event while mounted: same control updates in place, another one moves the old to the side
      s.gesehen = neu;
      const f = ev(neu);
      if (f && ARTEN.includes(f.art)) aufnehmen(f, z, s.beat);
    }
    const a = clamp01(dtMs / 140);
    for (const k of [s.haupt, ...s.zuletzt]) if (k) { k.disp += (wertJetzt(k, z, s.beat) - k.disp) * ease(a); }
    s.acc += dtMs;
    if (s.acc < FPS_MS) return;
    s.acc %= FPS_MS;
    zeichne(z);
  },

  unmount() {
    if (!s) return;
    s.wurzel.remove(); s.stil.remove(); s = null;
  },
};
