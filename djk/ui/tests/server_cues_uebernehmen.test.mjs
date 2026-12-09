// POST /deck/cues_uebernehmen against the core stand-in and a temp content store (track structure task 6).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { InhaltAblage } from '../inhalt/storage.ts';
import { InhaltZugang } from '../inhalt/access.ts';
import { TMP, NIGHTSHIFT, postJson, geladenesDeck, bis } from './server_test_help.mjs';

const STORE = fs.mkdtempSync(path.join(TMP, 'djk-inhalt-'));
process.env.CYPHERDJ_INHALT = STORE;   // before any server is built
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const SHA = NIGHTSHIFT + 'ab'.repeat(24);
const zugang = () => new InhaltZugang({ ablage: new InhaltAblage({ ordner: STORE }) });
const e = (name, von, bis) => ({ name, von_s: von * 60 / 128, bis_s: bis * 60 / 128, von_viertel: von, bis_viertel: bis });
// eight suggestions in rank order: mix in 16, drop 96, outro 336, then break 64, break 144, drop 176, break 240, drop 272
const SCHICHT = [e('intro', 0, 16), e('voll', 16, 64), e('break', 64, 96), e('drop', 96, 144), e('break', 144, 176), e('drop', 176, 240), e('break', 240, 272),
  e('drop', 272, 336), e('outro', 336, 352)];
const umschlag = (eintraege) => ({ format: 'cypherdj-inhalt/1', art: 'abschnitte', quelle_sha: SHA, ara: false, erzeuger: { name: 'werkstatt.abschnitte', version: '3' },
  grad: 'erkannt', erzeugt: '2026-12-05T10:00:00Z', eintraege });
const loeschen = () => fs.rmSync(path.join(STORE, SHA.slice(0, 2)), { recursive: true, force: true });
const setzen = (url, nr, quell_beat) => postJson(url, '/deck/hotcue', { deck: 1, nr, aktion: 'setzen', quell_beat, raster: 1 });
const nehmen = (url) => postJson(url, '/deck/cues_uebernehmen', { deck: 1 });
const datei = (hc) => path.join(hc, `${NIGHTSHIFT}_128000_r1.json`);
const lies = (hc) => JSON.parse(fs.readFileSync(datei(hc), 'utf8'));
const gesendet = (log) => log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/deck/hotcue_setzen' && Number.isFinite(z.felder.quell_beat));

