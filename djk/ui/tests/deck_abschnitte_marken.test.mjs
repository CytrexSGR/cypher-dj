// Track structure task 4: the pure part of deck_abschnitte.js (route answer to band and mark lists). No DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { abschnittMarken, cuesTaste, padTitel } from '../public/deck_abschnitte.js';

const antwort = {
  material_id: 'm1', fassung: 1, stand: '1|0',
  abschnitte: [
    { name: 'intro', farbe: '#58d66b', von_frame: 0, bis_frame: 960000, takt: 1, takte: 8 },
    { name: 'voll', von_frame: 960000, bis_frame: 1200000, takt: 9, takte: 2 },
    { name: 'unbekannt', von_frame: 1200000, bis_frame: 1440000, takt: 11, takte: 2 },
    { name: 'drop', farbe: '#ff5a1f', von_frame: 1440000, bis_frame: 2880000, takt: 13, takte: 12 },
  ],
  vorschlaege: [
    { rang: 1, name: 'mix in', farbe: '#f5e05a', frame: 480000, quell_beat: 16, takt: 5, da: false },
    { rang: 2, name: 'drop', farbe: '#ff5a1f', frame: 1440000, quell_beat: 48, takt: 13, da: true },
    { rang: 3, name: 'outro', farbe: '#2fd6c3', frame: 2880000, quell_beat: 96, takt: 25, da: false },
  ],
};

test('abschnittMarken: bands from sections with a colour, marks from suggestions not yet set', () => {
  const m = abschnittMarken(antwort);
  assert.deepEqual(m.baender, [
    { frame: 0, bis: 960000, farbe: '#58d66b', text: 'intro' },
    { frame: 1440000, bis: 2880000, farbe: '#ff5a1f', text: 'drop' },
  ]);
  assert.deepEqual(m.vorschlaege, [
    { frame: 480000, farbe: '#f5e05a', text: 'mix in' },
    { frame: 2880000, farbe: '#2fd6c3', text: 'outro' },
  ]);
});

test('abschnittMarken: an empty answer or junk gives empty lists', () => {
  for (const j of [{}, null, undefined, { abschnitte: 5 }]) {
    assert.deepEqual(abschnittMarken(j), { baender: [], vorschlaege: [] });
  }
});

test('cuesTaste: counts the suggestions not yet set; off with none or without sections', () => {
  assert.deepEqual(cuesTaste(antwort), { zahl: 2, aus: false });
  assert.deepEqual(cuesTaste({ ...antwort, vorschlaege: antwort.vorschlaege.map((v) => ({ ...v, da: true })) }), { zahl: 0, aus: true });
  assert.deepEqual(cuesTaste({ ...antwort, abschnitte: [] }), { zahl: 0, aus: true });
  for (const j of [{}, null, undefined]) assert.deepEqual(cuesTaste(j), { zahl: 0, aus: true });
});

test('padTitel: a named cue names its section, an unnamed one keeps the old text', () => {
  assert.match(padTitel(3, { art: 'shot', name: 'drop', von: 'analyse' }), /^Cue 3: drop \(from the analysis\) · click = play/);
  assert.match(padTitel(3, { art: 'shot', name: 'drop' }), /^Cue 3: drop · click = play/);
  assert.equal(padTitel(2, { art: 'shot' }), 'Cue 2: SHOT · click = play · shift+click = SHOT/LOOP · right click = delete');
  assert.equal(padTitel(4, { art: 'loop', laenge: 8 }), 'Cue 4: LOOP 8 · click = play · shift+click = SHOT/LOOP · right click = delete');
  assert.equal(padTitel(5, undefined), 'Cue 5: empty · click = set here (while a loop runs: store that loop)');
});
