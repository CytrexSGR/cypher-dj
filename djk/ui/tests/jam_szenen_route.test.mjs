// Studio jam, task B8: scenes through the real page server with the stand-in core. Saving reads the applied project, a launch changes the differing
// tracks at one bar line (one /k/arr/laden_ab, one history entry, the log line `szene` before the `stand` lines). The stand-in runs at 200 BPM:
// one bar is 1.2 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, sse, warte, musterAnwaermen } from './support/proj_stack.mjs';
// waits for the condition; the cap (wall clock) only bounds a real hang, never the expected path
const bis = async (f, ms = 30000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) return false; await warte(20); } return true; };

await musterAnwaermen(import.meta.url);   // the patterns of this file are evaluated before the first test (see there)

process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bkGeraet = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const kernStatus = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.kern?.status;
const aktuell = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
const clipVon = (p, id) => p.spuren.find((s) => s.id === id).clips[0];
const labels = async (url) => (await ruf(url, 'GET', '/proj/verlauf')).j.map((e) => e.label);
const jam = (e, art) => e.ev.ereignisse.filter((x) => x.a === 'jam' && x.f.art === art);
const lage = async (url) => (await ruf(url, 'GET', '/proj/jam')).j;
const szene = (e, aktion, name, extra = {}, kopf = {}) => ruf(e.url, 'POST', '/proj/jam/szene', { aktion, name, ...extra }, kopf);

// A module at 200 BPM with an empty track (`leer`) and a track with one note of hand work (`hand`)
async function modul(t, bpm = 200) {
  const arbeitsordner = fs.mkdtempSync(path.join(fs.realpathSync('/dev/shm'), 'djk-jam-b8-'));
  t.after(() => fs.rmSync(arbeitsordner, { recursive: true, force: true }));
  const { url, log, optionen } = await stapel(t, { attrappe: { toml: `start_bpm = ${bpm}\n` }, proj: { arbeitsordner } });
  const ev = sse(url);
  t.after(() => ev.zu());
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Jam', werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const befehle = [{ befehl: 'tempo_setzen', bpm }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Kick', geraet: bkGeraet('drums-909'), loop_beats: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Bass', geraet: bkGeraet('bass-banddrive'), loop_beats: 16, noten: [{ beat: 0, laenge: 1, ton: 40, vel: 100 }] }];
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = await aktuell(url);
  const datei = path.join(optionen.proj.wurzel, neu.j.slug ?? neu.j.projekt.slug ?? p.slug, 'jam.jsonl');
  return { url, log, ev, leer: p.spuren[0].id, hand: p.spuren[1].id, datei };
}
const zeilen = (e) => {
  try { return fs.readFileSync(e.datei, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l)); } catch { return []; }
};

// Play, then wait for the first half beat after a bar line: the next bar is about a second away
async function spielt(e) {
  const tr = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(tr.code, 200, JSON.stringify(tr.j));
  for (let i = 0; i < 200 && (await kernStatus(e.url)) !== 2; i++) await warte(25);
  assert.equal(await kernStatus(e.url), 2, 'the transport plays');
  assert.ok(await bis(() => zeilen(e).some((z) => z.art === 'take'), 3000), 'the take head is written');
  for (let i = 0; i < 400; i++) {
    const b = (await ruf(e.url, 'GET', '/lage')).j.uhr.beat;
    if (b % 4 > 0.1 && b % 4 < 0.9) return;
    await warte(15);
  }
  assert.fail('no bar line seen');
}
const muster = async (e, spur, code) => {
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: spur, code, ueberschreiben: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
};
const aendere = async (e, befehle, label = 'edit') => {
  const p = await aktuell(e.url);
  const r = await ruf(e.url, 'POST', '/proj/aendern', { rev: p.rev, label, befehle });
  assert.equal(r.code, 200, JSON.stringify(r.j));
};
const szenenListe = async (e) => (await aktuell(e.url)).werkbank.jam_szenen;

test('save reads applied state only: a pending pattern is not part of the scene', async (t) => {
  const e = await modul(t);
  await spielt(e);
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.hand, code: 'note("e2*4")', ueberschreiben: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.sofort, false);
  const s = await szene(e, 'sichern', 'A');
  assert.deepEqual([s.code, s.j], [200, { ok: true }]);
  const a = (await szenenListe(e)).find((x) => x.name === 'A');
  assert.deepEqual(a.spuren[e.hand], { quelle: 'hand', noten: [{ beat: 0, laenge: 1, ton: 40, vel: 100 }], loop_takte: 4 }, 'the old state of the track');
  assert.deepEqual(a.spuren[e.leer], { quelle: 'stumm' });
  assert.ok(await bis(() => jam(e, 'szenen').length === 1, 2000), 'a save tells the page');
});

