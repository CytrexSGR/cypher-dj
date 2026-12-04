// Studio jam, fixes after the review of B4 to B8, through the real page server with the stand-in core (200 BPM: one bar is 1.2 s):
// Stop Cypher while changes wait or are swapped, a refusal when the changes are applied, the bar of the swap, a failing preview, loads after the apply.
// The invariant: after every swap the kern and the project agree, and no pattern of a person is lost because an agent was stopped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { innen } from './support/inside.mjs';
import { ruf, anKern, bis, sse, warte, CYPHER, musterAnwaermen } from './support/proj_stack.mjs';

await musterAnwaermen(import.meta.url);   // the patterns of this file are evaluated before the first test (see there)

process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bkGeraet = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const kernStatus = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.kern?.status;
const aktuell = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
const clipVon = (p, id) => p.spuren.find((s) => s.id === id).clips[0];
const labels = async (url) => (await ruf(url, 'GET', '/proj/verlauf')).j.map((e) => e.label);
const jam = (e, art) => e.ev.ereignisse.filter((x) => x.a === 'jam' && x.f.art === art);
const lageVon = async (e) => (await ruf(e.url, 'GET', '/proj/jam')).j;

// A module at 200 BPM with an empty track (`leer`) and a track with one note (`hand`). `proj` goes to the session (the test seams of the jam).
async function modul(t, jamOpt = {}) {
  const arbeitsordner = fs.mkdtempSync(path.join(fs.realpathSync('/dev/shm'), 'djk-jam-fixb-'));
  t.after(() => fs.rmSync(arbeitsordner, { recursive: true, force: true }));
  const { url, log, o, optionen } = await stapel(t, { attrappe: { toml: 'start_bpm = 200\n' }, proj: { arbeitsordner, jam: { vorlaufMs: 3000, ...jamOpt } } });
  const ev = sse(url);
  t.after(() => ev.zu());
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Jam', werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const befehle = [{ befehl: 'tempo_setzen', bpm: 200 }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Kick', geraet: bkGeraet('drums-909'), loop_beats: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Bass', geraet: bkGeraet('bass-banddrive'), loop_beats: 16, noten: [{ beat: 0, laenge: 1, ton: 40, vel: 100 }] }];
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = await aktuell(url);
  const slug = neu.j.slug ?? neu.j.projekt.slug ?? p.slug;
  return { url, log, ev, o, arbeitsordner, leer: p.spuren[0].id, hand: p.spuren[1].id, nrLeer: p.spuren[0].nr, nrHand: p.spuren[1].nr,
    datei: path.join(optionen.proj.wurzel, slug, 'jam.jsonl'), jam: o.proj.sitzung.jam, ki: innen(o) };
}
const zeilen = (e) => {
  try { return fs.readFileSync(e.datei, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l)); } catch { return []; }
};
// Play, then wait for the first half beat after a bar line
async function spielt(e) {
  const tr = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(tr.code, 200, JSON.stringify(tr.j));
  for (let i = 0; i < 1200 && (await kernStatus(e.url)) !== 2; i++) await warte(25);
  assert.equal(await kernStatus(e.url), 2, 'the transport plays');
  assert.ok(await bis(() => zeilen(e).some((z) => z.art === 'take'), 30000), 'the take head is written');
  for (let i = 0; i < 3000; i++) {
    const b = (await ruf(e.url, 'GET', '/lage')).j.uhr.beat;
    if (b % 4 > 0.1 && b % 4 < 0.9) return;
    await warte(15);
  }
  assert.fail('no bar line seen');
}
const muster = (e, spur, code, bezeichnung, kopf = {}) => ruf(e.url, 'POST', '/proj/jam/muster',
  { spur_id: spur, code, bezeichnung, ueberschreiben: true }, kopf);
// the playback files the core was sent: the last message that loads, and how many notes the file holds for a track
const lasten = (e) => e.log.filter((z) => z.typ === 'an_kern' && (z.adresse === '/k/arr/laden' || z.adresse === '/k/arr/laden_ab'));
const datei = (e, nr) => JSON.parse(fs.readFileSync(path.join(e.arbeitsordner, `wiedergabe-${nr}.json`), 'utf8'));
const noten = (e, last, spurNr) => datei(e, last.felder.nr).spuren.find((x) => x.nr === spurNr)?.noten ?? [];
const standZeilen = (e) => zeilen(e).filter((z) => z.art === 'stand');
const anwendenLog = (e) => e.log.filter((z) => /^jam_anwenden/.test(z.typ ?? ''));
const bar = (e, abBeat) => Math.floor((abBeat - e.jam.aufnahme.uhr.startKernBeat) / e.jam.aufnahme.uhr.taktBeats + 1e-9) + 1;

