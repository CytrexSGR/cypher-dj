// REC into the loop library, refused by the core: the message line says why. It never claims the page server is unreachable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

let grund = '';
installiere({ antworten: { 'POST /loop': () => ({ j: { ok: true, quittung: { status: 6, grund } } }) } });
globalThis.djkGesendet = [];
const { baueRec, recLaeuft } = await import('../public/loop_rec_view.js');
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((ok) => setImmediate(ok)); };

test('every refusal of the core is named in plain words, an unknown one by its code', async () => {
  baueRec();
  const press = async (g) => { grund = g; document.querySelector('#rec-knopf').click(); await settle(); return document.querySelector('#meldung').textContent; };
  assert.equal(await press('ueberlappung'), 'Recording refused: all recording slots are busy');
  assert.equal(await press('zu_lang'), 'Recording refused: the take would be longer than 60 s at this tempo');
  assert.equal(await press('ki_gestoppt'), 'Recording refused: Stop Cypher is set');
  assert.equal(await press('ausserhalb_bereich'), 'Recording refused: the tempo is changing, wait for the ramp to finish');
  assert.equal(await press('something_new'), 'Recording refused: something_new');
  assert.equal(recLaeuft, false, 'REC can be pressed again');
});
