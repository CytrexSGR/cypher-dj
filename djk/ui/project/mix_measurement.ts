// FIND MIX slice 2: the pure parts of the strip measure (which strip a candidate touches, which place sounds like which, which hints a master carries and
// whether a place is audible). No render, no server; areas/proj/mix_runde.ts feeds it.
import type { Projekt, Spur } from './model.ts';
import { fuerAusgerollteNoten } from './playback_ausrollen.ts';
import { ZIELE, type Messung, type PlatzName } from './sound_runde_contract.ts';
import { PLAETZE } from './sound_runde_contract.ts';
import { MIX_PEGEL_HOERBAR_DB, type MixStreifen } from './mix_runde_contract.ts';

export type StreifenArt = 'spur' | 'gruppe' | 'return';
export interface StreifenId { art: StreifenArt; id: string }

const gleich = (x: unknown, y: unknown): boolean => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

/** Every strip (track, group, return) that differs between `a` and `p`, and whether the master does. */
function geaendert(a: Projekt, p: Projekt): { strangs: StreifenId[]; master: boolean } {
  const strangs: StreifenId[] = [];
  const vergleiche = (art: StreifenArt, von: readonly { id: string }[] | undefined, nach: readonly { id: string }[] | undefined): void => {
    const vm = new Map((von ?? []).map((x) => [x.id, x])), nm = new Map((nach ?? []).map((x) => [x.id, x]));
    for (const id of new Set([...vm.keys(), ...nm.keys()])) if (!gleich(vm.get(id), nm.get(id))) strangs.push({ art, id });
  };
  vergleiche('spur', a.spuren, p.spuren);
  vergleiche('gruppe', a.gruppen, p.gruppen);
  vergleiche('return', a.returns, p.returns);
  return { strangs, master: !gleich(a.master, p.master) };
}

/** The one strip (track, group or return) whose controls or chain the candidate `p` changes against `a`. null when the candidate touches the master, no
 *  strip, or more than one strip (a strip that appears or disappears counts as touched). */
export function einStreifen(a: Projekt, p: Projekt): StreifenId | null {
  const g = geaendert(a, p);
  return g.strangs.length === 1 && !g.master ? g.strangs[0] : null;
}

/** The strips to measure for a candidate place: `alt` in A, `neu` in the place. They are the same strip for a candidate that touches one strip; for an
 *  instrument variant (`varianten`: the track of A and its variant strip) the place swaps one for the other, so the pair is the track and its variant.
 *  null when the master or any other strip changes too. */
export function streifenPaar(a: Projekt, p: Projekt, varianten: readonly { von: string; nach: string }[]): { alt: StreifenId; neu: StreifenId } | null {
  const g = geaendert(a, p);
  if (g.master) return null;
  if (g.strangs.length === 1) return { alt: g.strangs[0], neu: g.strangs[0] };
  if (g.strangs.length !== 2 || varianten.length !== 1) return null;
  const [v] = varianten, ids = g.strangs.map((x) => x.id);
  if (g.strangs.some((x) => x.art !== 'spur') || !ids.includes(v.von) || !ids.includes(v.nach)) return null;
  return { alt: { art: 'spur', id: v.von }, neu: { art: 'spur', id: v.nach } };
}

/** For the places 1..3 (B to D): the earliest earlier place j >= 1 (B or C) that the place differs from by less than `schwelle` (default
 *  `ZIELE.fein`); undefined for A, for an unmeasured place and when no earlier place is that close. `messungen` is indexed like the places (A first). */
export function gleichWie(messungen: readonly (Messung | null)[], unterschied: (a: Messung, b: Messung) => number,
  schwelle: number = ZIELE.fein): (PlatzName | undefined)[] {
  return messungen.map((m, i) => {
    if (i < 2 || !m) return undefined;
    for (let j = 1; j < i; j++) {
      const frueher = messungen[j];
      if (frueher && unterschied(frueher, m) < schwelle) return PLAETZE[j];
    }
    return undefined;
  });
}

/** The hints of one measured master: `true_peak` above -1 dBTP, `mono_tief` when the low band correlates below 0. A value that was not measured (null)
 *  gives no hint. */
export function hinweiseVon(x: { true_peak_db: number | null; korrelation_tief: number | null }): string[] {
  const aus: string[] = [];
  if (x.true_peak_db !== null && x.true_peak_db > -1) aus.push('true_peak');
  if (x.korrelation_tief !== null && x.korrelation_tief < 0) aus.push('mono_tief');
  return aus;
}

/** Is a place audible? The master measure underrates a mix move (one strip's change is diluted in the sum, see MIX_PEGEL_HOERBAR_DB), so the strip counts:
 *  the master `staerke` or the strip `staerke` reaches the subtle level, or the level moved by MIX_PEGEL_HOERBAR_DB (the strip's when there is a strip
 *  measure, else the master's). */
