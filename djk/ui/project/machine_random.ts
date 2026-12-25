// RAWLINE task 17: random patterns and mutation for the cells of a bass track (spec 3.2 and 5, [D20]). Pure: no project access, no I/O; the commands
// `maschine_zufall` and `maschine_mutiere` (commands_machine.ts) call it with a copy of the cell. The same seed gives the same cell, byte for byte.
//   zufallsMuster   the plan of one pass: per step a rest or a note (pitch, octave), an accent and a slide, drawn in a fixed order from the seed, so the
//                   three modes read the same plan and only apply their part (noten: notes, akzente: accent and slide, alles: both)
//   zufallsZelle    applies the plan to a cell; mutierteZelle changes about `staerke` of the steps by one small step each
// The step grid is the cell's own (`schritt`, zellenSchritte). Mutate leaves a step covered by the loop roll (`schleife`) of an earlier note untouched (a
// covered source covers nothing). Random in the modes `noten` and `alles` writes the notes anew: their `schleife`, chance, condition and retrig are dropped
// by design; `akzente` keeps every note as it is.
import type { MaschinenZelle, Note, Tonart } from './model_types.ts';
import { zellenSchritte, schrittBeats } from './machine_direction.ts';
import { SCHLEIFE_BEREICH } from './machine_ausrollen.ts';
import { AKZENT_AB, AKZENT_VEL, bassNeutral, gleicheBassBahnenAb, type BassProfil } from './machine_bass_punkte.ts';
import { klassen } from '../public/harmonie.js';

/** [D20], compared with ZUFALL_D20 of rawline_vorgaben.py by a test: share of rests per step, of accents, slides and octave shifts per note, and of the
 *  steps one mutation changes. default [D20], not measured at a device. */
export const ZUFALL_D20 = { accent: 0.25, slide: 0.15, pause: 0.20, oktave: 0.15, mutieren: 0.20 } as const;
export const ZUFALL_MODI = ['noten', 'akzente', 'alles'] as const;
export type ZufallsModus = (typeof ZUFALL_MODI)[number];
/** Minor pentatonic above the root, semitones: the pitches without a studio key. */
export const MOLL_PENTATONIK: readonly number[] = [0, 3, 5, 7, 10];
/** The pitch the pool starts on (C2 as the lowest root, a bass range; the root of the cell is added to it). Default of the plan, not a table value. */
export const ANKER = 36;
/** The gate of a random note in steps; a slide note reaches half a step into the next one. */
export const NOTEN_GATE = 0.5;

const EPS = 1e-6;
const rund = (x: number): number => Math.round(x * 1e9) / 1e9;
const pk = (ton: number): number => ((ton % 12) + 12) % 12;

/** The generator behind every draw (mulberry32): a uniform in [0, 1) per call, fixed by the seed. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One step of a plan. `okt` is the octave shift already inside `ton`. */
export interface Schritt { an: boolean; ton: number; okt: -1 | 0 | 1; acc: boolean; slide: boolean }
export interface MusterOptionen { schritte: number; tonvorrat: readonly number[]; wurzelErzwingen?: boolean }

/** The plan of one pass. Every step draws its five numbers (rest, pitch, octave, accent, slide) in this order whether it sounds or not, so the plan of one
 *  seed does not depend on the mode. With `wurzelErzwingen` the first note is the root (the first pitch of the pool). The last note never slides. */
