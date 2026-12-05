// Studio jam, task B4: a pattern, a rest and a STEP switch on one track of a module through the real page server with the stand-in core.
// A pattern waits for the bar while the transport plays (/k/arr/laden_ab, the stand-in swaps on its own clock) and applies at once otherwise.
// The stand-in runs at 200 BPM: one bar is 1.2 s.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, bis, sse, warte, musterAnwaermen } from './support/proj_stack.mjs';

await musterAnwaermen(import.meta.url);   // the patterns of this file are evaluated before the first test (see there)

process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bkGeraet = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const kernStatus = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.kern?.status;
const aktuell = async (url) => (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
const clipVon = (p, id) => p.spuren.find((s) => s.id === id).clips[0];
// Wait until the kern clock is a beat behind the bar of the swap (for assertions that nothing further was swapped): a condition, not a time
async function nachZiel(e, ziel) {
  for (let i = 0; i < 3000; i++) { if ((await ruf(e.url, 'GET', '/lage')).j.uhr.beat > ziel + 1) return; await warte(20); }
  assert.fail('the kern never passed the bar of the swap');
}
const nachLetztemZiel = (e) => nachZiel(e, Math.max(...anKern(e.log, '/k/arr/laden_ab').map((z) => z.felder.ab_beat)));
const labels = async (url) => (await ruf(url, 'GET', '/proj/verlauf')).j.map((e) => e.label);

// A module at 200 BPM with an empty track (`leer`) and a track with hand work (`hand`); `takte` is the length of the module loop.
// `bpm` defaults to 200; a test that needs two writes inside ONE bar passes a slow tempo so the bar outlasts a loaded runner.
async function modul(t, { takte = 4, env = {}, laenge = false, bpm = 200 } = {}) {
  const { url, log } = await stapel(t, { attrappe: { toml: `start_bpm = ${bpm}\n`, env } });
  const ev = sse(url);
  t.after(() => ev.zu());
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Jam', werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const befehle = [{ befehl: 'tempo_setzen', bpm }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 4 * takte },
    { befehl: 'werkbank_spur_neu', name: 'Kick', geraet: bkGeraet('drums-909'), loop_beats: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Bass', geraet: bkGeraet('bass-banddrive'), loop_beats: 16, noten: [{ beat: 0, laenge: 1, ton: 40, vel: 100 }] }];
  if (laenge) befehle.push({ befehl: 'werkbank_bereich', von_beat: 0, bis_beat: 4 * takte });
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = await aktuell(url);
  return { url, log, ev, leer: p.spuren[0].id, hand: p.spuren[1].id };
}

async function spielt(url) {
  const tr = await ruf(url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(tr.code, 200, JSON.stringify(tr.j));
  for (let i = 0; i < 1200 && (await kernStatus(url)) !== 2; i++) await warte(25);
  assert.equal(await kernStatus(url), 2, 'the transport plays');
}
const jam = (e, art) => e.ev.ereignisse.filter((x) => x.a === 'jam' && x.f.art === art);
const lage = async (url) => (await ruf(url, 'GET', '/proj/jam')).j;

test('stopped: a pattern applies at once', async (t) => {
  const e = await modul(t);
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")', bezeichnung: 'kick' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.sofort, r.j.takt_ab, r.j.loop_takte, r.j.naht], [true, null, 1, false]);
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster.code, 'note("c2*4")');
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  assert.equal((await labels(e.url)).filter((l) => l === 'kick').length, 1);
  const l = await lage(e.url);
  const s = l.spuren.find((x) => x.spur_id === e.leer);
  assert.deepEqual([l.modul.name, l.laeuft, l.take, l.takt, l.szenen], ['Jam', false, null, null, []]);
  assert.deepEqual([s.quelle, s.code, s.autor, s.bezeichnung, s.ruht, s.ausstehend], ['strudel', 'note("c2*4")', 'andreas', 'kick', false, undefined]);
});

test('C7 the jam write carries the Strudel warnings in hinweise (also the second time: a warning is not lost to the logger debounce); a clean pattern has none', async (t) => {
  const e = await modul(t);
  const code = 'n("0 2").add("<0 3>").scale("C3:major")';
  for (let i = 0; i < 2; i++) {
    const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code, ueberschreiben: true });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.ok(Array.isArray(r.j.hinweise) && r.j.hinweise.some((h) => /arithmetic on control pattern/.test(h)), `${i}: ${JSON.stringify(r.j.hinweise)}`);
  }
  const sauber = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")', ueberschreiben: true });
  // no Strudel warning; since wave 29 J2 the step map speaks too: the pattern's c2 kicks meet the module's hand-made bass (e2 on beat 0) on step 1
  assert.deepEqual(sauber.j.hinweise.filter((h) => !/^Low hits together on step 1: track 1 "Kick"/.test(h)), []);
  assert.equal(sauber.j.hinweise.length, 1);
});