// ---- Stop Cypher while changes wait ------------------------------------------------------------------------------------------------
test('Cypher writes, Andreas writes, Stop Cypher: the state is sent as Andreas, Cypher is dropped, Andreas lands', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });
  await spielt(e);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'cyp', CYPHER)).code, 200);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'hum')).code, 200);
  const ab = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual(ab.map((x) => x.felder.quelle), ['cypher', 'andreas'], 'a state with both writers goes out as Andreas');
  await e.ki.kiStopp(true);
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000), 'the page is told');
  assert.deepEqual(jam(e, 'verworfen')[0].f.spur_ids, [e.leer]);
  const nach = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([nach.length, nach[2].felder.quelle, nach[2].felder.ab_beat], [3, 'andreas', ab[1].felder.ab_beat], 'sent again for the same bar');
  assert.deepEqual([noten(e, nach[2], e.nrLeer).length, noten(e, nach[2], e.nrHand).length > 1], [0, true], 'without the pattern of Cypher');
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000), 'the swap was reported');
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1 && e.jam.warte.leer(), 30000), 'applied');
  const p = await aktuell(e.url);
  assert.deepEqual([clipVon(p, e.leer).muster, clipVon(p, e.hand).muster?.code], [undefined, 'note("e2*4")']);
  assert.deepEqual(standZeilen(e).map((z) => [z.spur, z.quelle]), [[e.hand, 'andreas']], 'the log knows only what the project has');
  assert.deepEqual(jam(e, 'geschaltet').flatMap((x) => x.f.spur_ids), [e.hand]);
  assert.deepEqual(anwendenLog(e), []);
  assert.equal(e.jam.warte.leer(), true);
});

test('Andreas writes, Cypher writes, Stop Cypher: Andreas keeps his pattern', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });
  await spielt(e);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'hum')).code, 200);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'cyp', CYPHER)).code, 200);
  const ab = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual(ab.map((x) => x.felder.quelle), ['andreas', 'andreas'], 'the source is formed over every entry, not by the last writer');
  await e.ki.kiStopp(true);
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000));
  assert.deepEqual(jam(e, 'verworfen')[0].f.spur_ids, [e.leer]);
  const nach = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([nach.length, nach[2].felder.quelle], [3, 'andreas']);
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000));
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1 && e.jam.warte.leer(), 30000), 'applied');
  const p = await aktuell(e.url);
  assert.deepEqual([clipVon(p, e.leer).muster, clipVon(p, e.hand).muster?.code], [undefined, 'note("e2*4")']);
  assert.deepEqual(standZeilen(e).map((z) => z.spur), [e.hand]);
  assert.deepEqual(anwendenLog(e), []);
});

test('only Cypher waits and Stop Cypher comes: nothing is applied, the kern snapshot is replaced by the project', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });
  await spielt(e);
  const rev = (await aktuell(e.url)).wiedergabe_rev;
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'cyp', CYPHER)).code, 200);
  assert.equal(anKern(e.log, '/k/arr/laden_ab')[0].felder.quelle, 'cypher');
  await e.ki.kiStopp(true);
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000));
  assert.deepEqual(jam(e, 'verworfen')[0].f.spur_ids, [e.leer]);
  const nach = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([nach.length, nach[1].felder.quelle, noten(e, nach[1], e.nrLeer).length], [2, 'andreas', 0]);
  const abZiel = anKern(e.log, '/k/arr/laden_ab')[1].felder.ab_beat;
  for (let i = 0; i < 3000 && (await ruf(e.url, 'GET', '/lage')).j.uhr.beat <= abZiel + 1; i++) await warte(20);   // the bar of the swap has passed: a condition, not a time
  assert.equal(jam(e, 'geschaltet').length, 0);
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster, undefined);
  assert.equal((await aktuell(e.url)).wiedergabe_rev, rev, 'a preview never sets the playback number of the project');
  assert.deepEqual(standZeilen(e), []);
});

