// LIFE for one machine: what each track is to the rules and how a row of cells is varied per pass. The one place the unroller (live playback, render),
// the arrangement export, KEEP and the page view go through, so all of them see the same variations.
import type { Maschine, MaschinenZelle, Spur, Tonart } from './model_types.ts';
import { artenVon, graphVon, type SpurArt } from './machine_kind.ts';
import { bassProfil, bassProfilOderLowline } from './machine_bass_punkte.ts';
import type { RowLife } from './machine_ausrollen.ts';
import { lifePeriod, passEvents, variationOf, type LifeState } from './machine_life.ts';
import { lifeCell, type LifeSort, type LifeTrack, type Part } from './machine_life_rules.ts';

const DRUM_NAME = /drum|kick|perc|hats?(\b|-)|snare|clap/;
/** What a drum graph that is one voice plays, by its name; undefined for a kit (drums-909, drum-synth), whose lanes are told apart by their note. */
export function partOf(graph: string | null): Part | undefined {
  if (!graph) return undefined;
  if (/kick/.test(graph)) return 'kick';
  if (/snare|clap/.test(graph)) return 'back';
  return /perc|hats?(\b|-)|hihat|metall|cymbal|crash|ride|shaker|conga|(^|-)(tom|rim)\b/.test(graph) ? 'perc' : undefined;
}
/** The TAKT voice and the graphs derived from it. */
const TAKT = /^(takt-|tk-)/;
const TAKT_MODE = 'k1';

/** `category`: the instrument category of a graph (kategorien.json), where the caller knows it; else the graph name decides. */
export type GraphCategory = (graph: string) => string | null | undefined;

function sortOf(art: SpurArt, graph: string | null, category?: GraphCategory): LifeSort {
  if (art !== 'bk') return 'line';
  if (!graph) return 'synth';
  if (TAKT.test(graph)) return 'takt';
  return category?.(graph) === 'drums' || DRUM_NAME.test(graph) ? 'drum' : 'synth';
}

/** Per track of the machine (machine order) what the rules need to know of it. */
export function lifeTracks(m: Maschine, spuren: Pick<Spur, 'geraet'>[], key?: Tonart, category?: GraphCategory): LifeTrack[] {
  const kinds = artenVon(m, spuren);
  return spuren.map((s, i) => {
    const art = kinds[i], graph = graphVon(s);
    const parameter = (s.geraet as { parameter?: Record<string, number> } | undefined)?.parameter;
    return {
      sort: sortOf(art, graph, category), art, profile: art === 'bass' ? bassProfil(graph) ?? bassProfilOderLowline(graph, m.typ) : null, key,
      kick: m.typ === 'takt16' && i === 0, mode: parameter?.[TAKT_MODE] ?? 0, part: partOf(graph),
    };
  });
}

/** The filled patterns of a machine: they share the events a playback may spend on living passes. */
export const filledRows = (spuren: Pick<Spur, 'mzellen'>[]): number => {
  const rows = new Set<number>();
  for (const s of spuren) (s.mzellen ?? []).forEach((z, i) => { if (z) rows.add(i); });
  return Math.max(1, rows.size);
};

/** Whether track `i` (0-based) lives under this setting. */
export const tracksLives = (life: LifeState | undefined, i: number): boolean => !!life && life.amount > 0 && !life.off?.includes(i + 1);

/** The period of a row: how many passes its streams hold before they repeat. */
export function rowPeriod(life: LifeState, zellen: (MaschinenZelle | null)[], baseK: number, rows: number): number {
  // a cell with fill or last-pass conditions writes up to three lists per pass
  const events = zellen.map((z) => (z ? passEvents(z) * (z.noten.some((n) => /fill|lst/.test(n.bed ?? '')) ? 3 : 1) : 0));
  return lifePeriod(baseK, life.every ?? 1, events.reduce((n, x) => n + x, 0), Math.max(0, ...events), rows);
}

/**
 * The living layer of one row (slot 1..16) for the unroller: undefined when nothing of the machine lives. The returned function is asked once per row
 * with its own period and answers the period of the streams and, per track and pass, the cell that pass plays.
 */
export function rowLife(life: LifeState | undefined, tracks: LifeTrack[], slot: number, rows: number): RowLife | undefined {
  if (!life || life.amount <= 0 || life.kept?.includes(slot)) return undefined;   // a kept pattern plays as written
  return (zellen, baseK) => {
    if (!zellen.some((z, i) => z !== null && tracksLives(life, i))) return null;
    const K = rowPeriod(life, zellen, baseK, rows);
    const every = life.every ?? 1;
    const memo = zellen.map(() => new Map<number, MaschinenZelle>());
    return {
      K,
      // null: this track keeps still. `pass` 0 = einlauf, 1..K = the schleife
      cell: (i, pass) => {
        const z = zellen[i];
        if (!z || !tracks[i] || !tracksLives(life, i)) return null;
        const variation = life.hold?.[i] ?? variationOf(pass, every, K);
        let v = memo[i].get(variation);
        if (!v) memo[i].set(variation, v = lifeCell(z, tracks[i], { amount: life.amount, seed: life.seed, slot, track: i + 1, variation }));
        return v;
      },
    };
  };
}
