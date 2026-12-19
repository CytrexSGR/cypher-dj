// S19 (MIDI learn): routes /lernen in the real server with the kern stand-in. Own geraete.json and controller folder in the test's temp
// folder, never ~/.config.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, CYPHER, anKern } from './support/proj_stack.mjs';
import { standard } from '../areas/devices/store.ts';
import { innen } from './support/inside.mjs';
import { schreibeKit } from './support/kit_build.mjs';

async function aufbau(t, extra = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-lernen-route-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller');
  const s = await stapel(t, { geraete: { konfigPfad, kantenPfad: path.join(d, 'kanten'), cacheMs: 0 }, lernen: { ordner, geraeteKonfig: konfigPfad }, ...extra });
  return { ...s, d, ordner };
}

test('S19 route: GET /lernen on a fresh setup: no assignments, nothing waiting, no MIDI port, no file', async (t) => {
  const { url } = await aufbau(t);
  const g = await ruf(url, 'GET', '/lernen');
  assert.equal(g.code, 200);
  assert.deepEqual(g.j, { zuordnungen: [], wartet: null, midi: { port: null }, controller: [], datei: 'fehlt', makros: [], seitenziele: { ausgefuehrt: 0, abgelehnt: 0, ohne_wirkung: 0 } });
});

test('S19 route: POST /lernen needs a MIDI input (409 kein_midi_eingang), arms with the generic profile, Cypher is 403, bad targets are 400, null cancels', async (t) => {
  const { url, log } = await aufbau(t);
  const ohne = await ruf(url, 'POST', '/lernen', { pfad: 'erz/5/bk/3' });
  assert.deepEqual([ohne.code, ohne.j.fehler], [409, 'kein_midi_eingang']);
  assert.equal(anKern(log, '/k/lernen').length, 0, 'nothing armed without a MIDI input');
  const zu = await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  assert.equal(zu.code, 200);
  const cy = await ruf(url, 'POST', '/lernen', { pfad: 'erz/5/bk/3' }, CYPHER);
  assert.deepEqual([cy.code, cy.j.fehler], [403, 'nur_andreas']);
  assert.equal(anKern(log, '/k/lernen').length, 0, 'Cypher arms nothing');
  for (const pfad of ['erz/4/bk/1', 'erz/5/bk/65', 'erz/5/bk/0', 'erz/5/bk/1x', 7, undefined]) {
    const r = await ruf(url, 'POST', '/lernen', { pfad });
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], String(pfad));
  }
  const ja = await ruf(url, 'POST', '/lernen', { pfad: 'erz/5/bk/3' });
  assert.equal(ja.code, 200);
  assert.equal(ja.j.wartet.pfad, 'erz/5/bk/3');
  assert.equal(anKern(log, '/k/lernen').filter((z) => z.felder.an === 1).length, 1, 'the kern was armed once');
  assert.equal((await ruf(url, 'GET', '/lernen')).j.wartet.pfad, 'erz/5/bk/3');
  const weg = await ruf(url, 'POST', '/lernen', { pfad: null });
  assert.equal(weg.code, 200);
  assert.equal(weg.j.wartet, null);
  assert.equal(anKern(log, '/k/lernen').filter((z) => z.felder.an === 0).length, 1, 'cancel disarms the kern');
  // any continuous target of the control table can be armed
  for (const pfad of ['deck/1/fader', 'master/pegel', 'deck/1/eq/tief', 'xfader', 'erz/5/fader']) assert.equal((await ruf(url, 'POST', '/lernen', { pfad })).code, 200, pfad);
  // switches and paths that are no knob are refused with a reason, nothing is armed
  const vorher = anKern(log, '/k/lernen').filter((z) => z.felder.an === 1).length;
  for (const pfad of ['deck/1/kill/tief', 'deck/1/pfl', 'deck/1/play', 'deck/1/hotcue/1', 'deck/9/fader']) {
    const r = await ruf(url, 'POST', '/lernen', { pfad });
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], pfad);
  }
  // a delete knows the same targets as a direct assignment (a switch or a deck action can be learned from a tile), so only a non-target is a 400 there
  for (const pfad of ['deck/1/nudge', 'deck/9/fader']) {
    const l = await ruf(url, 'POST', '/lernen/loeschen', { pfad });
    assert.deepEqual([l.code, l.j.fehler], [400, 'argument_ungueltig'], `delete ${pfad}`);
  }
  for (const pfad of ['deck/1/kill/tief', 'deck/1/pfl', 'deck/1/play']) {
    const l = await ruf(url, 'POST', '/lernen/loeschen', { pfad });
    assert.deepEqual([l.code, l.j.fehler], [404, 'keine_zuordnung'], `delete ${pfad} without an entry`);
  }
  assert.equal((await ruf(url, 'POST', '/lernen', { pfad: 'deck/1/kill/tief' })).j.text, 'pfad: a switch needs a button; only knobs can be learned (notes are not learnable yet)');
  assert.equal(anKern(log, '/k/lernen').filter((z) => z.felder.an === 1).length, vorher, 'nothing was armed by the refused paths');
  // 64 knobs: knobs 9, 32, 33 and 64 can be armed
  for (const pfad of ['erz/5/bk/9', 'deck/1/bk/32', 'erz/5/bk/33', 'erz/5/bk/64']) assert.equal((await ruf(url, 'POST', '/lernen', { pfad })).code, 200, pfad);
});