test('receipt 6 for a state with Cypher entries: only those are dropped, the rest is sent again as Andreas', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });
  await spielt(e);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'hum')).code, 200);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'cyp', CYPHER)).code, 200);
  const j = e.jam, gesendet = j.warte.alle();
  await j.nachQuittung({ status: 6, grund: 'ki_gestoppt' }, gesendet, j.sendung);
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000), 'the page is told');
  assert.deepEqual(jam(e, 'verworfen').map((x) => x.f.spur_ids), [[e.leer]]);
  const ab = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([ab.length, ab[2].felder.quelle], [3, 'andreas']);
  assert.deepEqual([noten(e, ab[2], e.nrLeer).length, noten(e, ab[2], e.nrHand).length > 1], [0, true]);
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000));
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1 && e.jam.warte.leer(), 30000), 'applied');
  const p = await aktuell(e.url);
  assert.deepEqual([clipVon(p, e.leer).muster, clipVon(p, e.hand).muster?.code], [undefined, 'note("e2*4")']);
});

// ---- a refusal when the changes are applied ----------------------------------------------------------------------------------------
async function haltAnwenden(t) {
  let drin = false, frei = () => {};
  const halt = new Promise((r) => { frei = r; });
  const e = await modul(t, { vorAnwenden: async () => { drin = true; await halt; } });
  return { e, drin: () => drin, frei };
}

test('Stop Cypher between swap and apply: the pattern of Cypher is dropped, the kern plays what the project has', async (t) => {
  const { e, drin, frei } = await haltAnwenden(t);
  await spielt(e);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'hum')).code, 200);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'cyp', CYPHER)).code, 200);
  assert.ok(await bis(drin, 30000), 'the swap came and the apply waits');
  await e.ki.kiStopp(true);
  frei();
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000), 'the page is told');
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000), 'the swap was reported');
  assert.deepEqual(jam(e, 'verworfen')[0].f.spur_ids, [e.leer]);
  assert.deepEqual(jam(e, 'geschaltet').flatMap((x) => x.f.spur_ids), [e.hand]);
  const p = await aktuell(e.url);
  assert.deepEqual([clipVon(p, e.leer).muster, clipVon(p, e.hand).muster?.code], [undefined, 'note("e2*4")']);
  const last = lasten(e).at(-1);
  assert.equal(last.adresse, '/k/arr/laden', 'the project was loaded after the failed apply');
  const tonSatz = (liste) => [...new Set(liste.map((n) => n.ton))].sort();
  assert.deepEqual([noten(e, last, e.nrLeer).length, tonSatz(noten(e, last, e.nrHand))], [0, tonSatz(clipVon(p, e.hand).noten)]);
  assert.deepEqual(standZeilen(e).map((z) => z.spur), [e.hand], 'no line for the dropped change');
  assert.ok(anwendenLog(e).some((z) => z.spuren?.includes(e.leer)), 'the server log names it');
  assert.equal(e.jam.warte.geschaltet.length, 0);
});

test('a scene launch that fails to apply fails as a whole, and the kern gets the project', async (t) => {
  const { e, drin, frei } = await haltAnwenden(t);
  const stopp = (spur, code) => muster(e, spur, code, code);
  for (const [s, c] of [[e.leer, 'note("c2*4")'], [e.hand, 'note("e2*4")']]) assert.equal((await stopp(s, c)).code, 200);
  const sz = await ruf(e.url, 'POST', '/proj/jam/szene', { aktion: 'sichern', name: 'A' });
  assert.equal(sz.code, 200, JSON.stringify(sz.j));
  for (const [s, c] of [[e.leer, 'note("g2*4")'], [e.hand, 'note("a2*4")']]) assert.equal((await stopp(s, c)).code, 200);
  const vorher = await aktuell(e.url);
  await spielt(e);
  const r = await ruf(e.url, 'POST', '/proj/jam/szene', { aktion: 'starten', name: 'A' }, CYPHER);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.sofort, false);
  assert.ok(await bis(drin, 30000), 'the swap came and the apply waits');
  await e.ki.kiStopp(true);
  frei();
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000));
  assert.ok(await bis(() => e.jam.warte.leer(), 30000), 'applied');
  assert.deepEqual(jam(e, 'verworfen')[0].f.spur_ids.sort(), [e.leer, e.hand].sort(), 'the whole scene');
  const p = await aktuell(e.url);
  assert.deepEqual([clipVon(p, e.leer).muster.code, clipVon(p, e.hand).muster.code], ['note("g2*4")', 'note("a2*4")']);
  const last = lasten(e).at(-1);
  assert.equal(last.adresse, '/k/arr/laden');
  const tonSatz = (liste) => [...new Set(liste.map((n) => n.ton))].sort();
  assert.deepEqual(tonSatz(noten(e, last, e.nrLeer)), tonSatz(clipVon(p, e.leer).noten), 'the kern plays the notes of the project');
  assert.deepEqual(tonSatz(noten(e, last, e.nrHand)), tonSatz(clipVon(p, e.hand).noten));
  assert.equal(zeilen(e).filter((z) => z.art === 'szene' || z.art === 'stand').length, 0);
  assert.equal(clipVon(vorher, e.leer).muster.code, 'note("g2*4")');
});

