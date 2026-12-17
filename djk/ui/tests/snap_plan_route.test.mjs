// SNAP popover, server side: the read-only aktion `plan` of POST /szene and POST /aufbau (the streams a load would send again, and why), and the
// load of a setup from the page (Andreas) opening the live container as himself while an Andreas transport runs. Real in-process page server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz, TEST_INSTANZ } from './support/instance.mjs';
import { aufbauOrdnerVorgabe } from '../paths.ts';
import { arrNr } from './support/proj_context.mjs';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';
const CYPHER = { 'x-djk-quelle': 'cypher' };
const AUFBAU_ORDNER = aufbauOrdnerVorgabe(TEST_INSTANZ);
const raeumen = () => fs.rmSync(AUFBAU_ORDNER, { recursive: true, force: true });
const arten = (r) => Object.fromEntries(r.j.muster.map((m) => [m.strom, m.art]));

test('szene plan: names the streams a load would send again with the reason, writes nothing, and the same plan comes for a setup', { timeout: 90000 }, async (t) => {
  raeumen(); t.after(raeumen);
  const s = await echterServer(t, 'snp', 61);
  s.o.kern.uhr = { beat: 20, bpm: 128, mono_ns: 0 };   // bar 6
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  for (const n of [1, 2, 3]) fs.mkdirSync(`${s.muster}${n}`, { recursive: true });
  const strom = async (n, text, bezeichnung) => assert.equal((await s.post('/strudel', { strom: n, text, ...(bezeichnung ? { bezeichnung } : {}) })).code, 200);
  await strom(1, 's("bd*4")', 'kick'); await strom(2, 'note("c2")'); await strom(3, 'note("e3")');
  assert.equal((await s.post('/szene', { aktion: 'sichern', name: 'voll' })).code, 200);
  await strom(2, 'silence'); await strom(3, 'silence');
  assert.equal((await s.post('/szene', { aktion: 'sichern', name: 'nur-eins' })).code, 200);
  const ordner = path.join(s.o.proj.zugang.offen().ordner, 'szenen');
  const dateien = fs.readdirSync(ordner).sort();

  // the studio now: stream 1 same pattern, other label; stream 2 another pattern; stream 3 silent. Bar 6 again: the phase offset of a restore is 0.
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };   // bar 5, the anchor is bar 6
  await strom(1, 's("bd*4")', 'hats'); await strom(2, 'note("d2")');
  s.log.length = 0;
  let r = await s.post('/szene', { aktion: 'plan', name: 'voll' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.anker_takt, 6);
  assert.deepEqual(arten(r), { 1: 'bezeichnung', 2: 'text', 3: 'start' }, 'label only, other pattern, silent stream');
  await strom(1, 's("bd*4")', 'kick');   // label back: stream 1 needs nothing
  r = await s.post('/szene', { aktion: 'plan', name: 'voll' });
  assert.deepEqual(arten(r), { 2: 'text', 3: 'start' });
  r = await s.post('/szene', { aktion: 'plan', name: 'nur-eins' });
  assert.deepEqual(arten(r), { 2: 'still' }, 'plays now, the snapshot is silent there; stream 3 is silent in both');

  // another bar: the same pattern needs another phase offset, so the server sends streams 1 and 3 again although their text is equal
  s.o.kern.uhr = { beat: 40, bpm: 128, mono_ns: 0 };   // bar 11, the anchor is bar 12
  await strom(3, 'note("e3")');
  r = await s.post('/szene', { aktion: 'plan', name: 'voll' });
  assert.deepEqual(arten(r), { 1: 'phase', 2: 'text', 3: 'phase' }, JSON.stringify(r.j));
  assert.deepEqual(fs.readdirSync(ordner).sort(), dateien, 'plan saved nothing (no _vor_laden)');
  assert.deepEqual(s.log.filter((z) => z.typ === 'an_kern' && /muster|strom/.test(String(z.adresse))), [], 'plan sent nothing to the core');
  assert.deepEqual([(await s.post('/szene', { aktion: 'plan', name: 'fehlt' })).j.fehler, (await s.post('/szene', { aktion: 'plan', name: 'Böse' })).code], ['szene_unbekannt', 400]);
  s.o.kern.uhr = null;
  assert.equal((await s.post('/szene', { aktion: 'plan', name: 'voll' })).j.fehler, 'keine_uhr');
  s.o.kern.uhr = { beat: 40, bpm: 128, mono_ns: 0 };

  // a stream with AUTO off is left out, as the load leaves it out
  assert.equal((await s.post('/strudel/autonom', { strom: 2, an: false })).code, 200);
  r = await s.post('/szene', { aktion: 'plan', name: 'voll' });
  assert.ok(!(2 in arten(r)));
  assert.deepEqual(r.j.ausgelassen, [{ ziel: 'strom:2', grund: 'auto_aus' }]);
  assert.equal((await s.post('/strudel/autonom', { strom: 2, an: true })).code, 200);

  // the setup: the plan is the one of its scene part (takte 2 changes nothing for streams)
  assert.equal((await s.post('/aufbau', { aktion: 'sichern', name: 'setup' })).code, 200);
  await strom(2, 'note("f2")');
  r = await s.post('/aufbau', { aktion: 'plan', name: 'setup' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(Object.values(arten(r)).length >= 1 && arten(r)[2] === 'text', JSON.stringify(r.j));
  assert.equal((await s.post('/aufbau', { aktion: 'plan', name: 'fehlt' })).j.fehler, 'aufbau_unbekannt');
});

test('aufbau laden from the page is Andreas: with his transport running over another project it opens the live container; Cypher is refused with the Cypher-only text', { timeout: 60000 }, async (t) => {
  raeumen(); t.after(raeumen);
  const s = await echterServer(t, 'snp2', 62);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  const szene = { v: 1, geschrieben: 'x', takt: 5, bpm: 128, muster: {}, regler: {}, graphen: {}, fx: [null, null], fx_zuweisung: [{}, {}, {}],
    fx_routing: 'post_fader', klang: {}, spuren: [], info: { plaetze: null, decks: null } };
  fs.mkdirSync(AUFBAU_ORDNER, { recursive: true });
  fs.writeFileSync(path.join(AUFBAU_ORDNER, 'leer.json'), JSON.stringify({ v: 1, geschrieben: 'x', aufbau: { bpm: 128, kanaele: { 'pad/1': -6 }, graphen: {}, live_oeffnen: true }, szene }));
  assert.equal((await s.post('/proj/neu', { name: 'Zwei' })).code, 200);
  assert.equal(s.o.proj.zugang.offen().projekt.live, undefined, 'another project is open, not the live container');
  // Andreas' transport runs on it (the hand key; status 2 = playing)
  const sitz = s.o.proj.sitzung;
  const nr = s.o.proj.zugang.offen().projekt.wiedergabe_rev;
  sitz.ereignis('/e/hand', { pfad: 'arr/start_stopp', wert: 1, sample: 0n, beat: 0 });
  sitz.ereignis('/zustand/arr', { ...arrNr(nr), status: 2 });
  assert.equal(sitz.transportQuelle, 'andreas');

  let r = await s.post('/aufbau', { aktion: 'laden', name: 'leer' }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'transport_laeuft']);
  assert.match(r.j.text, /Cypher/, 'the refusal for Cypher names Cypher');
  assert.equal(s.o.proj.zugang.offen().projekt.live, undefined, 'nothing opened for Cypher');

  r = await s.post('/aufbau', { aktion: 'laden', name: 'leer', bestaetigt: true });   // the page: no agent key, no x-djk-quelle
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.live_geoeffnet, true);
  assert.equal(s.o.proj.zugang.offen()?.projekt.live, true);
});
