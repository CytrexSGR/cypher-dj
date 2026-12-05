// Judgement view (proj_analyse urteil): the checks that read the notes of the project, not the audio: the key clash of a track against the project key
// and the micro timing of the drums against their grid (1/16, or 1/32 or triplets when the notes are written on those). Pure functions, no I/O.
import type { MidiClip, Projekt, Spur, Tonart } from './model.ts';
import { fuerAusgerollteNoten } from './playback_ausrollen.ts';
import { TON_NAMEN, klassen } from '../public/harmonie.js';
import type { Block, Roh } from './ear_contract.ts';
import { bpmBei } from '../public/production/tempo_map.js';
import type { TempoEintrag } from './tempo_rechnung.ts';
import { SCHLAG_ROLLEN, SLICE_GERAET, TON_ROLLEN, type Rolle } from './ear_roles.ts';

/** `beat` is where the note sounds (swing, per-note offset, repeats and mirrored passes included), `raster` is where it is written on the grid (no swing,
 *  no per-note offset): the micro timing is the difference of the two. */
export interface AbsNote { beat: number; raster: number; laenge: number; ton: number }
const SECHZEHNTEL = 0.25;   // beats
const EPS = 1e-9;

/** The notes of a track that sound in [von, bis), at absolute beats, read through the playback unrolling of the project (wiedergabe_ausrollen): loop
 *  copies, row length, row swing, mirrored passes, chance, repeats and per-note offsets are applied the way the player and the render apply them, a note
 *  that never sounds is not in the list, a resting clip plays nothing. */
export function absNoten(s: Pick<Spur, 'clips'>, von: number, bis: number): AbsNote[] {
  const aus: AbsNote[] = [];
  for (const c of s.clips) {
    if (c.art !== 'midi' || c.ruht || !(c.laenge_beats > 0)) continue;
    // the same clip without swing and per-note offset: the position each hit has on the grid (same ids, same chance draws)
    const zeilen = c.zeilen
      ? Object.fromEntries(Object.entries(c.zeilen).map(([t, z]) => { const { swing: _swing, ...rest } = z; return [t, rest]; })) : undefined;
    const glatt: MidiClip = { ...c, zeilen, noten: c.noten.map((n) => { const { versatz: _versatz, ...rest } = n; return rest; }) };
    const raster = new Map<string, number>();
    fuerAusgerollteNoten(glatt, (id, beat) => { raster.set(id, beat); });
    fuerAusgerollteNoten(c, (id, beat, laenge, n) => {
      if (beat < von - EPS || beat >= bis - EPS) return;
      aus.push({ beat, raster: raster.get(id) ?? beat, laenge, ton: n.ton });
    });
  }
  return aus.sort((x, y) => x.beat - y.beat);
}

/** The fundamentals (Hz, MIDI standard A4 = 69 = 440 Hz) of the distinct notes a pitched track plays in [von, bis); none for a kit track, whose note
 *  numbers pick samples, not pitches. The resonance hint leaves a peak on one of them out. */
export function grundtoeneHz(s: Pick<Spur, 'clips' | 'geraet'>, von: number, bis: number): number[] {
  if (s.geraet?.art === 'intern' && s.geraet.name === 'kit') return [];
  return [...new Set(absNoten(s, von, bis).map((n) => n.ton))].sort((a, b) => a - b).map((ton) => 440 * 2 ** ((ton - 69) / 12));
}

/** The key of the project at a beat: the harmony lane entry in force, else the project key; null = none. */
export function tonartBei(p: Pick<Projekt, 'tonart' | 'harmonie'>, beat: number): Tonart | null {
  let k: Tonart | null = p.tonart ?? null;
  for (const e of p.harmonie?.eintraege ?? []) {
    if (e.beat > beat + EPS) break;
    k = { grundton: e.grundton, skala: e.skala };
  }
  return k;
}

/** Whether the notes of this track are checked against the key: a pitched instrument track without a Scale or Chord stage (those stages bend the pitches). */
export function tonPruefbar(s: Spur, rolle: Rolle): boolean {
  const g = s.geraet;
  const schlagGeraet = g?.art === 'intern' && (g.name === 'kit' || g.name === 'bk' && SLICE_GERAET.test(g.graph));
  if (s.art !== 'instrument' || !TON_ROLLEN.includes(rolle) || schlagGeraet) return false;
  const m = s.midi;
  return !(m && !m.aus && (m.skala || m.akkord));
}

const pk = (ton: number): number => ((ton % 12) + 12) % 12;

/** The key clash findings of one track, one per section with at least 3 notes of which 15 percent or more of the note time lies outside the key. */
export function tonartClash(p: Projekt, s: Spur, rolle: Rolle, bloecke: readonly Block[], text: (k: Tonart) => string): Roh[] {
  if (!tonPruefbar(s, rolle)) return [];
  const aus: Roh[] = [];
  for (const b of bloecke) {
    const noten = absNoten(s, b.von, b.bis);
    if (noten.length < 3) continue;
    let gesamt = 0, draussen = 0, zahl = 0;
    const fremd = new Set<number>();
    let schluessel: Tonart | null = null;
    for (const n of noten) {
      const k = tonartBei(p, n.beat);
      if (!k) continue;
      schluessel ??= k;
      const l = Math.max(n.laenge, 0.0625);
      gesamt += l;
      if (!klassen(k).has(pk(n.ton))) { draussen += l; zahl++; fremd.add(pk(n.ton)); }
    }
    if (!schluessel || gesamt <= 0 || zahl === 0) continue;
    const anteil = draussen / gesamt;
    if (anteil < 0.15) continue;
    const namen = [...fremd].sort((x, y) => x - y).map((x) => TON_NAMEN[x]).join(', ');
    const k0 = schluessel;
    aus.push({ art: 'tonart_clash', block: b.nr, spuren: [{ id: s.id, name: s.name }], schwere: anteil >= 0.4 ? 3 : anteil >= 0.25 ? 2 : 1, wert: anteil,
      satz: (m) => `${s.name}: ${zahl} of ${noten.length} notes (${namen}) lie outside ${text(k0)}${m ? ' in the worst section' : ''}, `
        + `${Math.round(anteil * 100)} % of the note time` });
  }
  return aus;
}

