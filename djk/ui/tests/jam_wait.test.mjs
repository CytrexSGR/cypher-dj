// Studio jam, task B5: pending changes survive other loads, undo, stop and deleted tracks (PD10, PD13, PD20), through the real page server with the
// stand-in core. The stand-in runs at 200 BPM: one bar is 1.2 s. Every test writes right after a bar line, so the swap is about a second away.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, bis, sse, warte, musterAnwaermen } from './support/proj_stack.mjs';

await musterAnwaermen(import.meta.url);   // the patterns of this file are evaluated before the first test (see there)

process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bkGeraet = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const kernStatus = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.kern?.status;
const aktuell = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
const clipVon = (p, id) => p.spuren.find((s) => s.id === id).clips[0];
const labels = async (url) => (await ruf(url, 'GET', '/proj/verlauf')).j.map((e) => e.label);
const jam = (e, art) => e.ev.ereignisse.filter((x) => x.a === 'jam' && x.f.art === art);
const fehlerLog = (e) => e.log.filter((z) => /^jam_(anwenden|laden_ab)/.test(z.typ ?? ''));

// The lead of 3 s (10 beats) puts the swap bar well behind the writes of a test, also on a loaded runner (the lead counts from the first write).
// A module at 200 BPM with an empty track (`leer`) and a track with one note (`hand`). `proj` goes to the session (the test seam of the jam).
async function modul(t, proj = {}) {
  const arbeitsordner = fs.mkdtempSync(path.join(fs.realpathSync('/dev/shm'), 'djk-jam-b5-'));
  t.after(() => fs.rmSync(arbeitsordner, { recursive: true, force: true }));
  const { url, log, o } = await stapel(t, { attrappe: { toml: 'start_bpm = 200\n' }, proj: { arbeitsordner, ...proj, jam: { vorlaufMs: 3000, ...(proj.jam ?? {}) } } });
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
  return { url, log, ev, o, arbeitsordner, leer: p.spuren[0].id, hand: p.spuren[1].id };
}

// Play, then wait for the first half beat after a bar line: the next bar is about a second away
async function spielt(url) {
  const tr = await ruf(url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(tr.code, 200, JSON.stringify(tr.j));
  for (let i = 0; i < 1200 && (await kernStatus(url)) !== 2; i++) await warte(25);
  assert.equal(await kernStatus(url), 2, 'the transport plays');
  for (let i = 0; i < 3000; i++) {
    const b = (await ruf(url, 'GET', '/lage')).j.uhr.beat;
    if (b % 4 > 0.1 && b % 4 < 0.9) return;
    await warte(15);
  }
  assert.fail('no bar line seen');
}
const muster = (e, spur, code, bezeichnung, kopf = {}) => ruf(e.url, 'POST', '/proj/jam/muster',
  { spur_id: spur, code, bezeichnung, ueberschreiben: true }, kopf);
// The step: one more note on the track with hand work
const schritt = async (e, label = 'step') => {
  const p = await aktuell(e.url);
  return ruf(e.url, 'POST', '/proj/aendern', { rev: p.rev, label, befehle: [{ befehl: 'noten_neu', clip_id: clipVon(p, e.hand).id,
    noten: [{ beat: 4, laenge: 1, ton: 43, vel: 100 }] }] });
};
// Wait until the kern clock is a beat behind the bar of the swap (for tests that assert that nothing was swapped): a condition, not a time
async function nachZiel(e, ziel) {
  for (let i = 0; i < 3000; i++) { if ((await ruf(e.url, 'GET', '/lage')).j.uhr.beat > ziel + 1) return; await warte(20); }
  assert.fail('the kern never passed the bar of the swap');
}
// the kern clock has passed the bar of the LAST announced swap by a beat (positive proof that a further swap would have come by now)
const nachLetztemZiel = (e) => nachZiel(e, Math.max(...anKern(e.log, '/k/arr/laden_ab').map((z) => z.felder.ab_beat)));
const nachLaden = (e) => e.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/arr/laden');

test('a step on another track re-sends the pending snapshot for the same bar', async (t) => {
  const e = await modul(t);
  await spielt(e.url);
  const m = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  const abBeat = anKern(e.log, '/k/arr/laden_ab')[0].felder.ab_beat;
  const ladenVor = nachLaden(e).length;
  const s = await schritt(e);
  assert.equal(s.code, 200, JSON.stringify(s.j));
  assert.equal(nachLaden(e).length, ladenVor + 1, 'the step is one plain load');
  const ab = anKern(e.log, '/k/arr/laden_ab');
  assert.equal(ab.length, 2, 'and the pending snapshot is sent again');
  assert.equal(ab[1].felder.ab_beat, abBeat, 'for the same bar');
  assert.ok(e.log.indexOf(nachLaden(e).at(-1)) < e.log.indexOf(ab[1]), 'after the plain load');
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000), 'the swap was reported');
  assert.ok(await bis(() => e.o.proj.sitzung.offen.projekt && clipVon(e.o.proj.sitzung.offen.projekt, e.leer).muster !== undefined, 30000), 'the project has the pattern');
  const p = await aktuell(e.url);
  assert.equal(clipVon(p, e.leer).muster.code, 'note("c2*4")');
  assert.equal(clipVon(p, e.hand).noten.length, 2, 'the step is in the project too');
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 2, 'nothing was sent again at the swap');
  assert.deepEqual(fehlerLog(e), []);
});

