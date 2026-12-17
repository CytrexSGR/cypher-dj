// Drum rack W1-C, units under the routes: undo stack, freeze, the strom_kits record of a project and the kit references. Temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { kitInhaltHash, listeKitsAlle } from '../project/kit_storage.ts';
import { dateiZugriff, brauchtKeineFassung, fassungVon, fassungsName, friereEin } from '../project/kit_rendition.ts';
import { stromKitsFehler } from '../project/kit_stream.ts';
import { VERLAUF_MAX, letzterSchritt, macheRueckgaengig, merkeSchritt, parkeDatei, verwirfLetzten, zaehleSchritte } from '../project/kit_history.ts';
import { kitNamenImProjekt, schreibeKitBezuege, zaehleKitBezuege } from '../project/kit_bezug.ts';
import { neuesProjekt, pruefeProjekt } from '../project/model.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

const kitText = (o) => fs.readFileSync(path.join(o, 'kit.json'), 'utf8');

test('verlauf: steps are counted, the newest is undone byte for byte, nothing to undo is 409', (t) => {
  const d = tmpOrdner(t), kit = path.join(d, 'k');
  schreibeKit(kit, { noten: [36], frames: 10 });
  assert.deepEqual([zaehleSchritte(kit), letzterSchritt(kit)], [0, 0]);
  assert.throws(() => macheRueckgaengig(kit, d, 'k'), (e) => e.code === 409 && e.grund === 'nichts_rueckgaengig');
  const v0 = kitText(kit);
  merkeSchritt(kit);
  fs.writeFileSync(path.join(kit, 'kit.json'), v0.replace('"bd:36"', '"x:1"'));
  merkeSchritt(kit);
  fs.writeFileSync(path.join(kit, 'kit.json'), v0.replace('"bd:36"', '"y:1"'));
  assert.equal(zaehleSchritte(kit), 2);
  assert.ok(letzterSchritt(kit) > 0);
  assert.equal(macheRueckgaengig(kit, d, 'k'), 1);
  assert.match(kitText(kit), /x:1/);
  assert.equal(macheRueckgaengig(kit, d, 'k'), 0);
  assert.equal(kitText(kit), v0);
});

test('verlauf: the dot folder is not part of the kit (hash and listing ignore it); verwirfLetzten drops the newest step', async (t) => {
  const d = tmpOrdner(t), kit = path.join(d, 'k');
  schreibeKit(kit, { noten: [36], frames: 10 });
  const h = await kitInhaltHash(kit);
  merkeSchritt(kit);
  assert.equal(await kitInhaltHash(kit), h);
  verwirfLetzten(kit);
  assert.equal(zaehleSchritte(kit), 0);
  verwirfLetzten(kit);   // nothing left: no error
});

test('verlauf: at most 50 steps, the oldest falls off', (t) => {
  const d = tmpOrdner(t), kit = path.join(d, 'k');
  schreibeKit(kit, { noten: [36], frames: 10 });
  for (let i = 0; i < VERLAUF_MAX + 5; i++) merkeSchritt(kit);
  assert.equal(zaehleSchritte(kit), VERLAUF_MAX);
  assert.deepEqual(fs.readdirSync(path.join(kit, '.verlauf')).sort()[0], '00000006');
});

test('verlauf: undo brings back a parked sound file and bins a file only the undone version names', (t) => {
  const d = tmpOrdner(t), kit = path.join(d, 'k');
  schreibeKit(kit, { noten: [36], frames: 10 });
  const v0 = kitText(kit);
  merkeSchritt(kit, ['36.f32']);
  parkeDatei(d, 'k', kit, '36.f32');
  fs.writeFileSync(path.join(kit, '36-e1.f32'), Buffer.alloc(80));
  fs.writeFileSync(path.join(kit, 'kit.json'), v0.replace('36.f32', '36-e1.f32'));
  macheRueckgaengig(kit, d, 'k');
  assert.equal(kitText(kit), v0);
  assert.ok(fs.existsSync(path.join(kit, '36.f32')));
  assert.ok(!fs.existsSync(path.join(kit, '36-e1.f32')));
  const korb = fs.readdirSync(path.join(d, '.papierkorb'));
  assert.ok(korb.some((n) => n.startsWith('k-rueckgaengig-')), korb.join());
});

test('verlauf: a step whose needed sound file is gone is refused before anything is written', (t) => {
  const d = tmpOrdner(t), kit = path.join(d, 'k');
  schreibeKit(kit, { noten: [36], frames: 10 });
  const v0 = kitText(kit);
  merkeSchritt(kit);   // kept without the file
  fs.renameSync(path.join(kit, '36.f32'), path.join(d, 'weg.f32'));
  fs.writeFileSync(path.join(kit, 'kit.json'), v0.replace('36.f32', 'neu.f32'));
  fs.writeFileSync(path.join(kit, 'neu.f32'), Buffer.alloc(80));
  const jetzt = kitText(kit);
  assert.throws(() => macheRueckgaengig(kit, d, 'k'), (e) => e.grund === 'nichts_rueckgaengig');
  assert.equal(kitText(kit), jetzt);
});