test('playing: the pattern waits for its bar, one /k/arr/laden_ab, events ausstehend then geschaltet', async (t) => {
  const e = await modul(t);
  await spielt(e.url);
  const vorher = (await labels(e.url)).length;
  const beat0 = (await ruf(e.url, 'GET', '/lage')).j.uhr.beat;
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")', bezeichnung: 'kick' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.sofort, false);
  assert.ok(Number.isInteger(r.j.takt_ab) && r.j.takt_ab >= 2, `takt_ab ${r.j.takt_ab}`);
  const laden = anKern(e.log, '/k/arr/laden_ab');
  assert.equal(laden.length, 1);
  const abBeat = laden[0].felder.ab_beat;
  assert.ok(abBeat > beat0, `ab_beat ${abBeat} lies ahead of the beat ${beat0} at the call`);
  assert.equal((abBeat - beat0) < 8, true, 'the next bar, not a later one');
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster, undefined, 'the project is unchanged before the swap');
  assert.equal((await labels(e.url)).length, vorher);
  const mitten = await lage(e.url);
  const sp = mitten.spuren.find((x) => x.spur_id === e.leer);
  assert.deepEqual([sp.ausstehend.art, sp.ausstehend.takt_ab, sp.ausstehend.bezeichnung, sp.ausstehend.autor], ['muster', r.j.takt_ab, 'kick', 'andreas']);
  assert.equal(sp.quelle, 'leer');
  assert.equal(jam(e, 'ausstehend').length, 1);
  assert.deepEqual(jam(e, 'ausstehend')[0].f.spur_ids, [e.leer]);
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000), 'the swap was reported');
  assert.equal(jam(e, 'geschaltet')[0].f.takt_ab, r.j.takt_ab);
  const p = await aktuell(e.url);
  assert.equal(clipVon(p, e.leer).muster.code, 'note("c2*4")');
  assert.equal((await labels(e.url)).filter((l) => l === 'kick').length, 1);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 1, 'nothing was sent again');
  const danach = (await lage(e.url)).spuren.find((x) => x.spur_id === e.leer);
  assert.deepEqual([danach.quelle, danach.code, danach.autor, danach.ausstehend], ['strudel', 'note("c2*4")', 'andreas', undefined]);
  assert.ok(jam(e, 'ausstehend')[0] && jam(e, 'geschaltet')[0] && e.ev.ereignisse.indexOf(jam(e, 'ausstehend')[0]) < e.ev.ereignisse.indexOf(jam(e, 'geschaltet')[0]));
});

test('PLAY waiting for its bar counts as stopped: applied at once, no /k/arr/laden_ab', async (t) => {
  const e = await modul(t, { env: { ATTRAPPE_EINSATZ_VERZUG_MS: '4000' } });
  const start = ruf(e.url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  for (let i = 0; i < 1200 && (await kernStatus(e.url)) !== 1; i++) await warte(20);
  assert.equal(await kernStatus(e.url), 1, 'the transport waits for its entry');
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.sofort, r.j.takt_ab], [true, null]);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster.code, 'note("c2*4")');
  assert.ok((await labels(e.url)).includes('Pattern'), 'no label given: the default');
  await start;
  await ruf(e.url, 'POST', '/proj/transport', { aktion: 'stopp' });
});

