// RAWLINE task 18: a machine cell as a MIDI file and back (spec 3.2, "MIDI hinaus / herein"). Pure: no file, no project access. The file itself is written
// and read by the existing writer and reader (smf.ts); the routes in areas/live/machine_midi_route.ts do the I/O.
//   out  accent = velocity 127, else 100; slide = the note reaches over the start of the next one (profile `slideZiel`, rawline: when the NEXT note carries
//        the slide lock, as the voice glides on the locked note; else when the note itself carries it); a loop roll (`schleife`) is not expanded: the source
//        note is one note and the notes the roll covers (silent in the cell) are left out
//   in   velocity >= 120 = accent (lane `acc` 1, and velocity 127 where the profile reads the velocity), an overlap with the next start = slide
// (the lock on the next note with `slideZiel`), starts are quantised to the step rate of the cell; the profile lanes are written anew (a point on every note)
import type { MaschinenZelle, Note } from './model_types.ts';
import { schrittBeats, zellenSchritte } from './machine_direction.ts';
import { SCHLEIFE_BEREICH } from './machine_ausrollen.ts';
import { AKZENT_AB, AKZENT_VEL, gleicheBassBahnenAb, type BassProfil } from './machine_bass_punkte.ts';
import { NOTEN_GATE } from './machine_random.ts';
import { schreibeSmf, type SmfDatei, type SmfSchreibNote } from './smf.ts';
import { teilZuBeats } from './midi_import.ts';

export type MidiNote = SmfSchreibNote;
/** Velocities of the file: 100 for a plain step, AKZENT_VEL for an accent. A velocity from this value up is read as an accent on the way in. */
export const MIDI_VEL = 100;
export const MIDI_AKZENT_AB = 120;
/** The most notes one import takes, and the longest cell (the model's limit, model_check_parts.ts). */
export const MIDI_NOTEN_MAX = 2000;
export const ZELLE_MAX_BEATS = 32;

const EPS = 1e-6;
const rund = (x: number): number => Math.round(x * 1e9) / 1e9;
type Lane = { ziel: string; punkte: { beat: number; wert: number; form?: string }[] };
const laneVon = (z: { huellkurven?: unknown }, k: number): Lane | undefined => ((z.huellkurven ?? []) as Lane[]).find((h) => h.ziel === `geraet.k${k}`);
const hatBahn = (z: MaschinenZelle, p: BassProfil, alias: string, beat: number): boolean => {
  const b = p.bahnen.find((x) => x.alias === alias);
  const q = b ? laneVon(z, b.k)?.punkte.find((x) => Math.abs(x.beat - beat) < EPS) : undefined;
  return !!q && q.wert >= AKZENT_AB;
};

/** The notes of a cell as a MIDI part in cell beats (the grid and the step rate stay in the beats). */
export function zelleZuMidiNoten(zelle: MaschinenZelle, profil: BassProfil): MidiNote[] {
  const sb = schrittBeats(zelle);
  const alle = [...zelle.noten].sort((a, b) => a.beat - b.beat || a.ton - b.ton);
  const stumm = new Set<Note>();
  for (const q of alle) {   // in time order, so a covered source (silent) covers nothing
    if (q.schleife === undefined || stumm.has(q)) continue;
    const ende = q.beat + SCHLEIFE_BEREICH[q.schleife].schritte * sb;
    for (const r of alle) if (r !== q && r.beat > q.beat + EPS && r.beat < ende - EPS) stumm.add(r);
  }
  const hoerbar = alle.filter((n) => !stumm.has(n));
  // profile `slideZiel`: the last note reaches over the seam only into a first note that carries the lock (a slide over the seam); else it is a plain gate
  const naht = (n: Note, i: number): number => {
    if (!profil.slideZiel || i !== hoerbar.length - 1 || hoerbar.length < 2) return n.laenge;
    const erste = hoerbar[0];
    const reicht = n.beat + n.laenge > zelle.laenge_beats + erste.beat + EPS;
    return reicht && !hatBahn(zelle, profil, 'slide', erste.beat) ? rund(sb * NOTEN_GATE) : n.laenge;
  };
  return hoerbar.map((n, i) => {
    const naechste = hoerbar.slice(i + 1).find((x) => x.beat > n.beat + EPS);
    const gleitet = naechste !== undefined && hatBahn(zelle, profil, 'slide', profil.slideZiel ? naechste.beat : n.beat);
    return {
      beat: n.beat, ton: n.ton,
      vel: hatBahn(zelle, profil, 'acc', n.beat) || (profil.akzentVelocity === true && n.vel >= MIDI_AKZENT_AB) ? AKZENT_VEL : MIDI_VEL,
      laenge: gleitet ? rund(naechste!.beat - n.beat + sb * NOTEN_GATE) : naht(n, i),
    };
  });
}

