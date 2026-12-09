// LOWLINE housing, part 1: the step model (pure) and the step face (DOM). The housing itself is lowline_gehaeuse.js.
// A LOWLINE machine has ONE track (the bass voice). Its cell is a normal machine cell (spec 3.5): per step the note carries `ton`, `laenge` (the gate) and
// `chance` / `bed`; accent, slide, pitch envelope (depth, decay), mod step and fine tune are `sprung` points on the six latched knobs k25..k30, and every
// writer puts a point in each of the six lanes on EVERY note start (the neutral value where nothing is set) so no step inherits the value of the one before.
// Gate: `laenge` = gate percent of a step (a step is 0.25 beat); 100 percent is legato, the note reaches a little over the next start (no retrigger).
// Probability: the percent row is `chance` (90 75 50 25 10), the fraction row is `bed` `n/8`; each is its own field of the note.
// Swing: the machine field (50..80); the housing shows 0..50 and writes 50 + 0.6 x value (SWING_D9, lowline_vorgaben.py).
// Model functions: schritteAusZelle, zelleAusSchritten, setzeSchritt, verborgenes, kuerze, laeuferSchritt. Face: baueLowlineFace(slot, ctx, schreiber) with the
// cell writer baueZellenSchreiber(ctx, mSlot, beiAenderung): one gesture = one whole-cell write (POST /maschine/zelle), drawn at once (optimistic).
import { el } from '../page_state.js';
import { starteTakt } from '../session/waves.js';
import { neuerNotenSender } from './write.js';
import { baueRbEingabe } from './rb_eingabe.js';
import { tonName } from './rb338.js';

export const LL_SEITE = 16;           // steps a page
export const LL_SEITEN = 4;           // pages
export const LL_MAX = LL_SEITE * LL_SEITEN;
export const LL_MIN = 2;              // the smallest cell is two steps (0.5 beat)
export const LL_BASIS = 24;           // pitch of C0 (the page's note names: 36 = c1)
export const LL_OKTAVEN = 6;          // octaves 0..5, the last one with the C above
export const LL_TON = 36;             // pitch of a new note without a note before it
export const LL_GATE = 50;            // gate of a new note
export const LL_VEL = 100;
export const LL_UEBERLAPP = 0.0625;   // legato: how far a note reaches over the next start
export const SWING_D9 = 0.6;
export const RICHTUNGEN = ['fwd', 'bwd', 'rnd', 'pp', 'pp2'];
export const RICHTUNG_TEXT = { fwd: 'FWD', bwd: 'BWD', rnd: 'RND', pp: 'PP', pp2: 'PP2' };
export const BED_REIHE = ['1/8', '2/8', '3/8', '4/8', '5/8', '6/8', '7/8'];
export const CHANCE_REIHE = [90, 75, 50, 25, 10];
export const DIV_BEATS = Array.from({ length: 10 }, (_, i) => 0.5 * 2 ** i);   // mod division stages i/9: 0.5 .. 256 beats

/** The six step lanes: the field of a step, the latched knob, the range in the unit of the field, the neutral value. Compared with the table of
 *  machine_bass_punkte.ts by a test. A lane position is (value - lo) / (hi - lo). */
export const LL_BAHNEN = [
  { alias: 'acc', k: 25, lo: 0, hi: 1, neutral: 0, ganz: false },
  { alias: 'slide', k: 26, lo: 0, hi: 1, neutral: 0, ganz: false },
  { alias: 'penv', k: 27, lo: 0, hi: 9, neutral: 0, ganz: true },
  { alias: 'penvd', k: 28, lo: 1, hi: 9, neutral: 5, ganz: true },
  { alias: 'mod', k: 29, lo: -64, hi: 64, neutral: 0, ganz: true },
  { alias: 'tune', k: 30, lo: -50, hi: 50, neutral: 0, ganz: false },
];

const EPS = 1e-6;
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const rund6 = (x) => Math.round(x * 1e6) / 1e6;
const zielVon = (b) => `geraet.k${b.k}`;
const istBahn = (h) => LL_BAHNEN.some((b) => zielVon(b) === h.ziel);

// ---------- swing and stages ----------
/** What the swing field writes into the machine: 50 + 0.6 x value (value 0..50 -> 50..80). */
export const swingSchreib = (v) => Math.round((50 + SWING_D9 * klemme(Number(v) || 0, 0, 50)) * 100) / 100;
/** What the swing field shows for the machine swing (50..80; absent or 0 = 50): 0..50. */
export const swingAnzeige = (s) => (typeof s === 'number' && s > 50 ? Math.round(klemme(s - 50, 0, 30) / SWING_D9) : 0);
/** A knob of `n` stages (mod division, mod shape: ten each) sits on the positions i / (n - 1). */
export const stufeVon = (pos, n) => Math.round(klemme(Number.isFinite(pos) ? pos : 0, 0, 1) * (n - 1));
export const stufenPos = (i, n) => (n <= 1 ? 0 : klemme(i, 0, n - 1) / (n - 1));

