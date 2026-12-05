// Wave 29 J2 and J3: a jam pattern write names the findings of the step map its track takes part in (hinweise, the wording of the stream write), and the dry run
// (pruefen: true) says the same plus the candidate's row and writes nothing. Through the real page server with the stand-in core.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf, anKern, musterAnwaermen, CYPHER } from './support/proj_stack.mjs';
import { innen } from './support/inside.mjs';

process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '60000';
await musterAnwaermen(import.meta.url);
process.env.CYPHERDJ_BK_ORDNER = path.resolve(import.meta.dirname, '../../instruments/modular_dsp/demos');

const bk = (graph) => ({ art: 'intern', name: 'bk', graph, parameter: {} });
const JETZT = 'note("c1*4")';        // four low notes per bar on steps 1, 5, 9, 13
const BASS = 'note("c1 ~ ~ ~")';     // one low note on step 1: the kick's step
const BASS_FREI = 'note("~ ~ ~ ~ c3 ~ ~ ~")';   // c3 is not low: no clash
const VOLL = 'note("c4*16")';        // all 16 steps

async function modul(t) {
  const { url, log, o } = await stapel(t, { attrappe: { toml: 'start_bpm = 200\n', env: {} } });
  const neu = await ruf(url, 'POST', '/proj/neu', { name: 'Jam', werkbank: true });
  assert.equal(neu.code, 200, JSON.stringify(neu.j));
  const a = await ruf(url, 'POST', '/proj/aendern', { rev: neu.j.projekt.rev, label: 'Setup', befehle: [
    { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Kick', geraet: bk('drums-909'), loop_beats: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Sub Bass', geraet: bk('bass-banddrive'), loop_beats: 16 },
    { befehl: 'werkbank_spur_neu', name: 'Pad', geraet: bk('fm-epiano'), loop_beats: 16 }] });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const p = (await ruf(url, 'GET', '/proj/aktuell')).j.projekt;
  return { url, log, o, ids: p.spuren.map((s) => s.id) };
}
const muster = (e, i, code, extra = {}, kopf = {}) => ruf(e.url, 'POST', '/proj/jam/muster', { spur_id: e.ids[i], code, ...extra }, kopf);
const zustand = async (e) => (await ruf(e.url, 'GET', '/proj/aktuell')).j.projekt;
// the findings of the step map; the warning 'the pattern has no events' is the evaluation's own and stays
const keinBefund = (hinweise) => hinweise.every((h) => !/Low hits together|strikes all|hits per bar/.test(h));
const labels = async (e) => (await ruf(e.url, 'GET', '/proj/verlauf')).j.map((x) => x.label);

test('J2 the write that makes a clash names it: the written track, as the module names it, in the wording of the stream write; the write itself is not refused', async (t) => {
  const e = await modul(t);
  const k = await muster(e, 0, JETZT);
  assert.equal(k.code, 200, JSON.stringify(k.j));
  assert.deepEqual(k.j.hinweise, [], 'one track clashes with nothing');
  const b = await muster(e, 1, BASS);
  assert.equal(b.code, 200, JSON.stringify(b.j));
  assert.equal(b.j.hinweise.length, 1, JSON.stringify(b.j.hinweise));
  assert.match(b.j.hinweise[0], /^Low hits together on step 1: track 1 "Kick" and track 2 "Sub Bass" c1 33 Hz\. Move the note off that step or raise it to c3 or above;/);
  assert.doesNotMatch(b.j.hinweise[0], /stream/i);
  assert.equal(b.j.sofort, true, 'the write is applied');
  assert.equal((await zustand(e)).spuren[1].clips[0].muster.code, BASS);
});

test('J2 the first track is told too when it is the one written second; a track the findings do not involve hears nothing, however loud the others are', async (t) => {
  const e = await modul(t);
  await muster(e, 1, BASS);
  const k = await muster(e, 0, JETZT);
  assert.match(k.j.hinweise[0], /^Low hits together on step 1: track 1 "Kick".* and track 2 "Sub Bass"/);
  const pad = await muster(e, 2, 'note("c4 e4 g4 b4")');
  assert.deepEqual(pad.j.hinweise, [], 'the clash of two other tracks is not this write\'s finding');
});