test('S19 route: POST /lernen/loeschen without an entry is 404 keine_zuordnung; Cypher is 403', async (t) => {
  const { url } = await aufbau(t);
  const r = await ruf(url, 'POST', '/lernen/loeschen', { pfad: 'deck/1/bk/2' });
  assert.deepEqual([r.code, r.j.fehler], [404, 'keine_zuordnung']);
  const cy = await ruf(url, 'POST', '/lernen/loeschen', { pfad: 'deck/1/bk/2' }, CYPHER);
  assert.deepEqual([cy.code, cy.j.fehler], [403, 'nur_andreas']);
});

test('S19 route: an existing file shows in GET; a broken file is reported (datei kaputt) and refuses to arm with 409 lernen_datei_kaputt', async (t) => {
  const { url, ordner } = await aufbau(t);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(path.join(ordner, 'lernen.json'), '{"version":1,"geraet":"lernen","quelle_port":"midi_ein_1","eintraege":[\n {"nachricht":{"typ":"cc","kanal":1,"nr":74},"ziel":"erz/5/bk/3","art":"absolut"}\n]}\n');
  const g = await ruf(url, 'GET', '/lernen');
  assert.deepEqual([g.j.datei, g.j.zuordnungen, g.j.midi.port], ['ok', [{ pfad: 'erz/5/bk/3', kanal: 1, nr: 74, platz: 1, name: 'erz/5/bk/3' }], 'X:Y']);
  fs.writeFileSync(path.join(ordner, 'lernen.json'), '{"version":1,');
  const k = await ruf(url, 'GET', '/lernen');
  assert.equal(k.j.datei, 'kaputt');
  const r = await ruf(url, 'POST', '/lernen', { pfad: 'erz/5/bk/3' });
  assert.deepEqual([r.code, r.j.fehler], [409, 'lernen_datei_kaputt']);
  assert.equal(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8'), '{"version":1,', 'untouched');
});

test('learn any target: after the kern reports the captured CC the entry is stored and GET /lernen lists it', async (t) => {
  const { o, url, log, ordner } = await aufbau(t);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  assert.equal((await ruf(url, 'POST', '/lernen', { pfad: 'deck/1/fader' })).code, 200);
  const arm = anKern(log, '/k/lernen').filter((z) => z.felder.an === 1).at(-1);
  innen(o).vomKern('/e/gelernt', { id: arm.felder.id, quelle: 1, kanal: 2, nr: 21, wert: 64, belegt: 0 });
  let g;
  for (const t0 = Date.now(); Date.now() - t0 < 30000; ) { g = (await ruf(url, 'GET', '/lernen')).j; if (g.zuordnungen.length) break; await new Promise((r) => setTimeout(r, 10)); }
  assert.deepEqual(g.zuordnungen, [{ pfad: 'deck/1/fader', kanal: 2, nr: 21, platz: 1, name: 'deck/1/fader' }]);
  const datei = JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8'));
  assert.deepEqual(datei.eintraege, [{ nachricht: { typ: 'cc', kanal: 2, nr: 21 }, ziel: 'deck/1/fader', art: 'absolut' }]);
});

test('POST /lernen/setzen assigns a CC to a target without a capture: validated like POST /lernen, same file and kern reload, Cypher is 403', async (t) => {
  const { url, log, ordner } = await aufbau(t);
  const sende = (d, kopf) => ruf(url, 'POST', '/lernen/setzen', d, kopf);
  const ohne = await sende({ pfad: 'deck/1/filter', platz: 1, kanal: 16, nr: 13 });
  assert.deepEqual([ohne.code, ohne.j.fehler], [409, 'kein_midi_eingang']);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  const cy = await sende({ pfad: 'deck/1/filter', platz: 1, kanal: 16, nr: 13 }, CYPHER);
  assert.deepEqual([cy.code, cy.j.fehler], [403, 'nur_andreas']);
  for (const d of [{ pfad: 'deck/1/nudge', platz: 1, kanal: 1, nr: 1 }, { pfad: 'erz/4/bk/1', platz: 1, kanal: 1, nr: 1 }, { pfad: 'deck/1/filter', platz: 1, kanal: 1, nr: 1, typ: 'note' },
    { pfad: 'deck/1/pfl', platz: 1, kanal: 1, nr: 1, typ: 'sysex' }, { pfad: 'deck/1/pfl', platz: 1, kanal: 1, nr: 1, typ: null }, { pfad: 'deck/1/filter', platz: 1, kanal: 0, nr: 1 },
    { pfad: 'deck/1/filter', platz: 1, kanal: 17, nr: 1 }, { pfad: 'deck/1/filter', platz: 1, kanal: 1, nr: 128 }, { pfad: 'deck/1/filter', platz: 1, kanal: 1.5, nr: 1 },
    { pfad: 'deck/1/filter', platz: 1, kanal: '1', nr: 1 }, { pfad: 'deck/1/filter', platz: 0, kanal: 1, nr: 1 }, { pfad: 'deck/1/filter', platz: 9, kanal: 1, nr: 1 },
    { pfad: 'deck/1/filter', platz: 3, kanal: 1, nr: 1 }, { pfad: 'deck/1/filter', kanal: 1, nr: 1 }]) {
    const r = await sende(d);
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(d));
  }
  assert.equal(anKern(log, '/k/mapping').length, 0, 'nothing reached the kern');
  assert.equal(fs.existsSync(path.join(ordner, 'lernen.json')), false, 'nothing was written');
  const ja = await sende({ pfad: 'deck/1/filter', platz: 1, kanal: 16, nr: 13 });
  assert.equal(ja.code, 200);
  assert.deepEqual(ja.j.zuordnungen, [{ pfad: 'deck/1/filter', kanal: 16, nr: 13, platz: 1, name: 'deck/1/filter' }]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8')).eintraege, [{ nachricht: { typ: 'cc', kanal: 16, nr: 13 }, ziel: 'deck/1/filter', art: 'absolut' }]);
  assert.deepEqual(anKern(log, '/k/mapping').map((z) => z.felder.geraet), ['lernen'], 'the kern reloads the table of the place');
  // the same target on another CC moves it; the same CC on another target replaces the first
  const um = await sende({ pfad: 'deck/1/filter', platz: 1, kanal: 16, nr: 14 });
  assert.deepEqual(um.j.zuordnungen.map((z) => [z.pfad, z.nr]), [['deck/1/filter', 14]]);
  const ersatz = await sende({ pfad: 'deck/2/filter', platz: 1, kanal: 16, nr: 14 });
  assert.deepEqual(ersatz.j.zuordnungen.map((z) => [z.pfad, z.nr]), [['deck/2/filter', 14]]);
  // a broken file is refused and left alone
  fs.writeFileSync(path.join(ordner, 'lernen.json'), '{"version":1,');
  const kaputt = await sende({ pfad: 'deck/1/filter', platz: 1, kanal: 16, nr: 13 });
  assert.deepEqual([kaputt.code, kaputt.j.fehler], [409, 'lernen_datei_kaputt']);
  assert.equal(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8'), '{"version":1,');
});

test('POST /lernen/setzen: a switch or a deck action takes a button (CC) or a pad (note) with art taste, the server picks the art, a continuous target refuses a note', async (t) => {
  const { url, log, ordner } = await aufbau(t);
  const sende = (d) => ruf(url, 'POST', '/lernen/setzen', d);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  const datei = () => JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8')).eintraege;
  // a pad (note) drives a switch and a deck action
  const pfl = await sende({ pfad: 'deck/1/pfl', platz: 1, kanal: 1, nr: 36, typ: 'note' });
  assert.equal(pfl.code, 200);
  assert.deepEqual(datei(), [{ nachricht: { typ: 'note', kanal: 1, nr: 36 }, ziel: 'deck/1/pfl', art: 'taste' }]);
  assert.deepEqual(pfl.j.zuordnungen, [{ pfad: 'deck/1/pfl', kanal: 1, nr: 36, platz: 1, typ: 'note', art: 'taste', name: 'deck/1/pfl' }], 'typ and art are listed for a pad');
  assert.equal((await sende({ pfad: 'deck/2/play', platz: 1, kanal: 1, nr: 37, typ: 'note' })).code, 200);
  // a button (CC) drives them too, also without a typ in the body; a CC knob keeps art absolut
  const kill = await sende({ pfad: 'deck/1/kill/tief', platz: 1, kanal: 16, nr: 37 });
  assert.equal(kill.code, 200);
  assert.deepEqual(datei().find((e) => e.ziel === 'deck/1/kill/tief'), { nachricht: { typ: 'cc', kanal: 16, nr: 37 }, ziel: 'deck/1/kill/tief', art: 'taste' });
  assert.deepEqual(kill.j.zuordnungen.find((z) => z.pfad === 'deck/1/kill/tief'), { pfad: 'deck/1/kill/tief', kanal: 16, nr: 37, platz: 1, art: 'taste', name: 'deck/1/kill/tief' });
  await sende({ pfad: 'deck/1/cue', platz: 1, kanal: 16, nr: 38, typ: 'cc' });
  await sende({ pfad: 'deck/1/filter', platz: 1, kanal: 16, nr: 13 });
  assert.deepEqual(datei().filter((e) => e.nachricht.nr >= 13 && e.nachricht.kanal === 16).map((e) => [e.ziel, e.art]), [['deck/1/kill/tief', 'taste'], ['deck/1/cue', 'taste'], ['deck/1/filter', 'absolut']]);
  // a note on a continuous target is refused with a readable text, nothing is written
  const n = datei().length, mapping = anKern(log, '/k/mapping').length;
  const nein = await sende({ pfad: 'deck/1/fader', platz: 1, kanal: 1, nr: 40, typ: 'note' });
  assert.deepEqual([nein.code, nein.j.fehler], [400, 'argument_ungueltig']);
  assert.match(nein.j.text, /a note has no value for a continuous target/);
  assert.equal(datei().length, n);
  assert.equal(anKern(log, '/k/mapping').length, mapping, 'nothing reached the kern');
  // one source drives one target: the same pad on another target replaces the first; the same target on another pad moves it
  await sende({ pfad: 'pad/1/pfl', platz: 1, kanal: 1, nr: 36, typ: 'note' });
  assert.deepEqual(datei().filter((e) => e.nachricht.typ === 'note').map((e) => [e.nachricht.nr, e.ziel]), [[37, 'deck/2/play'], [36, 'pad/1/pfl']]);
  await sende({ pfad: 'pad/1/pfl', platz: 1, kanal: 1, nr: 39, typ: 'note' });
  assert.deepEqual(datei().filter((e) => e.nachricht.typ === 'note').map((e) => [e.nachricht.nr, e.ziel]), [[37, 'deck/2/play'], [39, 'pad/1/pfl']]);
  // a note and a CC with the same number are two sources
  await sende({ pfad: 'deck/4/play', platz: 1, kanal: 1, nr: 37 });
  assert.equal(datei().filter((e) => e.nachricht.nr === 37 && e.nachricht.kanal === 1).length, 2);
  // a learned switch is deleted like a learned knob
  const weg = await ruf(url, 'POST', '/lernen/loeschen', { pfad: 'pad/1/pfl' });
  assert.equal(weg.code, 200);
  assert.ok(!datei().some((e) => e.ziel === 'pad/1/pfl'));
});

test('POST /lernen (the capture) stays continuous and CC only: a switch or a deck action is refused with the knob text', async (t) => {
  const { url, log } = await aufbau(t);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  for (const pfad of ['deck/1/pfl', 'deck/1/kill/tief', 'deck/1/play', 'deck/1/cue']) {
    const r = await ruf(url, 'POST', '/lernen', { pfad });
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], pfad);
  }
  assert.equal(anKern(log, '/k/lernen').length, 0, 'nothing was armed');
});

test('POST /lernen/setzen gives a note a hot cue, a loop and a jump: art taste, written to the table and loaded by the kern', async (t) => {
  const { url, log, ordner } = await aufbau(t);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  for (const [pfad, nr] of [['deck/1/hotcue/1', 36], ['deck/1/loop', 37], ['deck/2/sprung_plus', 38]]) {
    const r = await ruf(url, 'POST', '/lernen/setzen', { pfad, platz: 1, kanal: 1, nr, typ: 'note' });
    assert.equal(r.code, 200, pfad);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8')).eintraege.map((e) => [e.ziel, e.nachricht.typ, e.art]),
    [['deck/1/hotcue/1', 'note', 'taste'], ['deck/1/loop', 'note', 'taste'], ['deck/2/sprung_plus', 'note', 'taste']]);
  assert.equal(anKern(log, '/k/mapping').length, 3, 'the kern reloaded the table after each assignment');
});

test('POST /lernen/setzen gives a CC a Blend target: art absolut, written to the table and loaded by the kern; a note is refused', async (t) => {
  const { url, log, ordner } = await aufbau(t);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  const r = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'modul/A/blend/bass', platz: 1, kanal: 1, nr: 21, typ: 'cc' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8')).eintraege.map((e) => [e.ziel, e.nachricht.typ, e.art]),
    [['modul/A/blend/bass', 'cc', 'absolut']]);
  assert.equal(anKern(log, '/k/mapping').length, 1);
  assert.equal(r.j.zuordnungen[0].name, 'Blend Bass, module A');
  const n = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'modul/B/blend/drums', platz: 1, kanal: 1, nr: 36, typ: 'note' });
  assert.equal(n.code, 400);
});