test('an evaluation error changes nothing', async (t) => {
  const e = await modul(t);
  await spielt(e.url);
  const rev = (await aktuell(e.url)).rev;
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 's("bd' });
  assert.equal(r.code, 400, JSON.stringify(r.j));
  assert.equal(r.j.fehler, 'muster_fehler');
  assert.ok(typeof r.j.text === 'string' && r.j.text.length > 0);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  assert.equal((await aktuell(e.url)).rev, rev);
  assert.equal((await lage(e.url)).spuren.find((x) => x.spur_id === e.leer).ausstehend, undefined);
  assert.equal(jam(e, 'ausstehend').length, 0);
});

test('a longer pattern raises the module first, as its own history step', async (t) => {
  const e = await modul(t, { takte: 1 });
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("<c2 e2 g2 b2>")' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.loop_takte, r.j.periode_takte, r.j.sofort], [4, 4, true]);
  const p = await aktuell(e.url);
  assert.deepEqual([p.loop.an, p.loop.von_beat, p.loop.bis_beat], [true, 0, 16]);
  assert.ok(r.j.bereich_gesetzt === undefined);
  const l = await labels(e.url);
  assert.ok(l.indexOf('Length 4 bars') >= 0 && l.indexOf('Length 4 bars') < l.indexOf('Pattern'), JSON.stringify(l));
});

test('a longer pattern with a range set: nothing is raised, the answer says so', async (t) => {
  const f = await modul(t, { takte: 1, laenge: true });
  const g = await ruf(f.url, 'POST', '/proj/jam/muster', { spur_id: f.leer, code: 'note("<c2 e2 g2 b2>")' });
  assert.equal(g.code, 200, JSON.stringify(g.j));
  assert.equal(g.j.bereich_gesetzt, true);
  assert.equal((await aktuell(f.url)).loop.bis_beat, 4);
  assert.ok(!(await labels(f.url)).includes('Length 4 bars'));
});

test('refusals: no module, unknown track, hand work', async (t) => {
  const e = await modul(t);
  const ohne = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: 'nope', code: 'note("c2")' });
  assert.deepEqual([ohne.code, ohne.j.fehler], [400, 'spur_unbekannt']);
  const hand = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.hand, code: 'note("c2")' });
  assert.deepEqual([hand.code, hand.j.fehler], [409, 'handarbeit_vorhanden']);
  assert.equal(clipVon(await aktuell(e.url), e.hand).noten.length, 1);
  const frei = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.hand, code: 'note("c2")', ueberschreiben: true });
  assert.equal(frei.code, 200, JSON.stringify(frei.j));
  assert.ok(clipVon(await aktuell(e.url), e.hand).muster);
  const arg = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer });
  assert.deepEqual([arg.code, arg.j.fehler], [400, 'argument_ungueltig']);
});

test('refusals: no module open', async (t) => {
  const { url } = await stapel(t);
  await ruf(url, 'POST', '/proj/neu', { name: 'Plain' });
  const kein = await ruf(url, 'POST', '/proj/jam/muster', { spur_id: 'x', code: 'note("c2")' });
  assert.deepEqual([kein.code, kein.j.fehler], [409, 'kein_modul']);
  assert.deepEqual([(await ruf(url, 'GET', '/proj/jam')).j.modul], [null]);
});

