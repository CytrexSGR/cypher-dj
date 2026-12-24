// The console lists of djk/contract/pult.ts (generated from pult.json) in the shapes the hand's tool texts, schemas and checks use.
// Nothing here is a copy: every list is read from pult.ts when the module loads (spec 2026-12-20-one-source, strand F3).
import {
  isPlace, isPlayer, stripOfPlace, kindOfPlace, placeOfPad, padIndex, playerOfPlace, listPattern, numberPattern, type PultPlaceKind,
  pultContainerPfad, pultPlaceIds, pultPlaceNumbers, pultPlayerNumbers, pultPlaceKinds, pultDeckPlaces, pultPadPlaces,
  pultBusPfad, pultBusNumbers, pultSendPfad, pultSendNumbers, pultStreamNumbers, pultStreamKind, pultInstrumentStreams, pultBkStreams,
  pultInputPairNumbers, pultInternalInputs, pultMixIndexListe, pultMixPlaceFirst, pultMixBusFirst, pultMixMaster,
  pultPlaces, pultBusse, pultSends, pultStroeme, pultArrTracks, pultGroups, pultArrReturns, pultMachinePlaces, isFixedPlace,
} from '../contract/pult.ts';

export { isPlace, isPlayer, isFixedPlace, stripOfPlace, kindOfPlace, placeOfPad, padIndex, playerOfPlace, listPattern, numberPattern };
export type { PultPlaceKind };

export const PLACES: number = pultPlaces, BUSSES: number = pultBusse, SENDS: number = pultSends, STREAMS: number = pultStroeme;
export const ARR_TRACKS: number = pultArrTracks, GROUPS: number = pultGroups, ARR_RETURNS: number = pultArrReturns;
export const MACHINE_PLACES: number = pultMachinePlaces;
/** "1..8": the places that can hold a groove machine */
export const MACHINE_RANGE = '1..' + MACHINE_PLACES;

export const PLACE_STRIPS: readonly string[] = pultContainerPfad;
export const PLACE_LETTERS: readonly string[] = pultPlaceIds;
export const PLACE_NUMBERS: readonly number[] = pultPlaceNumbers;
export const PLAYER_NUMBERS: readonly number[] = pultPlayerNumbers;
/** the players of the deck places (the track decks the anschluss route knows) */
export const DECK_PLACE_PLAYERS: readonly number[] = pultDeckPlaces.map((n) => playerOfPlace(n) as number);
/** pad numbers 1.. of the pad places */
export const PAD_NUMBERS: readonly number[] = pultPadPlaces.map((n) => padIndex(n));
export const BUS_PATHS: readonly string[] = pultBusPfad, BUS_NUMBERS: readonly number[] = pultBusNumbers;
export const SEND_PATHS: readonly string[] = pultSendPfad, SEND_NUMBERS: readonly number[] = pultSendNumbers;
export const STREAM_NUMBERS: readonly number[] = pultStreamNumbers;
/** streams that can carry a Baukasten graph (instrument and bk streams) */
export const GRAPH_STREAMS: readonly number[] = pultInstrumentStreams;
export const BK_STREAMS: readonly number[] = pultBkStreams;
export function streamsOfKind(kind: string): number[] {
  return pultStreamNumbers.filter((n) => (pultStreamKind as Record<string, string>)[String(n)] === kind);
}
/** the studio streams of the Strudel module (kit and instrument streams) */
export const STUDIO_STREAMS: readonly number[] = [...streamsOfKind('kit'), ...streamsOfKind('instrument')].sort((a, b) => a - b);
/** the instrument streams of the Strudel module (bass and melody) */
export const STUDIO_INSTRUMENT_STREAMS: readonly number[] = streamsOfKind('instrument');
export const INPUT_PAIR_NUMBERS: readonly number[] = pultInputPairNumbers;
export const INTERNAL_INPUTS: readonly string[] = pultInternalInputs;
export function stripsOfKind(kind: PultPlaceKind): string[] { return PLACE_STRIPS.filter((_s, i) => pultPlaceKinds[i] === kind); }
export function lettersOfKind(kind: PultPlaceKind): string[] { return PLACE_LETTERS.filter((_s, i) => pultPlaceKinds[i] === kind); }

