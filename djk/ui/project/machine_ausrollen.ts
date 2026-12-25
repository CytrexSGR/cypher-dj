// Groove machines S3: the unroller, timing part (spec 3.5, plan S3). Pure functions: a row of machine cells (one per track) becomes the C1 pass
// streams of the playback file. The core only plays these lists; no condition logic lives there.
// Positions are computed in cell beats and divided by tempo_faktor at the end. S6: trig conditions (bed), chance per pass, K and the f / l variants
// are evaluated here, per pass of the stream: einlauf = pass index 0, schleife[j] = pass index j + 1 (launch pass number = index + 1).
import type { Maschine, MaschinenZelle, Note } from './model.ts';
import { BED_BRUCH, BED_BRUCH_MUSTER, MZ_LISTE_MAX, MZ_SCHLEIFE_MAX, MZ_STROM_MAX, RB_PARAMETER } from './model_types.ts';
import { laneWert } from './lane.ts';
import { mzBahnenPruefung } from './envelope.ts';
import { euklidMuster } from '../public/maschine/bar_euklid.js';
import { bassProfilOderLowline } from './machine_bass_punkte.ts';
import { artVonTyp, haeltUeberlappung, hatKnoepfe, type SpurArt } from './machine_kind.ts';
import { MZ_PASS_BEATS_MAX, passBeatsZelle, reihenfolge, schrittBeats, schrittIndex, swingSchrittBeats, zellenSchritte } from './machine_direction.ts';
import { grooveAt, grooveNotes } from './groove.ts';

/** [beat, ton, vel, art] or with knob triples [[k, w, rel], ...] (art 1 only); art 1 on, 0 off, 2 late off (after the note-ons of its sample) */
export type MEreignis = [number, number, number, number] | [number, number, number, number, [number, number, number][]];
export interface MPass { n: MEreignis[]; f?: MEreignis[]; l?: MEreignis[] }
/** `by_beat` (LIFE): every pass plays `schleife[m % K]`, m = the number of the pass on the song (floor of its start beat / pass_beats). */
export interface Strom { pass_beats: number; by_beat?: 1; regler?: [number, number][]; einlauf: MPass; schleife: MPass[] }
/** Rows whose passes are all alike without LIFE: their living passes are counted by the song position, so a chain or a relaunch goes on instead of
 *  starting over. A row with a condition of the pass number, chance or direction rnd counts from its launch, as it always did. */
export const passesByBeat = (zellen: (MaschinenZelle | null)[]): boolean => zellen.every((z) => !z || (z.richtung !== 'rnd'
  && z.noten.every((n) => n.chance === undefined && (n.bed === undefined || /^!?(fill|lst)$/.test(n.bed)))));
export interface MaschinenInfo {
  /** the latched bk knob indices (0..63) of the track at this index of the row */
  rastend: (spurIndex: number) => Set<number>;
  /** optional names for the refusal texts: the slot (1..16) of the row and the track names */
  slot?: number; spurNamen?: string[];
  /** the id of the machine group: chance draws are seeded from stable content (machine, track position, slot, beat, pitch, pass), not from cell or note ids */
  maschineId?: string;
  /** the kind of each track of the row (absent: from the machine type, see machine_kind.ts) */
  arten?: SpurArt[];
  /** the voice graph of each track of the row (absent: the profile of the machine type, see bassProfilOderLowline) */
  graphen?: (string | null)[];
  /** LIFE, the living layer (machine_life_row.ts rowLife): absent = the stored cells play, byte for byte as without it */
  life?: RowLife;
  /** per track: a polyphonic instrument, whose notes ring for their own length (graphs.ts klingtAus); absent or false: the machine rule */
  klingt?: boolean[];
}
/** Asked once per row with its own period; null = nothing of this row lives. `cell(track, pass)`: the cell that pass of a living track plays (pass 0 =
 *  einlauf, 1..K = the schleife), null for a track that keeps still; the stored object itself where nothing changes. */
export type RowLife = (zellen: (MaschinenZelle | null)[], baseK: number) =>
  { K: number; cell: (track: number, pass: number) => MaschinenZelle | null } | null;
type Living = NonNullable<ReturnType<RowLife>>;
/** the kind of the track at `i`: the caller's kinds, else the old rule of the machine type */
const artBei = (m: Maschine, info: MaschinenInfo, i: number): SpurArt => info.arten?.[i] ?? artVonTyp(m);
/** the slide-time knob (index 0..63) of the bass track at `i`: the one its profile derives, null where the profile has none */
const gleitzeitIndex = (m: Maschine, info: MaschinenInfo, i: number): number | null => {
  const k = bassProfilOderLowline(info.graphen?.[i], m.typ).gleitzeitKnopf;
  return k === null ? null : k - 1;
};
export interface MFund { grund: string; text: string }
export class MaschinenFehler extends Error {
  grund: string; text: string;
  constructor(grund: string, text: string) { super(text); this.grund = grund; this.text = text; }
}

// the derived slide-time lane of the bass voice: knob k31 (index 30, range 0..SLIDE_ZEIT_MAX beats), written at every note start with
// SLIDE_FAKTOR x the gate of the previous step in core beats. Both numbers are table values of lowline_vorgaben.py (SLIDE_D8 and the row of
// knob 31); a test compares them.
export const SLIDE_FAKTOR = 0.6;
export const SLIDE_ZEIT_MAX = 4;