// ---------- lanes: value <-> position ----------
export const bahnWert = (b, pos) => { const w = b.lo + pos * (b.hi - b.lo); return b.ganz ? Math.round(w) : Math.round(w * 1e4) / 1e4; };
export const bahnPos = (b, wert) => rund6((klemme(wert, b.lo, b.hi) - b.lo) / (b.hi - b.lo));
const neutralPos = (b) => bahnPos(b, b.neutral);
const laneVon = (zelle, b) => (zelle?.huellkurven ?? []).find((h) => h.ziel === zielVon(b));
const punktBei = (lane, beat) => lane?.punkte?.find((q) => Math.abs(q.beat - beat) < EPS);

// ---------- pass, running light ----------
/** The number of steps of one pass: pp 2n-2, pp2 2n, else n (a cell of one step has no ping-pong). */
export function passSchritte(n, richtung) {
  if (richtung === 'pp') return n > 1 ? 2 * n - 2 : n;
  if (richtung === 'pp2') return 2 * n;
  return n;
}
/** The step that sounds at each position of one pass (null for rnd: the draw is the server's). */
export function reihenfolge(n, richtung) {
  const vor = Array.from({ length: n }, (_, i) => i), rueck = [...vor].reverse();
  switch (richtung) {
    case 'bwd': return rueck;
    case 'pp': return n > 1 ? [...vor, ...rueck.slice(1, -1)] : vor;
    case 'pp2': return [...vor, ...rueck];
    case 'rnd': return null;
    default: return vor;
  }
}
/** The steps of a cell (a step is a quarter beat), at least two. */
export const zellenLaenge = (z) => Math.max(LL_MIN, Math.round((z?.laenge_beats ?? 4) * 4));
export const seitenZahl = (n) => klemme(Math.ceil(n / LL_SEITE), 1, LL_SEITEN);

/** The 0-based step the playing pass is at, or null: follows the direction (bwd, pp, pp2 with their longer pass) and tempo_faktor, swing ignored. A random
 *  pass has no light: which step comes when is drawn by the server. */
export function laeuferSchritt(lauf, zelle, beat) {
  if (!lauf || lauf.muster == null || !zelle || beat == null || !Number.isFinite(beat) || beat < (lauf.ab_beat ?? 0)) return null;
  const n = zellenLaenge(zelle), p = passSchritte(n, zelle.richtung), order = reihenfolge(n, zelle.richtung);
  if (order === null) return null;
  const P = p / 4 / (zelle.tempo_faktor ?? 1);
  if (!(P > 0)) return null;
  const pos = Math.floor((((beat - (lauf.ab_beat ?? 0)) % P + P) % P) / P * p);
  return order[Math.min(p - 1, pos)] ?? null;
}

// ---------- steps ----------
export const schrittLeer = () => ({ an: false, ton: LL_TON, gate: LL_GATE, acc: 0, slide: 0, penv: 0, penvd: 5, mod: 0, tune: 0, chance: null, bed: null });
const schrittVon = (beat) => Math.floor(beat * 4 + EPS);
export const gateAus = (laenge) => (!(laenge > 0) ? 10 : laenge > 0.25 + EPS ? 100 : klemme(Math.round(laenge / 0.25 * 100), 10, 100));
export const gateLaenge = (gate) => (gate >= 100 ? 0.25 + LL_UEBERLAPP : rund6(0.25 * klemme(gate, 10, 100) / 100));
export const oktaveVon = (ton) => klemme(Math.floor((ton - LL_BASIS) / 12), 0, LL_OKTAVEN - 1);
export const tasteVon = (ton) => ton - LL_BASIS - 12 * oktaveVon(ton);   // 0..12, outside 0..12 the pitch is beyond the keyboard
export const tonVon = (oktave, taste) => klemme(LL_BASIS + 12 * klemme(oktave, 0, LL_OKTAVEN - 1) + taste, 0, 127);

// the notes of the cell by step: every note of a step, and the primary one (the lowest)
function nachSchritt(noten, L) {
  const karte = new Map();
  for (const n of noten ?? []) {
    if (!(n.beat >= 0)) continue;
    const i = schrittVon(n.beat);
    if (i >= L) continue;
    if (!karte.has(i)) karte.set(i, []);
    karte.get(i).push(n);
  }
  const haupt = new Map();
  for (const [i, l] of karte) haupt.set(i, l.reduce((a, b) => (b.ton < a.ton ? b : a)));
  return { karte, haupt };
}

