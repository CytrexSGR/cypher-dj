// RAWLINE housing, the step model (pure, no DOM). A RAWLINE machine has ONE track (the voice). Its cell is a normal machine cell: per step the note carries
// `ton`, `laenge` (the gate) and `schleife` (loop roll 2/3/4/8/16, task 15); accent and slide are `sprung` points on the two latched knobs k25 and k26, and
// every writer puts a point in each of the two lanes on EVERY note start (neutral where nothing is set), so no step inherits the value of the one before.
// A step is `schritt` beats long (cell field, task 16; absent = 1/16 = 0.25 beat); the model reads and writes the cell in that grid.
// Gate: `laenge` = gate percent of a step; 100 percent reaches a quarter step over the next start;
// the voice glides there only with SLIDE on that next step (lock k26), else the next note attacks anew.
// Pitch: a step shows one of 13 keys (c..C above) and an octave offset; UP and DOWN move the note by an octave and toggle back.
// Hooks that the later tasks fill are one function each, behind the switches of BEREIT: schleifeSetzen (task 15, wired), rateSetzen (task 16, wired),
// zufallAnfrage (random and mutate, task 17, wired) and midiHaken (MIDI out and in, task 18, wired). A hook answers null while its switch is off.
import { LL_BAHNEN } from './lowline.js';
import { LAENGEN_WAHL } from './length_choice.js';
import { isPlace } from '../pult.js';

export const LL_SEITE = 16, LL_SEITEN = 4, LL_MAX = LL_SEITE * LL_SEITEN, LL_MIN = 2;
export const RW_BASIS = 36;              // pitch of key 0 in octave 0 (c1 of the panel names); a new note without a note before it
export const RW_GATE = 50;               // gate of a new note
export const RW_VEL = 100;
export const MZ_PASS_BEATS_MAX = 256;    // mirrors machine_direction.ts: the longest pass in core beats
export const SCHLEIFE_WERTE = [2, 3, 4, 8, 16];
export const SCHLEIFE_BREITE = { 2: 2, 3: 4, 4: 4, 8: 2, 16: 2 };   // steps a loop roll covers (SCHLEIFE_BEREICH of machine_ausrollen.ts)
/** The step grid of D24: [name, beats per step]; 1/16 is the default and never stored in the cell. */
export const RASTER = [['1/8', 0.5], ['1/16', 0.25], ['1/32', 0.125], ['1/16T', 1 / 6]];
export const RASTER_VORGABE = 0.25;
/** The two step lanes: accent k25, slide k26 (the rawline profile of machine_bass_punkte.ts). */
export const RW_BAHNEN = LL_BAHNEN.slice(0, 2);
/** Which hooks are wired (all four; the switches stay so that a hook can be taken off in one place). */
export const BEREIT = { schleife: true, rate: true, zufall: true, midi: true };

const EPS = 1e-6;
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const rund6 = (x) => Math.round(x * 1e6) / 1e6;
const rund9 = (x) => Math.round(x * 1e9) / 1e9;   // beats: a sixth of a beat needs more than six digits
const zielVon = (b) => `geraet.k${b.k}`;
const istBahn = (h) => RW_BAHNEN.some((b) => zielVon(b) === h.ziel);
const bahnWert = (b, pos) => rund6(b.lo + pos * (b.hi - b.lo));
const bahnPos = (b, wert) => rund6((klemme(wert, b.lo, b.hi) - b.lo) / (b.hi - b.lo));
const neutralPos = (b) => bahnPos(b, b.neutral);
const laneVon = (zelle, b) => (zelle?.huellkurven ?? []).find((h) => h.ziel === zielVon(b));
const punktBei = (lane, beat) => lane?.punkte?.find((q) => Math.abs(q.beat - beat) < EPS);

// ---------- step size, pass ----------
/** The length of one step in cell beats: the cell's `schritt`, else a quarter beat (the only source on the page, as schrittBeats of machine_direction.ts). */
export const schrittBeats = (z) => (z?.schritt > 0 ? z.schritt : RASTER_VORGABE);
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
/** The steps of a cell in its own step size, at least two. */
export const zellenLaenge = (z) => Math.max(LL_MIN, Math.round((z?.laenge_beats ?? 4) / schrittBeats(z)));
export const seitenZahl = (n) => klemme(Math.ceil(n / LL_SEITE), 1, LL_SEITEN);
/** One pass in beats: its steps x the step size, stretched by tempo_faktor (a slow factor makes it longer). */
export const passBeats = (z) => passSchritte(zellenLaenge(z), z?.richtung) * schrittBeats(z) / (z?.tempo_faktor ?? 1);
/** True when a pass is longer than the server takes (256 beats): shown before the write is refused. */
export const passZuLang = (z) => passBeats(z) > MZ_PASS_BEATS_MAX + 1e-9;

