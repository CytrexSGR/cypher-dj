// FIND MIX slice 2: the pure parts of the strip measure (which strip a candidate touches, which place sounds like which, which hints a master carries and
// whether a place is audible). No render, no server; areas/proj/mix_runde.ts feeds it.
import type { Projekt } from './model.ts';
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
