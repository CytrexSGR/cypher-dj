// Launchkey Mini MK4 25 in the catalogue: its eight knobs follow the first eight encoders of the running program of the synth in front (the LC3 preset of the
// graph, lent: Enc n -> Knob n), without a preset the bank Knob 1..8 -> k1..k8. Same harness as controller_sequences.test.mjs, the real factory presets of the LC3.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Router } from '../http/router.ts';
import { json, postAbgewiesen } from '../http/transport.ts';
import { lernenBereich } from '../areas/learn/area.ts';
import { controllerBereich, modellVonPort, dawPort } from '../areas/controller/sequences.ts';
import { KATALOG } from '../areas/controller/catalog.ts';
import { leihe } from '../areas/controller/preset_aufloesen.ts';
import { WERK_VORGABE } from '../areas/controller/preset_store.ts';
import { neuerTastenArm } from '../areas/controller/tasten.ts';
import { GeraeteSpeicher, standard } from '../areas/devices/store.ts';
import { ruf } from './support/proj_stack.mjs';

const LK = 'Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)', LC3 = 'Midi-Bridge:LC3: MIDI 1 (capture)', LPD = 'Midi-Bridge:LPD8: MIDI 1 (capture)';
const lc3 = (g) => JSON.parse(fs.readFileSync(path.join(WERK_VORGABE, 'lc3', `${g}.json`), 'utf8'));