test('a track deleted between swap and apply: that change is dropped and logged, the other lands', async (t) => {
  const { e, drin, frei } = await haltAnwenden(t);
  await spielt(e);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'one')).code, 200);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'two')).code, 200);
  assert.ok(await bis(drin, 30000));
  const p0 = await aktuell(e.url);
  const d = await ruf(e.url, 'POST', '/proj/aendern', { rev: p0.rev, label: 'Delete', befehle: [{ befehl: 'spur_loeschen', spur_id: e.hand }] });
  assert.equal(d.code, 200, JSON.stringify(d.j));
  frei();
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000));
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000), 'the swap was reported');
  assert.deepEqual(jam(e, 'verworfen')[0].f.spur_ids, [e.hand]);
  assert.deepEqual(jam(e, 'geschaltet').flatMap((x) => x.f.spur_ids), [e.leer]);
  assert.deepEqual(standZeilen(e).map((z) => z.spur), [e.leer]);
  assert.ok(anwendenLog(e).some((z) => z.spuren?.includes(e.hand)));
  const last = lasten(e).at(-1);
  assert.equal(noten(e, last, e.nrHand).length, 0, 'the kern plays nothing on the deleted track');
  assert.equal(e.jam.warte.geschaltet.length, 0);
});

// ---- the bar of the swap -----------------------------------------------------------------------------------------------------------
test('the target is computed after the file is written and keeps the lead: takt_ab fits ab_beat in answer, event and log', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });   // 10 beats at 200 BPM: the lead counts from the write, the swap is far behind the writes
  await spielt(e);
  const beat0 = (await ruf(e.url, 'GET', '/lage')).j.uhr.beat;
  const r = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const abBeat = anKern(e.log, '/k/arr/laden_ab')[0].felder.ab_beat;
  assert.ok(abBeat - beat0 >= 5, `ab_beat ${abBeat} is at least the lead of 5 beats behind the beat ${beat0}`);
  assert.equal(r.j.takt_ab, bar(e, abBeat), 'takt_ab is the bar of ab_beat');
  assert.ok(await bis(() => jam(e, 'ausstehend').length >= 1, 30000), 'the page is told');
  assert.equal(jam(e, 'ausstehend')[0].f.takt_ab, r.j.takt_ab);
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000));
  assert.equal(jam(e, 'geschaltet')[0].f.takt_ab, r.j.takt_ab);
  assert.ok(await bis(() => standZeilen(e).length === 1, 30000), 'the log line is written');
  assert.deepEqual(standZeilen(e).map((z) => z.takt), [r.j.takt_ab]);
});

test('a swap that comes late (receipt 5): the log line and the event name the bar of the swap', async (t) => {
  const e = await modul(t, { vorlaufMs: -2500 });   // a target in the past: the stand-in swaps at once
  await spielt(e);
  for (let i = 0; i < 3000 && (await ruf(e.url, 'GET', '/lage')).j.uhr.beat <= 12; i++) await warte(20);   // a target in the past needs beat >= 0
  const r = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000), 'the swap was reported');
  const beat = (await ruf(e.url, 'GET', '/lage')).j.uhr.beat;
  const takt = jam(e, 'geschaltet')[0].f.takt_ab;
  assert.ok(takt > r.j.takt_ab, `the bar of the swap ${takt} is behind the planned bar ${r.j.takt_ab}`);
  assert.ok([0, 1].includes(bar(e, beat) - takt), `the swap bar ${takt} is the bar the kern is in (${bar(e, beat)})`);
  assert.ok(await bis(() => standZeilen(e).length === 1, 30000), 'the log line is written');
  assert.deepEqual(standZeilen(e).map((z) => z.takt), [takt]);
});

