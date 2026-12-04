// Studio jam, task B6: every take is logged in jam.jsonl (plan I-L), through the real page server with the stand-in core. The stand-in runs at
// 200 BPM: one bar is 1.2 s. Every test writes right after a bar line, so the swap is about a second away.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, bis, sse, warte, CYPHER, musterAnwaermen } from './support/proj_stack.mjs';

await musterAnwaermen(import.meta.url);   // the patterns of this file are evaluated before the first test (see there)

process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bkGeraet = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const kernStatus = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.kern?.status;
const aktuell = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
const clipVon = (p, id) => p.spuren.find((s) => s.id === id).clips[0];
const jam = (e, art) => e.ev.ereignisse.filter((x) => x.a === 'jam' && x.f.art === art);
const zehnNoten = (n) => Array.from({ length: n }, (_, i) => ({ beat: i * 0.4, laenge: 0.2, ton: 36, vel: 100 }));

// A module at 200 BPM with an empty track (`leer`) and a track with `anzahl` notes (`hand`)
// `bpm` defaults to 200; tests that write twice inside ONE bar pass a slow tempo so the bar outlasts a loaded runner.
async function modul(t, { anzahl = 1, bpm = 200 } = {}) {
  const arbeitsordner = fs.mkdtempSync(path.join(fs.realpathSync('/dev/shm'), 'djk-jam-b6-'));
  t.after(() => fs.rmSync(arbeitsordner, { recursive: true, force: true }));
  const { url, log, o, optionen } = await stapel(t, { attrappe: { toml: `start_bpm = ${bpm}\n` }, proj: { arbeitsordner } });
  const ev = sse(url);
  t.after(() => ev.zu());
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Jam', werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const befehle = [{ befehl: 'tempo_setzen', bpm }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Kick', geraet: bkGeraet('drums-909'), loop_beats: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Bass', geraet: bkGeraet('bass-banddrive'), loop_beats: 16, noten: zehnNoten(anzahl) }];
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = await aktuell(url);
  const datei = path.join(optionen.proj.wurzel, neu.j.slug ?? neu.j.projekt.slug ?? p.slug, 'jam.jsonl');
  return { url, log, ev, o, arbeitsordner, slug: neu.j.slug ?? neu.j.projekt.slug ?? p.slug, leer: p.spuren[0].id, hand: p.spuren[1].id, datei };
}
const zeilen = (e) => {
  try { return fs.readFileSync(e.datei, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l)); } catch { return []; }
};
const art = (e, a) => zeilen(e).filter((z) => z.art === a);

// Play, then wait for the first half beat after a bar line: the next bar is about a second away
async function spielt(e) {
  const tr = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(tr.code, 200, JSON.stringify(tr.j));
  for (let i = 0; i < 1200 && (await kernStatus(e.url)) !== 2; i++) await warte(25);
  assert.equal(await kernStatus(e.url), 2, 'the transport plays');
  assert.ok(await bis(() => art(e, 'take').length > 0, 30000), 'the take head is written');
  for (let i = 0; i < 2000; i++) {
    const b = (await ruf(e.url, 'GET', '/lage')).j.uhr.beat;
    if (b % 4 > 0.1 && b % 4 < 0.9) return;
    await warte(15);
  }
  assert.fail('no bar line seen');
}
const stopp = async (e) => {
  const r = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'stopp' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(await bis(() => art(e, 'ende').length > 0, 30000), 'the take end is written');
};
const muster = (e, spur, code, bezeichnung, kopf = {}) => ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: spur, code, bezeichnung, ueberschreiben: true }, kopf);
const ruhe = (e, spur, ruht) => ruf(e.url, 'POST', '/proj/jam/ruhe', { spur_id: spur, ruht });
const aendere = async (e, befehle, label = 'edit') => {
  const p = await aktuell(e.url);
  const r = await ruf(e.url, 'POST', '/proj/aendern', { rev: p.rev, label, befehle });
  assert.equal(r.code, 200, JSON.stringify(r.j));
};
const geschaltet = (e) => jam(e, 'geschaltet').flatMap((x) => x.f.spur_ids);

