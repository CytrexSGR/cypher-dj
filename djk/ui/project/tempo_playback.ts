// The tempo map in the playback head (consumer 1 of the tempo map): the key `tempo_karte` carries the base tempo and the entries as
// [beat, bpm, rampe_beats] in project beats; the core arms them as ramps per pass. A project without a map adds no key (byte-identical file).
import { hatKarte, type MitTempo } from './tempo_rechnung.ts';

export interface WTempoKarte { basis_bpm: number; punkte: [number, number, number][] }

/** Members to spread into the playback head: `{}` without a map, `{ tempo_karte }` with one; never for the live container. */
export function tempoKopf(p: MitTempo & { live?: boolean }): { tempo_karte?: WTempoKarte } {
  if (p.live === true || !hatKarte(p)) return {};
  const punkte = [...p.tempo_karte!].sort((a, b) => a.beat - b.beat).map((e): [number, number, number] => [e.beat, e.bpm, e.rampe_beats ?? 1]);
  return { tempo_karte: { basis_bpm: p.tempo_bpm, punkte } };
}

/** A base tempo change under a map (either side) is a new playback: the head carries the base tempo, and the light `tempo_setzen` path does not say so. */
export const basisWechselUnterKarte = (alt: MitTempo, neu: MitTempo): boolean => alt.tempo_bpm !== neu.tempo_bpm && (hatKarte(alt) || hatKarte(neu));
