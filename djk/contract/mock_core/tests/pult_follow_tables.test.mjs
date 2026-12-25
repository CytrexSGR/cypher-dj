// node --test tests/pult_follow_tables.test.mjs: the stand-in maps places and players through the binding and builds its channel tables
// from the generated console module. Characterization of today's values (under the identity binding player n sits on place n).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fahre } from '../sequences_fast.mjs';
import { containerVonPlayer, playerVonContainer, placeOfStrip, istDeck, LEDS } from '../contract.mjs';
import { SLOTS } from '../graph.mjs';
import { hoerbar, tiefOffen, sicht } from '../level.mjs';
import { S, arbeitsbestand, sende, erwarte, teil, hoerschein, inhalt, q } from './help.mjs';
import { pultChainExtraSlots, pultContainerPfad } from '../../pult.ts';

const gruen = (r) => assert.ok(r.ok, r.fehler.join('\n'));
const cfg = { arbeitsbestand: arbeitsbestand() };

test('vertrag tables: strip of a player, player and place of a strip, the deck path test and the LED names', () => {
  assert.deepEqual([1, 2, 3, 4].map(containerVonPlayer), ['deck/1', 'deck/2', 'pad/1', 'pad/2']);
  assert.equal(containerVonPlayer(0), undefined);
  assert.equal(containerVonPlayer(5), undefined);
  const strips = ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'bus/1', 'master'];
  assert.deepEqual(strips.map(playerVonContainer), [1, 2, 3, 4, 0, 0]);
  assert.deepEqual(strips.map(placeOfStrip), [1, 2, 3, 4, 0, 0]);
  for (const k of ['deck/1', 'deck/4']) assert.equal(istDeck(k), true, k);
  for (const k of ['deck/0', 'deck/5', 'deck/10', 'deck/01', 'deck/1/', 'pad/1', 7]) assert.equal(istDeck(k), false, String(k));
  assert.equal(LEDS.size, 37);
  assert.ok(LEDS.has('deck4_roll'));
  assert.ok(!LEDS.has('deck5_loop'));
});

test('graph tables: the slot list and the channels that take a graph', () => {
  assert.deepEqual(SLOTS, [...pultContainerPfad, 'fx/3', 'fx/4', 'master',
    'strom/2', 'strom/3', 'strom/5', 'strom/6', 'strom/7', 'strom/9', 'strom/10', ...pultChainExtraSlots]);   // then slots 2.. of the effect chains
  const graphen = { frei: { eingang: true, latenz: 0 } };
  const laden = (id, kanal) => ['/k/kanal/graph', 'hsss', id, 'andreas', kanal, ''];
  const r = fahre([
    sende(1000, laden(1, 'pad/2')),
    erwarte(3000, q(1, 'andreas', 3)),
    sende(3500, laden(2, 'fx/2')),
    erwarte(5000, q(2, 'andreas', 6, null, 'ausserhalb_bereich')),
    sende(5500, laden(3, 'deck/3')),
    erwarte(7000, q(3, 'andreas', 6, null, 'ausserhalb_bereich')),
  ], { cfg: { ...cfg, graphen } });
  gruen(r);
});

test('hoerschein channel: deck/1..4 and pad/1, pad/2 are known channels, deck/5 and pad/3 are not', () => {
  const r = fahre([
    sende(1000, hoerschein(1, 'h_a', 'deck/4', inhalt())),
    erwarte(3000, q(1, 'leitstand', 3)),
    sende(3500, hoerschein(2, 'h_b', 'deck/5', inhalt())),
    erwarte(5000, q(2, 'leitstand', 6, null, 'unbekannter_regler')),
    sende(5500, hoerschein(3, 'h_c', 'pad/3', inhalt())),
    erwarte(7000, q(3, 'leitstand', 6, null, 'unbekannter_regler')),
  ], { cfg });
  gruen(r);
});

test('stems: a part on deck/3/stem/bass with player 3 empty is refused keine_stems', () => {
  const r = fahre([
    sende(1000, teil(1, 'cypher', 'p1', 0, 'deck/3/stem/bass', 4, 0, 0)),
    erwarte(3000, q(1, 'cypher', 1)),
    erwarte(S(5), q(1, 'cypher', 6, null, 'keine_stems')),   // refused when the part starts (beat 4)
  ], { cfg });
  gruen(r);
});

test('pegel: hoerbar and tiefOffen on a place strip follow the container art and its player; a bus has no player', () => {
  const stub = (art, deck, vals = {}) => {
    const K = { cfg: { hoerbar_db: -60, tief_offen_db: -12 }, container: [{ art: 1 }, { art: 1 }, { art }, { art: 1 }], decks: { 3: deck } };
    const v = { ...sicht(K, 0), wert: (p) => vals[p] ?? 0 };
    return [K, v];
  };
  const answers = (art, deck, vals) => { const [K, v] = stub(art, deck, vals); return [hoerbar(K, v, 'pad/1'), tiefOffen(K, v, 'pad/1')]; };
  assert.deepEqual(answers(0, { status: 2, m: { mit_stems: true } }), [false, false], 'art 0 is never hoerbar');
  assert.deepEqual(answers(1, { status: 0, m: { mit_stems: true } }), [false, false], 'art 1, player stopped');
  assert.deepEqual(answers(1, { status: 2, m: { mit_stems: true } }, { 'deck/3/stem/bass': -30 }), [true, false], 'art 1, running, bass stem closed');
  assert.deepEqual(answers(1, { status: 2, m: { mit_stems: true } }, { 'deck/3/stem/bass': 0 }), [true, true], 'art 1, running, bass stem open');
  assert.deepEqual(answers(1, { status: 2, m: { mit_stems: false } }, { 'deck/3/stem/bass': -30 }), [true, true], 'art 1, running, no stems');
  assert.deepEqual(answers(2, undefined), [true, true], 'art 2 is hoerbar without a player');
  const [K, v] = stub(1, undefined);
  assert.equal(hoerbar(K, v, 'bus/1'), true);
  assert.equal(tiefOffen(K, v, 'bus/1'), true);
});