test('cues_uebernehmen: only free pads, most important first, time order among themselves; set pads stay byte for byte', async (t) => {
  t.after(loeschen);
  await zugang().schreibeErkannt(umschlag(SCHICHT));
  const { url, log, hc, o } = await geladenesDeck(t);
  assert.equal((await setzen(url, 2, 8)).code, 200);
  assert.equal((await setzen(url, 5, 20)).code, 200);
  const vorher = lies(hc);
  const n0 = gesendet(log).length;
  const r = await nehmen(url);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ok, true);
  assert.deepEqual(r.j.gesetzt.map((x) => [x.nr, x.name, x.quell_beat]),
    [[1, 'mix in', 16], [3, 'break', 64], [4, 'drop', 96], [6, 'break', 144], [7, 'drop', 176], [8, 'outro', 336]]);
  assert.equal(r.j.gesetzt[1].takt, 17);
  assert.deepEqual(r.j.offen.map((x) => [x.name, x.quell_beat]), [['break', 240], ['drop', 272]]);
  assert.equal(r.j.schon_da, 0);
  assert.equal(r.j.text, 'placed 6 of 8 suggested cues; 2 stay suggestions: no free pad');
  const nachher = lies(hc);
  assert.equal(JSON.stringify(nachher['2']), JSON.stringify(vorher['2']));
  assert.equal(JSON.stringify(nachher['5']), JSON.stringify(vorher['5']));
  assert.deepEqual(nachher['3'], { quell_beat: 64, art: 'shot', name: 'break', farbe: '#3b8cff', von: 'analyse' });
  assert.equal(nachher['1'].name, 'mix in');
  assert.equal(nachher['1'].farbe, '#f5e05a');
  const neu = gesendet(log).slice(n0);
  assert.deepEqual(neu.map((z) => [z.felder.nr, z.felder.quell_beat]), [[1, 16], [3, 64], [4, 96], [6, 144], [7, 176], [8, 336]]);
  // a second press places nothing new and says so
  const zwei = await nehmen(url);
  assert.deepEqual(zwei.j.gesetzt, []);
  assert.equal(zwei.j.schon_da, 6);
  assert.equal(zwei.j.offen.length, 2);
  assert.match(zwei.j.text, /^placed 0 of 2 suggested cues; 2 stay suggestions: no free pad; 6 already set$/);
  assert.equal(gesendet(log).length, n0 + 6);
  // deleting one taken cue frees its pad: the next press places that suggestion again (it outranks the waiting ones)
  // the core's echo of the set must have arrived first: otherwise "pad 3 is undefined" is true before the echoes and the wait below returns at once,
  // and the late echo of the set (then the delete) can land in the middle of the next press (flaky under load)
  await bis(() => o.kernHotcues['1']?.pads?.[3] === 64);
  assert.equal(o.kernHotcues['1']?.pads?.[3], 64, 'the core echoed the set of pad 3');
  assert.equal((await postJson(url, '/deck/hotcue', { deck: 1, nr: 3, aktion: 'loeschen', raster: 1 })).code, 200);
  await bis(() => o.kernHotcues['1']?.pads?.[3] === undefined);   // the core's echo of the delete (the pad stays taken until the core says it is free)
  assert.equal(o.kernHotcues['1']?.pads?.[3], undefined, 'the core echoed the delete of pad 3');
  const drei = await nehmen(url);
  assert.deepEqual(drei.j.gesetzt.map((x) => [x.nr, x.name, x.quell_beat]), [[3, 'break', 64]]);
  assert.equal(lies(hc)['3'].quell_beat, 64);
});

test('cues_uebernehmen: a suggestion within one beat of a set pad is not placed (schon_da)', async (t) => {
  t.after(loeschen);
  await zugang().schreibeErkannt(umschlag(SCHICHT));
  const { url, hc } = await geladenesDeck(t);
  assert.equal((await setzen(url, 2, 17)).code, 200);   // the mix in at 16 is one beat away
  const r = await nehmen(url);
  assert.equal(r.j.schon_da, 1);
  assert.ok(!r.j.gesetzt.some((x) => x.name === 'mix in'));
  assert.equal(r.j.gesetzt.length, 7);
  assert.deepEqual(r.j.offen, []);
  assert.equal(r.j.text, 'placed 7 of 7 suggested cues; 1 already set');
  assert.equal(lies(hc)['2'].quell_beat, 17);
});

test('cues_uebernehmen: no sections answers 200 with an empty list and the text', async (t) => {
  const { url } = await geladenesDeck(t);
  const r = await nehmen(url);
  assert.equal(r.code, 200);
  assert.deepEqual(r.j.gesetzt, []);
  assert.equal(r.j.text, 'deck 1 has no sections: nothing to take over');
  assert.equal((await postJson(url, '/deck/cues_uebernehmen', { deck: 2 })).code, 409, 'empty deck: no core state');
  assert.equal((await postJson(url, '/deck/cues_uebernehmen', { deck: 9 })).code, 400);
});

