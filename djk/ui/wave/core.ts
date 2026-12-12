// Wave edit core: pure functions on interleaved stereo float32 buffers at 48 kHz (design docs/wave-editor-design.md §3.1).
// No fs, no process. No function changes its input; each returns a new buffer. Refusals are WaveFehler (code, grund, text).
// Every `Bereich` of an op is in frames of the buffer as it is after the ops before it (as a destructive editor records it).
import { kGewicht } from '../sampler/loudness.ts';
import {
  ASYNC_OPS, BEWEGT_FRAMES, CENT_MAX, DEHN_MAX, DEHN_MIN, EDIT_MAX_FRAMES, HALBTON_MAX, PREVERB_DECAY_MAX_S, PREVERB_DECAY_MIN_S, PREVERB_GROESSE_MAX_MS,
  VORLAUF_MAX_MS, VORLAUF_MIN_MS, dehnLaenge, preverbVorsatz, GAIN_DB_MAX, GAIN_DB_MIN, KURVEN, LUFS_SPITZE_DECKEL, LUFS_ZIEL_MAX, LUFS_ZIEL_MIN, MAX_OPS, MIN_BEREICH, OP_NAMEN,
  SPITZE_ZIEL_MAX, SPITZE_ZIEL_MIN, WaveFehler, type Bereich, type EditOp, type Kurve,
} from './model.ts';

/** Bump when any op renders different bytes: it is part of the render cache key (wave/render.ts). */
export const KERN_VERSION = 1;
/** The joint crossfade of `loeschen`: 2 ms at 48 kHz, shorter when a side is shorter. */
export const NAHT_FRAMES = 96;

const arg = (text: string): WaveFehler => new WaveFehler(400, 'argument_ungueltig', text);
const framesVon = (d: Float32Array): number => {
  if (!(d instanceof Float32Array) || d.length % 2 !== 0) throw arg('audio: interleaved stereo Float32Array expected');
  return d.length / 2;
};

/** Checks a range against a buffer of `frames` frames: integers, 0 <= von < bis <= frames, bis - von >= MIN_BEREICH. */
export function pruefeBereich(b: unknown, frames: number, name = 'bereich'): Bereich {
  if (typeof b !== 'object' || b === null || Array.isArray(b)) throw arg(`${name}: {von, bis} expected`);
  const { von, bis } = b as Record<string, unknown>;
  for (const k of Object.keys(b)) if (k !== 'von' && k !== 'bis' && k !== 'name') throw arg(`${name}: unknown field ${k}`);
  if (!Number.isInteger(von) || !Number.isInteger(bis)) throw arg(`${name}: von and bis are whole frames`);
  const v = von as number, e = bis as number;
  if (v < 0 || e > frames || v >= e) throw new WaveFehler(422, 'bereich_ausserhalb', `${name} ${v}..${e} is not inside 0..${frames}`);
  if (e - v < MIN_BEREICH) throw new WaveFehler(422, 'bereich_zu_kurz', `${name} ${v}..${e} is shorter than ${MIN_BEREICH} frames`);
  return { von: v, bis: e };
}
const ganz = (frames: number, b?: Bereich): Bereich => (b === undefined ? { von: 0, bis: frames } : pruefeBereich(b, frames));

/** Gain of a curve at x in 0..1 (rising). */
export function kurvenWert(kurve: Kurve, x: number): number {
  const t = Math.min(1, Math.max(0, x));
  if (kurve === 'linear') return t;
  if (kurve === 'equal_power') return t >= 1 ? 1 : Math.sin(t * Math.PI / 2);
  if (kurve === 'log') return (10 ** (2 * t) - 1) / 99;
  throw arg(`kurve: ${KURVEN.join(', ')} expected`);
}

// ---- the ops ---------------------------------------------------------------------------------------------------------------------------------------

/** Keeps only the range. */
export function trim(d: Float32Array, b: Bereich): Float32Array {
  const r = pruefeBereich(b, framesVon(d));
  return d.slice(2 * r.von, 2 * r.bis);
}

/** Cuts the range out; the rest closes up (length frames - (bis - von)). The n = min(96, von, bis - von) frames before the joint cross-fade (equal
 *  power) from the material that ends there into the n frames that lead up to `bis`, so the result reaches frame `bis` without a click. */
