// PREPARE in the media browser: a row and the detail panel show the same track. Both must follow the run; before, only the one drawn last did,
// and a panel drawn from an older state took the row's place: the row stood at "0:02" for good.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const stand = { status: 'laeuft', vergangen_s: 2 };
installiere({ html: '<div id="row"></div><div id="panel"></div>', antworten: {
  'POST /mediathek/vorbereiten': { code: 202, j: { ok: true } }, 'GET /mediathek/vorbereiten': () => ({ j: { ...stand } }), 'GET /bestand': { j: [] } } });
const { libKnoepfe } = await import('../public/library_view.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('every place that shows a track under preparation follows the run', async () => {
  const row = document.querySelector('#row'), panel = document.querySelector('#panel');
  const t = { material_id: 'm1', titel: 'Tour', pfad_da: true };
  libKnoepfe(row, t);
  row.querySelector('button').click();
  await wait(50);
  assert.equal(row.querySelector('button').textContent, 'PREPARING…');
  libKnoepfe(panel, { material_id: 'm1', titel: 'Tour', pfad_da: true, vorbereitung: null });   // drawn from a state that knows nothing of the run
  assert.equal(panel.querySelector('button').textContent, 'PREPARING…', 'no second PREPARE for a run that is under way');
  await wait(2200);
  stand.vergangen_s = 6;
  await wait(2200);
  assert.match(row.textContent, /0:06/);
  assert.match(panel.textContent, /0:06/);
  stand.status = 'fehler'; stand.grund = 'no beats';
  await wait(2200);
  assert.equal(row.querySelector('button').textContent, 'RETRY');
  assert.equal(panel.querySelector('button').textContent, 'RETRY');
});