/** The 0-based step the playing pass is at, or null: follows direction, step size and tempo_faktor, swing ignored; a random pass has no light. */
export function laeuferSchritt(lauf, zelle, beat) {
  if (!lauf || lauf.muster == null || !zelle || beat == null || !Number.isFinite(beat) || beat < (lauf.ab_beat ?? 0)) return null;
  const n = zellenLaenge(zelle), p = passSchritte(n, zelle.richtung), order = reihenfolge(n, zelle.richtung);
  if (order === null) return null;
  const P = passBeats(zelle);
  if (!(P > 0)) return null;
  const pos = Math.floor((((beat - (lauf.ab_beat ?? 0)) % P + P) % P) / P * p);
  return order[Math.min(p - 1, pos)] ?? null;
}

// ---------- pitch: 13 keys and an octave ----------
/** The key (0..12) a pitch shows and its octave: 36..48 is octave 0 (48 is the C above, key 12), 49..60 octave 1, below 36 negative. */
export function lageVon(ton) {
  const d = ton - RW_BASIS;
  if (d === 0) return { taste: 0, okt: 0 };
  if (d < 0) { const okt = Math.floor(d / 12); return { taste: d - 12 * okt, okt }; }
  const okt = Math.ceil(d / 12) - 1;
  return { taste: d - 12 * okt, okt };
}
export const tonVon = (okt, taste) => RW_BASIS + 12 * okt + taste;
/** The octave offset UP and DOWN count and a key press keeps: 36..47 is 0, 48..59 is 1, below 36 is negative. */
export const tonOkt = (ton) => Math.floor((ton - RW_BASIS) / 12);
/** UP (+1) or DOWN (-1) on a step: an octave away, back again when that direction is lit; unchanged where the range ends. */
export function hochRunter(schritt, r) {
  const o = tonOkt(schritt.ton);
  const neu = o === r ? schritt.ton - 12 * r : schritt.ton + 12 * r;
  return neu < 0 || neu > 127 ? { ...schritt } : { ...schritt, ton: neu };
}
/** A key on a step: the pitch of that key in the octave the step already has. */
export function tasteSetzen(schritt, taste) {
  return { ...schritt, ton: klemme(tonVon(tonOkt(schritt.ton), taste), 0, 127) };
}

// ---------- gate ----------
const gateLaenge = (gate, sb) => (gate >= 100 ? sb + sb / 4 : rund6(sb * klemme(gate, 10, 100) / 100));
const gateAus = (laenge, sb) => (!(laenge > 0) ? 10 : laenge > sb + EPS ? 100 : klemme(Math.round(laenge / sb * 100), 10, 100));

// ---------- steps ----------
export const schrittLeer = () => ({ an: false, ton: RW_BASIS, gate: RW_GATE, acc: 0, slide: 0, schleife: 0 });
const schrittVon = (beat, sb) => Math.floor(beat / sb + EPS);

// the notes of the cell by step: every note of a step, and the primary one (the lowest)
function nachSchritt(noten, L, sb) {
  const karte = new Map();
  for (const n of noten ?? []) {
    if (!(n.beat >= 0)) continue;
    const i = schrittVon(n.beat, sb);
    if (i >= L) continue;
    if (!karte.has(i)) karte.set(i, []);
    karte.get(i).push(n);
  }
  const haupt = new Map();
  for (const [i, l] of karte) haupt.set(i, l.reduce((a, b) => (b.ton < a.ton ? b : a)));
  return { karte, haupt };
}

/** The `L` steps of a cell (null: empty). A step is { an, ton, gate, acc, slide, schleife }; lanes read their value at the note start. */
export function schritteAusZelle(zelle, L) {
  const len = L ?? zellenLaenge(zelle), sb = schrittBeats(zelle);
  const aus = Array.from({ length: len }, schrittLeer);
  if (!zelle) return aus;
  for (const [i, n] of nachSchritt(zelle.noten, len, sb).haupt) {
    const s = aus[i];
    s.an = true; s.ton = n.ton; s.gate = gateAus(n.laenge, sb);
    s.schleife = SCHLEIFE_WERTE.includes(n.schleife) ? n.schleife : 0;
    for (const b of RW_BAHNEN) { const q = punktBei(laneVon(zelle, b), n.beat); if (q) s[b.alias] = bahnWert(b, q.wert); }
  }
  return aus;
}