// ---- text pieces: the tool texts name the members exactly as before, built from the lists ----
/** "first to last" (A to L): first and last item joined by sep; one item alone */
export function span(items: readonly (string | number)[], sep: string): string {
  return items.length === 1 ? String(items[0]) : String(items[0]) + sep + String(items[items.length - 1]);
}
/** "a, b or c": all items, the last one joined by last */
export function orList(items: readonly (string | number)[], last: string): string {
  const s = items.map(String);
  return s.length <= 1 ? s.join('') : s.slice(0, -1).join(', ') + last + s[s.length - 1];
}
/** "deck/1|2, pad/1|2" (alternatives) or "bus/1..4" (span): paths grouped by their prefix in list order; a gap falls back to alternatives */
export function pathGroups(paths: readonly string[], sep: string, mode: 'alternatives' | 'span'): string {
  const groups: [string, number[]][] = [];
  for (const p of paths) {
    const cut = p.lastIndexOf('/');
    const prefix = p.slice(0, cut + 1), n = Number(p.slice(cut + 1));
    const last = groups[groups.length - 1];
    if (last !== undefined && last[0] === prefix) last[1].push(n); else groups.push([prefix, [n]]);
  }
  return groups.map(([prefix, ns]) => {
    const contiguous = ns.every((n, i) => i === 0 || n === ns[i - 1] + 1);
    return prefix + (mode === 'span' && contiguous ? span(ns, '..') : ns.join('|'));
  }).join(sep);
}
export const STRIPS_LIST = PLACE_STRIPS.join(', ');
export const STRIPS_ALT = pathGroups(PLACE_STRIPS, ', ', 'alternatives');
export const LETTERS_TO = span(PLACE_LETTERS, ' to ');
export const LETTERS_DOTS = span(PLACE_LETTERS, '..');
export const LETTER_STRIP_MAP = PLACE_LETTERS.map((l, i) => l + ' ' + PLACE_STRIPS[i]).join(', ');
export const BUS_SPAN = pathGroups(BUS_PATHS, ', ', 'span');
export const SEND_SPAN = pathGroups(SEND_PATHS, ', ', 'span');
/** the places whose type can be chosen (every place but a fixed one, like the loop player's) and their letters */
export const FREE_PLACE_NUMBERS: readonly number[] = PLACE_NUMBERS.filter((n) => !isFixedPlace(n));
export const FREE_PLACE_LETTERS: readonly string[] = FREE_PLACE_NUMBERS.map((n) => PLACE_LETTERS[n - 1]);
export const FREE_LETTERS_TO = span(FREE_PLACE_LETTERS, ' to ');
export const FREE_NUMBERS_TO = span(FREE_PLACE_NUMBERS, ' to ');
export const FREE_LETTER_STRIP_MAP = FREE_PLACE_NUMBERS.map((n) => PLACE_LETTERS[n - 1] + ' ' + PLACE_STRIPS[n - 1]).join(', ');
export const FREE_STRIPS_LIST = FREE_PLACE_NUMBERS.map((n) => PLACE_STRIPS[n - 1]).join(', ');
/** the places with a file player: only they hold a track or stems (spec eight-places D1) */
export const PLAYER_PLACE_NUMBERS: readonly number[] = FREE_PLACE_NUMBERS.filter((n) => playerOfPlace(n) !== null);
export const PLAYER_PLACE_LETTERS: readonly string[] = PLAYER_PLACE_NUMBERS.map((n) => PLACE_LETTERS[n - 1]);
/** named one by one ("A, B, C or D"): a range would read as the whole console */
export const PLAYER_LETTERS_OR = orList(PLAYER_PLACE_LETTERS, ' or ');
export const PLAYER_NUMBERS_OR = orList(PLAYER_PLACE_NUMBERS, ' or ');
export const PLAYER_LETTER_STRIP_MAP = PLAYER_PLACE_NUMBERS.map((n) => PLACE_LETTERS[n - 1] + ' ' + PLACE_STRIPS[n - 1]).join(', ');
/** The answer of a call that would put a track or stems on a place without a player, null when the place has one (or names no place:
 *  the page server answers that). `place` is a letter, a number or a number as text, like the `slot` argument of the module tools. */
export function noPlayerRefusal(place: unknown): { code: number; j: { fehler: string; text: string } } | null {
  const i = PLACE_LETTERS.indexOf(place as string);
  const n = i >= 0 ? i + 1 : Number(place);
  if (!isPlace(n) || playerOfPlace(n) !== null) return null;
  return { code: 409, j: { fehler: 'platz_kein_player', text: 'place ' + PLACE_LETTERS[n - 1] + ' has no player, so it takes no track and no module (stems): use place '
    + PLAYER_LETTERS_OR + ' (' + PLAYER_NUMBERS_OR + ')' } };
}
export const PLACE_NUMBERS_TO = span(PLACE_NUMBERS, ' to ');
export const PLACE_NUMBERS_DOTS = span(PLACE_NUMBERS, '..');
// the count as a word for the tool texts: the number comes from the source, only its spelling lives here
const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen'];
export function countWord(n: number): string { return COUNT_WORDS[n] ?? String(n); }
export function capital(word: string): string { return word.charAt(0).toUpperCase() + word.slice(1); }
/** "four" / "Four": the number of places of the source as a word */
export const PLACES_WORD = countWord(PLACES);
export const PLACES_WORD_CAP = capital(PLACES_WORD);
/** the slot field of the module tools: a place with a player by letter or number (a new object per call) */
export function placeSlot(): { enum: (string | number)[]; description: string } {
  return { enum: [...PLAYER_PLACE_LETTERS, ...PLAYER_PLACE_NUMBERS], description: 'place ' + PLAYER_LETTERS_OR + ', or ' + PLAYER_NUMBERS_OR + ' (' + PLAYER_LETTER_STRIP_MAP + ')' };
}
/** the values of spektrum/kanal in the order of contract/pult.json mix_index */
export const MIX_INDEX_TEXT = '0 off, ' + (pultMixPlaceFirst + 1) + '..' + (pultMixPlaceFirst + pultPlaces) + ' = the containers ' + LETTERS_DOTS
  + ' = ' + STRIPS_LIST + ', ' + (pultMixBusFirst + 1) + '..' + (pultMixBusFirst + pultBusse) + ' = ' + BUS_SPAN + ', ' + (pultMixMaster + 1) + ' = master sum';
export const MIX_INDEX_MAX: number = pultMixIndexListe.length;