test('fassung: the name keeps the suffix within 32 characters', () => {
  assert.equal(fassungsName('techno', 'a1b2c3'), 'techno-fa1b2c3');
  const lang = fassungsName('x'.repeat(32), 'a1b2c3');
  assert.equal(lang.length, 32);
  assert.ok(lang.endsWith('-fa1b2c3'));
});

test('fassung: friereEin returns null without a project that names the kit, and freezes once with one', async (t) => {
  const d = tmpOrdner(t), kits = path.join(d, 'kits'), projekte = path.join(d, 'projekte');
  fs.mkdirSync(kits); fs.mkdirSync(path.join(projekte, 'p1'), { recursive: true });
  const kit = path.join(kits, 'techno');
  schreibeKit(kit, { noten: [36], frames: 10 });
  const opt = { kitsOrdner: kits, projekteWurzel: projekte };
  assert.equal(await friereEin('techno', { ordner: kit, wurzel: kits }, opt), null);
  assert.deepEqual(fs.readdirSync(kits), ['techno'], 'nothing is made when no project names the kit');
  fs.writeFileSync(path.join(projekte, 'p1', 'project.json'), JSON.stringify({ spuren: [{ geraet: { art: 'intern', name: 'kit', kit: 'techno' } }], strom_kits: { 1: 'techno' } }));
  const name = await friereEin('techno', { ordner: kit, wurzel: kits }, opt);
  assert.equal(name, fassungsName('techno', (await kitInhaltHash(kit)).slice(0, 6)));
  const p = JSON.parse(fs.readFileSync(path.join(projekte, 'p1', 'project.json'), 'utf8'));
  assert.deepEqual([p.spuren[0].geraet.kit, p.strom_kits['1']], [name, name], 'the kit device and the stream record are repointed');
  assert.equal(fassungVon(path.join(kits, name)), 'techno');
  assert.equal(fassungVon(kit), null);
  assert.throws(() => brauchtKeineFassung(path.join(kits, name), name), (e) => e.code === 409 && e.grund === 'kit_eingefroren');
  assert.doesNotThrow(() => brauchtKeineFassung(kit, 'techno'));
  assert.equal(await friereEin('techno', { ordner: kit, wurzel: kits }, opt), null, 'repointed: no project names the original any more');
  assert.deepEqual(dateiZugriff(projekte).benutzer(name), ['p1']);
});

test('fassung: frozen kits are hidden from the kit listing', (t) => {
  const d = tmpOrdner(t), kits = path.join(d, 'kits');
  fs.mkdirSync(kits);
  schreibeKit(path.join(kits, 'techno'), { noten: [36] });
  schreibeKit(path.join(kits, 'techno-fa1b2c3'), { noten: [36], aendere: (j) => { j.fassung_von = 'techno'; } });
  assert.deepEqual(listeKitsAlle(null, { kitsOrdner: kits }).map((k) => k.name), ['techno']);
});

test('strom_kits: the shape check', () => {
  assert.equal(stromKitsFehler({ 1: 'techno', 2: 'house' }), null);
  for (const schlecht of [[], null, 'x', {}, { 0: 'a' }, { x: 'a' }, { 100: 'a' }, { 1: 'Bad Name' }, { 1: 'a+b' }, { 1: 3 }]) assert.notEqual(stromKitsFehler(schlecht), null, JSON.stringify(schlecht));
});

test('strom_kits: a project of the current format keeps it, an invalid one is refused, an empty one is refused', () => {
  const p = neuesProjekt('p');
  p.strom_kits = { 1: 'techno' };
  const r = pruefeProjekt(p);
  assert.ok(r.projekt, JSON.stringify(r));
  assert.deepEqual(r.projekt.strom_kits, { 1: 'techno' });
  const q = neuesProjekt('p');
  q.strom_kits = { 1: 'Bad Name' };
  assert.ok(!pruefeProjekt(q).projekt);
  const leer = neuesProjekt('p');
  leer.strom_kits = {};
  assert.ok(!pruefeProjekt(leer).projekt);
  assert.ok(pruefeProjekt(neuesProjekt('p')).projekt, 'a project without the field stays valid');
});

test('kit references: strom_kits entries are found, counted and repointed with the kit devices', () => {
  const p = { spuren: [{ geraet: { art: 'intern', name: 'kit', kit: 'drums' } }], strom_kits: { 1: 'drums', 2: 'perc' } };
  assert.deepEqual(kitNamenImProjekt(p).sort(), ['drums', 'perc']);
  assert.equal(zaehleKitBezuege(p, 'drums'), 2);
  assert.equal(schreibeKitBezuege(p, 'drums', 'drums-f111111'), 2);
  assert.deepEqual([p.spuren[0].geraet.kit, p.strom_kits[1], p.strom_kits[2]], ['drums-f111111', 'drums-f111111', 'perc']);
});