export function loeschen(d: Float32Array, b: Bereich): Float32Array {
  const frames = framesVon(d), r = pruefeBereich(b, frames);
  const weg = r.bis - r.von;
  if (weg === frames) throw new WaveFehler(422, 'alles_weg', 'loeschen would remove the whole audio');
  const aus = new Float32Array(2 * (frames - weg));
  aus.set(d.subarray(0, 2 * r.von), 0);
  aus.set(d.subarray(2 * r.bis), 2 * r.von);
  const n = Math.min(NAHT_FRAMES, r.von, weg);
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) / n, gAus = Math.cos(x * Math.PI / 2), gEin = Math.sin(x * Math.PI / 2);
    const a = r.von - n + i, c = r.bis - n + i;
    aus[2 * a] = d[2 * a] * gAus + d[2 * c] * gEin;
    aus[2 * a + 1] = d[2 * a + 1] * gAus + d[2 * c + 1] * gEin;
  }
  return aus;
}

/** Zeroes the range; the length stays. */
export function stille(d: Float32Array, b: Bereich): Float32Array {
  const r = pruefeBereich(b, framesVon(d)), aus = d.slice();
  aus.fill(0, 2 * r.von, 2 * r.bis);
  return aus;
}

/** Fades over the range. `ein`: the first frame of the range gets gain 0, the last gain 1 (x = i / (n - 1)); `aus` mirrors it. Outside unchanged. */
export function fade(d: Float32Array, b: Bereich, richtung: 'ein' | 'aus', kurve: Kurve): Float32Array {
  const r = pruefeBereich(b, framesVon(d));
  if (richtung !== 'ein' && richtung !== 'aus') throw arg('richtung: ein or aus expected');
  if (!KURVEN.includes(kurve)) throw arg(`kurve: ${KURVEN.join(', ')} expected`);
  const aus = d.slice(), n = r.bis - r.von;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1), g = kurvenWert(kurve, richtung === 'ein' ? x : 1 - x), k = 2 * (r.von + i);
    aus[k] = d[k] * g; aus[k + 1] = d[k + 1] * g;
  }
  return aus;
}

const pruefeDb = (db: unknown): number => {
  if (typeof db !== 'number' || !Number.isFinite(db) || db < GAIN_DB_MIN || db > GAIN_DB_MAX) throw arg(`db: ${GAIN_DB_MIN}..${GAIN_DB_MAX} expected`);
  return db;
};
function mitFaktor(d: Float32Array, g: number, r: Bereich): Float32Array {
  const aus = d.slice();
  for (let i = 2 * r.von; i < 2 * r.bis; i++) aus[i] = d[i] * g;
  return aus;
}

/** Gain in dB on the range (default: all). No fade at the range edges: the kernel stays literal. */
export function gain(d: Float32Array, db: number, b?: Bereich): Float32Array {
  const r = ganz(framesVon(d), b);
  return mitFaktor(d, 10 ** (pruefeDb(db) / 20), r);
}

/** Sample peak over both channels of the range (linear). */
export function spitze(d: Float32Array, b?: Bereich): number {
  const r = ganz(framesVon(d), b);
  let m = 0;
  for (let i = 2 * r.von; i < 2 * r.bis; i++) { const a = Math.abs(d[i]); if (a > m) m = a; }
  return m;
}

/** Ungated BS.1770 loudness of the range in LUFS (K-weighting of sampler/loudness.ts over the range, the mean power of both channels summed). */
export function lufs(d: Float32Array, b?: Bereich): number {
  const r = ganz(framesVon(d), b), n = r.bis - r.von;
  const l = new Float64Array(n), rr = new Float64Array(n);
  for (let i = 0; i < n; i++) { l[i] = d[2 * (r.von + i)]; rr[i] = d[2 * (r.von + i) + 1]; }
  const kl = kGewicht(l), kr = kGewicht(rr);
  let sl = 0, sr = 0;
  for (let i = 0; i < n; i++) { sl += kl[i] * kl[i]; sr += kr[i] * kr[i]; }
  return -0.691 + 10 * Math.log10(Math.max(sl / n + sr / n, 1e-20));
}

/** Normalises the range. `spitze`: the sample peak of the range becomes `ziel` dBFS. `lufs`: the ungated loudness becomes `ziel` LUFS, then the gain is
 *  lowered so the sample peak stays at or under -0.3 dBFS (`begrenzt: true`). Digital silence is refused `stille` (422). */