test('J2 a track with no hole is named; at most three of the findings, the Strudel warnings stay in front', async (t) => {
  const e = await modul(t);
  const r = await muster(e, 2, VOLL);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.hinweise, ['Track 3 "Pad" strikes all 16 steps of the bar, no hole. Leave one hole per beat ([x x x ~]*4) and keep its other hits.']);
  await muster(e, 0, JETZT);
  const b = await muster(e, 1, 'note("c1 c1 c1 c1")');
  assert.ok(b.j.hinweise.length >= 1 && b.j.hinweise.length <= 3, JSON.stringify(b.j.hinweise));
  const schlecht = await muster(e, 2, 'n("0 2").add("<0 3>")', { ueberschreiben: true });
  assert.match(schlecht.j.hinweise[0], /arithmetic on control pattern/, 'the warning of the evaluation comes first');
});

test('J2 silence and a resting track get no hint, a refusal stays a refusal', async (t) => {
  const e = await modul(t);
  await muster(e, 0, JETZT);
  const still = await muster(e, 1, 'silence');
  assert.equal(still.code, 200, JSON.stringify(still.j));
  assert.ok(keinBefund(still.j.hinweise), JSON.stringify(still.j.hinweise));
  const leer = await muster(e, 1, 'note("~")');
  assert.ok(keinBefund(leer.j.hinweise), JSON.stringify(leer.j.hinweise));
  await ruf(e.url, 'POST', '/proj/jam/ruhe', { spur_id: e.ids[1], ruht: true });
  const ruht = await muster(e, 1, BASS);
  assert.equal(ruht.code, 200, JSON.stringify(ruht.j));
  assert.equal(ruht.j.ruht, true);
  assert.ok(keinBefund(ruht.j.hinweise), 'a resting track clashes with nothing');
  const kaputt = await muster(e, 2, 'note("c1*4"');
  assert.equal(kaputt.code, 400, JSON.stringify(kaputt.j));
  assert.equal(kaputt.j.fehler, 'muster_fehler');
  assert.equal(kaputt.j.hinweise, undefined);
});

test('J3 the dry run answers the hints and the candidate row and writes nothing: revision, track and history are the same after', async (t) => {
  const e = await modul(t);
  await muster(e, 0, JETZT);
  const vorher = await zustand(e), vorherLabels = await labels(e);
  const r = await muster(e, 1, BASS, { pruefen: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.pruefen, r.j.geschrieben], [true, true, false]);
  assert.match(r.j.hinweise[0], /^Low hits together on step 1: track 1 "Kick" and track 2 "Sub Bass" c1 33 Hz\./);
  assert.deepEqual([r.j.karte.strom, r.j.karte.spur, r.j.karte.stimmen[0].schritte, r.j.karte.stimmen[0].raster], [2, 'Sub Bass', [1], 'x...............']);
  assert.deepEqual(r.j.tief_auf_tief.map((x) => x.schritt), [1]);
  assert.deepEqual([r.j.loop_takte, r.j.naht, r.j.ohne_ziel], [1, false, []]);
  const nachher = await zustand(e);
  assert.equal(nachher.rev, vorher.rev, 'the module revision');
  assert.deepEqual(nachher.spuren[1], vorher.spuren[1], 'the track');
  assert.equal(nachher.spuren[1].clips[0].noten.length, 0);
  assert.deepEqual(await labels(e), vorherLabels, 'no history entry');
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0);
  // the same pattern for real: it lands and says the same
  const echt = await muster(e, 1, BASS);
  assert.deepEqual(echt.j.hinweise, r.j.hinweise);
});