test('undo while pending: the undo takes the step back, the pattern still lands', async (t) => {
  const e = await modul(t);
  assert.equal((await schritt(e)).code, 200);
  await spielt(e.url);
  const m = await muster(e, e.leer, 'note("c2*4")', 'kick');
  assert.equal(m.code, 200, JSON.stringify(m.j));
  const abBeat = anKern(e.log, '/k/arr/laden_ab')[0].felder.ab_beat;
  const u = await ruf(e.url, 'POST', '/proj/undo', { rev: (await aktuell(e.url)).rev });
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.equal(clipVon(await aktuell(e.url), e.hand).noten.length, 1, 'the step is undone');
  const ab = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([ab.length, ab[1]?.felder.ab_beat], [2, abBeat], 'the pending snapshot follows the undo load');
  assert.equal((await lageVon(e)).spuren.find((x) => x.spur_id === e.leer).ausstehend.art, 'muster', 'still pending');
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000));
  assert.ok(await bis(() => clipVon(e.o.proj.sitzung.offen.projekt, e.leer).muster !== undefined, 30000), 'the project has the pattern');
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster.code, 'note("c2*4")');
  const l = await labels(e.url);
  assert.equal(l.filter((x) => x === 'kick').length, 1);
  assert.deepEqual(fehlerLog(e), []);
});
const lageVon = async (e) => (await ruf(e.url, 'GET', '/proj/jam')).j;

test('a deleted track: its change is dropped, the snapshot is sent again without it, the other lands', async (t) => {
  const e = await modul(t);
  await spielt(e.url);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'a')).code, 200);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'b')).code, 200);
  const abBeat = anKern(e.log, '/k/arr/laden_ab')[1].felder.ab_beat;
  const p = await aktuell(e.url);
  const d = await ruf(e.url, 'POST', '/proj/aendern', { rev: p.rev, label: 'Delete', befehle: [{ befehl: 'spur_loeschen', spur_id: e.hand }] });
  assert.equal(d.code, 200, JSON.stringify(d.j));
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000), 'the page is told');
  assert.deepEqual(jam(e, 'verworfen').map((x) => x.f.spur_ids), [[e.hand]]);
  const ab = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([ab.length, ab[2]?.felder.ab_beat], [3, abBeat], 'sent again for the same bar');
  const sp = (await lageVon(e)).spuren;
  assert.deepEqual(sp.map((x) => x.spur_id), [e.leer]);
  assert.equal(sp[0].ausstehend.art, 'muster');
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000));
  assert.ok(await bis(() => clipVon(e.o.proj.sitzung.offen.projekt, e.leer).muster !== undefined, 30000), 'the project has the pattern');
  assert.deepEqual(jam(e, 'geschaltet').flatMap((x) => x.f.spur_ids), [e.leer]);
  await nachLetztemZiel(e);
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster.code, 'note("c2*4")');
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 3);
  assert.deepEqual(fehlerLog(e), []);
});

test('a deleted track with nothing else pending: the kern snapshot is replaced, nothing is applied', async (t) => {
  const e = await modul(t);
  await spielt(e.url);
  assert.equal((await muster(e, e.hand, 'note("e2*4")', 'b')).code, 200);
  const abBeat = anKern(e.log, '/k/arr/laden_ab')[0].felder.ab_beat;
  const p = await aktuell(e.url);
  const d = await ruf(e.url, 'POST', '/proj/aendern', { rev: p.rev, label: 'Delete', befehle: [{ befehl: 'spur_loeschen', spur_id: e.hand }] });
  assert.equal(d.code, 200, JSON.stringify(d.j));
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000), 'the page is told');
  assert.deepEqual(jam(e, 'verworfen').map((x) => x.f.spur_ids), [[e.hand]]);
  const ab = anKern(e.log, '/k/arr/laden_ab');
  assert.deepEqual([ab.length, ab[1]?.felder.ab_beat], [2, abBeat], 'the stale snapshot is replaced by one of the new project');
  await nachZiel(e, abBeat);
  assert.equal(jam(e, 'geschaltet').length, 0);
  assert.equal((await lageVon(e)).spuren.length, 1);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 2);
  assert.deepEqual(fehlerLog(e), []);
});

