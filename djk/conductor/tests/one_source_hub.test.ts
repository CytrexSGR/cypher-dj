// One source, strand F3 (hub): deck, send and bass patterns are built from the generated lists and stay bit-equal with the literals they
// replaced. The reference literals below are today's values; a changed list in pult.json must show up here as a deliberate edit.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASS, BASS_STEM, BASS_STRIP } from '../src/coupling.ts';
import { pultContainerPfad, pultModulePlaces } from '../../contract/pult.ts';
import { DECKS, LEISER_PFAD, REGLER, deckNrVon, kanalVon, machtLeiser } from '../src/controls_info.ts';
import { annahme, welt } from './support/world.ts';

// the rule of the four-place console, as a literal: for every path that existed then, nothing may change
const BASS_VIER = /^((deck\/[12]|pad\/[12]|erz\/(1|2|3|5|6|7|9|10))\/(eq\/tief|kill\/tief)|deck\/[1-4]\/stem\/bass)$/;
// the places added since (E to H, L) carry the bass on the same two rows of their strips
const LATER_PLACES = pultContainerPfad.slice(4);
const BASS_REF = (p: string): boolean => BASS_VIER.test(p) || LATER_PLACES.some((k) => p === `${k}/eq/tief` || p === `${k}/kill/tief`);
const LATER_GROUP = `place/(${pultModulePlaces.join('|')})|loops/1`;

test('BASS has the source and flags of the literal it replaced, and BASS_STRIP and BASS_STEM are its two parts', () => {
  assert.equal(BASS.source, new RegExp(`^(${BASS_STRIP}|${BASS_STEM})$`).source);
  assert.equal(BASS.flags, '');
  assert.equal(BASS_STRIP, '(deck/[12]|pad/[12]|' + LATER_GROUP + '|erz/(1|2|3|5|6|7|9|10))/(eq/tief|kill/tief)');
  assert.equal(BASS_STEM, 'deck/[1-4]/stem/bass');
});

test('BASS accepts and refuses the same paths as the literal for every regler row and the edge paths', () => {
  const extra = ['place/9/eq/tief', 'place/4/kill/tief', 'loops/2/eq/tief', 'deck/3/eq/tief', 'deck/4/stem/bass', 'erz/4/eq/tief', 'erz/8/eq/tief', 'pad/3/kill/tief', 'erz/10/kill/tief', 'deck/5/stem/bass'];
  for (const p of [...REGLER.keys(), ...extra]) assert.equal(BASS.test(p), BASS_REF(p), p);
});

test('LEISER_PFAD has the source and flags of the literal and no state flag', () => {
  assert.equal(LEISER_PFAD.source, /\/(fader|send\/[1-4])$/.source);
  assert.equal(LEISER_PFAD.flags, '');
});

test('machtLeiser equals the reference rule for every regler row and move', () => {
  const ref = (p: string, v: number, n: number): boolean =>
    /\/kill\/(tief|mitte|hoch)$/.test(p) ? n === 1 : (/\/(fader|send\/[1-4])$/.test(p) && kanalVon(p) !== null) ? n < v : false;
  for (const p of REGLER.keys()) {
    for (const [von, nach] of [[0, -1], [-1, 0], [0, 0], [0, 1], [1, 0]]) assert.equal(machtLeiser(p, von, nach), ref(p, von, nach), `${p} ${von} ${nach}`);
  }
});

test('deckNrVon equals the reference for decks, other paths and null', () => {
  const ref = (k: string | null): number | null => {
    const m = k ? /^deck\/([1-4])$/.exec(k) : null;
    return m ? Number(m[1]) : null;
  };
  for (const k of ['deck/1', 'deck/2', 'deck/3', 'deck/4', 'deck/5', 'deck/0', 'pad/1', '', null, 'deck/1/fader', 'xdeck/1']) {
    assert.equal(deckNrVon(k), ref(k), String(k));
  }
});

test('DECKS keeps its name and value', () => {
  assert.deepEqual([...DECKS], ['deck/1', 'deck/2', 'deck/3', 'deck/4']);
});

test('the spiegel answers inhalt by the deck pattern of the source', () => {
  const w = welt();
  const a = annahme(w);
  assert.equal(a.spiegel.inhalt('deck/1'), 'f0000000000000a1/128000_r1');
  assert.equal(a.spiegel.inhalt('deck/2'), 'f0000000000000b2/128000_r1');
  assert.equal(a.spiegel.inhalt('deck/3'), null);
  assert.equal(a.spiegel.inhalt('pad/1'), null);
  assert.equal(a.spiegel.inhalt('deck/9'), null);
});

test('the hearing-licence LEDs are set for decks 1 to 4 under the names the core and the page know', () => {
  const w = welt();
  annahme(w);
  const leds = w.gesendet.filter((g) => g.adresse === '/k/led' && /_hoerschein_/.test(String(g.felder.name))).map((g) => [g.felder.name, g.felder.zustand]);
  assert.deepEqual(leds, [
    ['deck1_hoerschein_ok', 0], ['deck1_hoerschein_rot', 0],
    ['deck2_hoerschein_ok', 1], ['deck2_hoerschein_rot', 0],
    ['deck3_hoerschein_ok', 0], ['deck3_hoerschein_rot', 0],
    ['deck4_hoerschein_ok', 0], ['deck4_hoerschein_rot', 0],
  ]);
});
