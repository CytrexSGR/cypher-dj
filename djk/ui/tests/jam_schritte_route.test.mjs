// Wave 29 J1: GET /proj/jam/schritte through the real page server with the stand-in core. The step map of the module's tracks, read-only, under 4 KB.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, musterAnwaermen } from './support/proj_stack.mjs';

process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
await musterAnwaermen(import.meta.url);
process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bk = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });

async function modul(t, spuren = [['Kick', 'drums-909'], ['Bass', 'bass-banddrive']]) {
  const { url, log } = await stapel(t, { attrappe: { toml: 'start_bpm = 200\n', env: {} } });
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Jam', werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle: [
    { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 16 },
    ...spuren.map(([name, graph]) => ({ befehl: 'werkbank_spur_neu', name, geraet: bk(graph), loop_beats: 16 }))] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
  return { url, log, ids: p.spuren.map((s) => s.id) };
}
const schreibe = async (e, i, code, extra = {}) => {
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.ids[i], code, ...extra });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  return r;
};

test('no module open: 409 kein_modul', async (t) => {
  const { url } = await stapel(t, { attrappe: { toml: 'start_bpm = 200\n', env: {} } });
  const r = await ruf(url, 'GET', '/proj/jam/schritte');
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'kein_modul');
});

test('an empty module has an empty map; two low tracks on one step: the map names both tracks and the findings say what to do', async (t) => {
  const e = await modul(t);
  const leer = await ruf(e.url, 'GET', '/proj/jam/schritte');
  assert.equal(leer.code, 200, JSON.stringify(leer.j));
  assert.deepEqual([leer.j.modul.name, leer.j.stroeme, leer.j.hinweise, leer.j.tief_auf_tief], ['Jam', [], undefined, undefined]);

  await schreibe(e, 0, 'note("c1*4")', { bezeichnung: 'kick' });
  await schreibe(e, 1, 'note("c1 ~ ~ ~")', { bezeichnung: 'bass' });
  const r = await ruf(e.url, 'GET', '/proj/jam/schritte');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.stroeme.map((s) => [s.strom, s.spur]), [[1, 'Kick'], [2, 'Bass']]);
  assert.deepEqual(r.j.stroeme[0].stimmen[0].schritte, [1, 5, 9, 13]);
  assert.equal(r.j.stroeme[0].stimmen[0].raster, 'x...x...x...x...');
  assert.equal(r.j.takte, 4, 'the module loop is 16 beats');
  assert.deepEqual(r.j.tief_auf_tief.map((x) => [x.schritt, x.wer]), [[1, ['track 1 "Kick" kick', 'track 2 "Bass" c1 33 Hz']]]);
  assert.match(r.j.hinweise[0], /^Low hits together on step 1: track 1 "Kick" kick and track 2 "Bass" c1 33 Hz\. Move the note off that step/);
  assert.ok(Buffer.byteLength(JSON.stringify(r.j)) < 4096);
  assert.match(r.j.text, /^step +1\.\.\.5\.\.\.9\.\.\.13\.\./);
});

test('it reads and writes nothing: the revision and the notes are the same after, and a second read answers the same', async (t) => {
  const e = await modul(t);
  await schreibe(e, 0, 'note("c1*4")');
  const vorher = (await ruf(e.url, 'GET', '/proj/aktuell')).j.projekt;
  const a = await ruf(e.url, 'GET', '/proj/jam/schritte');
  const b = await ruf(e.url, 'GET', '/proj/jam/schritte');
  const nachher = (await ruf(e.url, 'GET', '/proj/aktuell')).j.projekt;
  assert.deepEqual(a.j, b.j);
  assert.equal(nachher.rev, vorher.rev);
  assert.deepEqual(nachher.spuren[0].clips[0].noten, vorher.spuren[0].clips[0].noten);
});

test('a resting track is in the map and in no finding', async (t) => {
  const e = await modul(t);
  await schreibe(e, 0, 'note("c1*4")');
  await schreibe(e, 1, 'note("c1 ~ ~ ~")');
  const ruhe = await ruf(e.url, 'POST', '/proj/jam/ruhe', { spur_id: e.ids[1], ruht: true });
  assert.equal(ruhe.code, 200, JSON.stringify(ruhe.j));
  const r = await ruf(e.url, 'GET', '/proj/jam/schritte');
  assert.equal(r.j.stroeme[1].ruht, true);
  assert.equal(r.j.tief_auf_tief, undefined);
});