const gleicherSchritt = (a, b) => a.an === b.an && a.ton === b.ton && a.gate === b.gate && a.schleife === b.schleife
  && RW_BAHNEN.every((x) => a[x.alias] === b[x.alias]);

/** A cell from the steps. Only the steps the hand changed (against what the reader shows for `alt`) are written; notes the reader cannot place (off the step
 *  grid, beyond the steps, a chord on one step), lanes of other knobs and every field of the cell stay as they are. Every note start gets a point in each of
 *  the two lanes: the step's own value for a changed step, else the point it had, else the neutral value. */
export function zelleAusSchritten(schritte, alt, vorgabe = {}) {
  const L = schritte.length, sb = schrittBeats(alt);
  const basis = alt ? { ...alt } : { name: vorgabe.name, farbe: vorgabe.farbe, art: 'midi', laenge_beats: L * sb, noten: [] };
  const { karte, haupt } = nachSchritt(alt?.noten, L, sb);
  const vorher = alt ? schritteAusZelle(alt, L) : Array.from({ length: L }, schrittLeer);
  const aendert = schritte.map((s, i) => !gleicherSchritt(s, vorher[i]));
  const neu = [];
  for (const n of alt?.noten ?? []) if (!(n.beat >= 0) || schrittVon(n.beat, sb) >= L) neu.push(n);
  for (let i = 0; i < L; i++) {
    const s = schritte[i];
    if (!aendert[i]) { for (const n of karte.get(i) ?? []) neu.push(n); continue; }
    if (!s.an) continue;
    const alte = haupt.get(i);
    const n = { ...(alte ?? {}), ton: s.ton, vel: alte?.vel ?? RW_VEL, beat: rund9(i * sb), laenge: gateLaenge(s.gate, sb) };
    if (s.schleife > 0) n.schleife = s.schleife; else delete n.schleife;
    neu.push(n);
    for (const extra of karte.get(i) ?? []) if (extra !== alte) neu.push(extra);
  }
  neu.sort((a, b) => a.beat - b.beat);
  basis.noten = neu;
  const starts = [...new Set(neu.map((n) => n.beat))].sort((a, b) => a - b);
  const huell = (alt?.huellkurven ?? []).filter((h) => !istBahn(h));
  for (const b of RW_BAHNEN) {
    const alteBahn = laneVon(alt, b);
    const punkte = starts.map((t) => {
      const i = schrittVon(t, sb);
      const eigen = i < L && aendert[i] && Math.abs(t - i * sb) < EPS;
      const q = punktBei(alteBahn, t);
      return { beat: t, wert: eigen ? bahnPos(b, schritte[i][b.alias]) : q ? q.wert : neutralPos(b), form: 'sprung' };
    });
    if (punkte.length) huell.push({ ...(alteBahn ?? {}), ziel: zielVon(b), punkte });
  }
  if (huell.length) basis.huellkurven = huell; else delete basis.huellkurven;
  return basis;
}

/** One step changed: the new list. A step switched on takes the pitch of the note before it; a step switched off is empty again; values are clamped.
 *  SLIDE on a step lets the note right before it (the next step before, when it is a note) reach over the start, so the voice has the overlap it
  *  glides over. */
export function setzeSchritt(schritte, i, aenderung) {
  const aus = schritte.map((s) => ({ ...s }));
  const alt = aus[i];
  if (!alt) return aus;
  let neu = { ...alt, ...aenderung };
  if (aenderung.an === false) neu = { ...schrittLeer(), an: false };
  else if (neu.an && !alt.an) {
    let vor = null;
    for (let j = i - 1; j >= 0; j--) if (aus[j].an) { vor = aus[j]; break; }
    if (aenderung.ton === undefined) neu.ton = vor ? vor.ton : RW_BASIS;
  }
  neu.ton = klemme(Math.round(neu.ton), 0, 127);
  neu.gate = klemme(Math.round(neu.gate), 10, 100);
  neu.acc = neu.acc ? 1 : 0; neu.slide = neu.slide ? 1 : 0;
  neu.schleife = SCHLEIFE_WERTE.includes(neu.schleife) ? neu.schleife : 0;
  aus[i] = neu;
  if (neu.an && neu.slide && !alt.slide && i > 0 && aus[i - 1].an) aus[i - 1].gate = 100;
  return aus;
}