export function zufallsMuster(seed: number, modus: ZufallsModus, o: MusterOptionen): Schritt[] {
  if (!(ZUFALL_MODI as readonly string[]).includes(modus)) throw new Error(`modus: one of ${ZUFALL_MODI.join(' ')} expected`);
  const r = prng(seed);
  const pool = o.tonvorrat;
  let erster = true;
  const plan: Schritt[] = [];
  for (let i = 0; i < o.schritte; i++) {
    const [rP, rT, rO, rA, rS] = [r(), r(), r(), r(), r()];
    const an = rP >= ZUFALL_D20.pause;
    let idx = Math.min(pool.length - 1, Math.floor(rT * pool.length));
    if (an && erster && o.wurzelErzwingen) idx = 0;
    if (an) erster = false;
    let okt: -1 | 0 | 1 = rO < ZUFALL_D20.oktave ? (rO < ZUFALL_D20.oktave / 2 ? -1 : 1) : 0;
    if (pool[idx] + 12 * okt < 0 || pool[idx] + 12 * okt > 127) okt = 0;
    plan.push({ an, ton: pool[idx] + 12 * okt, okt, acc: rA < ZUFALL_D20.accent, slide: rS < ZUFALL_D20.slide });
  }
  for (let i = plan.length - 1; i >= 0; i--) if (plan[i].an) { plan[i].slide = false; break; }
  return plan;
}

/** The pitch pool of one octave: the pitches of the studio key from ANKER up, else the minor pentatonic above `wurzel` (a pitch class). */
export function tonvorrat(wurzel: number, tonart?: Tonart): number[] {
  if (tonart) {
    const k = klassen(tonart) as Set<number>;
    return Array.from({ length: 12 }, (_, i) => ANKER + i).filter((t) => k.has(pk(t)));
  }
  return MOLL_PENTATONIK.map((s) => ANKER + pk(wurzel) + s);
}
/** Every pitch 0..127 of the same key (the pool of a mutation, which may step beyond one octave). */
export function tonLeiter(wurzel: number, tonart?: Tonart): number[] {
  const k: Set<number> = tonart ? (klassen(tonart) as Set<number>) : new Set(MOLL_PENTATONIK.map((s) => pk(wurzel + s)));
  return Array.from({ length: 128 }, (_, t) => t).filter((t) => k.has(pk(t)));
}
/** The root of a cell: the pitch class of its first note, C for a cell without notes. */
const wurzelVon = (z: { noten: Note[] }): number => (z.noten.length === 0 ? 0 : pk([...z.noten].sort((a, b) => a.beat - b.beat)[0].ton));

export interface ZufallsKontext { profil: BassProfil; tonart?: Tonart; neueId: () => string }

type Lane = { ziel: string; punkte: { beat: number; wert: number; form?: string }[] };
const bahnDef = (k: ZufallsKontext, alias: string) => k.profil.bahnen.find((b) => b.alias === alias);
function punktBei(z: MaschinenZelle, knopf: number, beat: number): { beat: number; wert: number } | undefined {
  const l = ((z.huellkurven ?? []) as unknown as Lane[]).find((h) => h.ziel === `geraet.k${knopf}`);
  return l?.punkte.find((q) => Math.abs(q.beat - beat) < EPS);
}
function istAn(z: MaschinenZelle, k: ZufallsKontext, alias: string, beat: number): boolean {
  const b = bahnDef(k, alias);
  const q = b ? punktBei(z, b.k, beat) : undefined;
  return !!q && q.wert >= AKZENT_AB;
}
function setzeAn(z: MaschinenZelle, k: ZufallsKontext, alias: string, beat: number, an: boolean): void {
  const b = bahnDef(k, alias);
  const q = b ? punktBei(z, b.k, beat) : undefined;
  if (b && q) q.wert = an ? 1 : bassNeutral(b);
}
/** Whether the note slides into the next one. The lane value sits on that note, or with the profile flag `slideZiel` (rawline) on the note it reaches into
 *  (the voice glides on the locked note). */