test('page targets: GET /lernen counts forwarded presses as refused, without effect', async (t) => {
  const { o, url } = await aufbau(t);
  const press = (ziel, wert = 1) => innen(o).vomKern('/e/seitenziel', { ziel, wert, quelle: 1, sample: 0, beat: 0 });
  press('deck/1/nudge');                 // the page does not act on it
  press('deck/1/loop', 0);               // a release is ignored
  press('deck/1/loop');                  // no core state of deck 1 yet: the deck route refuses (409)
  let z;
  for (const t0 = Date.now(); Date.now() - t0 < 30000; ) {   // a time cap, not a counted loop: on a starved core 100 x 20 ms ran out before the route answered
    z = (await ruf(url, 'GET', '/lernen')).j.seitenziele;
    if (z.ohne_wirkung === 1 && z.abgelehnt === 1) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(z, { ausgefuehrt: 0, abgelehnt: 1, ohne_wirkung: 1 });
});

test('control macros route: POST /lernen/makro creates, lists, numbers and deletes controller macros; refuses what the page or the core cannot run', async (t) => {
  const { url, log, ordner } = await aufbau(t);
  const sende = (d, kopf) => ruf(url, 'POST', '/lernen/makro', d, kopf);
  const ziele = [{ pfad: 'deck/1/filter', von: 0, bis: 0.8 }, { pfad: 'deck/1/send/1', von: -60, bis: -6 }];
  const ohne = await sende({ platz: 1, kanal: 1, nr: 21, ziele });
  assert.deepEqual([ohne.code, ohne.j.fehler], [409, 'kein_midi_eingang']);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  const cy = await sende({ platz: 1, kanal: 1, nr: 21, ziele }, CYPHER);
  assert.deepEqual([cy.code, cy.j.fehler], [403, 'nur_andreas']);
  const ja = await sende({ platz: 1, kanal: 1, nr: 21, name: 'Filter + Send', ziele });
  assert.equal(ja.code, 200);
  assert.equal(ja.j.ok, true);
  assert.equal(ja.j.ziel, 'steuermakro/1');
  assert.deepEqual(ja.j.makros, [{ ziel: 'steuermakro/1', platz: 1, kanal: 1, nr: 21, name: 'Filter + Send', ziele: [{ ziel: 'deck/1/filter', von: 0, bis: 0.8 }, { ziel: 'deck/1/send/1', von: -60, bis: -6 }] }]);
  assert.deepEqual(ja.j.zuordnungen, [], 'a controller macro is no assignment');
  assert.deepEqual(anKern(log, '/k/mapping').map((z) => z.felder.geraet), ['lernen'], 'the kern reloads the table');
  const datei = JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8'));
  assert.equal(datei.eintraege[0].ziel, 'steuermakro/1');
  const zwei = await sende({ platz: 1, kanal: 1, nr: 22, ziele: [{ pfad: 'deck/2/filter', von: 0, bis: 1 }] });
  assert.equal(zwei.j.ziel, 'steuermakro/2', JSON.stringify(zwei.j));
  assert.deepEqual((await ruf(url, 'GET', '/lernen')).j.makros.map((m) => [m.ziel, m.name]), [['steuermakro/1', 'Filter + Send'], ['steuermakro/2', 'Macro 2']]);
  // replacing by ziel keeps the number
  const neu = await sende({ platz: 1, kanal: 1, nr: 23, ziel: 'steuermakro/1', ziele: [{ pfad: 'deck/1/filter', von: 1, bis: 0 }] });
  assert.equal(neu.j.ziel, 'steuermakro/1');
  assert.deepEqual(neu.j.makros.filter((m) => m.ziel === 'steuermakro/1').map((m) => m.nr), [23]);
  // refusals
  const base = { platz: 1, kanal: 1, nr: 30 };
  const schlecht = [
    ['project row', [{ pfad: 'spur/1/fader', von: -60, bis: 0 }]],
    ['rack row', [{ pfad: 'rack/1/m1', von: 0, bis: 1 }]],
    ['alias', [{ pfad: 'erz/5/bk/3', von: 0, bis: 1 }]],
    ['switch', [{ pfad: 'deck/1/pfl', von: 0, bis: 1 }]],
    ['unknown', [{ pfad: 'deck/9/fader', von: 0, bis: 1 }]],
    ['nine', Array.from({ length: 9 }, (_, i) => ({ pfad: `deck/1/bk/${i + 1}`, von: 0, bis: 1 }))],
    ['empty', []],
    ['outside', [{ pfad: 'deck/1/filter', von: 0, bis: 5 }]],
    ['von equals bis', [{ pfad: 'deck/1/filter', von: 0.5, bis: 0.5 }]],
    ['twice', [{ pfad: 'deck/1/filter', von: 0, bis: 1 }, { pfad: 'deck/1/filter', von: 0, bis: 0.5 }]],
    ['not a number', [{ pfad: 'deck/1/filter', von: '0', bis: 1 }]],
  ];
  for (const [was, z] of schlecht) {
    const r = await sende({ ...base, ziele: z });
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], was);
    assert.ok(r.j.text.length > 0, was);
  }
  for (const d of [{ ...base, ziele, name: 'x'.repeat(25) }, { ...base, ziele, ziel: 'steuermakro/33' }, { ...base, ziele, ziel: 'deck/1/fader' }, { ...base, kanal: 0, ziele }, { ...base, nr: 128, ziele }, { ...base, platz: 9, ziele }, { ...base, platz: 3, ziele }, { ...base, ziele: 'x' }]) {
    const r = await sende(d);
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(d).slice(0, 80));
  }
  // delete
  const weg = await ruf(url, 'POST', '/lernen/loeschen', { pfad: 'steuermakro/1' });
  assert.equal(weg.code, 200);
  assert.deepEqual(weg.j.makros.map((m) => m.ziel), ['steuermakro/2']);
  const nochmal = await ruf(url, 'POST', '/lernen/loeschen', { pfad: 'steuermakro/1' });
  assert.deepEqual([nochmal.code, nochmal.j.fehler], [404, 'keine_zuordnung']);
  // the freed number is taken again
  assert.equal((await sende({ platz: 1, kanal: 1, nr: 40, ziele })).j.ziel, 'steuermakro/1');
});