/** The `L` steps of a cell (null: empty). A step is { an, ton, gate, acc, slide, penv, penvd, mod, tune, chance, bed };
 *  lanes read their value at the note start. */
export function schritteAusZelle(zelle, L) {
  const len = L ?? zellenLaenge(zelle);
  const aus = Array.from({ length: len }, schrittLeer);
  if (!zelle) return aus;
  for (const [i, n] of nachSchritt(zelle.noten, len).haupt) {
    const s = aus[i];
    s.an = true; s.ton = n.ton; s.gate = gateAus(n.laenge);
    s.chance = typeof n.chance === 'number' && n.chance < 100 ? n.chance : null;
    s.bed = typeof n.bed === 'string' ? n.bed : null;
    for (const b of LL_BAHNEN) { const q = punktBei(laneVon(zelle, b), n.beat); if (q) s[b.alias] = bahnWert(b, q.wert); }
  }
  return aus;
}

const gleicherSchritt = (a, b) => a.an === b.an && a.ton === b.ton && a.gate === b.gate && a.chance === b.chance && a.bed === b.bed
  && LL_BAHNEN.every((x) => a[x.alias] === b[x.alias]);

/** A cell from the steps. Only the steps the hand changed (against what the reader shows for `alt`) are written; notes the reader cannot place (off the
 *  16th grid, beyond the steps, a chord on one step), lanes of other knobs and every field of the cell stay as they are. Every note start gets a point in
 *  each of the six lanes: the step's own value for a changed step, else the point it had, else the neutral value. */
export function zelleAusSchritten(schritte, alt, vorgabe = {}) {
  const L = schritte.length;
  const basis = alt ? { ...alt } : { name: vorgabe.name, farbe: vorgabe.farbe, art: 'midi', laenge_beats: L / 4, noten: [] };
  const { karte, haupt } = nachSchritt(alt?.noten, L);
  const vorher = alt ? schritteAusZelle(alt, L) : Array.from({ length: L }, schrittLeer);
  const aendert = schritte.map((s, i) => !gleicherSchritt(s, vorher[i]));
  const neu = [];
  for (const n of alt?.noten ?? []) if (!(n.beat >= 0) || schrittVon(n.beat) >= L) neu.push(n);
  for (let i = 0; i < L; i++) {
    const s = schritte[i];
    if (!aendert[i]) { for (const n of karte.get(i) ?? []) neu.push(n); continue; }
    if (!s.an) continue;
    const alte = haupt.get(i);
    const n = { ...(alte ?? {}), ton: s.ton, vel: alte?.vel ?? LL_VEL, beat: i / 4, laenge: gateLaenge(s.gate) };
    if (s.chance === null) delete n.chance; else n.chance = s.chance;
    if (s.bed === null) delete n.bed; else n.bed = s.bed;
    neu.push(n);
    for (const extra of karte.get(i) ?? []) if (extra !== alte) neu.push(extra);
  }
  neu.sort((a, b) => a.beat - b.beat);
  basis.noten = neu;
  const starts = [...new Set(neu.map((n) => n.beat))].sort((a, b) => a - b);
  const huell = (alt?.huellkurven ?? []).filter((h) => !istBahn(h));
  for (const b of LL_BAHNEN) {
    const alteBahn = laneVon(alt, b);
    const punkte = starts.map((t) => {
      const i = schrittVon(t);
      const eigen = i < L && aendert[i] && Math.abs(t - i / 4) < EPS;
      const q = punktBei(alteBahn, t);
      return { beat: t, wert: eigen ? bahnPos(b, schritte[i][b.alias]) : q ? q.wert : neutralPos(b), form: 'sprung' };
    });
    if (punkte.length) huell.push({ ...(alteBahn ?? {}), ziel: zielVon(b), punkte });
  }
  if (huell.length) basis.huellkurven = huell; else delete basis.huellkurven;
  return basis;
}

/** One step changed: the new list. A step switched on takes the pitch of the note before it; a step switched off is empty again; values are clamped. */
export function setzeSchritt(schritte, i, aenderung) {
  const aus = schritte.map((s) => ({ ...s }));
  const alt = aus[i];
  if (!alt) return aus;
  let neu = { ...alt, ...aenderung };
  if (aenderung.an === false) neu = { ...schrittLeer(), an: false };
  else if (neu.an && !alt.an) {
    let vor = null;
    for (let j = i - 1; j >= 0; j--) if (aus[j].an) { vor = aus[j]; break; }
    if (aenderung.ton === undefined) neu.ton = vor ? vor.ton : LL_TON;
  }
  neu.ton = klemme(Math.round(neu.ton), 0, 127);
  neu.gate = klemme(Math.round(neu.gate), 10, 100);
  for (const b of LL_BAHNEN) {
    const w = Number.isFinite(Number(neu[b.alias])) ? Number(neu[b.alias]) : b.neutral;
    neu[b.alias] = b.ganz ? klemme(Math.round(w), b.lo, b.hi) : klemme(w, b.lo, b.hi);
  }
  if (neu.chance !== null && !(neu.chance < 100 && neu.chance >= 1)) neu.chance = null;
  aus[i] = neu;
  return aus;
}