function gleitetVor(z: MaschinenZelle, k: ZufallsKontext, no: Note): boolean {
  if (!k.profil.slideZiel) return istAn(z, k, 'slide', no.beat);
  const nach = naechste(z, no.beat);
  return nach !== undefined && istAn(z, k, 'slide', nach.beat);
}
/** Sets the slide of a note that slides into the next one (see `gleitetVor`); a note without a next one cannot slide, a lock on a first note stays off. */
function setzeGleiten(z: MaschinenZelle, k: ZufallsKontext, no: Note, an: boolean): void {
  if (!k.profil.slideZiel) { setzeAn(z, k, 'slide', no.beat, an); return; }
  const nach = naechste(z, no.beat);
  if (nach) setzeAn(z, k, 'slide', nach.beat, an);
}
/** Profile `slideZiel`: a first note has nothing to glide from, so its lock is off (the last note never slides over the seam either). */
function erstesOhneSlide(z: MaschinenZelle, k: ZufallsKontext): void {
  if (k.profil.slideZiel && z.noten.length > 0) setzeAn(z, k, 'slide', Math.min(...z.noten.map((n) => n.beat)), false);
}
/** Profile `slideZiel`: the last note may reach over the seam only into a first note that carries the lock (a slide over the seam); else it is cut to a
 *  plain gate. The random and mutate modes clear the lock of the first note, so after them no note reaches over the seam. */
function nahtKappen(z: MaschinenZelle, k: ZufallsKontext, sb: number): void {
  if (!k.profil.slideZiel || z.noten.length < 2) return;
  const n = [...z.noten].sort((a, b) => a.beat - b.beat), erste = n[0], letzte = n[n.length - 1];
  if (letzte.beat + letzte.laenge > z.laenge_beats + erste.beat + EPS && !istAn(z, k, 'slide', erste.beat)) letzte.laenge = rund(sb * NOTEN_GATE);
}
/** Mutate keeps a valid slide over the seam (lock on the first note and the last note reaching over) and repairs the half-pairs: the lock without the
 *  overlap is cleared, the overlap without the lock is cut. */
function nahtAbgleichen(z: MaschinenZelle, k: ZufallsKontext, sb: number): void {
  if (!k.profil.slideZiel) return;
  if (z.noten.length < 2) { erstesOhneSlide(z, k); return; }
  const n = [...z.noten].sort((a, b) => a.beat - b.beat), erste = n[0], letzte = n[n.length - 1];
  const reicht = letzte.beat + letzte.laenge > z.laenge_beats + erste.beat + EPS;
  if (reicht && !istAn(z, k, 'slide', erste.beat)) letzte.laenge = rund(sb * NOTEN_GATE);
  else if (!reicht) setzeAn(z, k, 'slide', erste.beat, false);
}
const sortiere = (z: MaschinenZelle): void => { z.noten.sort((a, b) => a.beat - b.beat); };
/** The note that starts next after `beat` (the voice glides into it), if any. */
const naechste = (z: MaschinenZelle, beat: number): Note | undefined => z.noten.find((n) => n.beat > beat + EPS);
const akzentVel = (k: ZufallsKontext): boolean => k.profil.akzentVelocity === true;

/** Writes the velocity that belongs to the accent: 127 on an accent where the voice reads the velocity, back to 100 when the accent goes. */
function setzeVel(n: Note, k: ZufallsKontext, jetzt: boolean, vorher: boolean): void {
  if (!akzentVel(k)) return;
  if (jetzt) n.vel = AKZENT_VEL; else if (vorher) n.vel = 100;
}
/** Slide on a note means it reaches half a gate into the next start; no slide gives it back its gate. A note that has no next start cannot slide. */
function setzeLaenge(z: MaschinenZelle, n: Note, sb: number, gleitet: boolean): void {
  const nach = naechste(z, n.beat);
  const gate = rund(sb * NOTEN_GATE);
  n.laenge = gleitet && nach ? rund(nach.beat - n.beat + gate) : gate;
}

// the step rules of random and mutate, shared with the living layer (machine_life_rules.ts): one meaning of accent, slide and seam
export { istAn, setzeAn, gleitetVor, setzeGleiten, setzeVel, nahtKappen, naechste };

/** The cell after `maschine_zufall`: `noten` draws new notes (accent and slide values stay on the steps that keep a note), `akzente` keeps every note and
 *  draws accent and slide, `alles` draws both. Cell fields other than the notes and the profile lanes stay. */