test('two tracks in one bar: the newer snapshot carries both, the older one is replaced (receipt 7) and applies nothing', async (t) => {
  const e = await modul(t, { bpm: 60 });
  await spielt(e.url);
  const a = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")', bezeichnung: 'one' });
  const b = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.hand, code: 'note("e2*4")', bezeichnung: 'two', ueberschreiben: true }, { 'x-djk-quelle': 'cypher' });
  assert.deepEqual([a.code, b.code, a.j.sofort, b.j.sofort], [200, 200, false, false]);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 2);
  assert.ok(b.j.takt_ab >= a.j.takt_ab);
  const mitten = await lage(e.url);
  assert.deepEqual(mitten.spuren.map((s) => s.ausstehend?.takt_ab), [b.j.takt_ab, b.j.takt_ab], 'both land together');
  assert.deepEqual(mitten.spuren.map((s) => s.ausstehend?.autor), ['andreas', 'cypher']);
  assert.ok(await bis(() => jam(e, 'geschaltet').length >= 1, 30000));
  await nachLetztemZiel(e);   // positive proof that the system had its chance to apply the replaced snapshot too
  const p = await aktuell(e.url);
  assert.deepEqual([clipVon(p, e.leer).muster.code, clipVon(p, e.hand).muster.code], ['note("c2*4")', 'note("e2*4")']);
  const l = await labels(e.url);
  assert.deepEqual([l.filter((x) => x === 'one').length, l.filter((x) => x === 'two').length], [1, 1]);
  assert.deepEqual(jam(e, 'geschaltet').flatMap((x) => x.f.spur_ids).sort(), [e.leer, e.hand].sort());
  assert.deepEqual((await lage(e.url)).spuren.map((s) => [s.autor, s.ausstehend]), [['andreas', undefined], ['cypher', undefined]]);
});

test('a pattern written on a resting track says so: ruht true and the way to hear it', async (t) => {
  const e = await modul(t);
  const frei = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")' });
  assert.equal(frei.code, 200, JSON.stringify(frei.j));
  assert.equal(frei.j.ruht, undefined, 'a track that plays gets nothing extra');
  assert.equal(frei.j.hinweis, undefined);
  assert.equal((await ruf(e.url, 'POST', '/proj/jam/ruhe', { spur_id: e.leer, ruht: true })).code, 200);
  const r = await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("e2*4")' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.ruht, true);
  assert.equal(r.j.hinweis, 'track rests, jam {spur, stumm: false} to hear it');
});

test('rest: playing it waits for the bar, stopped it applies at once', async (t) => {
  const e = await modul(t);
  assert.equal((await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")' })).code, 200);
  const still = await ruf(e.url, 'POST', '/proj/jam/ruhe', { spur_id: e.leer, ruht: true });
  assert.deepEqual([still.code, still.j.sofort, still.j.takt_ab], [200, true, null]);
  assert.equal(clipVon(await aktuell(e.url), e.leer).ruht, true);
  assert.equal((await lage(e.url)).spuren.find((x) => x.spur_id === e.leer).ruht, true);

  await spielt(e.url);
  const r = await ruf(e.url, 'POST', '/proj/jam/ruhe', { spur_id: e.leer, ruht: false });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.sofort, false);
  assert.ok(r.j.takt_ab >= 2);
  const sp = (await lage(e.url)).spuren.find((x) => x.spur_id === e.leer);
  assert.deepEqual([sp.ausstehend.art, sp.ausstehend.ruht, sp.ruht], ['ruhe', false, true]);
  assert.ok(await bis(() => jam(e, 'geschaltet').length === 1, 30000));
  assert.equal(clipVon(await aktuell(e.url), e.leer).ruht, undefined);
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 1);
});

test('STEP: the track keeps its notes as hand work, at once', async (t) => {
  const e = await modul(t);
  assert.equal((await ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.leer, code: 'note("c2*4")' })).code, 200);
  await spielt(e.url);
  const r = await ruf(e.url, 'POST', '/proj/jam/quelle', { spur_id: e.leer, quelle: 'hand' });
  assert.deepEqual([r.code, r.j], [200, { ok: true }]);
  assert.equal(clipVon(await aktuell(e.url), e.leer).muster.hand, true);
  assert.equal((await lage(e.url)).spuren.find((x) => x.spur_id === e.leer).quelle, 'hand');
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  const falsch = await ruf(e.url, 'POST', '/proj/jam/quelle', { spur_id: e.leer, quelle: 'strudel' });
  assert.deepEqual([falsch.code, falsch.j.fehler], [400, 'argument_ungueltig']);
});
