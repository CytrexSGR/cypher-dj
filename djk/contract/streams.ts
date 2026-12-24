// Shared stream, alias and recording tables of the Baukasten instrument streams (slice S18, container core V4).
// One place for every whitelist: page server, djk-hand, djk-muster, the multi-stream erzeuger and the recording
// inputs read it. The tables are not typed in here: they come from pult.json through the generated pult.ts and keep
// their names and exact types (pinned by tests/data/streams_types.ts). Checked by tests/test_stroeme_tabelle.py.
// Erasable TypeScript only (constants, no enum), so .mjs files and node type stripping can import it.
//
// Streams are no mixer channels any more (the "stream = mixer index - 3" rule is gone). Stream n is stream buffer n
// of the core. Each container (deck/1, deck/2, pad/1, pad/2 = A..D) has its own channel strip; a stream reaches the
// console through the container that plays it. Streams 4 and 8 stay unused (the production service and the cue-only
// input); the streams above them are reserved.
//
// A3, why the BK streams announce a MIDI target: a `bk:` stream is removed by sending `bk:` with an empty name,
// which makes the core replay the stream's last stored non-bk target (net_erz.cpp). A stream that never announced
// a kit or MIDI target could not drop its graph again. midi_aus_3 and midi_aus_4 have no consumer, so a stream
// parked on them is silent: that is the "removed" state of a graph.
//
// Recording codes (`/k/rec/spur` eingang): erz/N -> 10 + N is the stream buffer of stream N. 21, 22, 23, 24 are the
// container inputs C, D, A, B (keys pad/1, pad/2, deck/1, deck/2; 21 and 22 keep their numbers, D-V10). 20 stays
// "master before the fader (later)". 14 and 18 are refused.

import {
  PULT_ALIAS_STROEME, pultBkStreams, pultInstrumentStreams, pultInternalInputs, pultRecInputByName, pultStreamMidiTarget,
} from './pult.ts';

type AliasStream = (typeof PULT_ALIAS_STROEME)[number];
type BkStream = (typeof pultBkStreams)[number];

/** Stream number -> alias path of the Strudel track of that stream (page server), for every stream that can carry a
 *  Baukasten instrument graph or a pattern. The values are alias paths, not mixer channels. */
export const STROM_KANAL = Object.fromEntries(PULT_ALIAS_STROEME.map((n) => [n, `erz/${n}`])) as { readonly [N in AliasStream]: `erz/${N}` };

/** All stream numbers of STROM_KANAL, ascending. Not a copy: pult.json alias_stroeme (generated into pult.ts) is the one list. */
export const ALLE_STROEME = PULT_ALIAS_STROEME;

/** Streams that can hold a `bk:` instrument graph (stream 1 is the drum kit and cannot). */
export const INSTRUMENT_STROEME = pultInstrumentStreams;

/** Streams served by the ONE multi-stream erzeuger process (generator_bk.mjs, a single kern subscriber slot). */
export const BK_STROEME = pultBkStreams;

/** MIDI target each BK stream announces at start (A3); numeric keys in the type, as before. */
export const STROM_MIDI_ZIEL = pultStreamMidiTarget as { readonly [N in BkStream]: (typeof pultStreamMidiTarget)[`${N}`] };

/** Recording input code of the core (`/k/rec/spur` eingang). Keys `erz/N` mean the stream buffer of stream N; keys
 *  `pad/1`, `pad/2`, `deck/1`, `deck/2` mean the container input C, D, A, B. */
export const REC_EINGANG = pultRecInputByName;

/** Internal inputs a project audio track can record (A10), in the order of REC_EINGANG. */
export const INTERNE_EINGAENGE = pultInternalInputs;

/** Alias path of a stream (erz/<n>), or null when the stream is not in the table. */
export function kanalVonStrom(strom: number): string | null {
  return (STROM_KANAL as Record<number, string>)[strom] ?? null;
}

/** Stream of an alias path, or null (erz/4, erz/8, container paths, anything unknown). */
export function stromVonKanal(kanal: string): number | null {
  for (const s of ALLE_STROEME) if ((STROM_KANAL as Record<number, string>)[s] === kanal) return s;
  return null;
}

/** True for the streams that need the multi-stream erzeuger (and whose pattern folder carries a heartbeat). */
export function istBkStrom(strom: number): boolean {
  return (BK_STROEME as readonly number[]).includes(strom);
}
