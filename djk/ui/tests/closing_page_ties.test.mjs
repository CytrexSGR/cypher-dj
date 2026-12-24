// Page values and payload ties of the closing train (task U-T2). The recorded values are today's values: the test is green
// before and after the rewrite of presets.js, recording.js, effects.js and curves.js.
import test from 'node:test';
import assert from 'node:assert/strict';

test('ZIEL_DECK pairs the deck players (connection_model.js ZIEL_DECK)', async () => {
  const { ZIEL_DECK, ANSCHLUSS_DECKS } = await import('../public/anschluss/connection_model.js');
  const keys = Object.keys(ZIEL_DECK).map(Number);
  assert.deepEqual(keys, [...ANSCHLUSS_DECKS], 'connection_model.js ZIEL_DECK: the keys are the players of the deck places');
  assert.deepEqual([...Object.values(ZIEL_DECK)].sort((a, b) => a - b), [...ANSCHLUSS_DECKS].sort((a, b) => a - b),
    'connection_model.js ZIEL_DECK: the values are the same players');
  for (const k of keys) assert.notEqual(ZIEL_DECK[k], k, `connection_model.js ZIEL_DECK: player ${k} must not map to itself`);
});

test('stream names name the kit and the host streams (kanaele.js STROM_NAMEN)', async () => {
  const { stromName } = await import('../public/kanaele.js');
  const { pultStreamNumbers, pultHostStreams } = await import('../public/pult.js');
  const { KIT_STREAMS } = await import('../public/pult_derived.js');
  const named = pultStreamNumbers.filter((n) => stromName(n) !== `S${n}`);
  const expected = [...KIT_STREAMS, ...pultHostStreams].sort((a, b) => a - b);
  assert.deepEqual(named, expected, 'kanaele.js STROM_NAMEN: exactly the kit stream and the host streams carry a display name');
});

test('preset sources', async () => {
  const { kanalArtVon } = await import('../public/presets.js');
  for (const n of [1, 2, 3, 4, 5, 6, 7, 9, 10]) assert.equal(kanalArtVon(`erz/${n}`), 'quelle', `erz/${n}`);
  for (const n of [0, 8, 11]) assert.equal(kanalArtVon(`erz/${n}`), null, `erz/${n}`);
});

test('MIDI input value', async () => {
  const { eingangWert, MIDI_EINGANG_OPTIONEN } = await import('../public/production/recording.js');
  assert.equal(eingangWert({ art: 'midi' }), 'midi/1');
  assert.deepEqual(MIDI_EINGANG_OPTIONEN, [{ wert: 'midi/1', text: 'MIDI in' }]);
});

test('return curves', async () => {
  const { art } = await import('../public/curves.js');
  const { numberPattern } = await import('../public/pult.js');
  const { uncaptured } = await import('../public/pult_derived.js');
  assert.equal(art('ret/1/fader'), 'spur_fader');
  assert.equal(art('ret/8/pan'), 'pan');
  assert.equal(art('ret/3/hall/decay'), 'hall');
  // at ten returns numberPattern returns a capturing group: uncaptured() keeps the kind in group 1
  const ret = new RegExp(String.raw`^ret\/${uncaptured(numberPattern(1, 10))}\/(fader|pan)$`);
  assert.equal(ret.exec('ret/10/fader')[1], 'fader');
});

test('BK_KNOB_MIT_GRAPH', async () => {
  const { BK_KNOB_MIT_GRAPH } = await import('../public/effects.js');
  assert.deepEqual(BK_KNOB_MIT_GRAPH, ['erz/2', 'erz/3', 'erz/5', 'erz/6', 'erz/7', 'erz/9', 'erz/10']);
});