export function normalisieren(d: Float32Array, art: 'spitze' | 'lufs', ziel: number, b?: Bereich):
  { daten: Float32Array; gain_db: number; begrenzt: boolean } {
  const r = ganz(framesVon(d), b);
  if (art !== 'spitze' && art !== 'lufs') throw arg('art: spitze or lufs expected');
  const [lo, hi] = art === 'spitze' ? [SPITZE_ZIEL_MIN, SPITZE_ZIEL_MAX] : [LUFS_ZIEL_MIN, LUFS_ZIEL_MAX];
  if (typeof ziel !== 'number' || !Number.isFinite(ziel) || ziel < lo || ziel > hi) throw arg(`ziel: ${lo}..${hi} expected for ${art}`);
  const sp = spitze(d, r);
  if (sp === 0) throw new WaveFehler(422, 'stille', 'the range is digital silence; there is nothing to normalise');
  let g: number, begrenzt = false;
  if (art === 'spitze') g = 10 ** (ziel / 20) / sp;
  else {
    g = 10 ** ((ziel - lufs(d, r)) / 20);
    const deckel = 10 ** (LUFS_SPITZE_DECKEL / 20) / sp;
    if (g > deckel) { g = deckel; begrenzt = true; }
  }
  return { daten: mitFaktor(d, g, r), gain_db: 20 * Math.log10(g), begrenzt };
}

/** Reverses the range (default: all) in time; both channels stay on their side. */
export function umkehren(d: Float32Array, b?: Bereich): Float32Array {
  const r = ganz(framesVon(d), b), aus = d.slice();
  for (let i = r.von, j = r.bis - 1; i < r.bis; i++, j--) { aus[2 * i] = d[2 * j]; aus[2 * i + 1] = d[2 * j + 1]; }
  return aus;
}

// ---- op lists --------------------------------------------------------------------------------------------------------------------------------------

/** Where frame `f` of the buffer before the op lands after it. A removed frame maps to the next kept frame (or the end). Positions are boundaries
 *  (0..frames), so `f = frames` maps to the new end. */
export function abbildung(op: EditOp, frames: number): (f: number) => number {
  switch (op.op) {
    case 'trim': { const { von, bis } = op.bereich; return (f) => Math.min(bis, Math.max(von, f)) - von; }
    case 'loeschen': { const { von, bis } = op.bereich; return (f) => (f < von ? f : f < bis ? von : f - (bis - von)); }
    case 'umkehren': {
      const { von, bis } = op.bereich ?? { von: 0, bis: frames };
      return (f) => (f >= von && f < bis ? von + bis - 1 - f : f);
    }
    case 'dehnen': {
      const { von, bis } = op.bereich ?? { von: 0, bis: frames }, neu = dehnLaenge(bis - von, op.faktor);
      return (f) => (f <= von ? f : f < bis ? von + Math.round((f - von) * op.faktor) : f + (neu - (bis - von)));
    }
    case 'preverb': { const v = preverbVorsatz(op.einsatz, op.vorlauf_ms); return (f) => f + v; }
    default: return (f) => f;
  }
}

/** The length of the buffer after the op (frames before it: `frames`). */
export function framesNach(op: EditOp, frames: number): number {
  switch (op.op) {
    case 'trim': return op.bereich.bis - op.bereich.von;
    case 'loeschen': return frames - (op.bereich.bis - op.bereich.von);
    case 'dehnen': { const { von, bis } = op.bereich ?? { von: 0, bis: frames }; return frames - (bis - von) + dehnLaenge(bis - von, op.faktor); }
    case 'preverb': return frames + preverbVorsatz(op.einsatz, op.vorlauf_ms);
    default: return frames;
  }
}

/** The clip window [von, bis) in frames of the buffer before an op, and where it lies after the op: `trim` makes it the whole new buffer, `loeschen` closes
 *  the gap (a window that is entirely inside the cut vanishes: null), `umkehren` over a range that holds the whole window mirrors it inside that range
 *  (a window that only touches the range stays where it is), every other op leaves it. */