async function aufbau(t, o = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-ctl-lk-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const konfigPfad = path.join(d, 'geraete.json'), ordner = path.join(d, 'controller'), werk = path.join(d, 'werk');
  for (const g of o.lk ?? []) { fs.mkdirSync(path.join(werk, 'launchkey-mini-mk4'), { recursive: true }); fs.copyFileSync(path.join(WERK_VORGABE, 'launchkey-mini-mk4', `${g}.json`), path.join(werk, 'launchkey-mini-mk4', `${g}.json`)); }
  for (const g of o.werk ?? []) { fs.mkdirSync(path.join(werk, 'lc3'), { recursive: true }); fs.copyFileSync(path.join(WERK_VORGABE, 'lc3', `${g}.json`), path.join(werk, 'lc3', `${g}.json`)); }
  const speicher = new GeraeteSpeicher(konfigPfad);
  speicher.schreibe({ ...standard(), midi: { profil: null, port: LPD, frei_fuer_cypher: false }, controller: [...(o.ohneLc3 ? [] : [{ platz: 2, port: LC3, folgen: true }]), ...(o.ohneLk ? [] : [{ platz: 4, port: LK, folgen: o.folgen4 !== false }])] });
  const st = { geladen: { 'erz/5': 'synth-mono', 'erz/6': 'bass-mono' }, projekt: null, quelle: 'andreas' };
  const ctx = { sende: () => 1, warteQuittung: async () => ({ status: 3, grund: '' }), quelle: () => st.quelle, kiGestoppt: () => false,
    verteile: () => {}, log: () => {}, baukasten: { geladen: () => ({ ...st.geladen }) }, projekt: () => st.projekt };
  const lern = lernenBereich(ctx, { ordner, geraeteKonfig: konfigPfad, zeit: { setzen: () => ({}), loeschen: () => {} } });
  lern.ereignis('/zustand/ein', { verbunden: 0x200 });
  const cb = controllerBereich(ctx, lern, { geraeteKonfig: konfigPfad, werk, tasten: neuerTastenArm() });
  const router = new Router();
  router.melde(lern); router.melde(cb);
  let port = 0;
  const server = http.createServer(async (q, a) => {
    const r = router.finde(q.method ?? '', new URL(q.url ?? '/', 'http://127.0.0.1').pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, port)) return;
    await r.handler(q, a, new URL(q.url ?? '/', 'http://127.0.0.1'));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const url = `http://127.0.0.1:${port}`;
  const tab = (platz) => lern.speicher.lies().zuordnungen.filter((z) => z.platz === platz);
  return { st, lern, speicher, tab, fokus: (b) => ruf(url, 'POST', '/controller/fokus', b), post: (p, b) => ruf(url, 'POST', p, b) };
}
/** [cc number, target] of the entries of a place, sorted by number */
const nrZiel = (z) => z.map((e) => [e.nr, e.pfad]).sort((a, b) => a[0] - b[0]);
/** what the first eight encoders of a program drive: [Enc number, knob number] */
const encKnoepfe = (eintraege) => eintraege.map((e) => [/^Enc (\d+)$/.exec(e.regler), e.knopf]).filter(([m]) => m && Number(m[1]) <= 8).map(([m, k]) => [Number(m[1]), k]);

test('catalogue: the Launchkey Mini MK4 is a learnable device with Knob 1..8 on CC 21..28, a DAW feedback port; the keys and pads are not controls', () => {
  assert.equal(modellVonPort('Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)'), 'launchkey-mini-mk4');
  assert.equal(modellVonPort('Midi-Bridge:LC3: MIDI 1 (capture)'), 'lc3', 'the LC3 is not taken for it');
  assert.equal(dawPort('Midi-Bridge:Launchkey Mini MK4 25: DAW In (capture)'), true, 'its DAW port can be a place of its own (knobs in DAW mode, values back)');
  assert.equal(dawPort('Midi-Bridge:Launchkey Mini MK4 25: MIDI In (capture)'), false);
  const g = KATALOG.find((k) => k.id === 'launchkey-mini-mk4');
  assert.deepEqual([g.weg, g.midi, g.rueckweg_port, g.usb], ['lernen', 'Launchkey Mini MK4', 'DAW', '1235:0141']);
  assert.deepEqual(g.regler.map((r) => [r.name, r.typ, r.kanal, r.nr, r.art]), Array.from({ length: 8 }, (_, i) => [`Knob ${i + 1}`, 'cc', 1, 21 + i, 'knob']));
  assert.ok(g.regler.every((r) => r.kanal_daw === 16), 'in DAW (plugin) mode the knobs are on channel 16 per the guide');
  assert.equal(new Set(KATALOG.map((k) => k.usb)).size, KATALOG.length, 'no two devices claim the same USB id');
});

test('lend: Enc n becomes Knob n for n up to 8, buttons and the encoders beyond are dropped, programs keep name, page and order', () => {
  const quelle = lc3('synth-mono');
  const l = leihe(quelle, 'launchkey-mini-mk4');
  assert.equal(l.modell, 'launchkey-mini-mk4');
  assert.equal(l.programme.length, quelle.programme.length);
  assert.deepEqual(l.programme.map((p) => [p.name, p.seite]), quelle.programme.map((p) => [p.name, p.seite]));
  for (const [i, p] of l.programme.entries()) {
    assert.deepEqual(p.eintraege.map((e) => [e.regler, e.knopf]), encKnoepfe(quelle.programme[i].eintraege).map(([n, k]) => [`Knob ${n}`, k]), `program ${i + 1}`);
  }
  assert.ok(l.eintraege.every((e) => /^Knob [1-8]$/.test(e.regler)));
});

test('follow: focus on synth-mono puts Knob 1..8 on the Enc 1..8 targets of program 1; the LC3 place keeps all its rows', async (t) => {
  const x = await aufbau(t, { werk: ['synth-mono'] });
  const p = lc3('synth-mono');
  const r = await x.fokus({ kanal: 'erz/5' });
  assert.equal(r.code, 200);
  const soll = encKnoepfe(p.programme[0].eintraege).map(([n, k]) => [20 + n, `erz/5/bk/${k}`]);
  assert.ok(soll.length >= 7);
  assert.deepEqual(nrZiel(x.tab(4)), soll);
  assert.ok(x.tab(4).every((e) => e.kanal === 0), 'any channel: the table does not pin the knobs');
  const lk = r.j.plaetze.find((q) => q.platz === 4);
  assert.deepEqual([lk.modell, lk.preset, lk.programm.nr, lk.programm.von], ['launchkey-mini-mk4', 'leih:werk:lc3/synth-mono', 1, p.programme.length]);
  assert.ok(x.tab(2).length > x.tab(4).length, 'the LC3 has more than the first eight');
});

test('follow: a program change on the LC3 (Page) pulls the Launchkey along; one on the Launchkey itself moves both; the ends hold', async (t) => {
  const x = await aufbau(t, { werk: ['synth-mono'] });
  const p = lc3('synth-mono');
  const sollVon = (i) => encKnoepfe(p.programme[i].eintraege).map(([n, k]) => [20 + n, `erz/5/bk/${k}`]);
  await x.fokus({ kanal: 'erz/5' });
  const r = await x.post('/controller/programm', { platz: 2, schritt: 1 });
  assert.deepEqual([r.j.plaetze.find((q) => q.platz === 4).programm.nr, r.j.plaetze.find((q) => q.platz === 2).programm.nr], [2, 2]);
  assert.deepEqual(nrZiel(x.tab(4)), sollVon(1));
  const lc3Ziele = (platz) => nrZiel(x.tab(platz)).filter(([nr]) => nr >= 13 && nr <= 20).map(([, z]) => z);
  assert.deepEqual(lc3Ziele(2), sollVon(1).map(([, z]) => z), 'the LC3 itself shows the same targets as the Launchkey');
  const r2 = await x.post('/controller/programm', { platz: 4, nr: 3 });
  assert.equal(r2.j.plaetze.find((q) => q.platz === 2).programm.nr, 3);
  assert.deepEqual(nrZiel(x.tab(4)), sollVon(2));
  const r3 = await x.post('/controller/programm', { platz: 4, schritt: -1 });
  assert.equal(r3.j.plaetze.find((q) => q.platz === 4).programm.nr, 2);
  assert.deepEqual(nrZiel(x.tab(4)), sollVon(1));
});

test('follow: a graph without a preset gives the bank, Knob 1..8 on k1..k8; another focus replaces the rows', async (t) => {
  const x = await aufbau(t, { werk: ['synth-mono'] });
  const r = await x.fokus({ kanal: 'erz/6' });   // bass-mono: no factory file in the temp folder
  assert.deepEqual(nrZiel(x.tab(4)), Array.from({ length: 8 }, (_, i) => [21 + i, `erz/6/bk/${i + 1}`]));
  assert.equal(r.j.plaetze.find((q) => q.platz === 4).preset, 'bank');
  await x.fokus({ kanal: 'erz/5' });
  assert.ok(x.tab(4).every((e) => e.pfad.startsWith('erz/5/bk/')), 'nothing of the old synth stays');
});

test('follow: the second following place gets the same rows (C1), a project track works through its slot', async (t) => {
  const bk = (id, nr, graph) => ({ id, nr, name: `Track ${nr}`, art: 'instrument', geraet: { art: 'intern', name: 'bk', graph, parameter: {} } });
  const x = await aufbau(t, { werk: ['synth-mono'], });
  x.st.projekt = { spuren: [bk('s1', 1, 'synth-mono')] };
  await x.fokus({ spur_id: 's1' });
  const p = lc3('synth-mono');
  const soll = encKnoepfe(p.programme[0].eintraege).map(([n, k]) => [20 + n, `spur/1/bk/${k}`]);
  assert.deepEqual(nrZiel(x.tab(4)), soll);
  // the LC3 reads the same targets on its own encoders (13..20 = Enc 1..8): the same rows, C1
  assert.deepEqual(nrZiel(x.tab(2)).filter(([nr]) => nr <= 20).map(([, z]) => z), soll.map(([, z]) => z));
});

test('follow: a Launchkey place that does not follow is never written', async (t) => {
  const x = await aufbau(t, { werk: ['synth-mono'], folgen4: false });
  await x.fokus({ kanal: 'erz/5' });
  assert.deepEqual(x.tab(4), []);
  assert.ok(x.tab(2).length > 0);
});

test('follow: a place that appears later (plugged in after paging) takes the program of the LC3 (no drift)', async (t) => {
  const x = await aufbau(t, { werk: ['synth-mono'], ohneLk: true });
  const p = lc3('synth-mono');
  await x.fokus({ kanal: 'erz/5' });
  await x.post('/controller/programm', { platz: 2, nr: 2 });
  const k = x.speicher.lies();
  x.speicher.schreibe({ ...k, controller: [...k.controller, { platz: 4, port: LK, folgen: true }] });
  const lk = (await x.fokus({ kanal: 'erz/5' })).j.plaetze.find((q) => q.platz === 4);
  assert.equal(lk.programm.nr, 2, 'the LC3 stands on program 2, not first of its page');
  assert.deepEqual(nrZiel(x.tab(4)), encKnoepfe(p.programme[1].eintraege).map(([n, k2]) => [20 + n, `erz/5/bk/${k2}`]));
});

test('save: the Launchkey place saves and lists its own presets (the model id is longer than 16 characters)', async (t) => {
  const x = await aufbau(t, { werk: ['synth-mono'] });
  await x.fokus({ kanal: 'erz/6' });   // bass-mono: bank
  const s = await x.post('/controller/presets/speichern', { platz: 4, art: 'instrument' });
  assert.equal(s.code, 200, JSON.stringify(s.j));
  assert.equal(s.j.preset.id, 'nutzer:launchkey-mini-mk4/bass-mono');
  const f = await x.post('/controller/presets/speichern', { platz: 4, art: 'fest', name: 'Mein Satz' });
  assert.equal(f.code, 200, JSON.stringify(f.j));
  assert.equal(f.j.preset.id, 'nutzer:launchkey-mini-mk4/mein-satz');
  await x.fokus({ kanal: 'erz/5' });
  await x.fokus({ kanal: 'erz/6' });
  assert.equal((await x.post('/controller/fokus', { kanal: 'erz/6' })).j.plaetze.find((q) => q.platz === 4).preset, 'nutzer:launchkey-mini-mk4/bass-mono', 'the saved user preset is found again');
});

test('follow: without an LC3 place the Launchkey borrows from the factory preset alone', async (t) => {
  const x = await aufbau(t, { werk: ['synth-mono'], ohneLc3: true });
  const r = await x.fokus({ kanal: 'erz/5' });
  const p = lc3('synth-mono');
  assert.deepEqual(nrZiel(x.tab(4)), encKnoepfe(p.programme[0].eintraege).map(([n, k]) => [20 + n, `erz/5/bk/${k}`]));
  assert.equal(r.j.plaetze.find((q) => q.platz === 4).modell, 'launchkey-mini-mk4');
});

// ---------- RAWLINE: the unit's own preset (acid knobs fixed, one program) ----------
const lkWerk = (g) => JSON.parse(fs.readFileSync(path.join(WERK_VORGABE, 'launchkey-mini-mk4', `${g}.json`), 'utf8'));

test('own preset rawline-stimme: one program, Knob 1..8 on the acid knobs k9 k10 k3 k4 k5 k12 k16 k23', () => {
  const p = lkWerk('rawline-stimme');
  assert.deepEqual([p.modell, p.graph, p.art, p.programme.length], ['launchkey-mini-mk4', 'rawline-stimme', 'instrument', 1]);
  assert.deepEqual(p.programme[0].eintraege.map((e) => [e.regler, e.knopf]), [['Knob 1', 9], ['Knob 2', 10], ['Knob 3', 3], ['Knob 4', 4], ['Knob 5', 5], ['Knob 6', 12], ['Knob 7', 16], ['Knob 8', 23]]);
  assert.equal(p.programme[0].seite, undefined, 'no page: the knobs stay put whatever page the LC3 shows');
});

test('follow: with a RAWLINE in front the Launchkey takes its own preset, not the lent one; the LC3 keeps its programs', async (t) => {
  const x = await aufbau(t, { werk: ['rawline-stimme'], lk: ['rawline-stimme'] });
  x.st.geladen['erz/7'] = 'rawline-stimme';
  const r = await x.fokus({ kanal: 'erz/7' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(nrZiel(x.tab(4)), [[21, 'erz/7/bk/9'], [22, 'erz/7/bk/10'], [23, 'erz/7/bk/3'], [24, 'erz/7/bk/4'], [25, 'erz/7/bk/5'], [26, 'erz/7/bk/12'], [27, 'erz/7/bk/16'], [28, 'erz/7/bk/23']]);
  const lk = r.j.plaetze.find((q) => q.platz === 4), l = r.j.plaetze.find((q) => q.platz === 2);
  assert.equal(lk.preset.startsWith('leih:'), false, `own preset, got ${lk.preset}`);
  assert.deepEqual([lk.programm.nr, lk.programm.von], [1, 1]);
  assert.equal(l.programm.von, lc3('rawline-stimme').programme.length);
});

test('follow: Page on the LC3 does not step the Launchkey (its preset has one program, the LC3 several); the knobs stay on the acid knobs', async (t) => {
  const x = await aufbau(t, { werk: ['rawline-stimme'], lk: ['rawline-stimme'] });
  x.st.geladen['erz/7'] = 'rawline-stimme';
  await x.fokus({ kanal: 'erz/7' });
  const antes = nrZiel(x.tab(4));
  const r = await x.post('/controller/programm', { platz: 2, schritt: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.plaetze.find((q) => q.platz === 2).programm.nr, 2, 'the LC3 stepped');
  assert.equal(r.j.plaetze.find((q) => q.platz === 4).programm.nr, 1, 'the Launchkey did not');
  assert.deepEqual(nrZiel(x.tab(4)), antes);
});

test('own preset lowline-stimme: one program, Knob 1..8 on Cutoff, Resonance, Filter env amount, Filter decay, Drive mix, Amp decay, Sub level, Volume', () => {
  const p = lkWerk('lowline-stimme');
  assert.deepEqual([p.modell, p.graph, p.art, p.programme.length, p.programme[0].name], ['launchkey-mini-mk4', 'lowline-stimme', 'instrument', 1, 'ACID KNOBS']);
  assert.deepEqual(p.programme[0].eintraege.map((e) => [e.regler, e.knopf]), [['Knob 1', 9], ['Knob 2', 10], ['Knob 3', 8], ['Knob 4', 11], ['Knob 5', 1], ['Knob 6', 6], ['Knob 7', 4], ['Knob 8', 23]]);
  assert.deepEqual(p.eintraege, p.programme[0].eintraege);
});

test('follow: with a LOWLINE in front the Launchkey takes its own preset, the LC3 keeps its two programs', async (t) => {
  const x = await aufbau(t, { werk: ['lowline-stimme'], lk: ['lowline-stimme'] });
  x.st.geladen['erz/7'] = 'lowline-stimme';
  const r = await x.fokus({ kanal: 'erz/7' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(nrZiel(x.tab(4)), [[21, 'erz/7/bk/9'], [22, 'erz/7/bk/10'], [23, 'erz/7/bk/8'], [24, 'erz/7/bk/11'], [25, 'erz/7/bk/1'], [26, 'erz/7/bk/6'], [27, 'erz/7/bk/4'], [28, 'erz/7/bk/23']]);
  const lk = r.j.plaetze.find((q) => q.platz === 4), l = r.j.plaetze.find((q) => q.platz === 2);
  assert.equal(lk.preset.startsWith('leih:'), false, `own preset, got ${lk.preset}`);
  assert.equal(l.programm.von, 2);
});

test('follow: a place on the DAW port of the Launchkey gets the same knob rows (any channel, so channel 16 works)', async (t) => {
  const d = await aufbau(t, { werk: ['rawline-stimme'], lk: ['rawline-stimme'], ohneLk: true });
  d.speicher.schreibe({ ...d.speicher.lies(), controller: [{ platz: 4, port: 'Midi-Bridge:Launchkey Mini MK4 25: DAW In (capture)', folgen: true }] });
  d.st.geladen['erz/7'] = 'rawline-stimme';
  const r = await d.fokus({ kanal: 'erz/7' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(nrZiel(d.tab(4)).map(([n]) => n), [21, 22, 23, 24, 25, 26, 27, 28]);
  assert.ok(d.tab(4).every((e) => e.kanal === 0));
});

test('own preset takt-stimme: one program, Knob 1..8 on Cutoff, Resonance, Env depth, Filter decay, Amp decay, Tune, Overdrive, Volume', () => {
  const p = lkWerk('takt-stimme');
  assert.deepEqual([p.modell, p.graph, p.art, p.programme.length, p.programme[0].name], ['launchkey-mini-mk4', 'takt-stimme', 'instrument', 1, 'TAKT KNOBS']);
  assert.deepEqual(p.programme[0].eintraege.map((e) => [e.regler, e.knopf]), [['Knob 1', 9], ['Knob 2', 10], ['Knob 3', 12], ['Knob 4', 16], ['Knob 5', 20], ['Knob 6', 3], ['Knob 7', 28], ['Knob 8', 23]]);
  assert.deepEqual(p.eintraege, p.programme[0].eintraege);
});
