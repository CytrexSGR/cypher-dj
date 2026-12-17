// The pad map (live play-in S5): which note of a pad plays which track at which pitch, derived from the focus and the pad area of the device.
// Pure: the project, the focus and the pad area go in, the triples of /k/live/pads come out. The kern holds the map per (port, channel) and plays a pad
// hit only on its target track; the page server sends it again whenever the answer changes (sequences.ts).
//
//   * a drum machine (TAKT-16, free box): pad k plays unit k of the machine the focus touches, at the pitch that unit plays from a pad (36 for a bass voice,
//     the first drum of a drum graph, else 60), so pad 5 of a TAKT-16 lands in track 5. This is always the machine of the touched track: what the unit is
//     or whether it is armed does not matter.
//   * a drum track (a drum graph or a kit that is NOT a unit of a machine): the pads play the drums of THAT track in the order of the drum map, the first one bottom
//     left. Only when the caller asks for it (`trommel`): a take of the machine area records a pad hit, a plain drum track has none, and the core consumes a card
//     hit before the arrangement recorder sees it, so a card there would lose the pads in a production recording. sequences.ts does not ask (see there).
//   * the machine comes first: a drum graph or a kit on a UNIT of a TAKT-16 / free box is still a unit of that machine (pad 5 stays unit 5).
//   * the rack of stream 1 (pads_stream.ts): pad k plays pad k of the visible rack page, only while the rack has the focus (sequences.ts).
//   * a synth (an RB-338 or bass machine, a single Cypher Modular voice, a live channel, a target card): no map. The pads then behave as they did before
//     (notes through the learn tables and the keys).
import { artenVon, type SpurArt } from '../../project/machine_kind.ts';
import { TROMMEL_KARTEN } from '../../project/trommel_map.ts';
import type { Projekt, Spur } from '../../project/model.ts';
import type { PadFlaeche } from './catalog.ts';

/** The kern takes at most this many triples per pad map (/k/live/pads). */
export const PADS_MAX = 16;
/** The pitch a unit plays from a pad: a bass voice 36 (its low register), every other voice 60 (docs/controller/mk2.md). */
export const TON_BASS = 36, TON_STANDARD = 60;

export interface PadEintrag { ton: number; spur: number; ton_ziel: number }
export type PadGrund = 'kein_geraet' | 'kein_projekt' | 'kein_fokus' | 'kein_instrument' | 'synth' | 'kein_kit';
export interface PadKarte {
  eintraege: PadEintrag[];
  /** What the map is: the units of a drum machine, the drums of one track, or the pads of the rack of a stream (pads_stream.ts); absent with no map. */
  art?: 'einheiten' | 'trommel' | 'strom';
  /** Why there is no map (the pads then do what they did before). */
  grund?: PadGrund;
  /** The machine the map belongs to (a drum machine): its group id. */
  gruppe?: string;
}

export interface PadOptionen {
  /** The notes of a kit folder in ascending order, null for a kit that does not exist (a drum track on a kit takes its pads from these). */
  kitNoten?(kit: string): readonly number[] | null;
  /** Also give a drum track that is no unit of a machine the drums of that track as its map. Off by default: nothing records that pad hit (see above). */
  trommel?: boolean;
}

export const keine = (grund: PadGrund): PadKarte => ({ eintraege: [], grund });
const trommelGraph = (s: Pick<Spur, 'geraet'>): string | null => {
  const g = s.geraet;
  return g !== undefined && g.art === 'intern' && g.name === 'bk' && typeof g.graph === 'string' && g.graph in TROMMEL_KARTEN ? g.graph : null;
};

const kitVon = (s: Pick<Spur, 'geraet'>): string | null => (s.geraet?.art === 'intern' && s.geraet.name === 'kit' && s.geraet.kit ? s.geraet.kit : null);

/** The pitch unit `s` of kind `art` plays from a pad: a drum graph its first drum, a kit its first note (60 when the kit is unknown), a bass voice 36, else 60. */
function tonDerEinheit(art: SpurArt, s: Pick<Spur, 'geraet'>, opt: PadOptionen): number {
  const graph = trommelGraph(s);
  if (graph !== null) return TROMMEL_KARTEN[graph][0].ton;
  const kit = kitVon(s);
  if (kit !== null) { const k = opt.kitNoten?.(kit) ?? null; return k !== null && k.length > 0 ? k[0] : TON_STANDARD; }
  return art === 'bass' ? TON_BASS : TON_STANDARD;
}

/**
 * The pad map of the track `spurId` on a device with the pad area `flaeche`. `spur` of an entry is the project track number (Spur.nr, the number /k/arr/note
 * uses). Never throws: a project that does not fit gives an empty map with the reason.
 */
export function padKarte(projekt: Projekt | null | undefined, spurId: string | null, flaeche: PadFlaeche | null | undefined, opt: PadOptionen = {}): PadKarte {
  if (!flaeche || flaeche.noten.length === 0) return keine('kein_geraet');
  if (!projekt) return keine('kein_projekt');
  if (spurId === null) return keine('kein_fokus');
  const fokus = projekt.spuren.find((s) => s.id === spurId);
  if (!fokus || fokus.art !== 'instrument') return keine('kein_instrument');
  const n = Math.min(PADS_MAX, flaeche.noten.length);
  const nrOk = (nr: number): boolean => Number.isInteger(nr) && nr >= 1 && nr <= 128;

  // a machine track: the machine of its group
  const gruppe = fokus.mzellen !== undefined ? (projekt.gruppen ?? []).find((g) => g.id === fokus.ausgang?.id) : undefined;
  const m = gruppe?.maschine;
  if (gruppe && m) {
    if (m.typ !== 'takt16' && m.typ !== 'frei') return keine('synth');   // RB-338, LOWLINE, RAWLINE: a synth in front, the pads stay as they were
    const spuren = projekt.spuren.filter((s) => s.ausgang?.id === gruppe.id && s.mzellen);
    const arten = artenVon(m, spuren);
    const eintraege: PadEintrag[] = [];
    for (let i = 0; i < Math.min(n, spuren.length); i++) {
      if (!nrOk(spuren[i].nr)) continue;
      eintraege.push({ ton: flaeche.noten[i], spur: spuren[i].nr, ton_ziel: tonDerEinheit(arten[i], spuren[i], opt) });
    }
    return { eintraege, art: 'einheiten', gruppe: gruppe.id };
  }

  // a drum track: the drums of this track, in the order of the drum map (kit: the notes of the kit folder)
  const graph = trommelGraph(fokus);
  const kit = fokus.geraet?.art === 'intern' && fokus.geraet.name === 'kit' ? fokus.geraet.kit : null;
  if (graph !== null || kit !== null) {
    if (opt.trommel !== true) return keine('synth');   // nothing would record these hits: the pads stay as they were
    if (!nrOk(fokus.nr)) return keine('kein_instrument');
    let toene: readonly number[];
    if (graph !== null) toene = TROMMEL_KARTEN[graph].map((k) => k.ton);
    else {
      const k = opt.kitNoten?.(kit as string) ?? null;
      if (k === null || k.length === 0) return keine('kein_kit');
      toene = k;
    }
    const eintraege = toene.slice(0, n).map((ton, i) => ({ ton: flaeche.noten[i], spur: fokus.nr, ton_ziel: ton }));
    return { eintraege, art: 'trommel' };
  }

  return keine('synth');
}

/** The flat tail of /k/live/pads: `ton spur ton_ziel` per pad. */
export const schwanzVon = (k: PadKarte): number[] => k.eintraege.flatMap((e) => [e.ton, e.spur, e.ton_ziel]);