export function fensterAbbildung(op: EditOp, frames: number): (w: { von: number; bis: number }) => { von: number; bis: number } | null {
  switch (op.op) {
    case 'trim': { const n = op.bereich.bis - op.bereich.von; return () => ({ von: 0, bis: n }); }
    case 'loeschen': {
      const { von, bis } = op.bereich, weg = bis - von;
      const m = (f: number): number => (f <= von ? f : f < bis ? von : f - weg);
      return (w) => { const a = m(w.von), b = m(w.bis); return b > a ? { von: a, bis: b } : null; };
    }
    case 'umkehren': {
      const { von, bis } = op.bereich ?? { von: 0, bis: frames };
      return (w) => (w.von >= von && w.bis <= bis ? { von: von + bis - w.bis, bis: von + bis - w.von } : w);
    }
    case 'dehnen': case 'preverb': { const m = abbildung(op, frames); return (w) => ({ von: m(w.von), bis: m(w.bis) }); }
    default: return (w) => w;
  }
}

const OP_FELDER: Record<string, string[]> = {
  trim: ['op', 'bereich'], loeschen: ['op', 'bereich'], stille: ['op', 'bereich'], fade: ['op', 'bereich', 'richtung', 'kurve'],
  gain: ['op', 'db', 'bereich'], normalisieren: ['op', 'art', 'ziel', 'bereich'], umkehren: ['op', 'bereich'],
  dehnen: ['op', 'faktor', 'bereich'], tonhoehe: ['op', 'halbtoene', 'cent', 'formant', 'bereich'], preverb: ['op', 'einsatz', 'vorlauf_ms', 'hall'],
};
const zahlIn = (x: unknown, lo: number, hi: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;

/** The shape of one op from JSON (fields, types, value ranges; the ranges themselves are checked against the buffer when the op is applied). */
export function pruefeOp(x: unknown, i = 0): EditOp {
  const wo = `ops[${i}]`;
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw arg(`${wo}: an object {op, ...} expected`);
  const o = x as Record<string, unknown>;
  if (typeof o.op !== 'string' || !OP_NAMEN.includes(o.op as EditOp['op'])) throw new WaveFehler(400, 'edit_op_unbekannt', `${wo}.op: ${OP_NAMEN.join(', ')} expected`);
  for (const k of Object.keys(o)) if (!OP_FELDER[o.op].includes(k)) throw arg(`${wo}: unknown field ${k} for op ${o.op}`);
  const bereichNoetig = ['trim', 'loeschen', 'stille', 'fade'].includes(o.op);
  if (bereichNoetig && o.bereich === undefined) throw arg(`${wo}: bereich {von, bis} is required for op ${o.op}`);
  if (o.bereich !== undefined) pruefeBereich(o.bereich, Number.MAX_SAFE_INTEGER, `${wo}.bereich`);
  if (o.op === 'fade') {
    if (o.richtung !== 'ein' && o.richtung !== 'aus') throw arg(`${wo}.richtung: ein or aus expected`);
    if (!KURVEN.includes(o.kurve as Kurve)) throw arg(`${wo}.kurve: ${KURVEN.join(', ')} expected`);
  }
  if (o.op === 'gain') pruefeDb(o.db);
  if (o.op === 'normalisieren') {
    if (o.art !== 'spitze' && o.art !== 'lufs') throw arg(`${wo}.art: spitze or lufs expected`);
    const [lo, hi] = o.art === 'spitze' ? [SPITZE_ZIEL_MIN, SPITZE_ZIEL_MAX] : [LUFS_ZIEL_MIN, LUFS_ZIEL_MAX];
    if (typeof o.ziel !== 'number' || !Number.isFinite(o.ziel) || o.ziel < lo || o.ziel > hi) throw arg(`${wo}.ziel: ${lo}..${hi} expected`);
  }
  if (o.op === 'dehnen' && !zahlIn(o.faktor, DEHN_MIN, DEHN_MAX)) throw arg(`${wo}.faktor: ${DEHN_MIN}..${DEHN_MAX} expected (the new length is faktor times the old one)`);
  if (o.op === 'tonhoehe') {
    if (!zahlIn(o.halbtoene, -HALBTON_MAX, HALBTON_MAX)) throw arg(`${wo}.halbtoene: ${-HALBTON_MAX}..${HALBTON_MAX} semitones expected`);
    if (o.cent !== undefined && !zahlIn(o.cent, -CENT_MAX, CENT_MAX)) throw arg(`${wo}.cent: ${-CENT_MAX}..${CENT_MAX} expected`);
    if (o.formant !== undefined && typeof o.formant !== 'boolean') throw arg(`${wo}.formant: true or false expected`);
    if ((o.halbtoene as number) + ((o.cent as number | undefined) ?? 0) / 100 === 0) throw arg(`${wo}: halbtoene and cent give no shift`);
  }
  if (o.op === 'preverb') {
    if (typeof o.einsatz !== 'number' || !Number.isInteger(o.einsatz) || o.einsatz < 0) throw arg(`${wo}.einsatz: the onset as a whole frame from 0 expected`);
    if (!zahlIn(o.vorlauf_ms, VORLAUF_MIN_MS, VORLAUF_MAX_MS)) throw arg(`${wo}.vorlauf_ms: ${VORLAUF_MIN_MS}..${VORLAUF_MAX_MS} expected`);
    const h = o.hall as Record<string, unknown> | undefined;
    if (typeof h !== 'object' || h === null || Array.isArray(h)) throw arg(`${wo}.hall: {groesse_ms, decay_s, mix, highcut_hz?} expected`);
    for (const k of Object.keys(h)) if (!['groesse_ms', 'decay_s', 'mix', 'highcut_hz'].includes(k)) throw arg(`${wo}.hall: unknown field ${k}`);
    if (!zahlIn(h.groesse_ms, 0, PREVERB_GROESSE_MAX_MS)) throw arg(`${wo}.hall.groesse_ms: 0..${PREVERB_GROESSE_MAX_MS} expected`);
    if (!zahlIn(h.decay_s, PREVERB_DECAY_MIN_S, PREVERB_DECAY_MAX_S)) throw arg(`${wo}.hall.decay_s: ${PREVERB_DECAY_MIN_S}..${PREVERB_DECAY_MAX_S} expected`);
    if (!zahlIn(h.mix, 0, 1)) throw arg(`${wo}.hall.mix: 0..1 expected`);
    if (h.highcut_hz !== undefined && !zahlIn(h.highcut_hz, 1000, 20000)) throw arg(`${wo}.hall.highcut_hz: 1000..20000 expected`);
  }
  return structuredClone(o) as EditOp;
}

/** Checks a whole list from JSON: an array of 0..64 ops. `warp`: the clip is warped, ops that move frames are refused `warp_an` (409). */
export function pruefeOps(x: unknown, o: { warp?: boolean; leerOk?: boolean } = {}): EditOp[] {
  if (!Array.isArray(x)) throw arg('ops: an array expected');
  if (x.length > MAX_OPS) throw new WaveFehler(422, 'zu_viele_ops', `at most ${MAX_OPS} ops per clip, got ${x.length}`);
  if (x.length === 0 && !o.leerOk) throw arg('ops: at least one op expected');
  const ops = x.map((e, i) => pruefeOp(e, i));
  if (o.warp) {
    const b = ops.find((e) => BEWEGT_FRAMES.has(e.op));
    if (b) throw new WaveFehler(409, 'warp_an', `op ${b.op} moves frames and the clip is warped: switch warp off or bounce first`);
  }
  return ops;
}

/** One op on a buffer (the range of the op is checked here, against this buffer). */
export function wendeEineAn(d: Float32Array, op: EditOp): { daten: Float32Array; meldung?: string } {
  switch (op.op) {
    case 'trim': return { daten: trim(d, op.bereich) };
    case 'loeschen': return { daten: loeschen(d, op.bereich) };
    case 'stille': return { daten: stille(d, op.bereich) };
    case 'fade': return { daten: fade(d, op.bereich, op.richtung, op.kurve) };
    case 'gain': return { daten: gain(d, op.db, op.bereich) };
    case 'normalisieren': {
      const r = normalisieren(d, op.art, op.ziel, op.bereich);
      const db = Math.round(r.gain_db * 100) / 100;
      return { daten: r.daten, meldung: `normalised by ${db >= 0 ? '+' : ''}${db} dB${r.begrenzt ? ' (limited by the -0.3 dBFS peak)' : ''}` };
    }
    case 'umkehren': return { daten: umkehren(d, op.bereich) };
    default:
      if (ASYNC_OPS.has((op as EditOp).op)) throw new WaveFehler(400, 'edit_op_async', `op ${(op as EditOp).op} renders through a program: use wendeAnAsync (wave/core_ext.ts)`);
      throw new WaveFehler(400, 'edit_op_unbekannt', `op ${(op as { op: string }).op} is not available`);
  }
}

/** Applies the ops in order. `abbilden` composes the frame maps of all ops; `meldungen` collects the short texts some ops give (normalise gain).
 *  A result with NaN or Inf is refused `nicht_endlich` (422). */
export function wendeAn(d: Float32Array, ops: EditOp[]): { daten: Float32Array; abbilden: (f: number) => number; meldungen: string[] } {
  if (framesVon(d) > EDIT_MAX_FRAMES) throw new WaveFehler(422, 'zu_lang', `the edit core takes at most ${EDIT_MAX_FRAMES / 48000 / 60} min of audio`);
  if (ops.length > MAX_OPS) throw new WaveFehler(422, 'zu_viele_ops', `at most ${MAX_OPS} ops per clip`);
  let daten = d;
  const karten: ((f: number) => number)[] = [], meldungen: string[] = [];
  ops.forEach((op, i) => {
    try {
      const vorher = daten.length / 2, r = wendeEineAn(daten, op);
      karten.push(abbildung(op, vorher));
      daten = r.daten;
      if (r.meldung) meldungen.push(r.meldung);
    } catch (e) {
      if (e instanceof WaveFehler) throw new WaveFehler(e.code, e.grund, `ops[${i}] (${op.op}): ${e.text}`);
      throw e;
    }
  });
  for (let i = 0; i < daten.length; i++) if (!Number.isFinite(daten[i])) throw new WaveFehler(422, 'nicht_endlich', `the result has a non-finite sample at frame ${i >> 1}`);
  return { daten: daten === d ? d.slice() : daten, abbilden: (f) => karten.reduce((x, k) => k(x), f), meldungen };
}

/** The frame nearest to `frame` (within `radius`) at a zero crossing of the mono mix m = (L + R) / 2, for snapping a selection edge. A crossing lies
 *  between k - 1 and k where m[k] == 0 or m[k - 1] and m[k] have different signs; it snaps to whichever of the two has the smaller |m|. None in reach:
 *  `frame` itself. */
export function nulldurchgang(d: Float32Array, frame: number, radius = 480): number {
  const frames = framesVon(d);
  if (!Number.isInteger(frame) || frame < 0 || frame > frames) throw arg(`frame: 0..${frames} expected`);
  const m = (k: number): number => (d[2 * k] + d[2 * k + 1]) / 2;
  const punkt = (k: number): number | null => {
    if (k < 0 || k >= frames) return null;
    if (m(k) === 0) return k;
    if (k === 0 || Math.sign(m(k - 1)) === Math.sign(m(k))) return null;
    return Math.abs(m(k - 1)) < Math.abs(m(k)) ? k - 1 : k;
  };
  let best: number | null = null;
  for (let a = 0; a <= radius + 1; a++) {
    for (const k of [frame - a, frame + a]) {
      const p = punkt(k);
      if (p !== null && Math.abs(p - frame) <= radius && (best === null || Math.abs(p - frame) < Math.abs(best - frame))) best = p;
    }
    if (best !== null && a > Math.abs(best - frame) + 1) break;
  }
  return best ?? frame;
}

/** Check of a stored `bearbeitung` (project model and commands share it): null = valid, else an English text. `warp`: the clip is warped, so ops that move
 *  frames are not allowed. */
export function bearbeitungPruefung(x: unknown, warp = false): string | null {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return 'object {schema, original, ops, version} expected';
  const b = x as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!['schema', 'original', 'ops', 'version'].includes(k)) return `unknown field ${k}`;
  if (b.schema !== 1) return 'schema: 1 expected';
  const o = b.original as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null || Array.isArray(o) || Object.keys(o).some((k) => k !== 'sha256' && k !== 'pfad_hinweis')
    || typeof o.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(o.sha256) || typeof o.pfad_hinweis !== 'string' || o.pfad_hinweis.length > 4096) {
    return 'original: {sha256 (64 hex), pfad_hinweis} expected';
  }
  if (!Number.isInteger(b.version) || (b.version as number) < 1 || (b.version as number) > KERN_VERSION) return `version: 1..${KERN_VERSION} expected`;
  if (!Array.isArray(b.ops) || b.ops.length === 0) return 'ops: 1..64 ops expected';
  try { pruefeOps(b.ops, { warp }); } catch (e) { if (e instanceof WaveFehler) return e.text; throw e; }
  return null;
}
