// COPY of the fixed-1/16 code of main (7662bcefe), kept only to prove the S-FEIN readers and writers give the same result without `schritt`. Delete after the merge.
// LOWLINE housing, part 1: the step model (pure) and the step face (DOM). The housing itself is lowline_gehaeuse.js.
// A LOWLINE machine has ONE track (the bass voice). Its cell is a normal machine cell (spec 3.5): per step the note carries `ton`, `laenge` (the gate) and
// `chance` / `bed`; accent, slide, pitch envelope (depth, decay), mod step and fine tune are `sprung` points on the six latched knobs k25..k30, and every
// writer puts a point in each of the six lanes on EVERY note start (the neutral value where nothing is set) so no step inherits the value of the one before.
// Gate: `laenge` = gate percent of a step (a step is 0.25 beat); 100 percent is legato, the note reaches a little over the next start (no retrigger).
// Probability: the percent row is `chance` (90 75 50 25 10), the fraction row is `bed` `n/8`; each is its own field of the note.
// Swing: the machine field (50..80); the housing shows 0..50 and writes 50 + 0.6 x value (SWING_D9, lowline_vorgaben.py).
// Model functions: schritteAusZelle, zelleAusSchritten, setzeSchritt, verborgenes, kuerze, laeuferSchritt. Face: baueLowlineFace(slot, ctx, schreiber) with the
// cell writer baueZellenSchreiber(ctx, mSlot, beiAenderung): one gesture = one whole-cell write (POST /maschine/zelle), drawn at once (optimistic).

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

