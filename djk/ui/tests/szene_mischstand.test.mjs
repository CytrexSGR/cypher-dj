// SW-1: a snapshot holds the whole mixer, also the rows the core never reported (it reports a row only once it left its default).
// Real in-process page server (core is a log, clock set by hand).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz, TEST_INSTANZ } from './support/instance.mjs';
import { reglerInfo } from '../../conductor/src/controls_info.ts';
import { PFAD } from '../hand_operation.ts';
import { aufbauOrdnerVorgabe } from '../paths.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
const CYPHER = { 'x-djk-quelle': 'cypher' };

const offen = async (t, name, versatz) => {
  const s = await echterServer(t, name, versatz);
  s.o.kern.uhr = { beat: 16, bpm: 128, mono_ns: 0 };
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  return s;
};
const szene = async (s, aktion, name) => {
  const r = await s.post('/szene', { aktion, name }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  return r.j;
};
const datei = (s, name) => JSON.parse(fs.readFileSync(path.join(s.o.proj.zugang.offen().ordner, 'szenen', `${name}.json`), 'utf8'));
const ziele = (s, name) => Object.fromEntries(s.o.spuren.get(`szene-${name}`)?.fahrten.filter((f) => !f.ziel.startsWith('strom:')).map((f) => [f.ziel, f.nach]) ?? []);
const spaeter = (s, takte) => { s.o.kern.uhr = { beat: s.o.kern.uhr.beat + 4 * takte, bpm: 128, mono_ns: 0 }; };

test('a snapshot restores rows that were never touched when it was saved, and sends nothing for a row already at its value', async (t) => {
  const s = await offen(t, 'szms', 20);
  s.o.stand.regler['deck/1/fader'] = -3;
  await szene(s, 'sichern', 'drop');
  // nothing changed: no move at all, also for the rows nobody ever reported
  let r = await szene(s, 'laden', 'drop');
  assert.deepEqual(r.regler, [], JSON.stringify(r));
  // the core reports a float32: a row back on its default is not sent either
  s.o.stand.regler['bus/1/lim/decke'] = Math.fround(-0.3);
  assert.deepEqual((await szene(s, 'laden', 'drop')).regler, []);
  delete s.o.stand.regler['bus/1/lim/decke'];
  Object.assign(s.o.stand.regler, { 'deck/1/filter': -0.9, 'deck/1/eq/tief': -26, 'deck/1/send/1': 0 });
  spaeter(s, 2);
  const plan = await szene(s, 'plan', 'drop');
  assert.deepEqual([...plan.regler].sort(), ['deck/1/eq/tief', 'deck/1/filter', 'deck/1/send/1']);
  r = await szene(s, 'laden', 'drop');
  assert.deepEqual(ziele(s, 'drop'), { 'deck/1/filter': 0, 'deck/1/eq/tief': 0, 'deck/1/send/1': -200 }, JSON.stringify(r));
});

test('the undo (_vor_laden) takes back a row that was untouched before the load', async (t) => {
  const s = await offen(t, 'szmu', 21);
  s.o.stand.regler['deck/1/filter'] = -0.5;
  await szene(s, 'sichern', 'dunkel');
  delete s.o.stand.regler['deck/1/filter'];   // a studio where nobody touched the filter
  await szene(s, 'laden', 'dunkel');
  assert.deepEqual(ziele(s, 'dunkel'), { 'deck/1/filter': -0.5 });
  s.o.stand.regler['deck/1/filter'] = -0.5;   // the core reports the move
  spaeter(s, 4);
  const r = await szene(s, 'laden', '_vor_laden');
  assert.deepEqual(r.regler, ['deck/1/filter'], JSON.stringify(r));
  assert.deepEqual(ziele(s, '_vor_laden'), { 'deck/1/filter': 0 });
});

test('the saved file holds the untouched mixer rows with their default, and none of pre-listen, kill, cue, project rows or instrument knobs', async (t) => {
  const s = await offen(t, 'szmd', 22);
  await szene(s, 'sichern', 'leer');
  const regler = datei(s, 'leer').regler;
  for (const [p, w] of [['deck/1/filter', 0], ['deck/1/fader', -200], ['loops/1/fader', 0], ['pad/2/send/3', -200], ['bus/2/eq/hoch', 0], ['xfader', 0], ['keylock', 1],
    ['duck/release', 200], ['place/5/util/breite', 100], ['deck/3/stem/bass', 0]]) assert.equal(regler[p], w, p);
  const verboten = Object.keys(regler).filter((p) => /(^|\/)(pfl|cue|trim_auto|transport)$|(^|\/)kill\/|^cue\/|\/bk\/|^(spur|grp|ret|ins|rack|plug|plugi|spektrum)\/|^pm\//.test(p));
  assert.deepEqual(verboten, []);
  // every filled row is one a load may write
  assert.deepEqual(Object.keys(regler).filter((p) => !PFAD.test(p) || reglerInfo(p) === null), []);
});

test('the strip of a stream on a strom track counts as the mixer too', async (t) => {
  const s = await offen(t, 'szma', 23);
  const bass = 2;
  assert.equal((await s.post('/strudel', { strom: bass, text: 'note("c2")' })).code, 200);
  const spur = s.projekt().spuren.find((x) => x.art === 'strom' && x.strom === bass);
  assert.ok(spur, 'the stream has a strom track');
  await szene(s, 'sichern', 's');
  const regler = datei(s, 's').regler;
  assert.deepEqual([regler['erz/2/filter'], regler['erz/2/fader'], regler['erz/2/pfl']], [0, reglerInfo(`spur/${spur.nr}/fader`).vorgabe, undefined]);
  assert.equal(Object.keys(regler).some((p) => p.startsWith('spur/')), false);
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: `spur/${spur.nr}/filter`, wert: -0.5 } });
  spaeter(s, 2);
  assert.deepEqual((await szene(s, 'laden', 's')).regler, ['erz/2/filter']);
});