test('control macros route: all 32 numbers used gives 409 steuermakro_voll; /lernen/setzen does not take a steuermakro path', async (t) => {
  const { url } = await aufbau(t);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  const ziele = [{ pfad: 'deck/1/filter', von: 0, bis: 1 }];
  for (let n = 1; n <= 32; n++) assert.equal((await ruf(url, 'POST', '/lernen/makro', { platz: 1, kanal: 1, nr: n, ziele })).j.ziel, `steuermakro/${n}`);
  const voll = await ruf(url, 'POST', '/lernen/makro', { platz: 1, kanal: 2, nr: 1, ziele });
  assert.deepEqual([voll.code, voll.j.fehler], [409, 'steuermakro_voll']);
  const s = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'steuermakro/1', platz: 1, kanal: 1, nr: 1 });
  assert.deepEqual([s.code, s.j.fehler], [400, 'argument_ungueltig']);
});

test('POST /lernen/setzen gives a pad or a key a live recorder action: art taste, written to the table, named, loaded by the kern; an unknown name and the capture are refused', async (t) => {
  const { url, log, ordner } = await aufbau(t);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  for (const [pfad, nr, typ] of [['aufnahme/rec', 36, 'note'], ['aufnahme/undo', 37, 'note'], ['aufnahme/quant_weiter', 104, 'cc']]) {
    const r = await ruf(url, 'POST', '/lernen/setzen', { pfad, platz: 1, kanal: 1, nr, typ });
    assert.equal(r.code, 200, `${pfad} ${JSON.stringify(r.j)}`);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8')).eintraege.map((e) => [e.ziel, e.nachricht.typ, e.art]),
    [['aufnahme/rec', 'note', 'taste'], ['aufnahme/undo', 'note', 'taste'], ['aufnahme/quant_weiter', 'cc', 'taste']]);
  assert.equal(anKern(log, '/k/mapping').length, 3, 'the kern reloaded the table after each assignment');
  const g = (await ruf(url, 'GET', '/lernen')).j.zuordnungen.map((z) => [z.pfad, z.name]);
  assert.deepEqual(g.find(([p]) => p === 'aufnahme/rec'), ['aufnahme/rec', 'Live recorder: Record: arm or end the take']);
  assert.equal((await ruf(url, 'POST', '/lernen/setzen', { pfad: 'aufnahme/stop', platz: 1, kanal: 1, nr: 40, typ: 'note' })).code, 400);
  assert.equal((await ruf(url, 'POST', '/lernen', { pfad: 'aufnahme/rec' })).code, 400, 'the capture learns continuous targets only: an action is assigned by its key number');
});