test('the bar check after a swap finds exactly one line', async (t) => {
  const e = await modul(t);
  await spielt(e);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'kick')).code, 200);
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000));
  const takt = jam(e, 'geschaltet')[0].f.takt_ab;
  assert.ok(await bis(() => jam(e, 'takt').some((x) => x.f.takt > takt), 30000), 'the next bar came');
  assert.ok(await bis(() => standZeilen(e).length >= 1, 30000), 'the log line is written');
  assert.deepEqual(standZeilen(e).map((z) => [z.spur, z.quelle, z.bezeichnung]), [[e.leer, 'andreas', 'kick']]);
});

// ---- smaller points -----------------------------------------------------------------------------------------------------------------
test('a failing nachLaden does not fail the foreign change', async (t) => {
  const e = await modul(t);
  e.jam.nachLaden = async () => { throw new Error('boom'); };
  const p = await aktuell(e.url);
  const r = await ruf(e.url, 'POST', '/proj/aendern', { rev: p.rev, label: 'step', befehle: [{ befehl: 'noten_neu', clip_id: clipVon(p, e.hand).id,
    noten: [{ beat: 4, laenge: 1, ton: 43, vel: 100 }] }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(clipVon(await aktuell(e.url), e.hand).noten.length, 2);
  assert.ok(e.log.some((z) => z.typ === 'jam_nachladen_fehler' && z.fehler === 'boom'), 'it is logged');
});

test('a preview that cannot be written leaves no entry behind', async (t) => {
  const e = await modul(t);
  await spielt(e);
  const s = e.o.proj.sitzung;
  s.schreibeNeueWiedergabe = () => ({ nr: null, fehler: 'latenz_zu_gross', text: 'x', detail: 'y' });
  const r = await ruf(e.url, 'POST', '/proj/jam/ruhe', { spur_id: e.hand, ruht: true });
  assert.deepEqual([r.code, r.j.fehler], [409, 'latenz_zu_gross']);
  assert.equal(e.jam.warte.leer(), true);
  s.schreibeNeueWiedergabe = () => { throw new Error('disk full'); };
  const r2 = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")' });
  assert.ok(r2.code >= 400, JSON.stringify(r2.j));
  assert.equal(e.jam.warte.leer(), true);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0, 'nothing was sent');
  assert.equal((await lageVon(e)).spuren.every((x) => x.ausstehend === undefined), true);
  delete s.schreibeNeueWiedergabe;
  assert.equal((await ruf(e.url, 'POST', '/proj/jam/ruhe', { spur_id: e.hand, ruht: true })).code, 200);
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000), 'the next write works');
});

test('a load and an undo after the apply: the pattern is in the load, then cleanly gone; nothing stays swapped-not-applied', async (t) => {
  const e = await modul(t);
  await spielt(e);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'kick')).code, 200);
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000));
  assert.ok(await bis(() => e.jam.warte.leer() && e.jam.warte.geschaltet.length === 0, 30000), 'applied');
  assert.equal(e.jam.warte.geschaltet.length, 0, 'applied');
  const p = await aktuell(e.url);
  const s = await ruf(e.url, 'POST', '/proj/aendern', { rev: p.rev, label: 'step', befehle: [{ befehl: 'noten_neu', clip_id: clipVon(p, e.hand).id,
    noten: [{ beat: 4, laenge: 1, ton: 43, vel: 100 }] }] });
  assert.equal(s.code, 200, JSON.stringify(s.j));
  const gespielt = noten(e, anKern(e.log, '/k/arr/laden_ab')[0], e.nrLeer).length;   // what the swapped preview played on the track
  assert.deepEqual([noten(e, lasten(e).at(-1), e.nrLeer).length, gespielt > 0], [gespielt, true], 'the load holds the pattern once');
  for (let i = 0; i < 2; i++) {
    const u = await ruf(e.url, 'POST', '/proj/undo', { rev: (await aktuell(e.url)).rev });
    assert.equal(u.code, 200, JSON.stringify(u.j));
  }
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster, undefined, 'the pattern is undone');
  assert.equal(noten(e, lasten(e).at(-1), e.nrLeer).length, 0, 'and the kern plays nothing there');
  assert.equal(e.jam.warte.geschaltet.length, 0);
  assert.equal(e.jam.warte.leer(), true);
});

