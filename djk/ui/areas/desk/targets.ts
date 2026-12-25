// The learnable targets of the dub desk and of the morph fader. A pure grammar: `modul/desk/<kind>/<at>` is a held key (a grip), `modul/desk/morph`
// the morph fader, `modul/desk/morph_a` and `morph_b` the keys that remember a state. The prefix `modul/` is one of the page targets the core already
// takes (core/hand mapping.cpp), so a learned key needs no core change.
//   kind    echo, spring: the source is thrown into the echo or spring return while held
//           cut: the source is gone while held     bass: its low band is gone     drums: every drum machine and drum stem is gone
//           swell: the echo feedback goes to the edge of self-oscillation while held
//   at      a place letter A..H or L (the loop player), bus1..bus4, or `all` (bass, drums, swell)
import { pultBusPfad, pultContainerPfad, pultPlaceIds } from '../../../contract/pult.ts';

export const KINDS = ['echo', 'spring', 'cut', 'bass', 'drums', 'swell'] as const;
export type Kind = typeof KINDS[number];
/** `send` is the held key next to a send knob of the page (at = the send row of a strom track). It is not learnable and has no place in KINDS. */
export interface Grip { kind: Kind | 'send'; at: string }
export type DeskTarget = ({ art: 'grip' } & Grip) | { art: 'morph' } | { art: 'store'; slot: 'a' | 'b' };

const PREFIX = 'modul/desk/';
export const PLACES: readonly string[] = pultPlaceIds;
export const BUSES: readonly string[] = pultBusPfad.map((p) => p.replace('/', ''));
const SOURCES = [...PLACES, ...BUSES];

const ALLOWED: Record<Kind, readonly string[]> = {
  echo: SOURCES, spring: SOURCES, cut: SOURCES, bass: [...SOURCES, 'all'], drums: ['all'], swell: ['all'],
};

export const gripOk = (kind: unknown, at: unknown): boolean => typeof kind === 'string' && typeof at === 'string'
  && (KINDS as readonly string[]).includes(kind) && ALLOWED[kind as Kind].includes(at);

const SEND_ROW = /^spur\/\d{1,3}\/send\/\d{1,2}$/;
export const sendOk = (kind: unknown, at: unknown): boolean => kind === 'send' && typeof at === 'string' && SEND_ROW.test(at);

/** The strip of a source ("A" -> "deck/1", "bus2" -> "bus/2"), null for anything else. */
export function stripOf(at: string): string | null {
  const p = PLACES.indexOf(at);
  if (p >= 0) return pultContainerPfad[p];
  const b = BUSES.indexOf(at);
  return b >= 0 ? pultBusPfad[b] : null;
}

export function deskTarget(path: unknown): DeskTarget | null {
  if (typeof path !== 'string' || !path.startsWith(PREFIX)) return null;
  const rest = path.slice(PREFIX.length);
  if (rest === 'morph') return { art: 'morph' };
  if (rest === 'morph_a' || rest === 'morph_b') return { art: 'store', slot: rest.endsWith('a') ? 'a' : 'b' };
  const [kind, at, more] = rest.split('/');
  return more === undefined && gripOk(kind, at) ? { art: 'grip', kind: kind as Kind, at } : null;
}

const WORD: Record<Kind, string> = { echo: 'throw into the echo', spring: 'throw into the spring', cut: 'cut', bass: 'bass out', drums: 'drums out', swell: 'echo swell' };
const where = (at: string): string => (at === 'all' ? 'everywhere' : at.startsWith('bus') ? `bus ${at.slice(3)}` : at === 'L' ? 'loop player (L)' : `place ${at}`);

/** What a person reads for a desk target ("Desk: throw into the echo, place A"), or null for any other path. */
export function deskName(path: unknown): string | null {
  const t = deskTarget(path);
  if (!t) return null;
  if (t.art === 'morph') return 'Desk: morph fader';
  if (t.art === 'store') return `Desk: morph, remember ${t.slot.toUpperCase()}`;
  if (t.kind === 'swell') return 'Desk: echo swell';
  return `Desk: ${WORD[t.kind as Kind]}, ${where(t.at)}`;
}

/** Every learnable desk target: the morph controls first, then the grips. */
export const DESK_TARGETS: readonly string[] = [
  `${PREFIX}morph`, `${PREFIX}morph_a`, `${PREFIX}morph_b`,
  ...KINDS.flatMap((k) => ALLOWED[k].map((at) => `${PREFIX}${k}/${at}`)),
];