// the 17 retrig rates of the build file 7.6: hits per beat group, index 0 = 1/1 ... 16 = 1/80 (interval 4 / D beats)
export const RETRIG_D: readonly number[] = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64, 80];
const EPS = 1e-9;
// loop rolls (note field `schleife`, spec 3.2): the hits per value, the covered range in steps and the spacing of the hits in steps. The gate of a hit is
// min(source gate, spacing) x SCHLEIFE_GATE. [steps: 2 -> s, s+1; 3 -> three over four steps; 4 -> s..s+3; 8 and 16 -> that many over two steps]
export const SCHLEIFE_GATE = 0.9;
export const SCHLEIFE_BEREICH: Readonly<Record<number, { schritte: number; abstand: number }>> = {
  2: { schritte: 2, abstand: 1 }, 3: { schritte: 4, abstand: 4 / 3 }, 4: { schritte: 4, abstand: 1 },
  8: { schritte: 2, abstand: 2 / 8 }, 16: { schritte: 2, abstand: 2 / 16 },
};
const rund = (x: number): number => Math.round(x * 1e9) / 1e9;

/** a hit of a pass: beat and laenge in core beats, sperr = lock values [knob 0..63, absolute 0..1] */
export interface THit { beat: number; laenge: number; ton: number; vel: number; sperr?: [number, number][] }
export interface TPass { n: THit[]; f?: THit[]; l?: THit[] }
export interface TrefferStrom { pass_beats: number; by_beat?: 1; regler?: Record<string, number>; einlauf: TPass; schleife: TPass[] }
interface Treffer { start: number; ende: number; ton: number; vel: number; sperr: [number, number, number][] }