/** The cell as a standard MIDI file with one part (named like the cell). */
export function zelleZuSmf(zelle: MaschinenZelle, profil: BassProfil, o: { titel: string; tempo_bpm: number; taktart: [number, number] }): Uint8Array {
  return schreibeSmf({ ...o, teile: [{ name: zelle.name, noten: zelleZuMidiNoten(zelle, profil) }] });
}

/** The notes of a parsed file in beats: the first melodic part with notes (the drum channel only when nothing else is there). */
export function smfZuMidiNoten(d: SmfDatei): { noten: MidiNote[]; hinweise: string[] } {
  const hinweise: string[] = [];
  const melodisch = d.teile.filter((t) => t.kanal !== 9);
  const teil = melodisch[0] ?? d.teile[0];
  if (!teil) return { noten: [], hinweise };
  if (d.teile.length > 1) hinweise.push(`the file has ${d.teile.length} parts; only the first one with notes is taken`);
  return { noten: teilZuBeats(d, teil), hinweise };
}

export interface ImportKontext {
  profil: BassProfil; neueId: () => string;
  /** the fields of a new cell (id, name, colour) when the slot is empty */
  zelleBasis?: { id: string; name: string; farbe: number };
}

/** The cell after an import: `alt` is the cell in the slot (its fields, length and step rate stay) or null. Two notes on one step: the first stays. A note
 *  beyond the cell is dropped. A new cell is as long as its last step needs, in whole bars up to ZELLE_MAX_BEATS. */
export function midiNotenZuZelle(alt: MaschinenZelle | null, noten: readonly MidiNote[], k: ImportKontext): MaschinenZelle {
  const z: MaschinenZelle = alt
    ? structuredClone(alt)
    : { ...(k.zelleBasis ?? { id: 'zelle1', name: 'MIDI', farbe: 0 }), art: 'midi', laenge_beats: 4, noten: [] };
  const sb = schrittBeats(z);
  const roh = [...noten].sort((a, b) => a.beat - b.beat || a.ton - b.ton);
  if (!alt) {
    const letzter = roh.length ? Math.round(roh[roh.length - 1].beat / sb) * sb : 0;
    z.laenge_beats = Math.min(ZELLE_MAX_BEATS, Math.max(4, Math.ceil((letzter + sb - EPS) / 4) * 4));
  }
  const laenge = z.laenge_beats, schritte = zellenSchritte(z);
  // one note per step, the first (lowest pitch at an equal start) stays
  const stehen: { q: MidiNote; schritt: number }[] = [];
  for (const q of roh) {
    const schritt = Math.round(q.beat / sb);
    if (schritt < 0 || schritt >= schritte) continue;
    if (stehen.length && stehen[stehen.length - 1].schritt === schritt) continue;
    stehen.push({ q, schritt });
  }
  z.noten = stehen.map(({ q, schritt }, i) => {
    const beat = rund(schritt * sb), nach = stehen[i + 1];
    const gleitet = nach !== undefined && q.beat + q.laenge > nach.q.beat + EPS;
    const rest = laenge - beat;
    const lang = gleitet ? rund(nach!.schritt * sb - beat + sb * NOTEN_GATE) : Math.min(q.laenge, nach ? nach.schritt * sb - beat : rest);
    const acc = q.vel >= MIDI_AKZENT_AB;
    const vel = acc && k.profil.akzentVelocity ? AKZENT_VEL : Math.min(127, Math.max(1, Math.round(q.vel)));
    return { id: k.neueId(), beat, laenge: Math.max(1 / 480, Math.min(rund(lang), rest)), ton: q.ton, vel, _acc: acc, _slide: gleitet } as Note;
  });
  // the lanes of the profile are written anew: a point on every note, neutral, then the accents and slides the file carried
  const eigene = new Set(k.profil.bahnen.map((b) => `geraet.k${b.k}`));
  const rest = ((z.huellkurven ?? []) as Lane[]).filter((h) => !eigene.has(h.ziel));
  if (rest.length) z.huellkurven = rest as MaschinenZelle['huellkurven']; else delete z.huellkurven;
  const marken = z.noten as (Note & { _acc: boolean; _slide: boolean })[];
  gleicheBassBahnenAb(z, marken.map((n) => n.beat), [], k.profil.bahnen);
  marken.forEach((n, i) => {
    // `slideZiel`: the lock goes on the note the overlap reaches into, i.e. on the one after the note that overlaps
    const slide = k.profil.slideZiel ? marken[i - 1]?._slide === true : n._slide;
    for (const [alias, an] of [['acc', n._acc], ['slide', slide]] as const) {
      const b = k.profil.bahnen.find((x) => x.alias === alias);
      const punkt = b ? laneVon(z, b.k)?.punkte.find((x) => Math.abs(x.beat - n.beat) < EPS) : undefined;
      if (punkt && an) punkt.wert = 1;
    }
  });
  for (const n of marken) { delete (n as Partial<typeof n>)._acc; delete (n as Partial<typeof n>)._slide; }
  return z;
}
