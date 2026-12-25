// A refusal says what is allowed: a channel that takes no graph, a path that is no control, a track target that is no target.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { pruefeSpur } from '../track.ts';
import { CHAIN_STRIPS } from '../chain.ts';

belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };

test('a graph on a channel that takes none names the channels that do', async (t) => {
  const s = await echterServer(t, 'rt', 40);
  for (const kanal of ['deck/2.5', 'deck/3', 'deck/2.1']) {
    const r = await s.post('/graph', { kanal, name: 'x' }, CYPHER);
    assert.deepEqual([r.code, r.j.fehler], [400, 'ausserhalb_bereich'], JSON.stringify(r.j));
    for (const word of [kanal, ...CHAIN_STRIPS, '<strip>.2', 'fx/3', 'erz/1', 'the strip name itself']) {
      assert.ok(r.j.text.includes(word), `${kanal}: the text names ${word}: ${r.j.text}`);
    }
  }
});

test('a path that is no control says what a path looks like, and where a stream is', async (t) => {
  const s = await echterServer(t, 'rt', 41);
  const r = await s.post('/regler', { pfad: 'strom/1/fader', nach: -6, hold_beats: 2 }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [400, 'pfad'], JSON.stringify(r.j));
  for (const word of ['strom/1/fader', 'deck/1/fader', 'erz/<n>']) assert.ok(r.j.text.includes(word), `${word}: ${r.j.text}`);
});

test('a track move that is refused names every target form, and who takes von', () => {
  const move = (f) => pruefeSpur({ name: 'x', fahrten: [{ ab_takt: 1, takte: 2, ...f }] }, new Set(['cutoff'])).fehler;
  assert.match(move({ ziel: 'maschine/2/kick', nach: 0.8 }), /maschine\/<place>\/muster.*maschine\/<place>\/<track>\/<knob>.*wirt:.*strom:/);
  assert.match(move({ ziel: 'deck/2/filter', von: 0.2, nach: 0.8 }), /von: only for wirt:.* and maschine\/.*a channel path starts from where it stands/);
  assert.match(move({ ziel: 'wirt:bass/cutoff', von: 'low', nach: 0.8 }), /von: number expected/);
  assert.equal(move({ ziel: 'maschine/2/1/cutoff', von: 0.2, nach: 0.8 }), undefined, 'a machine knob takes von');
});
