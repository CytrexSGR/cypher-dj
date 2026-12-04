// C7: the jam write carries the warnings Strudel logged while the pattern was evaluated (field `hinweise`, as the clip path does), on every write.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, musterAnwaermen } from './support/proj_stack.mjs';

process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';   // the 2 s wall-clock limit of the pattern check child loses on a starved core and then answers its time limit (no hinweise); the cap only bounds a hang
await musterAnwaermen(import.meta.url);
process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

async function modul(t) {
  const { url } = await stapel(t, { attrappe: { toml: 'start_bpm = 200\n', env: {} } });
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Jam', werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle: [
    { befehl: 'werkbank_spur_neu', name: 'Bass', geraet: { art: 'intern', name: 'bk', graph: 'bass-banddrive', parameter: {} }, loop_beats: 16 }] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
  return { url, spur: p.spuren[0].id };
}

test('jam muster: arithmetic Strudel skips is reported in hinweise on the first AND the second write; a clean pattern has an empty list', async (t) => {
  const e = await modul(t);
  const schlecht = 'n("0 2").add("<0 3>")';
  for (let i = 0; i < 2; i++) {
    const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.spur, code: schlecht });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.ok(Array.isArray(r.j.hinweise), `write ${i + 1}: ${JSON.stringify(r.j)}`);
    assert.ok(r.j.hinweise.some((h) => /arithmetic on control pattern/.test(h)), JSON.stringify(r.j.hinweise));
  }
  const gut = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.spur, code: 'n("0 2").add(n("<0 3>"))' });
  assert.equal(gut.code, 200, JSON.stringify(gut.j));
  assert.deepEqual(gut.j.hinweise, [], JSON.stringify(gut.j));
});
