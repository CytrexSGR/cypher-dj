// The word a machine track goes by in the step windows (areas/live/track_label.ts, GET /maschine/stand `spuren[i].label`).
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { trackLabel } from '../areas/live/track_label.ts';

const bk = (graph, ...tones) => ({ geraet: { art: 'intern', name: 'bk', graph },
  mzellen: [null, { noten: tones.flatMap((t, i) => [t].flat().map((ton) => ({ beat: i / 4, ton, vel: 100, laenge: 0.25 }))) }] });
const word = (graph, ...tones) => trackLabel(bk(graph, ...tones), null);

test('a drum kit is called after the drums its patterns use', () => {
  assert.equal(word('drums-909'), 'drums', 'nothing written yet');
  assert.equal(word('drums-909', 36, 36), 'kick');
  assert.equal(word('drums-909', 36, 42, 38), 'drums');
  assert.equal(word('drums-909', 42, 46), 'hats');
  assert.equal(word('drums-909', 39, 46, 51), 'tops');
  assert.equal(word('drums-808', 41, 48), 'toms');
  assert.equal(word('drums-808', 37, 75, 41), 'perc');
  assert.equal(word('drums-909', 39, 38), 'clap');
  assert.equal(word('drums-909', 38, 37), 'snare');
  assert.equal(word('drums-909', 99), 'drums', 'a pitch no lane has');
});

test('a sound is called by its first word, hats and toms by their short one', () => {
  const s = (name) => trackLabel(bk('tk-x'), name);
  assert.deepEqual(['Kick 909', 'Closed hat', 'Open hat', 'Tom low', 'Cowbell', 'Scatty-break 174', '  ', '99 clap'].map(s),
    ['kick', 'hat', 'open', 'tom', 'cowbell', 'scatty', null, '99']);
});

test('other instruments: by their name where it says more, else by their kind; chords by what they play', () => {
  assert.equal(word('kick-synth', 36), 'kick');
  assert.equal(word('percussion-shaker', 60), 'shaker');
  assert.equal(word('percussion-metallic', 60), 'metal');
  assert.equal(word('fx-downlifter', 60), 'fall');
  assert.equal(trackLabel({ geraet: { art: 'intern', name: 'rb338' }, mzellen: [] }, null), 'acid');
  assert.equal(trackLabel({ geraet: { art: 'external', name: 'x' }, mzellen: [] }, null), null, 'a hardware track');
  assert.equal(word('some-own-graph', 60), null, 'an unknown graph has no kind');
});

test('every track of the factory boxes gets a word of at most seven letters', () => {
  const folder = new URL('../../starter/boxes/', import.meta.url);
  for (const f of fs.readdirSync(folder).filter((n) => n.endsWith('.json'))) {
    for (const t of JSON.parse(fs.readFileSync(new URL(f, folder), 'utf8')).tracks) {
      if (!t.device?.startsWith('bk:')) continue;
      const w = trackLabel(bk(t.device.slice(3), 60), null);
      assert.ok(w === null || /^[a-z]{2,7}$/.test(w), `${f} track ${t.nr}: ${w}`);
    }
  }
});