function reglerAbbildung(art: SpurArt, m: Maschine, z: MaschinenZelle): [number, number][] | undefined {
  if (m.perform || !z.regler) return undefined;
  const out: [number, number][] = [];
  for (const [k, w] of Object.entries(z.regler)) {
    const i = art === 'rb' ? RB_PARAMETER.indexOf(k) : /^k([1-9]\d?)$/.test(k) ? Number(k.slice(1)) - 1 : -1;
    if (i >= 0 && i < 64 && typeof w === 'number') out.push([i, w]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out.length > 0 ? out : undefined;
}

// the machine words of the refusal of a lane that cannot act
const wo = (m: Maschine): string => ((m.typ as string) === 'frei' ? 'a Cypher Modular track'
  : (m.typ as string) === 'lowline' ? 'a lowline' : (m.typ as string) === 'rawline' ? 'a rawline' : 'a takt16');

// the lock lanes of a cell: knob index -> lane points; the refusal of a lane that cannot act
function sperrBahnen(art: SpurArt, gleitzeit: number | null, m: Maschine, z: MaschinenZelle, latched: Set<number>,
  name: string, slot: string, profilBahnen: Set<number> | null = null): Map<number, { ziel: string; punkte: { beat: number; wert: number }[] }> {
  const out = new Map<number, { ziel: string; punkte: { beat: number; wert: number }[] }>();
  const f = mzBahnenPruefung(z.huellkurven);   // absolute 0..1 lanes on geraet.k<n> only (the model refuses the rest, this guards a stored cell)
  if (f) throw new MaschinenFehler(f.grund, `${name}${slot}: ${f.text}`);
  for (const h of z.huellkurven ?? []) {
    const mt = /^geraet\.k([1-9]\d?)$/.exec(h.ziel);
    const i = mt ? Number(mt[1]) - 1 : -1;
    // latched in the graph is not a lock lane where the profile says `nurProfilBahnen` (rawline latches k17 per note, a plain sound knob in the sequencer)
    if (!hatKnoepfe(art) || i < 0 || i > 63 || !latched.has(i) || (profilBahnen !== null && !profilBahnen.has(i))) {
      throw new MaschinenFehler('huellkurve_ziel',
        `${name}${slot}: ${h.ziel} is not a latched knob of this machine track `
        + `(a lock lane needs a latched k1..k64 on ${wo(m)})`);
    }
    if (art === 'bass' && i === gleitzeit) {
      throw new MaschinenFehler('huellkurve_ziel', `${name}${slot}: ${h.ziel} (slide time) is written by the machine itself, not by a lock lane`);
    }
    out.set(i, { ziel: h.ziel, punkte: h.punkte });
  }
  return out;
}

/** the pitches whose row has a euclid pattern: the row's own notes of these pitches are ignored (and feed neither K nor the conditions) */
const euklidTonMenge = (z: MaschinenZelle): Set<number> => {
  const out = new Set<number>();
  for (const [key, zeile] of Object.entries(z.zeilen ?? {})) if (zeile.euklid) out.add(Number(key));
  return out;
};

/** The notes a cell sounds: its own, or the euclid hits of a row (the row's own notes are then ignored). */
export function soundingNotes(z: MaschinenZelle): Note[] {
  const quellen: Note[] = [];
  const sb = schrittBeats(z);
  const euklidTon = euklidTonMenge(z);
  for (const n of z.noten) if (!euklidTon.has(n.ton)) quellen.push(n);
  for (const ton of [...euklidTon].sort((a, b) => a - b)) {
    const e = z.zeilen![String(ton)].euklid!;
    const erste = z.noten.find((n) => n.ton === ton);
    const muster = euklidMuster(e, Math.round(z.laenge_beats / sb));
    muster.forEach((an, i) => {
      if (an) quellen.push({ id: `e${ton}.${i}`, beat: i * sb, laenge: erste?.laenge ?? sb, ton, vel: erste?.vel ?? 100 });
    });
  }
  return quellen;
}

interface Vorbereitet {
  z: MaschinenZelle; name: string; slot: string; quellen: Note[]; kit: [number, number][] | undefined;
  /** the stable part of the chance seed: machine, track position in the machine, slot (the note adds beat and pitch, the pass adds its index) */
  samen: string;
  /** the C1 event list of pass index `idx` from the notes `erlaubt` lets through (sorted, positions already divided by tempo_faktor) */
  baue: (erlaubt: (n: Note) => boolean, idx: number) => MEreignis[];
  /** the hit list of pass index `idx` from the notes `erlaubt` lets through (sorted by start, core beats, ende not clipped to the pass end;
   *  Cypher Modular track cut at the next start) */
  treffer: (erlaubt: (n: Note) => boolean, idx: number) => THit[];
  /** the cell plays `rnd`: every pass is its own permutation, so the passes are never alike */
  zufall: boolean;
  /** the length of one pass in cell beats (before tempo_faktor): the cell length, longer for pp and pp2 */
  passBeats: number;
}

/** Writes the slide-time lock (k31) on every hit of a bass track: SLIDE_FAKTOR x the gate of the previous step (core beats) as a knob position
 *  over 0..SLIDE_ZEIT_MAX beats. The previous step is the last hit with an earlier start; the first hit follows the last one (the pass loops). */
function gleitzeitBahn(treffer: Treffer[], tf: number, knopf: number): void {
  let vor = -1;
  treffer.forEach((t, i) => {
    while (vor + 1 < i && treffer[vor + 1].start < t.start - EPS) vor++;
    const davor = vor >= 0 ? treffer[vor] : treffer[treffer.length - 1];
    const w = rund(Math.min(1, Math.max(0, (davor.ende - davor.start) / tf * SLIDE_FAKTOR / SLIDE_ZEIT_MAX)));
    t.sperr = [...t.sperr, [knopf, w, 0] as [number, number, number]].sort((a, b) => a[0] - b[0]);
  });
}

function vorbereiten(m: Maschine, z: MaschinenZelle, spurIndex: number, info: MaschinenInfo): Vorbereitet {
  const name = info.spurNamen?.[spurIndex] ?? `track ${spurIndex + 1}`;
  const slot = info.slot !== undefined ? ` slot ${info.slot}` : '';
  const tf = z.tempo_faktor ?? 1;
  const L = passBeatsZelle(z);                           // cell beats of one pass (longer than the cell for pp and pp2)
  const kernBeats = L / tf;
  if (kernBeats > MZ_PASS_BEATS_MAX + 1e-9) {
    throw new MaschinenFehler('durchlauf_zu_lang',
      `${name}${slot}: a pass of ${rund(kernBeats)} beats (direction ${z.richtung ?? 'fwd'}, speed ${tf}), at most ${MZ_PASS_BEATS_MAX}`);
  }
  const nSchritte = zellenSchritte(z);
  const sb = schrittBeats(z);                            // the length of one step in cell beats
  const richtung = z.richtung;
  const swing = z.swing ?? m.swing ?? 50;
  const art = artBei(m, info, spurIndex);
  const klingt = info.klingt?.[spurIndex] === true && !haeltUeberlappung(art);
  const gz = art === 'bass' ? gleitzeitIndex(m, info, spurIndex) : null;
  // like gleitzeitIndex: the machine type decides without graph info
  const profil = art === 'bass' ? bassProfilOderLowline(info.graphen?.[spurIndex], m.typ) : null;
  const bahnen = sperrBahnen(art, gz, m, z, info.rastend(spurIndex), name, slot, profil?.nurProfilBahnen ? new Set(profil.bahnen.map((b) => b.k - 1)) : null);
  // the bass voice gets the slide-time lane (k31) derived from the gates; it counts as one of the 16 lanes of the cell
  const gleitzeit = gz !== null && info.rastend(spurIndex).has(gz);
  if (bahnen.size + (gleitzeit ? 1 : 0) > 16) {
    throw new MaschinenFehler('huellkurve_ziel',
      `${name}${slot}: at most 16 lock lanes per cell${gleitzeit ? ' (the derived slide time lane counts as one)' : ''}`);
  }
  const sperr = (beat: number): [number, number, number][] => {
    const out: [number, number, number][] = [];
    for (const [k, b] of [...bahnen.entries()].sort((a, c) => a[0] - c[0])) {
      out.push([k, rund(Math.min(1, Math.max(0, laneWert(b.punkte as never, beat, b.ziel)))), 0]);
    }
    return out;
  };
  const ssb = swingSchrittBeats(z, m.typ);              // the grid the swing counts in (the step of the cell, the sixteenth on a 1/32 cell but RAWLINE)
  const verschiebung = (beat: number): number => (schrittIndex(beat, ssb) % 2 === 1 ? ssb * (2 * swing / 100 - 1) : 0);

  // GROOVE (groove.ts): only the drum voices of a machine; absent or amount 0 = the pattern as written
  const groove = m.groove && m.groove.amount > 0 && m.groove.track !== spurIndex + 1 && art === 'bk' ? m.groove : null;
  const grooved = groove ? grooveNotes(info.graphen?.[spurIndex], name, m.typ === 'takt16' && spurIndex === 0) : null;

  const quellen = soundingNotes(z);

  // hits: wdh and retrig split a note; swing, then versatz; hits behind the pass end are dropped
  // where the notes of this pass sit: a step plays at every position of the pass where the direction puts it (fwd: where it was written)
  const platzierungen = (idx: number): { n: Note; beat: number }[] => {
    if (richtung === undefined || richtung === 'fwd') return quellen.map((n) => ({ n, beat: n.beat }));
    const folge = reihenfolge(nSchritte, richtung, (i) => zug(samen, 'richtung', idx * 256 + i));
    const positionen: number[][] = Array.from({ length: nSchritte }, () => []);
    folge.forEach((schritt, pos) => positionen[schritt].push(pos));
    const out: { n: Note; beat: number }[] = [];
    for (const n of quellen) {
      const schritt = schrittIndex(n.beat, sb);
      for (const pos of positionen[schritt] ?? []) out.push({ n, beat: pos * sb + (n.beat - schritt * sb) });
    }
    return out;
  };
  const trefferZelle = (erlaubt: (n: Note) => boolean, idx: number): Treffer[] => {
  const treffer: Treffer[] = [];
  let zahl = 0;                                          // the hits of this pass so far (two events each); counted BEFORE a note is expanded
  const zaehle = (anzahl: number, basis: number, interval: number): void => {
    zahl += Math.min(anzahl, Math.max(0, Math.ceil((L - EPS - basis) / interval)));
    if (zahl * 2 > MZ_LISTE_MAX)
      throw new MaschinenFehler('zu_viele_ereignisse', `${name}${slot}: more than ${MZ_LISTE_MAX} events in one pass, at most ${MZ_LISTE_MAX}`);
  };
  const plaetze = platzierungen(idx);
  // a rolling note covers the notes that START inside its range (in the played order): they stay silent; a source that does not sound covers nothing
  // in time order: a source can only be covered by an earlier one, so by the time it is asked its own fate is settled
  const stumm = new Set<{ n: Note; beat: number }>();
  for (const q of [...plaetze].sort((a, b) => a.beat - b.beat)) {
    if (q.n.schleife === undefined || !erlaubt(q.n) || stumm.has(q) || !(q.beat < L - EPS)) continue;
    const ende = q.beat + SCHLEIFE_BEREICH[q.n.schleife].schritte * sb;
    for (const r of plaetze) if (r !== q && r.beat > q.beat + EPS && r.beat < ende - EPS) stumm.add(r);
  }
  for (const platz of plaetze) {
    const { n, beat: ort } = platz;
    if (!erlaubt(n) || stumm.has(platz)) continue;
    if (!(ort < L - EPS)) continue;
    const basis = ort + verschiebung(ort) + (n.versatz !== undefined ? n.versatz / 100 * sb : 0);
    let teile: { b: number; nominal: number; laenge: number; vel: number }[];
    if (n.retrig) {
      const interval = 4 / RETRIG_D[n.retrig.rate], span = Math.max(0.25, n.laenge);
      const anzahl = Math.max(1, Math.floor(span / interval + EPS)), vf = n.retrig.vfad / 64;
      zaehle(anzahl, basis, interval);
      teile = Array.from({ length: anzahl }, (_, h) => {
        const t = anzahl > 1 ? h / (anzahl - 1) : 0;
        const f = vf < 0 ? 1 + vf * t : 1 - vf + vf * t;
        // a hit never sounds past the end of its own note; one hit is the note itself (vfad only shapes a run of hits)
        return { b: basis + h * interval, nominal: n.beat + h * interval, laenge: Math.min(interval, span - h * interval),
          vel: anzahl === 1 ? n.vel : Math.min(127, Math.max(1, Math.round(n.vel * f))) };
      });
    } else if (n.schleife !== undefined) {
      const abstand = SCHLEIFE_BEREICH[n.schleife].abstand * sb;
      const laenge = Math.min(n.laenge, abstand) * SCHLEIFE_GATE;
      zaehle(n.schleife, basis, abstand);
      // every hit carries the lock values of the source (not the lane value at its own beat)
      teile = Array.from({ length: n.schleife }, (_, h) => ({ b: basis + h * abstand, nominal: n.beat, laenge, vel: n.vel }));
    } else if (n.wdh !== undefined && n.wdh > 1) {
      const teil = Math.max(0.25, n.laenge) / n.wdh;
      zaehle(n.wdh, basis, teil);
      teile = Array.from({ length: n.wdh }, (_, h) => ({ b: basis + h * teil, nominal: n.beat + h * teil, laenge: teil, vel: n.vel }));
    } else { zaehle(1, basis, 1); teile = [{ b: basis, nominal: n.beat, laenge: n.laenge, vel: n.vel }]; }
    for (const t of teile) {
      if (groove && grooved?.(n.ton)) {                  // by the sixteenth the hit sounds on; a late hit stays inside the pass
        const g = grooveAt(groove, schrittIndex(ort + (t.nominal - n.beat), 0.25), t.vel);
        if (t.b < L - EPS) t.b = Math.min(t.b + g.shift, L - 0.01);
        t.vel = g.vel;
      }
      const start = Math.max(0, t.b);
      if (!(start < L - EPS)) continue;
      treffer.push({ start, ende: start + t.laenge, ton: n.ton, vel: t.vel, sperr: sperr(t.nominal) });
    }
  }
  treffer.sort((a, b) => a.start - b.start);
  if (gleitzeit) gleitzeitBahn(treffer, tf, gz!);
  return treffer;
  };
  // the hits in core beats (divided by tempo_faktor, rounded); ende is not clipped to the pass end
  const trefferKern = (erlaubt: (n: Note) => boolean, idx: number): THit[] => {
    const t = trefferZelle(erlaubt, idx);
    // TAKT: one voice per track, a hit ends at the next later start (RB-338 and the bass voice keep their overlap: the slide); a polyphonic
    // instrument rings until the next start of the same pitch
    let j = 0;
    const gleicher = klingt ? naechsterGleicherTon(t) : null;
    return t.map((h, i) => {
      let ende = h.ende;
      if (gleicher) {
        const n = gleicher[i];
        if (n !== undefined && ende > n.start + EPS) ende = n.start;
      } else if (!haeltUeberlappung(art)) {
        if (j <= i) j = i + 1;
        while (j < t.length && !(t[j].start > h.start + EPS)) j++;
        if (j < t.length && ende > t[j].start + EPS) ende = t[j].start;
      }
      const out: THit = { beat: rund(h.start / tf), laenge: rund((ende - h.start) / tf), ton: h.ton, vel: h.vel };
      if (h.sperr.length > 0) out.sperr = h.sperr.map((x): [number, number] => [x[0], x[1]]);
      return out;
    });
  };
  const baue = (erlaubt: (n: Note) => boolean, idx: number): MEreignis[] => {
  const treffer = trefferZelle(erlaubt, idx);
  // the starts per pitch, ascending (treffer is sorted): "does a hit of this pitch start at this beat" without scanning every hit
  const startsJeTon = new Map<number, number[]>();
  for (const t of treffer) { const l = startsJeTon.get(t.ton); if (l) l.push(t.start); else startsJeTon.set(t.ton, [t.start]); }
  const startetBei = (ton: number, beat: number): boolean => {
    const l = startsJeTon.get(ton);
    if (!l) return false;
    let lo = 0, hi = l.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (l[mid] < beat - EPS) lo = mid + 1; else hi = mid; }   // first start >= beat - EPS
    return lo < l.length && l[lo] <= beat + EPS;
  };

  // events: slide and tie (art 2) at the next start inside the pass, or at P when the note reaches into the first note of the next pass
  const ev: MEreignis[] = [];
  const ersterStart = treffer.length > 0 ? treffer[0].start : 0;
  let j = 0;                                             // the next hit whose start lies after the current one (starts only rise, so j only moves forward)
  const gleicher = klingt ? naechsterGleicherTon(treffer) : null;   // polyphonic: only the same pitch ends a note early
  for (let i = 0; i < treffer.length; i++) {
    const t = treffer[i];
    if (j <= i) j = i + 1;
    while (j < treffer.length && !(treffer[j].start > t.start + EPS)) j++;
    const naechster = gleicher ? gleicher[i] : j < treffer.length ? treffer[j] : undefined;
    ev.push(t.sperr.length > 0 ? [t.start, t.ton, t.vel, 1, t.sperr] : [t.start, t.ton, t.vel, 1]);
    // An overlap is a slide (late off, art 2) only on the RB-338 and the bass voice and only into another pitch: there the mono voice glides.
    // On a TAKT track a new trig cuts the old one (one voice per track), and a late off of the same pitch would end the new note at once; so every
    // other overlap ends the note with a plain off (art 0) at the next start, before the new note-on.
    const gleiterAn = (beat: number): boolean => haeltUeberlappung(art) && !startetBei(t.ton, beat);
    const gleiterNaht = (): boolean => haeltUeberlappung(art) && !startetBei(t.ton, ersterStart);
    if (naechster && t.ende > naechster.start + EPS) {
      ev.push(gleiterAn(naechster.start) ? [naechster.start, t.ton, 0, 2] : [naechster.start, t.ton, 0, 0]);
    } else if (!naechster && t.ende > L + ersterStart + EPS) {
      ev.push(gleiterNaht() ? [L, t.ton, 0, 2] : [L, t.ton, 0, 0]);
    } else { const o = Math.min(t.ende, L); ev.push([o, t.ton, 0, 0]); }
  }
  // Round the positions first, then order: float noise (1.1000000000000001 vs 1.1) must not decide between an off and an on of one beat.
  // The contract order: by beat, at equal beat art 0, then 1, then 2; else the written order (the sort is stable).
  const aus = ev.map((e) => { const out = [...e] as MEreignis; out[0] = rund(e[0] / tf); return out; });
  aus.sort((a, b) => a[0] - b[0] || a[3] - b[3]);
  return aus;
  };
  const samen = `${info.maschineId ?? ''}|${spurIndex}|${info.slot ?? ''}`;
  return { z, name, slot, quellen, kit: reglerAbbildung(art, m, z), samen, baue, treffer: trefferKern, zufall: richtung === 'rnd', passBeats: L };
}

/** Per hit (sorted by start) the first later hit of the same pitch that starts after it. */
function naechsterGleicherTon(treffer: Treffer[]): (Treffer | undefined)[] {
  const aus: (Treffer | undefined)[] = new Array(treffer.length);
  const spaeter = new Map<number, Treffer>(), gleichzeitig = new Map<number, Treffer>();   // pitch -> the nearest later start / the one at this start
  for (let i = treffer.length - 1; i >= 0; i--) {
    const t = treffer[i], g = gleichzeitig.get(t.ton);
    if (g && g.start > t.start + EPS) spaeter.set(t.ton, g);
    aus[i] = spaeter.get(t.ton);
    gleichzeitig.set(t.ton, t);
  }
  return aus;
}

// FNV-1a 32 plus the mixer of playback_ausrollen.ts (`hash32`, `zug`; kept identical, those are module-private there): one draw in [0, 1)
const hash32 = (t: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
};
const zug = (spur: string, note: string, k: number): number => {
  let t = (hash32(`${spur}|${note}|${k}`) + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ggt = (a: number, b: number): number => (b === 0 ? a : ggt(b, a % b));
const AB = /^(!?)([1-8]):([1-8])$/;
/** the `b` of an `a:b` / `!a:b` condition, else 0 */
// n/8 repeats after 8 passes, so it counts as a b of 8
const teiler = (bed: string | undefined): number => {
  const m = bed === undefined ? null : AB.exec(bed);
  return m ? Number(m[3]) : bed !== undefined && BED_BRUCH.test(bed) ? 8 : 0;
};

/** K of a row: lcm of every b, raised to a multiple >= 16 when a note has chance or a cell plays `rnd`; null when above MZ_SCHLEIFE_MAX */
export function berechneK(zellen: (MaschinenZelle | null)[]): number {
  let l = 1, chance = false;
  // like chance: a cell that plays rnd draws a new permutation per pass, so its passes must not repeat after K = 1
  const rnd = zellen.some((z) => z?.richtung === 'rnd' && (z.noten.length > 0 || Object.keys(z.zeilen ?? {}).length > 0));
  const cache = new Map<MaschinenZelle, Set<number>>();
  const ignoriert = (z: MaschinenZelle): Set<number> => { let e = cache.get(z); if (!e) cache.set(z, e = euklidTonMenge(z)); return e; };
  for (const z of zellen) for (const n of z?.noten ?? []) {
    if (z && ignoriert(z).has(n.ton)) continue;            // ignored by the euclid row of its pitch: it never sounds, so it needs no passes
    const b = teiler(n.bed);
    if (b > 0) l = l / ggt(l, b) * b;
    if (n.chance !== undefined) chance = true;
  }
  const K = chance || rnd ? Math.ceil(16 / l) * l : l;
  if (K > MZ_SCHLEIFE_MAX) {
    throw new MaschinenFehler('zu_viele_durchlaeufe',
      `the row needs ${K} passes (conditions a:b${chance ? ' and chance' : ''}${rnd ? ' and direction rnd' : ''}), at most ${MZ_SCHLEIFE_MAX}`);
  }
  return K;
}

type Variante = 'n' | 'f' | 'l';
/** the bed of a note in a pass (pass index idx, launch pass number idx + 1); pre and nei are the already evaluated values */
function bedWert(bed: string, idx: number, v: Variante, pre: boolean, nei: boolean): boolean {
  const br = BED_BRUCH.exec(bed);
  if (br) return BED_BRUCH_MUSTER[Number(br[1]) - 1][idx % 8] === 'x';                            // n fixed hits in 8 passes
  const ab = AB.exec(bed);
  if (ab) { const w = idx % Number(ab[3]) === Number(ab[2]) - 1; return ab[1] === '!' ? !w : w; }   // ((pass - 1) mod b) == a - 1
  const neg = bed.startsWith('!'), f = neg ? bed.slice(1) : bed;
  let w = true;
  if (f === 'pre') w = pre; else if (f === 'nei') w = nei; else if (f === '1st') w = idx === 0;
  else if (f === 'lst') w = v === 'l'; else if (f === 'fill') w = v === 'f';
  return neg ? !w : w;
}

interface NotenStand { pre: boolean[]; nei: boolean[]; chance: boolean[]; erg: boolean[] }
interface Bedingte { schritt: number; n: Note; stand: NotenStand }

/**
 * Evaluates the conditions of one track through all K + 1 pass indices (normal variant). pre: the last evaluated condition of the track before this
 * note in time, carried over the passes in order (einlauf, schleife[0..K-1]; the repeat reuses them). nei: the result of the last condition of the
 * track below at a step position <= this note's step in the same pass; none, or no cell below: false.
 */
function werteAus(v: Vorbereitet, K: number, unten: Bedingte[]): { stand: Map<Note, NotenStand>; bedingte: Bedingte[] } {
  const L = v.z.laenge_beats, sb = schrittBeats(v.z);
  const ignoriert = euklidTonMenge(v.z);   // the row's own notes of a euclid pitch never sound: their conditions evaluate nothing
  const zeit = v.z.noten.filter((n) => !ignoriert.has(n.ton) && n.beat < L - EPS && (n.bed !== undefined || n.chance !== undefined))
    .sort((a, b) => a.beat - b.beat);
  const stand = new Map<Note, NotenStand>();
  const bedingte: Bedingte[] = zeit.map((n) => {
    const st: NotenStand = { pre: [], nei: [], chance: [], erg: [] };
    stand.set(n, st);
    return { schritt: rund(schrittIndex(n.beat, sb) * sb), n, stand: st };
  });
  let letzte = false;                                       // the last evaluated condition of this track, false at the launch
  for (let idx = 0; idx <= K; idx++) {
    for (const b of bedingte) {
      let nei = false;
      for (const u of unten) if (u.schritt <= b.schritt) nei = u.stand.erg[idx]; else break;
      const ch = b.n.chance === undefined || zug(v.samen, `${rund(b.n.beat)}|${b.n.ton}`, idx) * 100 < b.n.chance;
      const r = (b.n.bed === undefined || bedWert(b.n.bed, idx, 'n', letzte, nei)) && ch;
      b.stand.pre[idx] = letzte; b.stand.nei[idx] = nei; b.stand.chance[idx] = ch; b.stand.erg[idx] = r;
      letzte = r;
    }
  }
  return { stand, bedingte };
}

/** The prepared cell of a living track per pass; `build` falls back to the stored cell where the variation would be refused (a full list, lane caps). */
function livingTrack(maschine: Maschine, base: Vorbereitet, i: number, info: MaschinenInfo, living: Living) {
  const memo = new Map<MaschinenZelle, Vorbereitet | null>([[base.z, base]]);
  return <T>(pass: number, build: (v: Vorbereitet) => T): T => {
    const z = living.cell(i, pass) ?? base.z;
    let v = memo.get(z);
    try {
      if (v === undefined) memo.set(z, v = vorbereiten(maschine, z, i, info));
      if (v) return build(v);
    } catch (e) {
      if (!(e instanceof MaschinenFehler) || z === base.z) throw e;
      memo.set(z, null);
    }
    return build(base);
  };
}

/** The condition state of a note: by the note itself, or for the copy of it in a variation by its id (a note the variation adds has none). */
const standVon = (stand: Map<Note, NotenStand>): ((n: Note) => NotenStand | undefined) => {
  let byId: Map<string, NotenStand> | null = null;
  return (n) => stand.get(n) ?? (stand.size === 0 ? undefined : (byId ??= new Map([...stand].map(([x, s]) => [x.id, s]))).get(n.id));
};

/**
 * Unrolls one row (one cell or null per track of the machine) into C1 streams. Throws MaschinenFehler with {grund, text} when a rule or cap is
 * violated (use pruefeMaschinenZeile for the non-throwing form). einlauf is pass index 0, schleife[j] pass index j + 1 (K entries); f and l are
 * written only when they differ from n.
 */
export function rolleZeileAus(maschine: Maschine, zellen: (MaschinenZelle | null)[], info: MaschinenInfo): { strom: (Strom | null)[]; K: number } {
  const baseK = berechneK(zellen);
  const living = info.life?.(zellen, baseK) ?? null;
  const K = living?.K ?? baseK;
  const byBeat = living !== null && passesByBeat(zellen);
  // by_beat: schleife[j] is pass j of the song, so it takes the variation of j; einlauf stays the pass of variation 0
  const lifePass = (idx: number): number => (byBeat && idx > 0 ? idx - 1 : idx);
  let unten: Bedingte[] = [];
  const strom = zellen.map((z, i): Strom | null => {
    if (z === null) { unten = []; return null; }
    const v = vorbereiten(maschine, z, i, info);
    const { stand, bedingte } = werteAus(v, K, unten);
    unten = bedingte;
    const hatBed = bedingte.length > 0;
    const von = standVon(stand);
    const erlaubt = (idx: number, va: Variante) => (n: Note): boolean => {
      const st = von(n);
      if (!st) return true;
      return (n.bed === undefined || bedWert(n.bed, idx, va, st.pre[idx], st.nei[idx])) && st.chance[idx];
    };
    const varied = living && living.cell(i, 0) !== null ? livingTrack(maschine, v, i, info, living) : null;
    const baue = (idx: number, va: Variante): MEreignis[] => {
      if (!varied) return v.baue(erlaubt(idx, va), idx);
      return varied(lifePass(idx), (w) => {
        const l = w.baue(erlaubt(idx, va), idx);
        if (w !== v && l.length > MZ_LISTE_MAX) throw new MaschinenFehler('zu_viele_ereignisse', 'variation');
        return l;
      });
    };
    const durchlaeufe: MPass[] = [];
    let summe = 0;
    let gleich: MEreignis[] | null = null;                 // without any condition every pass is the same list
    for (let idx = 0; idx <= K; idx++) {
      const pass: MPass = { n: gleich ? gleich.map((e) => [...e] as MEreignis) : baue(idx, 'n') };
      if (!hatBed && !v.zufall) { if (!varied) gleich = pass.n; }
      else {
        const sn = JSON.stringify(pass.n);
        for (const va of ['f', 'l'] as const) {
          const l = baue(idx, va);
          if (JSON.stringify(l) !== sn) pass[va] = l;
        }
      }
      for (const l of [pass.n, pass.f, pass.l]) {
        if (!l) continue;
        if (l.length > MZ_LISTE_MAX)
          throw new MaschinenFehler('zu_viele_ereignisse', `${v.name}${v.slot}: ${l.length} events in one pass, at most ${MZ_LISTE_MAX}`);
        summe += l.length;
      }
      if (summe > MZ_STROM_MAX) throw new MaschinenFehler('zu_viele_ereignisse', `${v.name}${v.slot}: ${summe} events in the stream, at most ${MZ_STROM_MAX}`);
      durchlaeufe.push(pass);
    }
    const out: Strom = { pass_beats: rund(v.passBeats / (z.tempo_faktor ?? 1)), ...(byBeat && varied ? { by_beat: 1 as const } : {}),
      einlauf: durchlaeufe[0], schleife: durchlaeufe.slice(1) };
    if (v.kit) out.regler = v.kit;
    return out;
  });
  return { strom, K };
}

/** The refusal of a row (`{grund, text}`) or null when it unrolls. Same arguments as rolleZeileAus. */
export function pruefeMaschinenZeile(maschine: Maschine, zellen: (MaschinenZelle | null)[], info: MaschinenInfo): MFund | null {
  try { rolleZeileAus(maschine, zellen, info); return null; } catch (e) {
    if (e instanceof MaschinenFehler) return { grund: e.grund, text: e.text };
    throw e;
  }
}

/**
 * Like rolleZeileAus, but the passes hold the hits (beat, laenge, ton, vel, locks) instead of on/off events: same K, same conditions and seeds,
 * f and l only when they differ from n. No event caps here. regler: the cell's kit as stored (omitted under perform).
 */
export function rolleZeileAusTreffer(maschine: Maschine, zellen: (MaschinenZelle | null)[],
  info: MaschinenInfo): { K: number; spuren: (TrefferStrom | null)[] } {
  const baseK = berechneK(zellen);
  const living = info.life?.(zellen, baseK) ?? null;
  const K = living?.K ?? baseK;
  const byBeat = living !== null && passesByBeat(zellen);
  let unten: Bedingte[] = [];
  const spuren = zellen.map((z, i): TrefferStrom | null => {
    if (z === null) { unten = []; return null; }
    const v = vorbereiten(maschine, z, i, info);
    const { stand, bedingte } = werteAus(v, K, unten);
    unten = bedingte;
    const hatBed = bedingte.length > 0;
    const von = standVon(stand);
    const erlaubt = (idx: number, va: Variante) => (n: Note): boolean => {
      const st = von(n);
      if (!st) return true;
      return (n.bed === undefined || bedWert(n.bed, idx, va, st.pre[idx], st.nei[idx])) && st.chance[idx];
    };
    const varied = living && living.cell(i, 0) !== null ? livingTrack(maschine, v, i, info, living) : null;
    const treffer = (idx: number, va: Variante): THit[] =>
      (varied ? varied(byBeat && idx > 0 ? idx - 1 : idx, (w) => w.treffer(erlaubt(idx, va), idx)) : v.treffer(erlaubt(idx, va), idx));
    const durchlaeufe: TPass[] = [];
    for (let idx = 0; idx <= K; idx++) {
      const pass: TPass = { n: treffer(idx, 'n') };
      if (hatBed) {
        const sn = JSON.stringify(pass.n);
        for (const va of ['f', 'l'] as const) {
          const l = treffer(idx, va);
          if (JSON.stringify(l) !== sn) pass[va] = l;
        }
      }
      durchlaeufe.push(pass);
    }
    const out: TrefferStrom = { pass_beats: rund(v.passBeats / (z.tempo_faktor ?? 1)), ...(byBeat && varied ? { by_beat: 1 as const } : {}),
      einlauf: durchlaeufe[0], schleife: durchlaeufe.slice(1) };
    if (!maschine.perform && z.regler) out.regler = { ...z.regler };
    return out;
  });
  return { K, spuren };
}

/** D5: the length of one pass of a row in core beats: laenge_steps quarter beats, else the longest pass of its cells (pass length of the direction
 *  / tempo_faktor), else 4 */
export function masterBeats(maschine: Maschine, zellen: (MaschinenZelle | null)[]): number {
  if (maschine.laenge_steps !== undefined) return maschine.laenge_steps * 0.25;
  let best = 0;
  for (const z of zellen) if (z) best = Math.max(best, passBeatsZelle(z) / (z.tempo_faktor ?? 1));
  return best > 0 ? best : 4;
}