export function hoerbar(master: { staerke: number; pegel_db: number }, streifen: Pick<MixStreifen, 'staerke' | 'pegel_db'> | undefined): boolean {
  if (master.staerke >= ZIELE.fein) return true;
  if (streifen) return streifen.staerke >= ZIELE.fein || Math.abs(streifen.pegel_db) >= MIX_PEGEL_HOERBAR_DB;
  return Math.abs(master.pegel_db) >= MIX_PEGEL_HOERBAR_DB;
}

/** The word of a place when the master gave none (`masterWort` empty): the strip's word, else `louder`/`quieter` for a strip level change of
 *  MIX_PEGEL_HOERBAR_DB or more, else ''. */
export function platzWort(masterWort: string, streifen: Pick<MixStreifen, 'wort' | 'pegel_db'> | undefined): string {
  if (masterWort !== '' || !streifen) return masterWort;
  if (streifen.wort !== '') return streifen.wort;
  return Math.abs(streifen.pegel_db) >= MIX_PEGEL_HOERBAR_DB ? (streifen.pegel_db > 0 ? 'louder' : 'quieter') : '';
}


// --- note variants -------------------------------------------------------------------------------------------------------------------------
interface KlingtNote { beat: number; laenge: number; ton: number }
const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;
/** The notes of a track that sound in [von, bis): clip start and loop unrolled as playback plays them (`fuerAusgerollteNoten`); a resting clip plays none. */
function klingende(s: Spur, von: number, bis: number): KlingtNote[] {
  const aus: KlingtNote[] = [];
  for (const c of s.clips) {
    if (c.art !== 'midi' || c.ruht) continue;
    fuerAusgerollteNoten(c, (_id, beat, laenge, n) => {
      if (beat >= von - 1e-9 && beat < bis - 1e-9) aus.push({ beat: r4(beat), laenge: r4(laenge), ton: n.ton });
    });
  }
  return aus.sort((x, y) => x.beat - y.beat || x.ton - y.ton || x.laenge - y.laenge);
}
const schluessel = (n: KlingtNote): string => `${n.beat}|${n.ton}|${n.laenge}`;
const summe = (l: readonly number[]): number => l.reduce((x, y) => x + y, 0);

/** How the notes of track `b` differ from those of track `a` in the measured range [vonBeat, bisBeat): `geaendert` is the number of notes that do not
 *  have an identical partner (beat, pitch, length) on the other side, whichever side holds more of them; `wort` is the first word that fits:
 *  fewer notes, more notes, longer notes, shorter notes, higher, lower, new rhythm (onsets moved, the same pitches in the same order), other notes.
 *  '' when nothing differs. */
export function notenUnterschied(a: Spur, b: Spur, vonBeat: number, bisBeat: number): { geaendert: number; wort: string } {
  const na = klingende(a, vonBeat, bisBeat), nb = klingende(b, vonBeat, bisBeat);
  const frei = new Map<string, number>();
  for (const n of na) frei.set(schluessel(n), (frei.get(schluessel(n)) ?? 0) + 1);
  let nurB = 0;
  for (const n of nb) { const k = schluessel(n), c = frei.get(k) ?? 0; if (c > 0) frei.set(k, c - 1); else nurB++; }
  const nurA = [...frei.values()].reduce((x, y) => x + y, 0);
  const geaendert = Math.max(nurA, nurB);
  if (geaendert === 0) return { geaendert: 0, wort: '' };
  const eps = 1e-3;
  if (nb.length < na.length) return { geaendert, wort: 'fewer notes' };
  if (nb.length > na.length) return { geaendert, wort: 'more notes' };
  const dl = summe(nb.map((n) => n.laenge)) - summe(na.map((n) => n.laenge));
  if (dl > eps) return { geaendert, wort: 'longer notes' };
  if (dl < -eps) return { geaendert, wort: 'shorter notes' };
  const dt = summe(nb.map((n) => n.ton)) - summe(na.map((n) => n.ton));
  if (dt > eps) return { geaendert, wort: 'higher' };
  if (dt < -eps) return { geaendert, wort: 'lower' };
  if (JSON.stringify(na.map((n) => n.ton)) === JSON.stringify(nb.map((n) => n.ton))) return { geaendert, wort: 'new rhythm' };
  return { geaendert, wort: 'other notes' };
}

/** The note measure of one place: `a` is the model of A, `platz` the place model, `varianten` the variant strips of the candidate (track of A and its
 *  variant strip). Only a variant whose clips differ from its original has one; null for a place without a note variant. */
export function notenPlatz(a: Projekt, platz: Projekt, varianten: readonly { von: string; nach: string }[], vonBeat: number, bisBeat: number):
  { geaendert: number; wort: string } | null {
  for (const v of varianten) {
    const alt = a.spuren.find((s) => s.id === v.von), neu = platz.spuren.find((s) => s.id === v.nach);
    if (alt && neu && !gleich(alt.clips, neu.clips)) return notenUnterschied(alt, neu, vonBeat, bisBeat);
  }
  return null;
}
