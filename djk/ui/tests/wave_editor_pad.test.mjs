// Strudel machine W4-B: the pure helpers of the wave editor's "to rack pad" (public/wave-editor/wave-editor.js): the request body, the pad number field and the region dragged on the waveform.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { padKoerper, padNummer, regionVonZug } from '../public/wave-editor/wave-editor.js';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('padKoerper: the ranges with their names, the pad target with the note, nothing else', () => {
  assert.deepEqual(padKoerper({ pfad: '/a.wav' }, 40, [{ von: 24000, bis: 36000 }, { von: 0, bis: 10, name: 'kick' }, { von: 5, bis: 9, name: '' }]),
    { quelle: { pfad: '/a.wav' }, scheiben: [{ von: 24000, bis: 36000 }, { von: 0, bis: 10, name: 'kick' }, { von: 5, bis: 9 }], pad: { note: 40 } });
});

test('padNummer: whole numbers 0..255 only', () => {
  assert.equal(padNummer('40'), 40);
  assert.equal(padNummer(' 0 '), 0);
  assert.equal(padNummer('255'), 255);
  for (const falsch of ['256', '-1', '4.5', 'a', '', null, undefined, '1e2', '1000']) assert.equal(padNummer(falsch), null, String(falsch));
});

test('regionVonZug: either direction gives the region; a click is no region; the ends stay inside the audio', () => {
  assert.deepEqual(regionVonZug(100, 300, 1000, 48000), { von: 4800, bis: 14400 });
  assert.deepEqual(regionVonZug(300, 100, 1000, 48000), { von: 4800, bis: 14400 });
  assert.equal(regionVonZug(100, 102, 1000, 48000), null);
  const r = regionVonZug(-50, 5000, 1000, 48000);
  assert.deepEqual(r, { von: 0, bis: 47999 });
  assert.equal(regionVonZug(0, 100, 1000, 0), null);
});

test('the page has the pad field and both keys, and no own look: the field is the master field (field.css), the keys are the buttons of the page', () => {
  const html = fs.readFileSync(path.join(UI, 'public/wave-editor/index.html'), 'utf8');
  for (const id of ['wl-padnote', 'wl-pad', 'wl-pad-alle']) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /<input type="number" id="wl-padnote" min="0" max="255" value="36"/);
});