/** True when the cell holds what the step row cannot show: more than 64 steps, a note off the step grid or beyond the steps, a chord on one step. */
export function verborgenes(zelle, schritte) {
  if (!zelle) return false;
  const L = schritte.length, sb = schrittBeats(zelle), belegt = new Set();
  if (L > LL_MAX) return true;
  for (const n of zelle.noten ?? []) {
    const q = n.beat / sb;
    if (!(n.beat >= 0) || Math.abs(q - Math.round(q)) > EPS || Math.floor(q + EPS) >= L) return true;
    const i = Math.floor(q + EPS);
    if (belegt.has(i)) return true;
    belegt.add(i);
  }
  return false;
}

/** The loop rolls of the steps as covered ranges [{ von, bis, wert }] (inclusive step numbers, cut at the end of the cell). */
export function schleifeAbdeckung(schritte) {
  const aus = [];
  schritte.forEach((s, i) => {
    if (s.an && s.schleife > 0) aus.push({ von: i, bis: Math.min(i + SCHLEIFE_BREITE[s.schleife] - 1, schritte.length - 1), wert: s.schleife });
  });
  return aus;
}

/** The steps of the cell must come to a length the server takes: laenge_beats 0.5..32 in multiples of 0.25 and of the step. */
const GRANULAT = (sb) => { for (let m = 1; m <= 8; m++) { const q = m * sb / 0.25; if (Math.abs(q - Math.round(q)) < 1e-9) return m; } return 1; };
/** `n` steps of a cell of step size `sb`, moved to the nearest valid count (`auf`: the next one up; a multiple of the granule, at least half a beat,
 *  at most 64). */
export function gueltigeSchritte(n, sb, auf = false) {
  const m = GRANULAT(sb), min = Math.max(LL_MIN, Math.ceil(0.5 / sb - 1e-9)), max = Math.min(LL_MAX, Math.floor(32 / sb + 1e-9));
  const lo = Math.ceil(min / m) * m, hi = Math.floor(max / m) * m;
  return klemme((auf ? Math.ceil(n / m - 1e-9) : Math.round(n / m)) * m, lo, hi);
}
/** The lengths the page offers at step size `sb`: 4, 8, 16, 32 steps where the server takes all four (1/8, 1/16, 1/32). At 1/16T the server takes only
 *  multiples of three steps (a pass of 0.25-beat granules), so the four lengths stand for the same time there: 6, 12, 24, 48 steps = 1, 2, 4, 8 beats. */
export function laengenFuer(sb) {
  const basis = LAENGEN_WAHL;
  if (basis.every((n) => gueltigeSchritte(n, sb) === n)) return basis;
  return basis.map((n) => gueltigeSchritte(Math.round(n * RASTER_VORGABE / sb), sb));
}
/** The cell with a new length of `n` steps: notes and lane points at or after the new end go. */
export function kuerze(zelle, n) {
  const sb = schrittBeats(zelle), k = gueltigeSchritte(n, sb), ende = rund9(k * sb);
  const aus = { ...zelle, laenge_beats: ende, noten: (zelle.noten ?? []).filter((x) => x.beat < ende - EPS) };
  const huell = (zelle.huellkurven ?? []).map((h) => ({ ...h, punkte: h.punkte.filter((q) => q.beat < ende - EPS) })).filter((h) => h.punkte.length > 0);
  if (huell.length) aus.huellkurven = huell; else delete aus.huellkurven;
  return aus;
}

// ---------- hooks of the later tasks ----------
/** Loop roll `wert` (0, 2, 3, 4, 8, 16) on step `i`: the new steps, or null (hook off, a rest, a value the voice does not know). */
export function schleifeSetzen(schritte, i, wert) {
  if (!BEREIT.schleife || !schritte[i]?.an) return null;
  if (wert !== 0 && !SCHLEIFE_WERTE.includes(wert)) return null;
  return setzeSchritt(schritte, i, { schleife: wert });
}
/** Step rate `beats` (a value of RASTER) for the cell: the pattern keeps its steps, the beats follow (notes, gates and lane points scale with the step;
 *  the length moves to what the server takes, see gueltigeSchritte). null when the hook is off or the value is no rate of D24. */