test('a take has head, changes and end', async (t) => {
  const e = await modul(t, { bpm: 60 });
  await spielt(e);
  const lage = (await ruf(e.url, 'GET', '/proj/jam')).j;
  assert.equal(lage.take, 1);
  assert.ok(lage.takt >= 1, 'the take counts its bar');
  const m = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  const r = await ruhe(e, e.hand, true);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.takt_ab, m.j.takt_ab, 'both land on the same bar');
  assert.ok(await bis(() => geschaltet(e).includes(e.leer) && geschaltet(e).includes(e.hand), 30000), 'both swaps were reported');
  await warte(200);
  await stopp(e);
  const z = zeilen(e);
  assert.equal(z[0].art, 'take');
  assert.deepEqual(Object.keys(z[0]), ['art', 'take', 'zeit', 'tempo', 'takt_laenge', 'spuren']);
  assert.equal(z[0].take, 1);
  assert.equal(z[0].tempo, 60);
  assert.equal(z[0].takt_laenge, 4);
  assert.ok(!Number.isNaN(Date.parse(z[0].zeit)));
  assert.deepEqual(z[0].spuren.map((s) => [s.id, s.name, s.instrument, s.stand.quelle]), [[e.leer, 'Kick', 'bk:drums-909', 'stumm'], [e.hand, 'Bass', 'bk:bass-banddrive', 'hand']]);
  const st = art(e, 'stand');
  assert.equal(st.length, 2, JSON.stringify(st));
  const a1 = st.find((x) => x.spur === e.leer), a2 = st.find((x) => x.spur === e.hand);
  assert.equal(a1.take, 1);
  assert.equal(a1.takt, m.j.takt_ab);
  assert.equal(a1.quelle, 'andreas');
  assert.equal(a1.bezeichnung, 'kick');
  assert.equal(a1.stand.quelle, 'strudel');
  assert.equal(a1.stand.code, 'note("c2*4")');
  assert.deepEqual(a2.stand, { quelle: 'stumm' });
  assert.equal(a2.takt, m.j.takt_ab);
  const ende = art(e, 'ende');
  assert.equal(ende.length, 1);
  assert.equal(ende[0].take, 1);
  assert.ok(ende[0].takte >= m.j.takt_ab, `takte ${ende[0].takte} >= ${m.j.takt_ab}`);
  assert.equal(z.at(-1).art, 'ende');
  const nach = (await ruf(e.url, 'GET', '/proj/jam')).j;
  assert.equal(nach.take, null);
  assert.equal(nach.takt, null);
  const takte = jam(e, 'takt');
  assert.ok(takte.length >= 1 && takte.every((x) => x.f.take === 1));
  assert.deepEqual(takte.map((x) => x.f.takt), [...takte.map((x) => x.f.takt)].sort((x, y) => x - y), 'one event per bar, rising');
  assert.equal(new Set(takte.map((x) => x.f.takt)).size, takte.length);
});

test('a step edit is logged at the next bar', async (t) => {
  const e = await modul(t, { anzahl: 40 });
  await spielt(e);
  await aendere(e, [{ befehl: 'noten_neu', clip_id: clipVon(await aktuell(e.url), e.hand).id, noten: [{ beat: 9, laenge: 1, ton: 43, vel: 100 }] }], 'step');
  assert.ok(await bis(() => art(e, 'stand').length === 1, 30000), 'a line at the next bar');
  const s = art(e, 'stand')[0];
  assert.equal(s.spur, e.hand);
  assert.equal(s.stand.quelle, 'hand');
  assert.equal(s.stand.noten.length, 41);
  assert.ok(s.stand.noten.every((n) => n.id === undefined), 'notes without ids');
  assert.ok(s.takt >= 2);
  await warte(1500);
  assert.equal(art(e, 'stand').length, 1, 'nothing more while nothing changes');
});

test('a mixer mute is logged', async (t) => {
  const e = await modul(t, { anzahl: 8 });
  await spielt(e);
  await aendere(e, [{ befehl: 'spur_aendern', spur_id: e.hand, mute: true }], 'mute');
  assert.ok(await bis(() => art(e, 'stand').length === 1, 30000), 'muted at the next bar');
  assert.deepEqual(art(e, 'stand')[0].stand, { quelle: 'stumm' });
  await aendere(e, [{ befehl: 'spur_aendern', spur_id: e.hand, mute: false }], 'unmute');
  assert.ok(await bis(() => art(e, 'stand').length === 2, 30000), 'and back');
  const s = art(e, 'stand')[1];
  assert.equal(s.stand.quelle, 'hand');
  assert.equal(s.stand.noten.length, 8);
  assert.ok(s.takt > art(e, 'stand')[0].takt);
});

test('tempo during a take', async (t) => {
  const e = await modul(t);
  await spielt(e);
  await aendere(e, [{ befehl: 'tempo_setzen', bpm: 180 }], 'tempo');
  assert.ok(await bis(() => art(e, 'tempo').length > 0, 30000), 'a tempo line');
  const z = art(e, 'tempo');
  assert.equal(z.length, 1);
  assert.equal(z[0].bpm, 180);
  assert.equal(z[0].take, 1);
  assert.ok(z[0].takt >= 1);
  assert.deepEqual(Object.keys(z[0]), ['art', 'take', 'takt', 'bpm']);
});

