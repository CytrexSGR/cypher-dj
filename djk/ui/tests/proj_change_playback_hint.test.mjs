// Wave 27 P2: a change that reloads the playback while the transport runs answers the hint `wiedergabe_neu_geladen` (a short crackle can be heard).
// No hint when the transport stands, when the change leaves the playback alone, or when the core did not load the new playback.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pruefKontext, sitzung, arrNr } from './support/proj_context.mjs';

const clip = (start) => ({ befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: start, laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] });
const hinweis = (r) => r.j.hinweise?.find((x) => x.hinweis === 'wiedergabe_neu_geladen');

async function aufbau(t) {
  const k = pruefKontext();
  const { s } = sitzung(t, {}, k);
  await s.neu('H', 'andreas');
  await s.aendern({ rev: 0, label: 'Track', befehle: [{ befehl: 'spur_neu', art: 'instrument' }] }, 'andreas');
  return { s, k };
}

test('transport running: a clip insert reloads the playback and the answer carries the hint with the playback revision', async (t) => {
  const { s } = await aufbau(t);
  s.ereignis('/zustand/arr', { ...arrNr(1), status: 1 });
  const r = await s.aendern({ rev: 1, label: 'Clip', befehle: [clip(0)] }, 'cypher');
  assert.equal(r.code, 200);
  const h = hinweis(r);
  assert.ok(h, JSON.stringify(r.j.hinweise));
  assert.equal(h.wiedergabe_rev, r.j.projekt.wiedergabe_rev);
  assert.match(h.text, /reloaded the playback while it was running/);
  assert.match(h.text, /short crackle/);
  assert.match(h.text, /between phrases or with the transport stopped/);
  assert.match(h.text, new RegExp(`revision ${r.j.projekt.wiedergabe_rev}\\b`));
});

test('transport running: a page gesture (quelle andreas) never carries the hint', async (t) => {
  const { s } = await aufbau(t);
  s.ereignis('/zustand/arr', { ...arrNr(1), status: 1 });
  const r = await s.aendern({ rev: 1, label: 'Clip', befehle: [clip(0)] }, 'andreas');
  assert.equal(r.code, 200);
  assert.equal(hinweis(r), undefined);
});

test('transport standing: the same change answers no hint', async (t) => {
  const { s } = await aufbau(t);
  s.ereignis('/zustand/arr', { ...arrNr(1), status: 0 });
  const r = await s.aendern({ rev: 1, label: 'Clip', befehle: [clip(0)] }, 'cypher');
  assert.equal(r.code, 200);
  assert.equal(hinweis(r), undefined);
});

test('no core report yet: no hint (the transport state is not known to run)', async (t) => {
  const { s } = await aufbau(t);
  const r = await s.aendern({ rev: 1, label: 'Clip', befehle: [clip(0)] }, 'cypher');
  assert.equal(hinweis(r), undefined);
});

test('transport running: a fader change does not touch the playback and says nothing', async (t) => {
  const { s } = await aufbau(t);
  s.ereignis('/zustand/arr', { ...arrNr(1), status: 1 });
  const r = await s.aendern({ rev: 1, label: 'Fader', befehle: [{ befehl: 'spur_aendern', spur_id: 's1', fader_db: -3 }] }, 'cypher');
  assert.equal(r.code, 200);
  assert.equal(hinweis(r), undefined);
});

test('transport running but the core refuses the new playback: no hint (nothing was reloaded)', async (t) => {
  const { s, k } = await aufbau(t);
  s.ereignis('/zustand/arr', { ...arrNr(1), status: 1 });
  k.regel = (adresse) => (adresse === '/k/arr/laden' ? { status: 6, grund: 'format' } : { status: 3, grund: '' });
  const r = await s.aendern({ rev: 1, label: 'Clip', befehle: [clip(0)] }, 'cypher');
  assert.equal(r.code, 200);
  assert.equal(hinweis(r), undefined);
  assert.ok(r.j.hinweise.some((x) => x.hinweis === 'kern_laedt_nicht'), 'the refusal is named by its own hint');
});