export interface Groove { n: number; streuung_ms: number; mittel_ms: number; lagen: number; raster: string; swing_ms: number }

// The grids a drum track is measured against: the 1/16 grid is the default, a finer or a triplet grid is taken when the written notes sit on it and
// not on the 1/16 grid (triplet hats and 1/32 rolls are legitimate, not scatter).
const RASTER: readonly { name: string; schritte: readonly number[] }[] = [
  { name: '1/16', schritte: [SECHZEHNTEL] }, { name: '1/32', schritte: [0.125] }, { name: 'triplet', schritte: [1 / 6] },
  { name: '1/32 and triplet', schritte: [0.125, 1 / 6] },
];
const naechster = (x: number, schritte: readonly number[]): number => {
  let best = Math.round(x / schritte[0]) * schritte[0];
  for (const g of schritte) { const c = Math.round(x / g) * g; if (Math.abs(c - x) < Math.abs(best - x)) best = c; }
  return best;
};
const median = (a: number[]): number => { const s = [...a].sort((x, y) => x - y), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
// the odd sixteenths are the ones a swing delays; on the 1/16 grid they are told apart by the nearest sixteenth, else by the sixteenth the beat lies in
const ungerade = (raster: number, sechzehntel: boolean): number =>
  (sechzehntel ? Math.round(raster / SECHZEHNTEL) : Math.floor(raster / SECHZEHNTEL + EPS)) & 1;

/** Micro timing of the notes of one track in one section against its grid. The offset of a note is where it sounds minus the position it is written on
 *  (the nearest point of the grid). The grid is the 1/16 grid unless the written notes fit a 1/32 or a triplet grid clearly better (a quarter of the
 *  spread or less). Swing is no scatter: the median of the even and the odd sixteenths is taken out before the spread (RMS, ms) is computed;
 *  `swing_ms` is the difference of the two medians and `mittel_ms` the mean offset before that (the position of the track against the grid).
 *  Null under 8 notes. */
export function grooveMass(noten: readonly AbsNote[], tempo: number, karte?: readonly TempoEintrag[]): Groove | null {
  if (noten.length < 8) return null;
  // under a map the length of a beat is read at the mean beat of the notes (a block is one stretch of one tempo in practice)
  const mittel = noten.reduce((q, n) => q + n.beat, 0) / noten.length;
  const msProBeat = Array.isArray(karte) && karte.length > 0 ? 60000 / bpmBei(karte, tempo, mittel) : 60000 / tempo;
  const mit = (schritte: readonly number[]) => {
    const sechzehntel = schritte.length === 1 && schritte[0] === SECHZEHNTEL;
    const roh = noten.map((n) => {
      const g = naechster(n.raster, schritte);
      return { g, par: ungerade(n.raster, sechzehntel), off: n.beat - g, schr: n.raster - g };
    });
    const med = (f: (r: (typeof roh)[number]) => number): number[] => [0, 1].map((p) => {
      const gr = roh.filter((r) => r.par === p).map(f);
      return gr.length >= 3 ? median(gr) : 0;
    });
    const mSchr = med((r) => r.schr), mOff = med((r) => r.off);
    const rms = (f: (r: (typeof roh)[number]) => number, m: number[]): number =>
      Math.sqrt(roh.reduce((q, r) => q + (f(r) - m[r.par]) ** 2, 0) / roh.length);
    return { roh, mOff, geschrieben: rms((r) => r.schr, mSchr), gespielt: rms((r) => r.off, mOff), schritte, sechzehntel };
  };
  const basis = mit(RASTER[0].schritte);
  let wahl = basis, name = RASTER[0].name;
  for (const r of RASTER.slice(1)) {
    const k = mit(r.schritte);
    if (k.geschrieben < basis.geschrieben * 0.25 && (wahl === basis || k.geschrieben < wahl.geschrieben)) { wahl = k; name = r.name; }
  }
  const lagenMod = 4 / Math.min(...wahl.schritte), summe = wahl.roh.reduce((q, r) => q + r.off, 0);
  const lagen = new Set(wahl.roh.map((r) => (((Math.round(r.g / Math.min(...wahl.schritte)) % lagenMod) + lagenMod) % lagenMod))).size;
  return { n: noten.length, streuung_ms: wahl.gespielt * msProBeat, mittel_ms: summe / noten.length * msProBeat, lagen, raster: name,
    swing_ms: (wahl.mOff[1] - wahl.mOff[0]) * msProBeat };
}

export const SCHLAG = SCHLAG_ROLLEN;