test('page targets: a press of aufnahme/* with no machine unit in front is counted as without effect, a release and an unknown name as before', async (t) => {
  const { o, url } = await aufbau(t);
  const press = (ziel, wert = 1) => innen(o).vomKern('/e/seitenziel', { ziel, wert, quelle: 1, sample: 0, beat: 0 });
  press('aufnahme/rec', 0);              // a release is ignored
  press('aufnahme/rec');                 // no machine unit in front
  press('aufnahme/undo');
  let z;
  for (const t0 = Date.now(); Date.now() - t0 < 30000; ) {
    z = (await ruf(url, 'GET', '/lernen')).j.seitenziele;
    if (z.ohne_wirkung === 2) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.deepEqual(z, { ausgefuehrt: 0, abgelehnt: 0, ohne_wirkung: 2 });
});

test('POST /lernen/setzen and the capture take a rack knob: art absolut, named, loaded by the kern; an unknown key or a note is refused', async (t) => {
  const { url, log, ordner } = await aufbau(t);
  await ruf(url, 'POST', '/geraete/midi', { profil: 'midi-controller', port: 'X:Y' });
  const r = await ruf(url, 'POST', '/lernen/setzen', { pfad: 'strom/1/rack/halbton', platz: 1, kanal: 1, nr: 21, typ: 'cc' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ordner, 'lernen.json'), 'utf8')).eintraege.map((e) => [e.ziel, e.nachricht.typ, e.art]),
    [['strom/1/rack/halbton', 'cc', 'absolut']]);
  assert.equal(anKern(log, '/k/mapping').length, 1);
  assert.equal(r.j.zuordnungen[0].name, 'Rack Pitch');
  assert.equal((await ruf(url, 'POST', '/lernen/setzen', { pfad: 'strom/1/rack/pad', platz: 1, kanal: 1, nr: 22, typ: 'cc' })).code, 200);
  assert.equal((await ruf(url, 'POST', '/lernen/setzen', { pfad: 'strom/1/rack/zzz', platz: 1, kanal: 1, nr: 23, typ: 'cc' })).code, 400);
  assert.equal((await ruf(url, 'POST', '/lernen/setzen', { pfad: 'strom/1/rack/start_ms', platz: 1, kanal: 1, nr: 36, typ: 'note' })).code, 400);
  const warte = await ruf(url, 'POST', '/lernen', { pfad: 'strom/1/rack/attack_ms' });   // the capture of a knob (the hand of the pad knob next to its label)
  assert.deepEqual([warte.code, warte.j.wartet.pfad], [200, 'strom/1/rack/attack_ms']);
  assert.equal((await ruf(url, 'POST', '/lernen', { pfad: 'strom/1/rack/zzz' })).code, 400);
});

