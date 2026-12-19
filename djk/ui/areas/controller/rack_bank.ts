// The knob layout of the drum rack (plan 2026-12-18 LC3-Drumrack): when the rack of a stream is in front, a following controller place gets its encoders on the
// rack learn targets `strom/<n>/rack/<key>` (areas/rack/lernziel.ts), which move a knob of the SELECTED pad. The layout is data per device model: encoder name -> rack
// key. A model without a layout of its own takes the one of its `leiht_von` model (the Launchkey takes the first eight of the Launch Control 3). A model with fewer
// knobs than the layout takes the first N. A key the rack does not admit as a learn target (a deaf send, see RACK_KNOEPFE) is skipped and listed, the knobs after it stay.
import { KATALOG } from './catalog.ts';
import { loese, type Aufgeloest } from './preset_aufloesen.ts';
import { RACK_KNOEPFE, RACK_LERN_STROEME, RACK_PAD } from '../rack/lernziel.ts';

/** The rack keys of the knobs of a model, in the layout order of its knobs (row by row). The Launch Control 3: pitch, sample window, filter, amp envelope, drive, pan/send, pad select. */
export const RACK_BELEGUNG: Readonly<Record<string, readonly string[]>> = {
  lc3: ['halbton', 'start_ms', 'ende_ms', 'cutoff', 'resonance', 'lpenv', 'attack_ms', 'decay', 'sustain', 'release_ms', 'gain', 'shape', 'crush', 'pan', 'room', RACK_PAD],
};

/** The layout of a model (its own, else the one it borrows from), empty for a model without one. */
export function rackBelegung(modell: string): readonly string[] {
  const g = KATALOG.find((k) => k.id === modell);
  return RACK_BELEGUNG[modell] ?? (g?.leiht_von ? RACK_BELEGUNG[g.leiht_von] : undefined) ?? [];
}

/**
 * The entries of the knobs of `modell` on the rack of stream `strom`: knob n (layout order of the device) on the n-th key of the layout. Only the knobs the device has
 * get a key. A key that is no admitted learn target is skipped and named in `uebersprungen` (grund ziel_ungueltig). No entries for a stream whose rack cannot be learned.
 */
export function rackBank(modell: string, strom: number, ausser: ReadonlySet<string> = new Set(), daw = false): Aufgeloest {
  const regler = (KATALOG.find((k) => k.id === modell)?.regler ?? []).filter((r) => r.art === 'knob').sort((a, b) => a.zeile - b.zeile || a.spalte - b.spalte);
  const schluessel = rackBelegung(modell).slice(0, regler.length);
  if (!RACK_LERN_STROEME.includes(strom)) return { eintraege: [], uebersprungen: [] };
  const zugelassen = new Set<string>([...RACK_KNOEPFE, RACK_PAD]);
  const gut = schluessel.map((s, i) => ({ s, r: regler[i] })).filter((x) => zugelassen.has(x.s));
  const aus = loese({ schema: 1, name: 'rack', modell, art: 'fest', eintraege: gut.map((x) => ({ regler: x.r.name, pfad: `strom/${strom}/rack/${x.s}` })) }, null, ausser, daw);
  const weg = schluessel.map((s, i) => ({ s, r: regler[i] })).filter((x) => !zugelassen.has(x.s)).map((x) => ({ regler: x.r.name, grund: 'ziel_ungueltig' as const }));
  return { eintraege: aus.eintraege, uebersprungen: [...aus.uebersprungen, ...weg] };
}