test('launch changes exactly the differing tracks at one bar', async (t) => {
  const e = await modul(t, 100);   // a bar lasts 2.4 s: the bar line cannot pass between the launch answer and the pending check on a loaded runner
  assert.equal((await szene(e, 'sichern', 'A')).code, 200);
  await muster(e, e.leer, 'note("c2*4")');
  await muster(e, e.hand, 'note("e2*4")');
  await spielt(e);
  const vorher = anKern(e.log, '/k/arr/laden_ab').length;
  const r = await szene(e, 'starten', 'a');   // the name is found ignoring case
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.sofort, false);
  assert.ok(Number.isInteger(r.j.takt_ab) && r.j.takt_ab >= 2, `takt_ab ${r.j.takt_ab}`);
  assert.deepEqual([...r.j.spuren].sort(), [e.leer, e.hand].sort());
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length - vorher, 1, 'one snapshot for both tracks');
  const mitten = await lage(e.url);
  assert.deepEqual(mitten.spuren.map((s) => [s.ausstehend.art, s.ausstehend.takt_ab, s.ausstehend.ruht]), [['szene', r.j.takt_ab, undefined], ['szene', r.j.takt_ab, undefined]]);
  assert.deepEqual([mitten.szenen[0].name, mitten.szenen[0].klingt, mitten.szenen[0].ausstehend_takt], ['A', false, r.j.takt_ab]);
  assert.equal(clipVon(await aktuell(e.url), e.hand).muster.code, 'note("e2*4")', 'the project is unchanged before the swap');
  const rev = (await aktuell(e.url)).rev;
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 4000), 'the swap was reported');
  assert.deepEqual([...jam(e, 'geschaltet')[0].f.spur_ids].sort(), [e.leer, e.hand].sort());
  const p = await aktuell(e.url);
  assert.equal(p.rev, rev + 1, 'one history entry for the whole scene');
  assert.equal((await labels(e.url)).filter((l) => l === 'Scene A').length, 1);
  assert.equal(clipVon(p, e.leer).ruht, true);
  assert.deepEqual([clipVon(p, e.hand).noten.length, clipVon(p, e.hand).muster], [1, undefined]);
  const nach = await lage(e.url);
  assert.deepEqual([nach.szenen[0].klingt, nach.szenen[0].ausstehend_takt, nach.spuren[0].ausstehend], [true, undefined, undefined]);
  const z = zeilen(e), i = z.findIndex((x) => x.art === 'szene');
  assert.ok(i > 0, 'a szene line');
  assert.deepEqual([z[i].name, z[i].take], ['A', 1]);
  assert.deepEqual([z[i + 1].art, z[i + 2].art, z[i + 1].takt === z[i].takt, z[i + 2].takt === z[i].takt], ['stand', 'stand', true, true]);
  assert.deepEqual([z[i + 1].spur, z[i + 2].spur].sort(), [e.leer, e.hand].sort());
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length - vorher, 1, 'nothing was sent again');
});

test('a broken text launches nothing and names the track', async (t) => {
  const e = await modul(t);
  await aendere(e, [{ befehl: 'jam_szene_setzen', name: 'Bad', spuren: { [e.leer]: { quelle: 'strudel', code: 's("bd' } } }]);
  await spielt(e);
  const rev = (await aktuell(e.url)).rev;
  const r = await szene(e, 'starten', 'Bad');
  assert.deepEqual([r.code, r.j.fehler, r.j.spur_id], [400, 'muster_fehler', e.leer], JSON.stringify(r.j));
  assert.ok(typeof r.j.text === 'string' && r.j.text.length > 0 && typeof r.j.detail === 'string' && r.j.detail.length > 0);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  assert.equal((await aktuell(e.url)).rev, rev);
  assert.ok((await lage(e.url)).spuren.every((s) => s.ausstehend === undefined));
  assert.equal(jam(e, 'ausstehend').length, 0);
});

test('a missing track is skipped, a scene of missing tracks changes nothing', async (t) => {
  const e = await modul(t, 100);
  await muster(e, e.leer, 'note("c2*4")');
  assert.equal((await szene(e, 'sichern', 'A')).code, 200);
  await muster(e, e.leer, 'note("g2*4")');
  await muster(e, e.hand, 'note("e2*4")');
  await aendere(e, [{ befehl: 'spur_loeschen', spur_id: e.hand }]);
  await spielt(e);
  const r = await szene(e, 'starten', 'A');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.spuren, [e.leer], 'only the track that is still there');
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 4000));
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster.code, 'note("c2*4")');
  assert.equal((await lage(e.url)).szenen[0].klingt, true);
  await aendere(e, [{ befehl: 'spur_loeschen', spur_id: e.leer }]);
  const leer = await szene(e, 'starten', 'A');
  assert.deepEqual([leer.code, leer.j.spuren], [200, []]);
});