test('end to end: a CC on a learned rack knob reaches the kit of the stream through /e/seitenziel and one undo restores it', async (t) => {
  const kits = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-lernen-rack-'));
  t.after(() => fs.rmSync(kits, { recursive: true, force: true }));
  const muster = path.join(kits, 'muster');
  fs.mkdirSync(muster);
  fs.writeFileSync(path.join(muster, 'kit_ziel'), 'kit:techno\n');
  const { o, url, optionen } = await aufbau(t, { musterOrdner: muster });
  const kit = path.join(optionen.kits, 'techno');
  schreibeKit(kit, { noten: [36, 38], frames: 480 });
  const vorher = fs.readFileSync(path.join(kit, 'kit.json'), 'utf8');
  assert.equal((await ruf(url, 'POST', '/rack/auswahl', { note: 38 })).code, 200);
  const press = (ziel, wert) => innen(o).vomKern('/e/seitenziel', { ziel, wert, quelle: 1, sample: 0, beat: 0 });
  press('strom/1/rack/halbton', 127);
  let z;
  for (const t0 = Date.now(); Date.now() - t0 < 20000; ) {
    z = (await ruf(url, 'GET', '/rack/zustand?strom=1')).j;
    if (z.pads?.find((p) => p.note === 38)?.params?.halbton === 48) break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(z.pads.find((p) => p.note === 38).params.halbton, 48);
  assert.equal(z.pads.find((p) => p.note === 36).params.halbton, undefined);
  assert.equal(z.rueckgaengig, 1);
  assert.equal((await ruf(url, 'GET', '/lernen')).j.seitenziele.ausgefuehrt, 1);
  assert.equal((await ruf(url, 'POST', '/rack/rueckgaengig', {})).code, 200);
  assert.equal(fs.readFileSync(path.join(kit, 'kit.json'), 'utf8'), vorher);
});

test('GET /lernen marks the assignments of an endless encoder (`endlos`: lc3 knob on a continuous row), not a button', async (t) => {
  const { url, ordner, d } = await aufbau(t);
  const k = standard();
  k.midi.port = 'Midi-Bridge:LC3 1: LC3 DAW In 1 (capture)';
  fs.writeFileSync(path.join(d, 'geraete.json'), JSON.stringify(k));   // written directly: the route refuses real controllers on a test instance
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(path.join(ordner, 'lernen.json'), '{"version":1,"geraet":"lernen","quelle_port":"midi_ein_1","eintraege":[\n' +
    ' {"nachricht":{"typ":"cc","kanal":16,"nr":13},"ziel":"deck/1/fader","art":"absolut","endlos":true},\n' +
    ' {"nachricht":{"typ":"cc","kanal":1,"nr":37},"ziel":"deck/1/play","art":"taste"}\n]}\n');
  const g = (await ruf(url, 'GET', '/lernen')).j.zuordnungen;
  assert.deepEqual(g.map((z) => [z.pfad, z.endlos]), [['deck/1/fader', true], ['deck/1/play', undefined]]);
});