// ---- round 2 ---------------------------------------------------------------------------------------------------------------------------
// The session's apply path, held or refused from the test: `schalter.an` is set by the `vorAnwenden` seam when the swap comes, then the n-th apply is
// held by `schalter.halt` (a promise) or answered with a refusal (`schalter.ablehnen`)
function amAnwenden(e) {
  const s = e.o.proj.sitzung, echt = s.aendern.bind(s), schalter = { an: false, n: 0, halt: null, ablehnen: false };
  s.aendern = async (...a) => {
    if (!schalter.an) return echt(...a);
    schalter.n++;
    if (schalter.halt && schalter.n === 2) await schalter.halt;
    if (schalter.ablehnen) return { code: 409, j: { fehler: 'abgelehnt' } };
    return echt(...a);
  };
  return schalter;
}

test('two tracks swapped at the same bar: a bar check while the second is applied writes no second line for the first', async (t) => {
  let schalter = null, frei = () => {};
  const e = await modul(t, { vorAnwenden: async () => { schalter.an = true; } });
  schalter = amAnwenden(e);
  schalter.halt = new Promise((r) => { frei = r; });
  await spielt(e);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'one', CYPHER)).code, 200);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'two')).code, 200);
  assert.ok(await bis(() => schalter.n >= 2, 30000), 'the second group waits');
  // the bar check of this bar, as if the first /uhr of the bar came only now (the check runs once per bar; the real one ran before the apply)
  const a = e.jam.aufnahme, u = a.uhr;
  a.t.geprueft = 0;
  a.beiUhr(u.startKernBeat + (a.t.takt - 1) * u.taktBeats + 0.1, await aktuell(e.url));
  frei();
  assert.ok(await bis(() => standZeilen(e).length === 2 && e.jam.imTausch.size === 0, 30000), 'both lines are written, the protection is released');
  const z = standZeilen(e).map((x) => [x.spur, x.quelle]).sort();
  assert.deepEqual(z, [[e.leer, 'cypher'], [e.hand, 'andreas']].sort(), 'one line per track with its writer');
  assert.equal(e.jam.imTausch.size, 0, 'the protection is released at the end');
});

test('an apply that is refused reloads the kern with the project (nothing else reloads it)', async (t) => {
  let schalter = null;
  const e = await modul(t, { vorAnwenden: async () => { schalter.an = true; } });
  schalter = amAnwenden(e);
  schalter.ablehnen = true;
  await spielt(e);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'one')).code, 200);
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000), 'the page is told');
  assert.ok(await bis(() => lasten(e).at(-1)?.adresse === '/k/arr/laden', 30000), 'the plain load came');
  const last = lasten(e).at(-1);
  assert.equal(last.adresse, '/k/arr/laden', 'the last message to the kern is a plain load');
  assert.equal(noten(e, last, e.nrLeer).length, 0, 'the project has no pattern on the track');
  assert.deepEqual(standZeilen(e), []);
});

test('a preview that cannot be written puts the replaced entry back', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });
  await spielt(e);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'first')).code, 200);
  const vorher = e.jam.warte.fuer(e.hand);
  assert.ok(vorher);
  const s = e.o.proj.sitzung;
  s.schreibeNeueWiedergabe = () => ({ nr: null, fehler: 'latenz_zu_gross', text: 'x', detail: 'y' });
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.hand, code: 'note("g2*4")', ueberschreiben: true });
  assert.equal(r.code, 409, JSON.stringify(r.j));
  assert.equal(e.jam.warte.fuer(e.hand), vorher, 'the first write waits again');
});