test('stopped: launch applies at once, one history entry', async (t) => {
  const e = await modul(t);
  assert.equal((await szene(e, 'sichern', 'A')).code, 200);
  await muster(e, e.hand, 'note("e2*4")');
  const r = await szene(e, 'starten', 'A', {}, { 'x-djk-quelle': 'cypher' });
  assert.deepEqual([r.code, r.j.sofort, r.j.takt_ab, r.j.spuren], [200, true, null, [e.hand]], JSON.stringify(r.j));
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  assert.equal((await labels(e.url)).filter((l) => l === 'Scene A').length, 1);
  assert.equal(clipVon(await aktuell(e.url), e.hand).muster, undefined);
  assert.equal((await lage(e.url)).szenen[0].klingt, true);
  const nochmal = await szene(e, 'starten', 'A');
  assert.deepEqual([nochmal.code, nochmal.j.spuren], [200, []], 'nothing differs: nothing changes');
});

test('save, overwrite, nur_neu, rename and delete go through the route and tell the page', async (t) => {
  const e = await modul(t);
  assert.deepEqual((await szene(e, 'sichern', 'A')).j, { ok: true });
  assert.ok(await bis(() => jam(e, 'szenen').length === 1, 2000), 'a save tells the page');
  const doppelt = await szene(e, 'sichern', 'a', { nur_neu: true });
  assert.deepEqual([doppelt.code, doppelt.j.fehler], [409, 'szene_vorhanden']);
  await warte(200);
  assert.equal(jam(e, 'szenen').length, 1, 'a refusal tells nothing');
  await muster(e, e.hand, 'note("e2*4")');
  assert.equal((await szene(e, 'sichern', 'a')).code, 200, 'without nur_neu the scene is overwritten');
  const liste = await szenenListe(e);
  assert.deepEqual([liste.length, liste[0].name, liste[0].spuren[e.hand].quelle], [1, 'a', 'strudel']);
  assert.deepEqual((await szene(e, 'umbenennen', 'a', { neu: 'B' })).j, { ok: true });
  assert.deepEqual((await szenenListe(e)).map((x) => x.name), ['B']);
  assert.equal((await lage(e.url)).szenen[0].name, 'B');
  await szene(e, 'sichern', 'C');
  const belegt = await szene(e, 'umbenennen', 'C', { neu: 'b' });
  assert.deepEqual([belegt.code, belegt.j.fehler], [400, 'argument_ungueltig']);
  const weg = await szene(e, 'loeschen', 'B');
  assert.deepEqual([weg.code, weg.j], [200, { ok: true }]);
  assert.deepEqual((await szenenListe(e)).map((x) => x.name), ['C']);
  for (const [aktion, extra] of [['starten', {}], ['loeschen', {}], ['umbenennen', { neu: 'Q' }]]) {
    const r = await szene(e, aktion, 'Nope', extra);
    assert.deepEqual([r.code, r.j.fehler, typeof r.j.text], [400, 'szene_unbekannt', 'string'], aktion);
  }
  await warte(300);
  const vorher = jam(e, 'szenen').length;
  const u = await ruf(e.url, 'POST', '/proj/undo', { rev: (await aktuell(e.url)).rev });
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.ok(await bis(() => jam(e, 'szenen').length === vorher + 1, 2000), 'an undo that changes the scenes tells the page');
  assert.deepEqual((await szenenListe(e)).map((x) => x.name), ['B', 'C']);
  const rev = (await aktuell(e.url)).rev;
  const w = await ruf(e.url, 'POST', '/proj/aendern', { rev, label: 'noop', befehle: [{ befehl: 'tempo_setzen', bpm: 200 }] });
  assert.equal(w.code, 200);
  await warte(200);
  assert.equal(jam(e, 'szenen').length, vorher + 1, 'a change that leaves the scenes alone tells nothing');
});

test('the 17th scene is refused, bad arguments too', async (t) => {
  const e = await modul(t);
  for (let i = 1; i <= 16; i++) assert.equal((await szene(e, 'sichern', `S${i}`)).code, 200);
  const r = await szene(e, 'sichern', 'S17');
  assert.deepEqual([r.code, r.j.fehler, typeof r.j.text], [409, 'szenen_voll', 'string']);
  assert.equal((await szene(e, 'sichern', 's3')).code, 200, 'overwriting needs no free place');
  for (const d of [{ aktion: 'nope', name: 'x' }, { aktion: 'sichern' }, { aktion: 'umbenennen', name: 'S1' }, { aktion: 'sichern', name: 'x'.repeat(33) },
    { aktion: 'sichern', name: 'x', nur_neu: 'ja' }, { aktion: 'starten', name: 'S1', fremd: 1 }]) {
    const f = await ruf(e.url, 'POST', '/proj/jam/szene', d);
    assert.deepEqual([f.code, f.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(d));
  }
});

test('no module open: kein_modul', async (t) => {
  const { url } = await stapel(t);
  await ruf(url, 'POST', '/proj/neu', { name: 'Plain' });
  const r = await ruf(url, 'POST', '/proj/jam/szene', { aktion: 'sichern', name: 'A' });
  assert.deepEqual([r.code, r.j.fehler], [409, 'kein_modul']);
});
