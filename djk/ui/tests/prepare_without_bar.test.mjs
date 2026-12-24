// A track without a beat (ambient, free time): the preparer answers `ohne_takt` and ends with 3. That is no failure of a run: the page says so in
// plain words and offers no RETRY, which could not succeed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vorbereiter } from '../media_library.ts';
import { OHNE_TAKT_TEXT, vorbereitText, statusText, fehlerAnzeige } from '../public/browse.js';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { baueEinleser, warte } from './support/media_library.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MID = '0123456789abcdef';

test('the preparer\'s ohne_takt answer is the state of the track, not exit_3', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const e = baueEinleser(d, { ausgabe: '{"status": "ohne_takt", "material_id": "", "grund": "zu wenige Schlaege"}', rc: 3 });
  const v = new Vorbereiter({ python: e.skript, cwd: d, bestand: d });
  assert.equal(v.starte(MID, '/m/pad.wav', 'Pad'), 'gestartet');
  for (let i = 0; i < 1000 && v.stand(MID).status === 'laeuft'; i++) await warte(10);
  assert.deepEqual([v.stand(MID).status, v.stand(MID).grund], ['fehler', 'ohne_takt']);
});

test('the row says in one sentence that there is no beat', () => {
  assert.match(OHNE_TAKT_TEXT, /no steady beat/i);
  assert.equal(vorbereitText({ status: 'fehler', grund: 'ohne_takt', name: 'beats' }), OHNE_TAKT_TEXT);
  assert.equal(fehlerAnzeige({ status: 'fehler', grund: 'ohne_takt', grund_stufe: 'beats' }), OHNE_TAKT_TEXT);
  assert.equal(statusText({ material_id: 'a', status: 'fehler', grund: 'ohne_takt' }), 'NO BEAT');
  assert.equal(statusText({ material_id: 'a', status: 'fehler', grund: 'exit_1' }), 'FAILED');
  assert.equal(vorbereitText({ status: 'fehler', grund: 'exit_1', name: 'beats' }), 'FAILED at beats: exit_1');
});

test('no RETRY button for a track without a beat; other failures keep it', async () => {
  installiere({ html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'), antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] } } });
  await import('../public/app.js');
  const { libKnoepfe } = await import('../public/library_view.js');
  const El = attrappe.body.constructor;
  const zelle = (t) => { const td = new El('td'); attrappe.body.append(td); libKnoepfe(td, { material_id: 'm1', pfad_da: true, ...t }); return td.querySelectorAll('button')[0]; };
  const b = zelle({ status: 'fehler', grund: 'ohne_takt' });
  assert.deepEqual([b.textContent, b.disabled, b.title], ['NO BEAT', true, OHNE_TAKT_TEXT]);
  const r = zelle({ status: 'fehler', grund: 'exit_1' });
  assert.deepEqual([r.textContent, !!r.disabled], ['RETRY', false]);
});