test('a load leaves out the raise of an unreleased audio input and restores the rest', async (t) => {
  const s = await offen(t, 'szmi', 25);
  s.o.proj.sitzung.inputPlaces = () => ({ live: true, plaetze: [{ typ: 'input', device: 'synth', pair: 1 }] });
  s.o.proj.sitzung.inputOf = () => ({ pair: 1, released: false, latency: null });
  s.o.stand.regler['deck/2/filter'] = -0.5;
  await szene(s, 'sichern', 'x');
  Object.assign(s.o.stand.regler, { 'deck/1/trim': -6, 'deck/2/filter': 0.3 });   // the input is turned down after the save
  spaeter(s, 2);
  const r = await szene(s, 'laden', 'x');
  assert.deepEqual(r.ausgelassen, [{ ziel: 'deck/1/trim', grund: 'eingang_nicht_frei' }]);
  assert.deepEqual(ziele(s, 'x'), { 'deck/2/filter': -0.5 });
});

test('a stream that has no strip now gets no move for the rows the snapshot holds at their default', async (t) => {
  const s = await offen(t, 'szmk', 26);
  const bass = 2;
  assert.equal((await s.post('/strudel', { strom: bass, text: 'note("c2")' })).code, 200);
  const spur = s.projekt().spuren.find((x) => x.art === 'strom' && x.strom === bass);
  s.o.vomKern({ adresse: '/e/regler', felder: { pfad: `spur/${spur.nr}/filter`, wert: -0.5 } });
  await szene(s, 'sichern', 's');
  const p = s.projekt();
  p.spuren = p.spuren.filter((x) => x !== spur);
  delete s.o.stand.regler[`erz/${bass}/filter`];   // the core reports nothing for a strip that is gone
  delete s.o.stand.regler[`spur/${spur.nr}/filter`];
  spaeter(s, 2);
  const eigene = (z) => z.startsWith(`erz/${bass}/`);
  assert.deepEqual((await szene(s, 'plan', 's')).regler.filter(eigene), [`erz/${bass}/filter`]);
  const r = await szene(s, 'laden', 's');
  // the turned filter cannot be put back and is still named; the untouched rows have nothing to put back
  assert.deepEqual(r.ausgelassen.filter((x) => eigene(x.ziel)), [{ ziel: `erz/${bass}/filter`, grund: 'keine_strom_spur' }]);
});

test('a setup load sends no fader command for a container that already stands at its default', async (t) => {
  const s = await offen(t, 'szmb', 24);
  t.after(() => fs.rmSync(path.join(aufbauOrdnerVorgabe(TEST_INSTANZ), 'mischstand-probe.json'), { force: true }));
  s.o.stand.regler['deck/1/fader'] = -6;
  assert.equal((await s.post('/aufbau', { aktion: 'ersetzen', name: 'mischstand-probe' }, CYPHER)).code, 200);
  spaeter(s, 2);
  s.log.length = 0;
  const r = await s.post('/aufbau', { aktion: 'laden', name: 'mischstand-probe' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil' && /\/fader$/.test(z.felder?.pfad ?? '')).map((z) => z.felder.pfad), [], JSON.stringify(r.j.kanaele));
});
