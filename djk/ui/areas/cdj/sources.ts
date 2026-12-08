// The seam to the studio data for the page server's /cdj area (plan task 22): the same real classes the process entry of the export uses, over the
// server's own catalog, collections and content store. The page server never reads an audio file or a waveform through it (a test counts the calls);
// the paths that only a unit needs (music root, cue folders) are the units' own, resolved from the same defaults.
import path from 'node:path';
import { echterZugang } from '../../../cdj/source.ts';
import type { QuellenZugang } from '../../../cdj/source.ts';
import type { Katalog } from '../../catalog.ts';
import type { Sammlungen } from '../../collection.ts';
import type { InhaltZugang } from '../../inhalt/access.ts';
import { ablageOrdner, hotcueOrdnerVorgabe, rasterOrdnerVorgabe } from '../../paths.ts';

export interface CdjQuellen { katalog: Katalog; sammlungen: Sammlungen; inhaltZugang: InhaltZugang }

/** A factory that builds the seam on first use (the cue module is loaded then, not at server start) and keeps it. */
export function cdjQuellenFabrik(s: CdjQuellen, register: string): () => Promise<QuellenZugang> {
  let z: Promise<QuellenZugang> | null = null;
  return () => {
    z ??= import('../../../cues/server.ts').then(({ VORGABE }) => echterZugang({
      katalog: s.katalog, sammlungen: s.sammlungen, inhalt: s.inhaltZugang, musikWurzel: VORGABE.wurzel, welleCueCache: VORGABE.cache,
      welleOrdner: path.join(register, 'welle'), cueDaten: VORGABE.daten, hotcueOrdner: hotcueOrdnerVorgabe(), bestand: ablageOrdner('bestand'),
      rasterOrdner: rasterOrdnerVorgabe(),
    }));
    return z;
  };
}
