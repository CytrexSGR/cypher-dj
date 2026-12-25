// What sounds on the master right now, as far as the page server knows it: the strip meters of the core (/pegel: after inserts, EQ, kill and fader),
// then the crossfader, a bus on the way and the master level. Pure functions of one look at the studio; the timing rules are in play_log.ts.
import { pultContainerPfad, pultContainerPlayer, pultFaderDefault, pultPlaceIds, pultPlaceKinds } from '../../../contract/pult.ts';
import type { Projekt } from '../../project/model.ts';

export const HEARD_DB = -48;   // peak on the master below this is not heard (a closed fader reads -200)

export type ItemKind = 'track' | 'loop' | 'strudel' | 'machine' | 'seq' | 'module';
export interface Item {
  key: string; kind: ItemKind; place: string;
  name?: string;                  // loops, machines, SEQ and modules bring their name; a track's comes from the catalogue
  names?: string[];               // Strudel: the labels of the sounding streams
  material_id?: string; basis_bpm?: number; fassung?: number;   // a track: what LOAD needs
}
export interface StudioView {
  levels: Readonly<Record<string, { max_db: number }>>;          // the meters of the last seconds, by channel
  regler: Readonly<Record<string, number>>;
  decks: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  containerArt: readonly number[];                                 // what the core routes into each strip: 1 player, 2 module, 3 input
  project: Projekt | null;                                         // the live project
  loopCells(): { nr: number; name: string; sha256: string }[];    // the playing cells of the loop player with the number of their track
  streamLabel(strom: number): string | null;
  streamStopped?(strom: number): boolean;                          // stopped (its pattern is silence): what still sounds is a tail
}

// seitengewicht of the core (mixer.h)
const sideGain = (side: number, x: number): number => (side === 0 && x > 0 ? 1 - x : side === 2 && x < 0 ? 1 + x : 1);
const db = (gain: number): number => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);

/** Level of a strip on the master, from its meter `peak` (dB after the strip fader). */
export function masterDb(strip: string, peak: number, regler: Readonly<Record<string, number>>): number {
  const ziel = Math.round(regler[`${strip}/ziel`] ?? 0), x = regler.xfader ?? 0;
  const master = regler['master/pegel'] ?? 0;
  if (ziel === 0) return peak + db(sideGain(Math.round(regler[`${strip}/xseite`] ?? 1), x)) + master;
  const bus = `bus/${ziel}`;
  return peak + (regler[`${bus}/fader`] ?? pultFaderDefault(bus)) + db(sideGain(Math.round(regler[`${bus}/xseite`] ?? 1), x)) + master;
}

export function audibleItems(v: StudioView): Item[] {
  const out: Item[] = [];
  const level = (channel: string): number | undefined => v.levels[channel]?.max_db;
  for (let i = 0; i < pultContainerPfad.length; i++) {
    const strip = pultContainerPfad[i]!, peak = level(strip), place = pultPlaceIds[i]!;
    if (peak === undefined || !(masterDb(strip, peak, v.regler) > HEARD_DB)) continue;
    if (pultPlaceKinds[i] === 'loops') {
      for (const c of v.loopCells()) {
        if ((level(`spur/${c.nr}`) ?? 0) > HEARD_DB) out.push({ key: `loop:${c.sha256}`, kind: 'loop', place, name: c.name });
      }
      continue;
    }
    const content = v.project?.plaetze?.[i];
    if (content && content.typ !== 'leer' && content.typ !== 'track' && content.typ !== 'input') {
      const group = v.project!.gruppen?.find((g) => g.id === content.gruppe);
      if (!group) continue;
      if (content.typ === 'strudel') {
        const names = v.project!.spuren.filter((s) => s.art === 'strom' && s.ausgang?.id === group.id && s.strom !== undefined && !v.streamStopped?.(s.strom)
          && (level(`spur/${s.nr}`) ?? level(`strom/${s.strom}`) ?? -200) > HEARD_DB).map((s) => v.streamLabel(s.strom!) || `stream ${s.strom}`);
        if (names.length) out.push({ key: `strudel:${place}`, kind: 'strudel', place, names });
      } else if (content.typ === 'stems') {
        out.push({ key: `module:${group.modul?.id ?? group.id}`, kind: 'module', place, name: group.modul?.titel || group.name });
      } else {
        const kind: ItemKind = content.typ === 'maschine' ? 'machine' : content.typ === 'seq' ? 'seq' : 'loop';
        out.push({ key: `${kind}:${group.id}`, kind, place, name: group.name });
      }
      continue;
    }
    const player = pultContainerPlayer[i], art = v.containerArt[i] ?? 0;
    if (player === null || player === undefined || art === 2 || art === 3) continue;
    const z = v.decks[String(player)];
    const status = Number(z?.status);
    if (!z || !(status >= 2 && status <= 4) || typeof z.material_id !== 'string' || z.material_id === '') continue;
    out.push({ key: `track:${z.material_id}`, kind: 'track', place, material_id: z.material_id, basis_bpm: Number(z.basis_bpm), fassung: Number(z.fassung) });
  }
  return out;
}