test('cues_uebernehmen: an old cue file without the new fields loads, plays and is written back unchanged', async (t) => {
  const { url, log, hc } = await geladenesDeck(t);
  fs.writeFileSync(datei(hc), '{"1": {"quell_beat": 8, "art": "shot"}}');
  assert.deepEqual(await (await fetch(`${url}/deck/hotcues?deck=1`)).json(), { 1: { quell_beat: 8, art: 'shot' } });
  const n0 = log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/deck/hotcue').length;
  assert.equal((await postJson(url, '/deck/hotcue', { deck: 1, nr: 1, aktion: 'spielen', raster: 1 })).code, 200);
  assert.equal(log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/deck/hotcue').length, n0 + 1, 'the old cue plays');
  assert.equal((await setzen(url, 2, 40)).code, 200);
  assert.deepEqual(lies(hc), { 1: { quell_beat: 8, art: 'shot' }, 2: { quell_beat: 40, art: 'shot' } });
});

test('cues_uebernehmen: a pad set only in the core (controller mapping) is never overwritten', async (t) => {
  t.after(loeschen);
  await zugang().schreibeErkannt(umschlag(SCHICHT));
  const { url, o, hc, log } = await geladenesDeck(t);
  // the page server does not store this one: the core is told directly, as a controller mapping does
  o.kern.sende('/k/deck/hotcue_setzen', { id: 7001, quelle: 'andreas', deck: 1, nr: 1, quell_beat: 200.5 });
  await bis(() => o.kernHotcues['1']?.pads?.[1] === 200.5);
  assert.equal(fs.existsSync(datei(hc)), false, 'the file knows nothing of it');
  const n0 = gesendet(log).length;
  const r = await nehmen(url);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(!r.j.gesetzt.some((x) => x.nr === 1), 'pad 1 stays');
  assert.deepEqual(r.j.gesetzt.map((x) => x.nr), [2, 3, 4, 5, 6, 7, 8]);
  assert.ok(gesendet(log).slice(n0).every((z) => z.felder.nr !== 1));
  assert.ok(!('1' in lies(hc)), 'the core-only cue is not copied into the file');
  // when the core clears it, the pad is free again
  o.kern.sende('/k/deck/hotcue_setzen', { id: 7002, quelle: 'andreas', deck: 1, nr: 1, quell_beat: NaN });
  await bis(() => o.kernHotcues['1']?.pads?.[1] === undefined);
  assert.equal(o.kernHotcues['1'].pads[1], undefined);
});

test('cues_uebernehmen: an unreadable cue file is refused, nothing is written, sent or moved aside', async (t) => {
  t.after(loeschen);
  await zugang().schreibeErkannt(umschlag(SCHICHT));
  const { url, hc, log } = await geladenesDeck(t);
  const kaputt = '{"1": {"quell_beat": 8, "art": ';
  fs.writeFileSync(datei(hc), kaputt);
  const n0 = gesendet(log).length;
  const r = await nehmen(url);
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'hotcues_unlesbar');
  assert.equal(r.j.text, 'the cue file of the track on deck 1 is unreadable: nothing was changed');
  assert.equal(fs.readFileSync(datei(hc), 'utf8'), kaputt, 'the file stays where it is, byte for byte');
  assert.deepEqual(fs.readdirSync(hc).filter((n) => n.includes('kaputt')), [], 'nothing moved aside');
  assert.equal(gesendet(log).length, n0, 'nothing sent to the core');
});

test('cues_uebernehmen: sections but no suggested cue says so, not "all 0 are already set"', async (t) => {
  t.after(loeschen);
  await zugang().schreibeErkannt(umschlag([e('voll', 0, 64), e('break', 64, 76), e('voll', 76, 128)]));   // a short break and only full runs: nothing makes a cue
  const { url } = await geladenesDeck(t);
  const r = await nehmen(url);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.gesetzt, []);
  assert.equal(r.j.schon_da, 0);
  assert.equal(r.j.text, 'deck 1 has sections but none that makes a cue: nothing to take over');
});

test('cues_uebernehmen: an unreadable sections store is told apart from a track without sections', async (t) => {
  t.after(loeschen);
  const dir = path.join(STORE, SHA.slice(0, 2), SHA);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'abschnitte.json'), '{"format": "cypherdj-inhalt/1", "art": ');
  const { url, hc, log } = await geladenesDeck(t);
  const n0 = gesendet(log).length;
  const r = await nehmen(url);
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'abschnitte_unlesbar');
  assert.equal(r.j.text, 'the sections store of the track on deck 1 is unreadable: nothing was changed');
  assert.equal(fs.existsSync(datei(hc)), false);
  assert.equal(gesendet(log).length, n0);
});