test('takes count up and labels come back', async (t) => {
  const e = await modul(t);
  await spielt(e);
  const m = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.ok(await bis(() => geschaltet(e).includes(e.leer), 30000));
  await warte(200);
  await stopp(e);
  await spielt(e);
  await stopp(e);
  assert.deepEqual(art(e, 'take').map((x) => x.take), [1, 2]);
  assert.deepEqual(art(e, 'ende').map((x) => x.take), [1, 2]);
  // the second take starts with what the first one left: the pattern on the first track
  assert.equal(art(e, 'take')[1].spuren[0].stand.quelle, 'strudel');
  const zu = await ruf(e.url, 'POST', '/proj/schliessen', {});
  assert.equal(zu.code, 200, JSON.stringify(zu.j));
  assert.equal((await ruf(e.url, 'GET', '/proj/jam')).j.modul, null);
  const auf = await ruf(e.url, 'POST', '/proj/oeffnen', { slug: e.slug });
  assert.equal(auf.code, 200, JSON.stringify(auf.j));
  const spur = (await ruf(e.url, 'GET', '/proj/jam')).j.spuren.find((s) => s.spur_id === e.leer);
  assert.equal(spur.bezeichnung, 'kick');
  assert.equal(spur.autor, 'andreas');
  await spielt(e);
  await stopp(e);
  assert.deepEqual(art(e, 'take').map((x) => x.take), [1, 2, 3], 'the numbering goes on in a new session');
});

test('a stopped write writes no line', async (t) => {
  const e = await modul(t);
  const m = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.equal(m.j.sofort, true);
  assert.deepEqual(zeilen(e), [], 'no file content without a take');
  // a change that waits when the transport stops is applied at once and logged nowhere
  await spielt(e);
  const w = await muster(e, e.hand, 'note("e2*2")', 'bass');
  assert.equal(w.code, 200, JSON.stringify(w.j));
  assert.equal(w.j.sofort, false);
  await stopp(e);
  assert.ok(await bis(() => geschaltet(e).includes(e.hand), 30000), 'applied by the stop');
  assert.deepEqual(zeilen(e).map((x) => x.art), ['take', 'ende']);
});

test('closing the module ends the take; the core drops what waits', async (t) => {
  const e = await modul(t);
  await spielt(e);
  const m = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  assert.equal(m.j.sofort, false);
  const zu = await ruf(e.url, 'POST', '/proj/schliessen', {});
  assert.equal(zu.code, 200, JSON.stringify(zu.j));
  const log = e.log;
  const ab = log.indexOf(anKern(log, '/k/arr/laden_ab')[0]), stoppt = log.findIndex((z, i) => i > ab && z.typ === 'an_kern' && z.adresse === '/k/arr/stopp');
  assert.ok(ab >= 0 && stoppt > ab, 'the close stops the transport after the pending load: the core drops it (receipt 7)');
  assert.deepEqual(zeilen(e).map((x) => x.art), ['take', 'ende']);
  await warte(300);
  assert.deepEqual(zeilen(e).map((x) => x.art), ['take', 'ende'], 'the stop that follows does not end the take twice');
  assert.equal(jam(e, 'geschaltet').length, 0, 'nothing was applied to a closed project');
});

test('a second writer on a track is named in the stand line of the swap', async (t) => {
  const e = await modul(t, { bpm: 60 });
  await spielt(e);
  const a = await muster(e, e.leer, 'note("c2*4")', 'cypher kick', CYPHER);
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const b = await muster(e, e.leer, 'note("c2*2")', 'my kick');
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.ok(await bis(() => geschaltet(e).includes(e.leer), 30000));
  await warte(200);
  await stopp(e);
  const st = art(e, 'stand');
  assert.equal(st.length, 1, JSON.stringify(st));
  assert.equal(st[0].quelle, 'andreas');
  assert.equal(st[0].bezeichnung, 'my kick');
  assert.deepEqual(st[0].ersetzt, { quelle: 'cypher', bezeichnung: 'cypher kick' });
  assert.deepEqual(Object.keys(st[0]), ['art', 'take', 'takt', 'spur', 'stand', 'quelle', 'bezeichnung', 'ersetzt']);
});

test('opening another project ends the take', async (t) => {
  const e = await modul(t);
  await spielt(e);
  const m = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(m.j.sofort, false);
  const neu = await ruf(e.url, 'POST', '/proj/neu', { name: 'Other' });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  assert.deepEqual(zeilen(e).map((x) => x.art), ['take', 'ende']);
  await warte(1500);
  assert.deepEqual(zeilen(e).map((x) => x.art), ['take', 'ende'], 'the pending pattern was never applied to the other project');
  assert.equal(jam(e, 'geschaltet').length, 0);
  assert.equal((await aktuell(e.url)).spuren.length, 0);
});
