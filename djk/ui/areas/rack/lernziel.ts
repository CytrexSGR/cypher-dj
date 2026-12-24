// The learn targets of the drum rack (plan 2026-12-16 W1-F): a MIDI knob moves a parameter of the SELECTED pad of a kit stream.
//   strom/<n>/rack/<key>   key = a knob of the rack (public/rack/rack_model.js GRUPPEN: halbton, start_ms, ...): the CC value 0..127 is the knob position
//   strom/<n>/rack/pad     selects the pad: the CC value runs over the occupied pads of the kit, low to high
// The core knows them as page targets of the pattern strom/<1..16>/rack/<[a-z0-9_]+> (djk/core/hand/src/mapping.cpp rack_ziel, §7.2): it runs nothing and reports the
// CC as /e/seitenziel; areas/lernziele hands it to areas/rack/lernen.ts. Pure, no I/O.
import { GRUPPEN, taubGrund } from '../../public/rack/rack_model.js';
import { STUDIO_STREAMS } from '../../public/pult_derived.js';

/** The streams whose rack can be learned (the streams that start with a kit). */
export const RACK_LERN_STROEME: readonly number[] = [...STUDIO_STREAMS];
/** The key of the pad selection target. */
export const RACK_PAD = 'pad';
/** The keys of the rack knobs a CC can drive (the knobs of GRUPPEN; HOLD, CHOKE and the filter slope are chips, not knobs; a send knob is no target while it is deaf, see taubGrund). */
export const RACK_KNOEPFE: readonly string[] = GRUPPEN.flatMap((g: { knoepfe: { schluessel: string; taub?: string }[] }) => g.knoepfe.filter((k) => taubGrund(k) === null).map((k) => k.schluessel));
const NAME = new Map<string, string>(GRUPPEN.flatMap((g: { knoepfe: { schluessel: string; name: string }[] }) => g.knoepfe.map((k) => [k.schluessel, k.name] as [string, string])));   // the names are unique across the groups

export interface RackLernziel { strom: number; schluessel: string }

const FORM = /^strom\/([1-9][0-9]?)\/rack\/([a-z0-9_]+)$/;

/** The stream and the key of a rack learn target, or null for any other path (an unknown key, a stream without a rack). */
export function rackLernziel(p: unknown): RackLernziel | null {
  if (typeof p !== 'string') return null;
  const m = FORM.exec(p);
  if (!m) return null;
  const strom = Number(m[1]);
  if (!RACK_LERN_STROEME.includes(strom)) return null;
  if (m[2] !== RACK_PAD && !RACK_KNOEPFE.includes(m[2]!)) return null;
  return { strom, schluessel: m[2]! };
}

/** What a person reads for a rack target ("Rack Pitch", "Rack 2 Pitch", "Rack pad select"), or null for any other path. */
export function rackName(p: unknown): string | null {
  const z = rackLernziel(p);
  if (!z) return null;
  const was = z.schluessel === RACK_PAD ? 'pad select' : NAME.get(z.schluessel)!;
  return z.strom === 1 ? `Rack ${was}` : `Rack ${z.strom} ${was}`;
}
