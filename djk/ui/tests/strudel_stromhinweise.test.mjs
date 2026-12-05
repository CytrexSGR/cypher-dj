// Wave 25 S1: the hints a pattern write gives when its stream cannot sound the pattern. Pure function: facts of the pattern x state of the stream.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stromHinweise, faktenAusAusgabe, faktenForm, tonhoeheHinweise } from '../areas/live/strudel_hints.ts';

const OHNE_TON = { ereignisse: 16, mit_ton: 0, klaenge: ['hh'] };
const MIT_TON = { ereignisse: 4, mit_ton: 4, klaenge: [] };
const LEER = { instrument: null, effekt: null, noten: 'midi' };

test('(a) an instrument graph on the stream and a pattern without a pitch: s(...) triggers nothing', () => {
  const h = stromHinweise(5, OHNE_TON, { ...LEER, instrument: 'lead-fm' });
  assert.equal(h.length, 1);
  assert.match(h[0], /^stream 5 carries the instrument graph lead-fm: it is played by note\(\.\.\.\), s\(\.\.\.\) triggers nothing here/);
  assert.match(h[0], /note\(/);
});
test('(a) the same graph with a pitched pattern: no hint', () => {
  assert.deepEqual(stromHinweise(5, MIT_TON, { ...LEER, instrument: 'lead-fm' }), []);
});
test('(a) a pattern without a pitch and without s(...) is named by its lack of pitch', () => {
  const h = stromHinweise(2, { ereignisse: 4, mit_ton: 0, klaenge: [] }, { ...LEER, instrument: 'bass-fm' });
  assert.match(h[0], /no pitch/);
  assert.doesNotMatch(h[0], /s\(\.\.\.\) triggers nothing/);
});
test('(a) a graph on a stream whose erzeuger runs in kit mode: the notes are kit indices, so no hint about the pitch', () => {
  assert.deepEqual(stromHinweise(2, OHNE_TON, { ...LEER, instrument: 'bass-fm', noten: 'kit' }), []);
});
test('(b) a Baukasten stream without any instrument: nothing will sound, whatever the pattern is', () => {
  for (const f of [OHNE_TON, MIT_TON]) {
    const h = stromHinweise(6, f, LEER);
    assert.equal(h.length, 1);
    assert.match(h[0], /^stream 6 has no instrument/);
    assert.match(h[0], /nothing will sound/);
    assert.match(h[0], /graph \{kanal: "erz\/6", name\}/);
  }
});
test('(c) an effect graph on a Baukasten stream and no instrument: named, with the way out', () => {
  const h = stromHinweise(10, MIT_TON, { ...LEER, effekt: 'fx-chorus' });
  assert.equal(h.length, 1);
  assert.match(h[0], /^stream 10 carries the effect graph fx-chorus and no instrument/);
  assert.match(h[0], /graph \{kanal: "erz\/10", name: ""\}/);
});
test('an effect graph on stream 3 is normal (the stream has its own sound): no hint', () => {
  assert.deepEqual(stromHinweise(3, MIT_TON, { ...LEER, effekt: 'fx-chorus' }), []);
});
test('(d) kit sounds with s(...) on a stream that plays an instrument, not a kit', () => {
  const h = stromHinweise(2, { ereignisse: 8, mit_ton: 0, klaenge: ['bd'] }, LEER);
  assert.equal(h.length, 1);
  assert.match(h[0], /^stream 2 plays an instrument, not a kit: s\(\.\.\.\) triggers nothing here/);
});
test('(d) not on a kit stream: stream 1, or stream 2 in kit mode, or a stream whose mode is not known', () => {
  assert.deepEqual(stromHinweise(1, OHNE_TON, { ...LEER, noten: 'kit' }), []);
  assert.deepEqual(stromHinweise(2, OHNE_TON, { ...LEER, noten: 'kit' }), []);
  assert.deepEqual(stromHinweise(2, OHNE_TON, { ...LEER, noten: null }), []);
});
test('silence and unknown facts give no hint, on any stream', () => {
  for (const s of [1, 2, 3, 5, 6, 10]) {
    assert.deepEqual(stromHinweise(s, { ereignisse: 0, mit_ton: 0, klaenge: [] }, LEER), [], `stream ${s}`);
    assert.deepEqual(stromHinweise(s, null, LEER), [], `stream ${s} without facts`);
  }
});
test('faktenAusAusgabe reads the fakten line of djk-muster and nothing else', () => {
  const aus = 'djk-muster: hinweis: Strudel: x\ndjk-muster: fakten: {"ereignisse":4,"mit_ton":0,"klaenge":["bd"]}\ndjk-muster: gesetzt (x)\n';
  assert.deepEqual(faktenAusAusgabe(aus), { ereignisse: 4, mit_ton: 0, klaenge: ['bd'] });
  assert.equal(faktenAusAusgabe('djk-muster: gesetzt (x)\n'), null);
  assert.equal(faktenAusAusgabe('djk-muster: fakten: {kaputt\n'), null);
  assert.equal(faktenAusAusgabe('djk-muster: fakten: {"ereignisse":"x"}\n'), null);
});

// Wave 28 G2: several pitches written to a graph that plays one pitch until a key follow knob is opened
const FEST = { folgt_noten: false, knopf: { nr: 6, name: 'Key follow', vorgabe: 0 } };
const MELODIE = { ereignisse: 8, mit_ton: 8, toene: 3, klaenge: [] };
const INST = { ...LEER, instrument: 'percussion-tom' };
test('G2 the hint names the graph, the knob with its number and name, the count of pitches and the way to open it', () => {
  const h = tonhoeheHinweise(3, MELODIE, INST, () => FEST);
  assert.equal(h.length, 1);
  assert.equal(h[0], 'stream 3 carries the graph percussion-tom, which plays every note at one pitch until knob 6 Key follow is opened: this pattern writes 3 different pitches. Open the knob with regler erz/3/bk/6 1, or write one pitch.');
});
test('G2 a graph without a knob that opens it says so and points to a graph that follows the keys', () => {
  const h = tonhoeheHinweise(2, MELODIE, { ...LEER, instrument: 'drums-kick' }, () => ({ folgt_noten: false }));
  assert.match(h[0], /^stream 2 carries the graph drums-kick, which plays every note at one pitch and has no knob that changes it: this pattern writes 3 different pitches/);
  assert.match(h[0], /graph that follows the keys/);
});
test('G2 no hint for one pitch, a following graph, a stream without a graph, a kit stream, silence or unknown facts', () => {
  const alle = (f, z, tonhoehe = FEST) => tonhoeheHinweise(3, f, z, () => tonhoehe);
  assert.deepEqual(alle({ ...MELODIE, toene: undefined }, INST), []);
  assert.deepEqual(alle(MELODIE, INST, null), []);
  assert.deepEqual(alle(MELODIE, LEER), []);
  assert.deepEqual(alle(MELODIE, { ...INST, noten: 'kit' }), []);
  assert.deepEqual(alle({ ereignisse: 0, mit_ton: 0, klaenge: [] }, INST), []);
  assert.deepEqual(alle(null, INST), []);
});
test('G2 the facts keep toene only as an integer from two on', () => {
  assert.equal(faktenForm({ ereignisse: 4, mit_ton: 4, toene: 3, klaenge: [] }).toene, 3);
  assert.equal('toene' in faktenForm({ ereignisse: 4, mit_ton: 4, toene: 1, klaenge: [] }), false);
  assert.equal('toene' in faktenForm({ ereignisse: 4, mit_ton: 4, toene: 'x', klaenge: [] }), false);
  assert.equal('toene' in faktenForm({ ereignisse: 4, mit_ton: 4, klaenge: [] }), false);
});

test('G2 the running knob positions are handed to the lookup (an open knob gives no hint)', () => {
  let gesehen = null;
  const h = tonhoeheHinweise(3, MELODIE, { ...INST, regler: new Map([[6, 1]]) }, (g, st) => { gesehen = st; return st?.get(6) === 1 ? null : FEST; });
  assert.deepEqual(h, []);
  assert.equal(gesehen.get(6), 1);
});