export function zufallsZelle(zelle: MaschinenZelle, seed: number, modus: ZufallsModus, k: ZufallsKontext): MaschinenZelle {
  const z = structuredClone(zelle);
  const sb = schrittBeats(z), n = zellenSchritte(z);
  const plan = zufallsMuster(seed, modus, { schritte: n, tonvorrat: tonvorrat(wurzelVon(z), k.tonart), wurzelErzwingen: !k.tonart });
  if (modus === 'akzente') {
    sortiere(z);
    gleicheBassBahnenAb(z, z.noten.map((no) => no.beat), [], k.profil.bahnen);
    z.noten.forEach((no, j) => {
      const s = plan[Math.min(n - 1, Math.max(0, Math.round(no.beat / sb)))];
      const accVor = istAn(z, k, 'acc', no.beat), slideVor = gleitetVor(z, k, no);
      const slide = s.slide && j + 1 < z.noten.length;
      setzeAn(z, k, 'acc', no.beat, s.acc);
      setzeGleiten(z, k, no, slide);
      setzeVel(no, k, s.acc, accVor);
      if (slide && !slideVor) setzeLaenge(z, no, sb, true);
      else if (!slide && slideVor) no.laenge = Math.min(no.laenge, rund(sb * NOTEN_GATE));
    });
    erstesOhneSlide(z, k);
    nahtKappen(z, k, sb);
    return z;
  }
  const alt = z.noten.map((no) => no.beat);
  z.noten = plan.flatMap((s, i) => (s.an ? [{ id: k.neueId(), beat: rund(i * sb), laenge: rund(sb * NOTEN_GATE), ton: s.ton, vel: 100 }] : []));
  gleicheBassBahnenAb(z, z.noten.map((no) => no.beat), alt, k.profil.bahnen);
  z.noten.forEach((no, j) => {
    const s = plan[Math.round(no.beat / sb)];
    if (modus === 'alles') { setzeAn(z, k, 'acc', no.beat, s.acc); setzeGleiten(z, k, no, s.slide && j + 1 < z.noten.length); }
    setzeVel(no, k, istAn(z, k, 'acc', no.beat), false);
  });
  erstesOhneSlide(z, k);
  for (const no of z.noten) setzeLaenge(z, no, sb, gleitetVor(z, k, no));
  nahtKappen(z, k, sb);
  return z;
}

type Op = 'ton' | 'acc' | 'slide' | 'okt' | 'weg' | 'neu';
const OP_GEWICHT: Readonly<Record<Exclude<Op, 'neu'>, number>> = { ton: 0.4, acc: 0.2, slide: 0.1, okt: 0.1, weg: 0.2 };

/** The cell after `maschine_mutiere`: about `staerke` of its steps (20 %, at least one) each change by one small step: a neighbour pitch of the key, an
 *  octave, the accent or the slide, a note removed, or a note added on a rest. The other steps and all other cell fields stay; every note keeps a point in
 *  every lane of the profile. Steps covered by a loop roll are not chosen. */