/** True when the cell holds what the step row cannot show: more than 64 steps, a note off the 16th grid or beyond the steps, a chord on one step. */
export function verborgenes(zelle, schritte) {
  if (!zelle) return false;
  const L = schritte.length, belegt = new Set();
  if (L > LL_MAX) return true;
  for (const n of zelle.noten ?? []) {
    const q = n.beat * 4;
    if (!(n.beat >= 0) || Math.abs(q - Math.round(q)) > EPS || Math.floor(q + EPS) >= L) return true;
    const i = Math.floor(q + EPS);
    if (belegt.has(i)) return true;
    belegt.add(i);
  }
  return false;
}

/** The cell with a new length of `n` steps: notes and lane points at or after the new end go. */
export function kuerze(zelle, n) {
  const ende = n / 4;
  const aus = { ...zelle, laenge_beats: ende, noten: (zelle.noten ?? []).filter((x) => x.beat < ende - EPS) };
  const huell = (zelle.huellkurven ?? []).map((h) => ({ ...h, punkte: h.punkte.filter((q) => q.beat < ende - EPS) })).filter((h) => h.punkte.length > 0);
  if (huell.length) aus.huellkurven = huell; else delete aus.huellkurven;
  return aus;
}

// ---------- the cell writer ----------
/** The cell of the track in the edit pattern, read from the live project, and the one write path: `schreibe(zelle)` shows the cell at once and sends the WHOLE
 *  cell (POST /maschine/zelle). `mSlot()` is the pattern edited, `beiAenderung()` redraws. */
export function baueZellenSchreiber(ctx, mSlot, beiAenderung) {
  let lokal = null, offen = 0;
  function spurObjekt(p = ctx.projekt?.()) {
    const gid = ctx.stand()?.gruppe_id;
    return (p?.spuren ?? []).filter((s) => s.ausgang?.art === 'gruppe' && s.ausgang.id === gid).sort((a, b) => a.nr - b.nr)[0] ?? null;
  }
  const projektZelle = () => spurObjekt()?.mzellen?.[mSlot() - 1] ?? null;
  const zelle = () => (lokal && lokal.slot === mSlot() ? lokal.zelle : projektZelle());
  const neueZelle = () => ({ name: `P${mSlot()}`, farbe: mSlot() - 1, art: 'midi', laenge_beats: 4, noten: [] });
  // the project has the server's version: drop the drawn-ahead one (not while a write is in flight)
  function abgleich() { if (lokal && offen === 0 && (lokal.slot !== mSlot() || projektZelle() !== lokal.basis)) lokal = null; }
  function schreibe(neu) {
    const s = mSlot();
    if (!lokal || lokal.slot !== s) lokal = { slot: s, basis: projektZelle(), zelle: neu };
    lokal.zelle = neu;
    offen++;
    beiAenderung();
    return ctx.sende('/maschine/zelle', { platz: ctx.platz, spur: 1, slot: s, zelle: neu }).then((r) => {
      offen--;
      if (!r?.ok) lokal = null;
      beiAenderung();
      return r;
    });
  }
  return { spurObjekt, projektZelle, zelle, neueZelle, abgleich, schreibe, mSlot };
}

// ---------- the step face ----------
const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const tippFeld = (t) => { const tag = String(t?.tagName ?? '').toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  || t?.isContentEditable === true; };
const feld = (text, ...kinder) => { const l = el('label', 'll-feld'); l.append(el('span', 'll-feld-name', text), ...kinder); return l; };
const zahlFeld = (klasse, min, max, titel) => {
  const i = el('input', klasse);
  i.setAttribute('type', 'number'); i.setAttribute('min', String(min)); i.setAttribute('max', String(max)); i.setAttribute('step', '1');
  if (titel) i.title = titel;
  return i;
};
const waehler = (klasse, optionen, titel) => {
  const s = el('select', klasse); if (titel) s.title = titel;
  for (const [wert, text] of optionen) { const o = el('option', '', text); o.setAttribute('value', String(wert)); s.append(o); }
  return s;
};
const TASTEN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', 'C'];
const SCHWARZ = new Set([1, 3, 6, 8, 10]);
// the rows of the step row: field, name, text of a cell
const REIHEN = [['ton', 'NOTE'], ['gate', 'GATE %'], ['acc', 'ACC'], ['slide', 'SLIDE'], ['penv', 'P.ENV'], ['penvd', 'P.DEC'], ['mod', 'MOD'],
  ['tune', 'TUNE'], ['chance', 'PROB %'], ['bed', 'PROB n/8']];