test('J3 a clean candidate has no hint; a refusal of the dry run is the refusal of the write; the dry run on a silent pattern says nothing', async (t) => {
  const e = await modul(t);
  await muster(e, 0, JETZT);
  const frei = await muster(e, 1, BASS_FREI, { pruefen: true });
  assert.equal(frei.code, 200, JSON.stringify(frei.j));
  assert.deepEqual(frei.j.hinweise, []);
  assert.deepEqual(frei.j.karte.stimmen[0].schritte, [9]);
  assert.equal(frei.j.tief_auf_tief, undefined);
  const kaputt = await muster(e, 1, 'note("c1*4"', { pruefen: true });
  assert.equal(kaputt.code, 400, JSON.stringify(kaputt.j));
  assert.equal(kaputt.j.fehler, 'muster_fehler');
  const still = await muster(e, 1, 'silence', { pruefen: true });
  assert.equal(still.code, 200, JSON.stringify(still.j));
  assert.deepEqual([keinBefund(still.j.hinweise), still.j.karte.stimmen, still.j.karte.spur], [true, [], 'Sub Bass']);
  const falsch = await muster(e, 1, BASS, { pruefen: 'ja' });
  assert.equal(falsch.code, 400);
  assert.equal(falsch.j.fehler, 'argument_ungueltig');
  assert.equal((await zustand(e)).spuren[1].clips[0].noten.length, 0);
});

test('J3 the dry run counts what waits for its bar while the transport plays, and sets no bar', async (t) => {
  const e = await modul(t);
  const tr = await ruf(e.url, 'POST', '/proj/transport', { aktion: 'start', beat: 0 });
  assert.equal(tr.code, 200, JSON.stringify(tr.j));
  const k = await muster(e, 0, JETZT);
  assert.equal(k.code, 200, JSON.stringify(k.j));
  assert.equal(k.j.sofort, false, 'the kick waits for its bar');
  const gesendet = anKern(e.log, '/k/arr/laden_ab').length;
  const r = await muster(e, 1, BASS, { pruefen: true });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.hinweise[0], /^Low hits together on step 1: track 1 "Kick"/, 'the kick that only waits is part of the map the bass meets');
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, gesendet, 'nothing was sent to the kern');
  assert.equal(r.j.takt_ab, undefined);
});

// ---- wave 30 R5: the dry run asks nothing of Stop Cypher, on purpose ---------------------------------------------------------------------------------
// The test calls the jam route handler (what `/proj/jam/muster` runs) with the source cypher: on HTTP the central brake of the hand (http/hand_schutz.ts
// bremsRegel) stands in front of every agent POST that the tool table does not class as a read, and refuses the dry run of the tool `jam` too.
test('R5 with Stop Cypher on the dry run (pruefen: true) answers 200 and writes nothing, while the real write is refused ki_gestoppt as before', async (t) => {
  const e = await modul(t);
  assert.equal((await muster(e, 0, JETZT, {}, CYPHER)).code, 200, 'the agent writes while it may');
  await innen(e.o).kiStopp(true);
  assert.equal(innen(e.o).kiGestoppt, true, 'Stop Cypher is on');
  const jam = e.o.proj.sitzung.jam;
  const vorher = await zustand(e), vorherLabels = await labels(e);
  const trocken = await jam.muster({ spur_id: e.ids[1], code: BASS, pruefen: true }, 'cypher');
  assert.equal(trocken.code, 200, JSON.stringify(trocken.j));
  assert.deepEqual([trocken.j.ok, trocken.j.pruefen, trocken.j.geschrieben], [true, true, false]);
  assert.match(trocken.j.hinweise[0], /^Low hits together on step 1: track 1 "Kick" and track 2 "Sub Bass"/, 'it still says what the write would do');
  const nachTrocken = await zustand(e);
  assert.equal(nachTrocken.rev, vorher.rev, 'the module revision');
  assert.deepEqual(nachTrocken.spuren, vorher.spuren, 'no track changed');
  assert.deepEqual(await labels(e), vorherLabels, 'no history entry');
  assert.equal(anKern(e.log, '/k/arr/laden_ab').length, 0, 'nothing went to the core');
  // the real write is refused as before, and writes nothing either
  await assert.rejects(() => jam.muster({ spur_id: e.ids[1], code: BASS }, 'cypher'), (f) => f.code === 409 && f.grund === 'ki_gestoppt');
  assert.deepEqual((await zustand(e)).spuren, vorher.spuren);
  assert.deepEqual(await labels(e), vorherLabels);
  // negative control: Andreas writes under Stop Cypher (it never held him)
  assert.equal((await jam.muster({ spur_id: e.ids[1], code: BASS }, 'andreas')).code, 200);
});
