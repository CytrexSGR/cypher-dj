// The names of the points the live tap can listen to (GET /scope/samples?tap=<id>), and their numbers for /k/scope/tap (INTERFACES 4.13).
// Pure. Ids:
//   master | cue                       the outputs (read from the audio ring, no tap slot needed)
//   deck/1 | pad/1 | place/5 | loops/1 the strip tap of a place (the names of pult.json; place/<n> works for every place)
//   strom/<n>                          the raw buffer of a stream
//   spur/<n>[:pre|:post]  grp/<n>[...]  ret/<n>[...]  pm[:pre|:post]        arrangement strips; without a suffix :post
//   ins/<art>/<n>[:in|:out]            in front of or behind an insert stage; without a suffix :out
import { pultContainerPfad, pultStroeme, pultArrTracks, pultGroups, pultArrReturns } from '../../contract/pult.ts';
import { INSERT_ARTEN } from './insert_key.ts';

export interface TapPoint { id: string; kind: number; nr: number; point: number; art: number }
export type TapName = TapPoint | { id: string; output: 'master' | 'cue' };

export const TAP_KIND = { off: 0, place: 1, stream: 2, track: 3, group: 4, ret: 5, pm: 6, stage: 7 } as const;
/** ArrInsArt of the core (arr_playback.h): the stored values, never renumbered. */
export const TAP_STAGE_ART = { komp: 1, eq: 2, saett: 3, lim: 4, host: 5, utility: 6, bk: 7, gate: 8, mb: 9, trans: 10, bild: 11 } as const;

const STRIPS = { spur: [TAP_KIND.track, pultArrTracks], grp: [TAP_KIND.group, pultGroups], ret: [TAP_KIND.ret, pultArrReturns] } as const;

const number = (text: string, max: number): number | null => {
  if (!/^[1-9]\d{0,2}$/.test(text)) return null;
  const n = Number(text);
  return n <= max ? n : null;
};

/** null: no such point. The id of the answer is the one spelling of the point (two spellings of a point share a slot). */
export function parseTap(text: string): TapName | null {
  if (text === 'master' || text === 'cue') return { id: text, output: text };
  const place = (pultContainerPfad as readonly string[]).indexOf(text) + 1;
  const [head, suffix, extra] = text.split(':');
  if (extra !== undefined) return null;
  const parts = head.split('/');
  if (suffix === undefined) {
    const n = place || (parts.length === 2 && parts[0] === 'place' ? number(parts[1], pultContainerPfad.length) : null);
    if (n) return { id: pultContainerPfad[n - 1], kind: TAP_KIND.place, nr: n, point: 0, art: 0 };
    if (parts.length === 2 && parts[0] === 'strom') {
      const s = number(parts[1], pultStroeme);
      return s ? { id: `strom/${s}`, kind: TAP_KIND.stream, nr: s, point: 0, art: 0 } : null;
    }
  }
  if (parts[0] === 'ins') {
    if (parts.length !== 3 || !Object.hasOwn(TAP_STAGE_ART, parts[1]) || (suffix !== undefined && suffix !== 'in' && suffix !== 'out')) return null;
    const art = parts[1] as keyof typeof TAP_STAGE_ART, n = number(parts[2], INSERT_ARTEN[art].instanzen);
    return n ? { id: `ins/${art}/${n}:${suffix ?? 'out'}`, kind: TAP_KIND.stage, nr: n, point: suffix === 'in' ? 0 : 1, art: TAP_STAGE_ART[art] } : null;
  }
  if (suffix !== undefined && suffix !== 'pre' && suffix !== 'post') return null;
  const point = suffix === 'pre' ? 0 : 1, at = suffix ?? 'post';
  if (head === 'pm') return { id: `pm:${at}`, kind: TAP_KIND.pm, nr: 1, point, art: 0 };
  if (parts.length !== 2 || !Object.hasOwn(STRIPS, parts[0])) return null;
  const [kind, max] = STRIPS[parts[0] as keyof typeof STRIPS], n = number(parts[1], max);
  return n ? { id: `${parts[0]}/${n}:${at}`, kind, nr: n, point, art: 0 } : null;
}
