// The page is English: history labels of stream writes say "Stream" (stored "Strom" labels too), no tooltip shows a channel code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { labelText } from '../public/production/history.js';
import { aliasInsert } from '../areas/live/controls.ts';

const text = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

test('stored "Strom" labels are shown as "Stream", also behind Undo and Redo', () => {
  assert.equal(labelText('Strom track 3'), 'Stream track 3');
  assert.equal(labelText('Undo: Strom 3 eq/low'), 'Undo: Stream 3 eq/low');
  assert.equal(labelText('Redo: Strom track 10'), 'Redo: Stream track 10');
  assert.equal(labelText('Rename track to Strom der Zeit'), 'Rename track to Strom der Zeit', 'a name of the human stays');
});

test('the server writes the labels in English', () => {
  assert.doesNotMatch(text('../areas/live/strudel.ts') + text('../areas/live/controls.ts'), /label: `Strom /);
});

test('a knob of a stream strip writes "Stream 3 eq/low" into the history of the project', async () => {
  let label = null;
  const projekt = { rev: 1, spuren: [{ id: 's3', inserts: [{ id: 'i1', art: 'komp' }] }] };
  const page = { json: () => {}, quelle: () => 'andreas', proj: { zugang: { offen: () => ({ projekt }) }, sitzung: { aendern: async (x) => { label = x.label; return { code: 200, j: {} }; } } } };
  await aliasInsert.call(page, { art: 'insert', strom: 3, spur_id: 's3', insert: 'komp', param: 'threshold' }, 'strom/3/eq/low', 0.5, 0, null);
  assert.equal(label, 'Stream 3 eq/low');
});

test('the tooltip of the loop REC button names stream 1, no channel code', () => {
  const title = text('../public/index.html').match(/id="rec-knopf"[^>]*title="([^"]*)"/)[1];
  assert.equal(title, 'Record DRUMS (stream 1, pre-fader) into a new loop');
});