export function mutierteZelle(zelle: MaschinenZelle, seed: number, staerke: number, k: ZufallsKontext): MaschinenZelle {
  const z = structuredClone(zelle);
  const r = prng((seed + 0x5bd1e995) >>> 0);
  const sb = schrittBeats(z), n = zellenSchritte(z);
  const leiter = tonLeiter(wurzelVon(z), k.tonart);
  const nachbar = (ton: number, richtung: 1 | -1): number => {
    const i = leiter.indexOf(ton);
    if (i >= 0) return leiter[i + richtung] ?? leiter[i - richtung];
    const nah = [...leiter].sort((a, b) => Math.abs(a - ton) - Math.abs(b - ton) || a - b);
    return nah[0];
  };
  sortiere(z);
  const imSchritt = (i: number): Note | undefined => z.noten.find((no) => Math.abs(no.beat - i * sb) < EPS);
  const verdeckt = new Set<number>();
  for (const no of z.noten) {
    const i = Math.round(no.beat / sb);
    if (no.schleife !== undefined && !verdeckt.has(i)) for (let j = i + 1; j < i + SCHLEIFE_BEREICH[no.schleife].schritte && j < n; j++) verdeckt.add(j);
  }
  const frei = Array.from({ length: n }, (_, i) => i).filter((i) => !verdeckt.has(i));
  const anzahl = Math.min(frei.length, Math.max(1, Math.round(staerke * n)));
  for (let i = 0; i < anzahl; i++) { const j = i + Math.floor(r() * (frei.length - i)); [frei[i], frei[j]] = [frei[j], frei[i]]; }
  const gewaehlt = frei.slice(0, anzahl).sort((a, b) => a - b);

  const neuBeats: number[] = [], wegBeats: number[] = [], spaeter: { beat: number; op: 'acc' | 'slide' }[] = [];
  for (const i of gewaehlt) {
    const no = imSchritt(i);
    const richtung: 1 | -1 = r() < 0.5 ? -1 : 1;
    if (!no) {
      const davor = [...z.noten].reverse().find((x) => x.beat < i * sb - EPS);
      const ton = nachbar(davor ? davor.ton : ANKER + wurzelVon(z), richtung);
      const neuNote: Note = { id: k.neueId(), beat: rund(i * sb), laenge: rund(sb * NOTEN_GATE), ton, vel: 100 };
      z.noten.push(neuNote); neuBeats.push(neuNote.beat);
      sortiere(z);
      continue;
    }
    const gew = Object.entries(OP_GEWICHT) as [Exclude<Op, 'neu'>, number][];
    const nach = naechste(z, no.beat);
    // the lock of a rawline slide sits on the next note: a note under a loop roll is not touched
    const moeglich = gew.filter(([op]) => op !== 'slide' || (nach && !(k.profil.slideZiel && verdeckt.has(Math.round(nach.beat / sb)))));
    let x = r() * moeglich.reduce((s, [, w]) => s + w, 0);
    const op = moeglich.find(([, w]) => (x -= w) < 0)?.[0] ?? 'ton';
    if (op === 'ton') no.ton = nachbar(no.ton, richtung);
    else if (op === 'okt') no.ton = no.ton + 12 * richtung > 127 || no.ton + 12 * richtung < 0 ? no.ton - 12 * richtung : no.ton + 12 * richtung;
    else if (op === 'weg') { z.noten.splice(z.noten.indexOf(no), 1); wegBeats.push(no.beat); }
    else spaeter.push({ beat: no.beat, op });
  }
  gleicheBassBahnenAb(z, neuBeats, wegBeats, k.profil.bahnen);
  for (const { beat, op } of spaeter) {
    const no = z.noten.find((x) => Math.abs(x.beat - beat) < EPS)!;
    if (op === 'slide' && naechste(z, beat)) {
      const an = !gleitetVor(z, k, no);
      setzeGleiten(z, k, no, an);
      setzeLaenge(z, no, sb, an);
    } else {
      const an = !istAn(z, k, 'acc', beat);   // a slide whose next note went away falls back to the accent
      setzeAn(z, k, 'acc', beat, an);
      setzeVel(no, k, an, !an);
    }
  }
  for (const no of z.noten) if (neuBeats.includes(no.beat)) setzeVel(no, k, istAn(z, k, 'acc', no.beat), false);
  if (k.profil.slideZiel) {
    // a note added or removed changes who touches whom: the pairs around it get the overlap their lock says
    // (lock on the target = reach over, else a plain gate)
    sortiere(z);
    for (const t of [...neuBeats, ...wegBeats]) {
      const davor = [...z.noten].reverse().find((x) => x.beat < t - EPS);
      for (const no of [davor, z.noten.find((x) => Math.abs(x.beat - t) < EPS)]) {
        if (no && !verdeckt.has(Math.round(no.beat / sb))) setzeLaenge(z, no, sb, gleitetVor(z, k, no));   // a step under a loop roll stays untouched
      }
    }
    nahtAbgleichen(z, k, sb);
  }
  return z;
}