export function rateSetzen(zelle, beats) {
  if (!BEREIT.rate || !zelle) return null;
  const r = RASTER.find((x) => Math.abs(x[1] - beats) < 1e-9);
  if (!r) return null;
  const alt = schrittBeats(zelle), neu = r[1], f = neu / alt;
  // a length of the choice keeps its place in the choice (16 at 1/16 <-> 24 at 1/16T, the same beats both ways), unless notes stand behind it: then the next
  // choice that holds the last note; a length outside the choice goes to the next valid count
  const L = zellenLaenge(zelle), wahl = laengenFuer(neu), platzAlt = laengenFuer(alt).indexOf(L);
  const belegt = Math.max(0, ...(zelle.noten ?? []).map((x) => Math.floor(x.beat / alt + EPS) + 1));
  const n = platzAlt >= 0 ? (wahl[platzAlt] >= belegt ? wahl[platzAlt] : (wahl.find((x) => x >= belegt) ?? wahl[wahl.length - 1]))
    : gueltigeSchritte(L, neu, true);
  const ende = rund9(n * neu);
  const skal = (x) => rund9(x * f);
  const aus = { ...zelle, laenge_beats: ende };
  if (Math.abs(neu - RASTER_VORGABE) < 1e-9) delete aus.schritt; else aus.schritt = r[1];
  aus.noten = (zelle.noten ?? []).map((x) => ({ ...x, beat: skal(x.beat), laenge: skal(x.laenge) })).filter((x) => x.beat < ende - EPS);
  const huell = (zelle.huellkurven ?? []).map((h) => ({ ...h, punkte: h.punkte.map((q) => ({ ...q, beat: skal(q.beat) })).filter((q) => q.beat < ende - EPS) }))
    .filter((h) => h.punkte.length > 0);
  if (huell.length) aus.huellkurven = huell; else delete aus.huellkurven;
  return aus;
}
/** Pattern modes of RANDOM (the `modus` of POST /maschine/zufall): notes, accents and slides, or both. */
export const ZUFALL_MODI = [['noten', 'NOTES'], ['akzente', 'ACCENTS'], ['alles', 'BOTH']];
/** The request of RANDOM (`art` 'random') or MUTATE ('mutate') for pattern slot `slot` of machine `platz`: { pfad, daten }, or null for a bad argument.
 *  `opt`: { modus, seed, staerke? }. One request is one undo step of the project; the server draws the cell (task 17). */
export function zufallAnfrage(art, opt, platz, slot) {
  const seed = opt?.seed;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return null;
  const grund = { platz, spur: 1, slot, seed };
  if (art === 'mutate') {
    const st = opt.staerke;
    if (st !== undefined && !(typeof st === 'number' && st > 0 && st <= 1)) return null;
    return { pfad: '/maschine/mutiere', daten: st === undefined ? grund : { ...grund, staerke: st } };
  }
  if (art !== 'random' || !ZUFALL_MODI.some(([m]) => m === opt.modus)) return null;
  return { pfad: '/maschine/zufall', daten: { ...grund, modus: opt.modus } };
}
const platzOk = (platz) => isPlace(platz);
const slotOk = (slot) => Number.isInteger(slot) && slot >= 1 && slot <= 16;
/** The bytes of a file as base64 (the page has no Buffer). */
export function bytesAlsB64(bytes) {
  let t = '';
  for (let i = 0; i < bytes.length; i += 0x8000) t += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(t);
}
/** MIDI out and in (task 18): the requests of POST /maschine/midi_hinaus and /maschine/midi_herein for pattern slot `slot` of machine `platz` (one track):
 *  `aus(platz, slot)` and `ein(platz, slot, bytes, name)` -> { pfad, daten }, or null while the hook is off, for a bad argument or an empty file. */
export const midiHaken = {
  aus: (platz, slot) => (!BEREIT.midi || !platzOk(platz) || !slotOk(slot) ? null
    : { pfad: '/maschine/midi_hinaus', daten: { platz, spur: 1, slot } }),
  ein: (platz, slot, bytes, name) => {
    if (!BEREIT.midi || !platzOk(platz) || !slotOk(slot) || !(bytes instanceof Uint8Array) || bytes.length === 0) return null;
    const daten = { platz, spur: 1, slot, daten_b64: bytesAlsB64(bytes) };
    if (typeof name === 'string' && name !== '') daten.name = name.slice(0, 120);
    return { pfad: '/maschine/midi_herein', daten };
  },
};