// The event stream is a second connection: under load it lags behind the answers of the writes. Count what the page has heard only after both writes
// of the track were told, or the late tell of the second write is taken for the tell of the Stop (and `verworfen`, sent before it, is not there yet)
const zweiGehoert = async (e) => {
  assert.ok(await bis(() => jam(e, 'ausstehend').length >= 2, 30000), 'the page heard of both writes');
  return jam(e, 'ausstehend').length;
};
// A human writes T, Cypher replaces it with C on the same track: Stop Cypher (or a refusal) must not take T with it
const tonSatz = (liste) => [...new Set(liste.map((n) => n.ton))].sort();
test('Stop Cypher before the receipt: the pattern of Andreas that Cypher replaced waits again for the same bar', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });
  await spielt(e);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'human')).code, 200);
  assert.equal((await muster(e, e.hand, 'note("g2*4")', 'cyp', CYPHER)).code, 200);
  const ab = anKern(e.log, '/k/arr/laden_ab');
  const nAus = await zweiGehoert(e);
  await e.ki.kiStopp(true);
  assert.ok(await bis(() => jam(e, 'ausstehend').length > nAus, 30000), 'the page is told that it waits again');
  assert.deepEqual(jam(e, 'verworfen').at(-1).f.spur_ids, [e.hand]);
  const nach = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([nach.length, nach[2].felder.quelle, nach[2].felder.ab_beat], [3, 'andreas', ab[1].felder.ab_beat], 'the same bar');
  assert.deepEqual(tonSatz(noten(e, nach[2], e.nrHand)), tonSatz(noten(e, ab[0], e.nrHand)), 'the snapshot holds the pattern of Andreas');
  assert.equal(jam(e, 'ausstehend').at(-1).f.takt_ab, jam(e, 'ausstehend')[0].f.takt_ab);
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000));
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1 && e.jam.warte.leer(), 30000), 'applied');
  assert.equal(clipVon(await aktuell(e.url), e.hand).muster?.code, 'note("e2*4")');
  assert.deepEqual(standZeilen(e).map((z) => [z.spur, z.quelle]), [[e.hand, 'andreas']]);
});

test('receipt 6: the pattern of Andreas that Cypher replaced waits again, the pattern of Cypher is dropped', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });
  await spielt(e);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'human')).code, 200);
  assert.equal((await muster(e, e.hand, 'note("g2*4")', 'cyp', CYPHER)).code, 200);
  const ab = anKern(e.log, '/k/arr/laden_ab'), j = e.jam, nAus = await zweiGehoert(e);
  await j.nachQuittung({ status: 6, grund: 'ki_gestoppt' }, j.warte.alle(), j.sendung);
  assert.ok(await bis(() => jam(e, 'ausstehend').length > nAus, 30000), 'the page is told that it waits again');
  const nach = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([nach.length, nach[2].felder.quelle], [3, 'andreas']);
  assert.deepEqual(tonSatz(noten(e, nach[2], e.nrHand)), tonSatz(noten(e, ab[0], e.nrHand)));
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000));
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1 && e.jam.warte.leer(), 30000), 'applied');
  assert.equal(clipVon(await aktuell(e.url), e.hand).muster?.code, 'note("e2*4")');
});

test('a Cypher entry that replaced a Cypher entry is not brought back by Stop Cypher', async (t) => {
  const e = await modul(t, { vorlaufMs: 3000 });
  await spielt(e);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'one', CYPHER)).code, 200);
  assert.equal((await muster(e, e.hand, 'note("g2*4")', 'two', CYPHER)).code, 200);
  await e.ki.kiStopp(true);
  assert.ok(await bis(() => e.jam.warte.leer(), 30000));
  // Nothing further comes: first a positive event proves the system had its chance (the kern clock is a beat past the bar of the swap), then absence is asserted.
  const abBeat = Math.max(...anKern(e.log, '/k/arr/laden_ab').map((z) => z.felder.ab_beat));
  assert.ok(Number.isFinite(abBeat), 'a swap was announced to the kern');
  for (let i = 0; i < 3000 && (await ruf(e.url, 'GET', '/lage')).j.uhr.beat <= abBeat + 1; i++) await warte(20);
  assert.ok((await ruf(e.url, 'GET', '/lage')).j.uhr.beat > abBeat + 1, 'the kern passed the bar of the swap');
  assert.equal(jam(e, 'geschaltet').length, 0, 'no swap was reported');
  assert.equal(clipVon(await aktuell(e.url), e.hand).muster, undefined);
});