test('a load between swap and apply keeps the new notes', async (t) => {
  let drin = false, frei = () => {};
  const halt = new Promise((r) => { frei = r; });
  const e = await modul(t, { jam: { vorAnwenden: async () => { drin = true; await halt; } } });
  await spielt(e.url);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'kick')).code, 200);
  assert.ok(await bis(() => drin, 30000), 'the swap came and the apply waits');
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster, undefined, 'the project does not have the pattern yet');
  const s = await schritt(e);
  assert.equal(s.code, 200, JSON.stringify(s.j));
  const nr = s.j.kern.wiedergabe.nr;
  const datei = JSON.parse(fs.readFileSync(path.join(e.arbeitsordner, `wiedergabe-${nr}.json`), 'utf8'));
  const nrLeer = (await aktuell(e.url)).spuren.find((x) => x.id === e.leer).nr;
  const spur = datei.spuren.find((x) => x.nr === nrLeer);
  assert.ok(spur && spur.noten.length > 0, `the load written for the foreign change holds the pattern (${JSON.stringify(spur)})`);
  frei();
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000));
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster.code, 'note("c2*4")');
  assert.deepEqual(fehlerLog(e), []);
});

test('stop applies the pending changes at once', async (t) => {
  const e = await modul(t);
  await spielt(e.url);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'kick')).code, 200);
  const vor = (await labels(e.url)).length;
  const r = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'stopp' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(await bis(() => clipVon(e.o.proj.sitzung.offen.projekt, e.leer).muster !== undefined, 30000), 'the project has the pattern');
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000), 'the event stream told the page');   // a second connection: it lags behind the answers
  const l = await labels(e.url);
  assert.deepEqual([l.length, l.at(-1)], [vor + 1, 'kick'], 'one history entry');
  assert.equal((await lageVon(e)).spuren.find((x) => x.spur_id === e.leer).ausstehend, undefined);
  assert.equal(jam(e, 'geschaltet').length, 1);
  await warte(1500);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 1, 'no further message');
  assert.deepEqual(fehlerLog(e), []);
});

test('two writers on one track: one swap, the project has the second text', async (t) => {
  const e = await modul(t);
  await spielt(e.url);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'one')).code, 200);
  assert.equal((await muster(e, e.leer, 'note("e2*4")', 'two', { 'x-djk-quelle': 'cypher' })).code, 200);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 2);
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000));
  assert.ok(await bis(() => clipVon(e.o.proj.sitzung.offen.projekt, e.leer).muster !== undefined, 30000), 'the project has the pattern');
  await nachLetztemZiel(e);                                              // proof the system had its chance to swap a second time
  assert.equal(jam(e, 'geschaltet').length, 1);
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster.code, 'note("e2*4")');
  const l = await labels(e.url);
  assert.deepEqual([l.filter((x) => x === 'one').length, l.filter((x) => x === 'two').length], [0, 1]);
  assert.deepEqual((await lageVon(e)).spuren.find((x) => x.spur_id === e.leer).autor, 'cypher');
});

test('STEP drops a pending pattern of the same track', async (t) => {
  const e = await modul(t);
  assert.equal((await muster(e, e.leer, 'note("c2*4")', 'old')).code, 200);   // stopped: applied at once
  await spielt(e.url);
  assert.equal((await muster(e, e.leer, 'note("e2*4")', 'new')).code, 200);
  const r = await ruf(e.url, 'POST', '/proj/jam/quelle', { spur_id: e.leer, quelle: 'hand' });
  assert.deepEqual([r.code, r.j], [200, { ok: true }]);
  assert.ok(await bis(() => jam(e, 'verworfen').length === 1, 30000), 'the page is told');
  assert.deepEqual(jam(e, 'verworfen').map((x) => x.f.spur_ids), [[e.leer]]);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 2, 'the kern snapshot is replaced by one without the pattern');
  await nachZiel(e, anKern(e.log, '/k/arr/laden_ab')[1].felder.ab_beat);
  const c = clipVon(await aktuell(e.url), e.leer);
  assert.deepEqual([c.muster.code, c.muster.hand], ['note("c2*4")', true]);
  assert.equal(jam(e, 'geschaltet').length, 0);
  assert.equal((await lageVon(e)).spuren.find((x) => x.spur_id === e.leer).ausstehend, undefined);
});

test('a preview playback leaves no host bookkeeping behind', async (t) => {
  const e = await modul(t);
  const s = e.o.proj.sitzung;
  s.hostFreiMs.set(1, 0);   // a slot that was freed once: every playback written for the core keeps a record under its number
  await spielt(e.url);
  const vorab = s.hostVorab.size, belegt = s.hostBelegt;
  for (const code of ['note("c2*4")', 'note("e2*4")', 'note("g2*4")']) assert.equal((await muster(e, e.leer, code, code)).code, 200);
  assert.equal(s.hostVorab.size, vorab, 'no record for a number the core never loads as a main playback');
  assert.ok(s.hostBelegt === belegt, 'the slot map of the last real load is unchanged');
});
