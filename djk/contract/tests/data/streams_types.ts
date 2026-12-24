// Type pins of djk/contract/streams.ts: the exported tables keep the exact types they had as hand-written literals.
import { BK_STROEME, INSTRUMENT_STROEME, INTERNE_EINGAENGE, REC_EINGANG, STROM_KANAL, STROM_MIDI_ZIEL } from '../../streams.ts';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;

export const kanalTypeIsPinned: Equal<typeof STROM_KANAL, {
  readonly 1: 'erz/1'; readonly 2: 'erz/2'; readonly 3: 'erz/3'; readonly 5: 'erz/5'; readonly 6: 'erz/6'; readonly 7: 'erz/7';
  readonly 9: 'erz/9'; readonly 10: 'erz/10';
}> = true;
export const instrumentTypeIsPinned: Equal<typeof INSTRUMENT_STROEME, readonly [2, 3, 5, 6, 7, 9, 10]> = true;
export const bkTypeIsPinned: Equal<typeof BK_STROEME, readonly [5, 6, 7, 9, 10]> = true;
export const midiTypeIsPinned: Equal<typeof STROM_MIDI_ZIEL, {
  readonly 5: 'midi:3:1'; readonly 6: 'midi:3:2'; readonly 7: 'midi:3:3'; readonly 9: 'midi:4:1'; readonly 10: 'midi:4:2';
}> = true;
export const recTypeIsPinned: Equal<typeof REC_EINGANG, {
  readonly 'erz/1': 11; readonly 'erz/2': 12; readonly 'erz/3': 13; readonly 'erz/5': 15; readonly 'erz/6': 16; readonly 'erz/7': 17;
  readonly 'pad/1': 21; readonly 'pad/2': 22; readonly 'deck/1': 23; readonly 'deck/2': 24;
  readonly 'place/5': 25; readonly 'place/6': 26; readonly 'place/7': 27; readonly 'place/8': 28; readonly 'loops/1': 29;
}> = true;
export const inputsTypeIsPinned: Equal<typeof INTERNE_EINGAENGE,
  readonly ['erz/1', 'erz/2', 'erz/3', 'erz/5', 'erz/6', 'erz/7', 'pad/1', 'pad/2', 'deck/1', 'deck/2',
    'place/5', 'place/6', 'place/7', 'place/8', 'loops/1']> = true;