const ZELLEN_TEXT = {
  ton: (s) => (s.an ? tonName(s.ton) : '·'), gate: (s) => (s.an ? String(s.gate) : ''),
  acc: (s) => (s.an && s.acc ? '●' : ''), slide: (s) => (s.an && s.slide ? '●' : ''),
  penv: (s) => (s.an && s.penv ? String(s.penv) : ''), penvd: (s) => (s.an && s.penvd !== 5 ? String(s.penvd) : ''),
  mod: (s) => (s.an && s.mod ? String(s.mod) : ''), tune: (s) => (s.an && s.tune ? String(s.tune) : ''),
  chance: (s) => (s.an && s.chance !== null ? String(s.chance) : ''), bed: (s) => (s.an && s.bed ? s.bed : ''),
};

/**
 * The step face: the head fields (direction, length, swing: `felder`, placed in the head by the housing) and the step row (`knoten`): page keys, ten rows of
 * 16 steps, the editor of the selected step (mini keyboard, octave, gate, accent, slide, pitch env, mod step, fine tune, the two probability rows).
 * Returns { knoten, felder, zeichne(), recAus(), schliesse() }. While REC is lit the mini keyboard and the computer keys play the track (rb_eingabe.js).
 */
export function baueLowlineFace(slot, ctx, w) {
  let zu = false, sel = 0, seite = 0, abo = null, spielOkt = 1, recZuletzt = false;
  const notenSender = ctx.noten ?? neuerNotenSender({ melde: ctx.melde });
  const wurzel = el('div', 'll-face'); wurzel.tabIndex = 0; wurzel.setAttribute('tabindex', '0');
  const spur0 = () => ctx.stand()?.spuren?.[0] ?? null;
  const rec = () => !!spur0()?.aufnahme;
  const lauf = () => spur0()?.lauf ?? ctx.stand()?.lauf;
  const schritteJetzt = () => { const z = w.zelle(); return schritteAusZelle(z, zellenLaenge(z)); };

  // head fields
  const felder = el('div', 'll-felder');
  const richtungWahl = waehler('ll-richtung', RICHTUNGEN.map((r) => [r, RICHTUNG_TEXT[r]]), 'Play direction of the pattern');
  const lenFeld = zahlFeld('ll-len', LL_MIN, LL_MAX, 'Length of the pattern in steps (2 to 64)');
  const swingFeld = zahlFeld('ll-swing', 0, 50, 'Swing 0 to 50 (the machine swing is 50 + 0.6 x this)');
  felder.append(feld('DIRECTION', richtungWahl), feld('STEPS', lenFeld), feld('SWING', swingFeld));

  // page keys and the step row
  const seitenReihe = el('div', 'll-seiten'), seitenTasten = [];
  for (let p = 0; p < LL_SEITEN; p++) {
    const b = taste('ll-seite', String(p + 1), `Steps ${p * LL_SEITE + 1} to ${(p + 1) * LL_SEITE}`); b.dataset.seite = String(p);
    b.addEventListener('click', () => { if (b.disabled) return; seite = p; if (Math.floor(sel / LL_SEITE) !== p) sel = p * LL_SEITE; zeichne(); });
    seitenTasten.push(b); seitenReihe.append(b);
  }
  const gitter = el('div', 'll-gitter'), zellen = {};   // zellen[feld][c]
  for (const [fk, name] of REIHEN) {
    const reihe = el('div', 'll-reihe'); reihe.dataset.feld = fk;
    reihe.append(el('span', 'll-reihe-name', name));
    zellen[fk] = Array.from({ length: LL_SEITE }, (_, c) => {
      const b = taste('ll-zelle', '', `${name}, step ${c + 1} of the page`); b.dataset.feld = fk; b.dataset.schritt = String(c);
      b.addEventListener('click', () => {
        if (b.disabled) return;
        const i = seite * LL_SEITE + c;
        sel = i;
        if ((fk === 'acc' || fk === 'slide') && !rec()) { const s = schritteJetzt()[i]; if (s?.an) { aendere({ [fk]: s[fk] ? 0 : 1 }); return; } }
        zeichne();
      });
      b.addEventListener('dblclick', () => {
        if (b.disabled || fk !== 'ton' || rec()) return;
        sel = seite * LL_SEITE + c;
        aendere({ an: !schritteJetzt()[sel].an });
      });
      reihe.append(b);
      return b;
    });
    gitter.append(reihe);
  }

  // the editor of the selected step
  const bearbeiten = el('div', 'll-bearbeiten');
  const bearbKopf = el('span', 'll-bearb-kopf', 'STEP 1');
  const klavier = el('div', 'll-klavier'), klaviertasten = [];
  for (let t = 0; t <= 12; t++) {
    const b = taste(`ll-taste${SCHWARZ.has(t) ? ' schwarz' : ''}`, TASTEN[t], `Key ${TASTEN[t]}`); b.dataset.taste = String(t);
    b.addEventListener('click', () => {
      if (rec()) return;
      const s = schritteJetzt(), cur = s[sel];
      if (!cur) return;
      let vor = null;
      for (let j = sel - 1; j >= 0; j--) if (s[j].an) { vor = s[j]; break; }
      const basisTon = cur.an ? cur.ton : (vor?.ton ?? LL_TON);
      aendere({ an: true, ton: tonVon(oktaveVon(basisTon), t) });
    });
    klaviertasten.push(b); klavier.append(b);
  }
  const oktBox = el('div', 'll-oktave');
  const runter = taste('ll-okt', 'DOWN', 'Octave down'), hoch = taste('ll-okt', 'UP', 'Octave up'), oktWert = el('span', 'll-okt-wert', '–');
  for (const [b, d] of [[runter, -1], [hoch, 1]]) b.addEventListener('click', () => {
    if (b.disabled) return;
    if (rec()) { spielOkt = klemme(spielOkt + d, 0, LL_OKTAVEN - 1); zeichne(); return; }
    const cur = schritteJetzt()[sel];
    if (cur?.an) aendere({ ton: tonVon(oktaveVon(cur.ton) + d, tasteVon(cur.ton)) });
  });
  oktBox.append(runter, oktWert, hoch);
  const anTaste = taste('ll-an', 'NOTE', 'Switch the step on or off (space)');
  anTaste.addEventListener('click', () => { if (!rec()) aendere({ an: !schritteJetzt()[sel]?.an }); });
  const gateFeld = zahlFeld('ll-gate', 10, 100, 'Gate in percent of a step; 100 is legato (the note reaches over the next start)');
  gateFeld.setAttribute('step', '10');
  gateFeld.addEventListener('change', () => zahlAendern(gateFeld, 'gate'));
  const legato = taste('ll-legato', 'LEGATO', 'Gate 100 percent: the note is held into the next one, no retrigger');
  legato.addEventListener('click', () => { if (!rec() && schritteJetzt()[sel]?.an) aendere({ gate: 100 }); });
  const accTaste = taste('ll-acc', 'ACCENT', 'Accent (a)'), slideTaste = taste('ll-slide', 'SLIDE', 'Slide into this note (s)');
  accTaste.addEventListener('click', () => { if (!rec() && schritteJetzt()[sel]?.an) aendere({ acc: schritteJetzt()[sel].acc ? 0 : 1 }); });
  slideTaste.addEventListener('click', () => { if (!rec() && schritteJetzt()[sel]?.an) aendere({ slide: schritteJetzt()[sel].slide ? 0 : 1 }); });
  const penvWahl = waehler('ll-penv', Array.from({ length: 10 }, (_, i) => [i, i === 0 ? 'OFF' : String(i)]), 'Pitch envelope depth, 1 to 9 (0: off)');
  const penvdWahl = waehler('ll-penvd', Array.from({ length: 9 }, (_, i) => [i + 1, String(i + 1)]), 'Pitch envelope decay, 1 to 9');
  const modFeld = zahlFeld('ll-mod', -64, 64, 'Mod step, -64 to +64');
  const tuneFeld = zahlFeld('ll-tune', -50, 50, 'Fine tune in cent, -50 to +50');
  penvWahl.addEventListener('change', () => zahlAendern(penvWahl, 'penv'));
  penvdWahl.addEventListener('change', () => zahlAendern(penvdWahl, 'penvd'));
  modFeld.addEventListener('change', () => zahlAendern(modFeld, 'mod'));
  tuneFeld.addEventListener('change', () => zahlAendern(tuneFeld, 'tune'));
  const chanceReihe = el('div', 'll-chance-reihe'), bedReihe = el('div', 'll-bed-reihe'), chanceTasten = [], bedTasten = [];
  for (const c of [100, ...CHANCE_REIHE]) {
    const b = taste('ll-chance', String(c), c === 100 ? 'Always' : `Plays with a chance of ${c} percent`); b.dataset.chance = String(c);
    b.addEventListener('click', () => { if (!rec() && schritteJetzt()[sel]?.an) aendere({ chance: c === 100 ? null : c }); });
    chanceTasten.push(b); chanceReihe.append(b);
  }
  for (const n of ['', ...BED_REIHE]) {
    const b = taste('ll-bed', n === '' ? '—' : n, n === '' ? 'No fraction' : `Plays ${n.replace('/8', ' of 8')} passes (fixed pattern)`); b.dataset.bed = n;
    b.addEventListener('click', () => { if (!rec() && schritteJetzt()[sel]?.an) aendere({ bed: n === '' ? null : n }); });
    bedTasten.push(b); bedReihe.append(b);
  }
  const zeile = (...k) => { const d = el('div', 'll-bearb-zeile'); d.append(...k); return d; };
  bearbeiten.append(zeile(bearbKopf, anTaste, oktBox), klavier,
    zeile(feld('GATE %', gateFeld), legato, accTaste, slideTaste, feld('P.ENV', penvWahl), feld('P.DEC', penvdWahl), feld('MOD', modFeld),
      feld('TUNE', tuneFeld)),
    zeile(el('span', 'll-feld-name', 'PROB %'), chanceReihe, el('span', 'll-feld-name', 'PROB n/8'), bedReihe));
  const hinweis = el('p', 'll-hinweis', 'This pattern has notes or steps the row does not show (kept as they are)'); hinweis.hidden = true;
  const knoten = el('div', 'll-schritte');
  knoten.append(seitenReihe, gitter, bearbeiten, hinweis);
  wurzel.append(knoten);
  slot.append(wurzel);
  const eingabe = baueRbEingabe({ tasten: klaviertasten, wurzel, oktave: () => spielOkt - 1, akzent: () => false, sender: notenSender,
    platz: ctx.platz, nr: 1 });

  // ---------- writing ----------
  function aendere(patch) {
    const s = schritteJetzt();
    if (sel >= s.length) return;
    const alt = w.zelle();
    w.schreibe(zelleAusSchritten(setzeSchritt(s, sel, patch), alt, { name: `P${w.mSlot()}`, farbe: w.mSlot() - 1 }));
  }
  function zahlAendern(feldKnoten, name) {
    const v = Number(feldKnoten.value);
    if (!Number.isFinite(v) || feldKnoten.value === '' || !schritteJetzt()[sel]?.an || rec()) { zeichne(); return; }
    aendere({ [name]: v });
  }
  richtungWahl.addEventListener('change', () => {
    const r = richtungWahl.value;
    if (!RICHTUNGEN.includes(r)) { zeichne(); return; }
    const z = { ...(w.zelle() ?? w.neueZelle()) };
    if (r === 'fwd') delete z.richtung; else z.richtung = r;
    w.schreibe(z);
  });
  lenFeld.addEventListener('change', () => {
    const v = Number(lenFeld.value);
    if (!Number.isFinite(v) || lenFeld.value === '') { zeichne(); return; }
    const n = klemme(Math.round(v), LL_MIN, LL_MAX), alt = w.zelle();
    if (alt && n === zellenLaenge(alt)) { zeichne(); return; }
    if (sel >= n) sel = n - 1;
    w.schreibe(kuerze(alt ? zelleAusSchritten(schritteAusZelle(alt, n), alt) : w.neueZelle(), n));
  });
  swingFeld.addEventListener('change', () => {
    const v = Number(swingFeld.value);
    if (!Number.isFinite(v) || swingFeld.value === '') { zeichne(); return; }
    ctx.sende('/maschine/befehle', { platz: ctx.platz, label: 'Swing', befehle: [{ befehl: 'maschine_aendern', platz: ctx.platz, swing: swingSchreib(v) }] });
  });

  // ---------- keyboard ----------
  wurzel.addEventListener('keydown', (e) => {
    if (tippFeld(e.target) || rec()) return;
    const s = schritteJetzt(), cur = s[sel];
    const tu = (f) => { e.preventDefault?.(); f(); };
    const gehe = (n) => { sel = klemme(n, 0, Math.min(s.length, LL_MAX) - 1); seite = Math.floor(sel / LL_SEITE); zeichne(); };
    switch (e.key) {
      case 'ArrowLeft': return tu(() => gehe(sel - 1));
      case 'ArrowRight': return tu(() => gehe(sel + 1));
      case 'ArrowUp': return tu(() => { if (cur?.an) aendere({ ton: cur.ton + 1 }); });
      case 'ArrowDown': return tu(() => { if (cur?.an) aendere({ ton: cur.ton - 1 }); });
      case 'a': return tu(() => { if (cur?.an) aendere({ acc: cur.acc ? 0 : 1 }); });
      case 's': return tu(() => { if (cur?.an) aendere({ slide: cur.slide ? 0 : 1 }); });
      case ' ': return tu(() => aendere({ an: !cur?.an }));
      default:
    }
  });

  // ---------- drawing ----------
  function licht() {
    if (zu) return;
    const l = lauf();
    const spielt = l && l.muster != null && l.muster === w.mSlot();
    const i = spielt ? laeuferSchritt(l, w.zelle(), ctx.beat?.()) : null;
    for (const fk of Object.keys(zellen)) zellen[fk].forEach((b, c) => b.classList.toggle('laeuft', i !== null && seite * LL_SEITE + c === i));
  }
  function takt() {
    const l = lauf();
    const soll = !!l && l.muster != null && l.muster === w.mSlot();
    if (soll && !abo) abo = starteTakt(licht);
    else if (!soll && abo) { abo(); abo = null; }
  }
  const setzeWert = (k, v) => { if (k.value !== String(v)) k.value = String(v); };
  function zeichne() {
    if (zu) return;
    w.abgleich();
    const z = w.zelle(), s = schritteAusZelle(z, zellenLaenge(z));
    const seiten = seitenZahl(s.length);
    if (sel >= s.length) sel = s.length - 1;
    if (seite >= seiten) seite = seiten - 1;
    seitenTasten.forEach((b, p) => { b.disabled = p >= seiten; b.classList.toggle('an', p === seite); b.setAttribute('aria-pressed', String(p === seite)); });
    for (const [fk] of REIHEN) {
      zellen[fk].forEach((b, c) => {
        const i = seite * LL_SEITE + c, st = s[i], aus = i >= s.length || i >= LL_MAX;
        b.dataset.schritt = String(i);   // the step number of the whole pattern, not of the page
        b.disabled = aus;
        b.classList.toggle('aus', aus);
        b.classList.toggle('gewaehlt', i === sel && !aus);
        b.classList.toggle('an', !aus && !!st?.an);
        const bahn = LL_BAHNEN.find((x) => x.alias === fk);
        b.classList.toggle('lock', !aus && !!st?.an && !!bahn && st[fk] !== bahn.neutral);
        b.setAttribute('aria-pressed', String(i === sel && !aus));
        b.textContent = aus ? '' : ZELLEN_TEXT[fk](st);
      });
    }
    const cur = s[sel], an = !!cur?.an, gespielt = rec();
    bearbKopf.textContent = `STEP ${sel + 1}`;
    klaviertasten.forEach((b, t) => b.classList.toggle('an', an && tasteVon(cur.ton) === t));
    oktWert.textContent = gespielt ? String(spielOkt) : an ? String(oktaveVon(cur.ton)) : '–';
    runter.disabled = gespielt ? spielOkt <= 0 : !an || oktaveVon(cur.ton) <= 0;
    hoch.disabled = gespielt ? spielOkt >= LL_OKTAVEN - 1 : !an || oktaveVon(cur.ton) >= LL_OKTAVEN - 1;
    anTaste.classList.toggle('an', an); anTaste.setAttribute('aria-pressed', String(an));
    anTaste.textContent = an ? 'NOTE' : 'REST';
    const werkzeuge = [legato, accTaste, slideTaste, gateFeld, penvWahl, penvdWahl, modFeld, tuneFeld, ...chanceTasten, ...bedTasten];
    for (const k of werkzeuge) k.disabled = !an || gespielt;
    accTaste.classList.toggle('an', an && !!cur.acc); slideTaste.classList.toggle('an', an && !!cur.slide);
    accTaste.setAttribute('aria-pressed', String(an && !!cur.acc)); slideTaste.setAttribute('aria-pressed', String(an && !!cur.slide));
    legato.classList.toggle('an', an && cur.gate === 100);
    setzeWert(gateFeld, an ? cur.gate : ''); setzeWert(penvWahl, an ? cur.penv : 0); setzeWert(penvdWahl, an ? cur.penvd : 5);
    setzeWert(modFeld, an ? cur.mod : ''); setzeWert(tuneFeld, an ? cur.tune : '');
    chanceTasten.forEach((b) => b.classList.toggle('an', an && (cur.chance ?? 100) === Number(b.dataset.chance)));
    bedTasten.forEach((b) => b.classList.toggle('an', an && (cur.bed ?? '') === b.dataset.bed));
    setzeWert(richtungWahl, z?.richtung ?? 'fwd');
    setzeWert(lenFeld, s.length > LL_MAX ? LL_MAX : s.length);
    lenFeld.disabled = gespielt; lenFeld.title = gespielt ? 'Stop REC to change the length' : 'Length of the pattern in steps (2 to 64)';
    setzeWert(swingFeld, swingAnzeige(ctx.stand()?.swing));
    hinweis.hidden = !verborgenes(z, s);
    if (gespielt !== recZuletzt) { recZuletzt = gespielt; if (gespielt) eingabe.an(); else eingabe.aus(); }
    takt();
    licht();
  }
  return {
    knoten: wurzel, felder, zeichne,
    recAus: () => eingabe.aus(),
    schliesse() { zu = true; eingabe.schliesse(); if (abo) { abo(); abo = null; } wurzel.remove(); },
  };
}
