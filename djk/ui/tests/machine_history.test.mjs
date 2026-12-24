// Groove machines S6.6 (D7): the launch history. The pure part (machine_history.ts) and the route GET /maschine/verlauf against the stand-in core of machine_route.test.mjs.
import { pultPlaces } from '../../contract/pult.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { startEintrag, stoppEintrag, fillEintrag, laufZuAbschnitten, leseDatei, MAX_STARTS, MAX_LAEUFE } from '../project/machine_history.ts';

// --- pure -------------------------------------------------------------------------------------------------------------------------------------

test('runs split at a stop: a launch while stopped starts a new run, the stop ends the open one', () => {
  let l = startEintrag([], 1, 4);
  l = startEintrag(l, 2, 8);
  assert.deepEqual(l, [{ start_beat: 4, eintraege: [{ muster: 1, ab_beat: 4 }, { muster: 2, ab_beat: 8 }], fill: [] }]);
  l = stoppEintrag(l, 12);
  assert.equal(l[0].stopp_beat, 12);
  l = startEintrag(l, 3, 16);
  assert.equal(l.length, 2);
  assert.deepEqual(l[1], { start_beat: 16, eintraege: [{ muster: 3, ab_beat: 16 }], fill: [] });
  assert.deepEqual(stoppEintrag([], 4), [], 'a stop without a run changes nothing');
  assert.equal(stoppEintrag(stoppEintrag(l, 20), 24)[1].stopp_beat, 20, 'a second stop does not move the first');
});

test('the 65th launch ends the run and starts a new one', () => {
  let l = [];
  for (let i = 0; i < MAX_STARTS; i++) l = startEintrag(l, 1 + (i % 16), i * 4);
  assert.equal(l.length, 1);
  assert.equal(l[0].eintraege.length, 64);
  l = startEintrag(l, 5, 256);
  assert.equal(l.length, 2);
  assert.equal(l[0].stopp_beat, 256, 'the old run ends at the launch that opens the next');
  assert.deepEqual(l[1].eintraege, [{ muster: 5, ab_beat: 256 }]);
});

test('the 17th run drops the oldest', () => {
  let l = [];
  for (let i = 0; i < MAX_LAEUFE + 1; i++) { l = startEintrag(l, 1, i * 100); l = stoppEintrag(l, i * 100 + 8); }
  assert.equal(l.length, 16);
  assert.equal(l[0].start_beat, 100, 'run 0 is gone');
  assert.equal(l.at(-1).start_beat, 1600);
});

test('fill is recorded only in an open run and only when the switch changes', () => {
  assert.deepEqual(fillEintrag([], 1, 3), []);
  let l = startEintrag([], 1, 0);
  l = fillEintrag(l, 0, 1);
  assert.deepEqual(l[0].fill, [], 'off while off is no change');
  l = fillEintrag(l, 1, 2);
  l = fillEintrag(l, 1, 3);
  l = fillEintrag(l, 0, 5);
  assert.deepEqual(l[0].fill, [{ an: 1, beat: 2 }, { an: 0, beat: 5 }]);
});

const meister = (m) => ({ 1: 4, 2: 8, 3: 6 })[m];

test('laufZuAbschnitten: lengths from ab_beat differences, the last to stopp_beat', () => {
  const lauf = { start_beat: 4, eintraege: [{ muster: 1, ab_beat: 4 }, { muster: 2, ab_beat: 12 }, { muster: 1, ab_beat: 16 }], fill: [], stopp_beat: 22 };
  assert.deepEqual(laufZuAbschnitten(lauf, meister), [
    { muster: 1, beats: 8, fill: [] }, { muster: 2, beats: 4, fill: [] }, { muster: 1, beats: 6, fill: [] }]);
});

test('laufZuAbschnitten: an open run ends the last window after one master length; a zero-length window is dropped', () => {
  const lauf = { start_beat: 0, eintraege: [{ muster: 1, ab_beat: 0 }, { muster: 1, ab_beat: 0 }, { muster: 2, ab_beat: 4 }], fill: [] };
  assert.deepEqual(laufZuAbschnitten(lauf, meister), [{ muster: 1, beats: 4, fill: [] }, { muster: 2, beats: 8, fill: [] }]);
});

test('laufZuAbschnitten: fill ranges are clipped to the windows and given in window beats; an open fill lasts to the end of the run', () => {
  const lauf = { start_beat: 8, eintraege: [{ muster: 1, ab_beat: 8 }, { muster: 2, ab_beat: 16 }], stopp_beat: 28,
    fill: [{ an: 1, beat: 14 }, { an: 0, beat: 18 }, { an: 1, beat: 26 }] };
  assert.deepEqual(laufZuAbschnitten(lauf, meister), [
    { muster: 1, beats: 8, fill: [[6, 8]] },
    { muster: 2, beats: 12, fill: [[0, 2], [10, 12]] }]);
  const offen = { start_beat: 0, eintraege: [{ muster: 2, ab_beat: 0 }], fill: [{ an: 1, beat: 6 }] };
  assert.deepEqual(laufZuAbschnitten(offen, meister), [{ muster: 2, beats: 8, fill: [[6, 8]] }]);
});

test('leseDatei keeps what is usable and never throws', () => {
  assert.deepEqual(leseDatei(null).plaetze[1], []);
  assert.deepEqual(leseDatei('x').plaetze[2], []);
  const d = leseDatei({ plaetze: { 1: [{ start_beat: 1, eintraege: [{ muster: 2, ab_beat: 1 }, { muster: 'x' }], fill: [{ an: 2, beat: 1 }] }, 'kaputt'], 9: [] } });
  assert.deepEqual(d.plaetze[1], [{ start_beat: 1, eintraege: [{ muster: 2, ab_beat: 1 }], fill: [] }]);
});

// --- route ------------------------------------------------------------------------------------------------------------------------------------

async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fm-bass.json', import.meta.url), path.join(bk, 'takt-stimme.json'));
  // the graph of the DELAY return that every new machine owns
  fs.copyFileSync(new URL('../../instruments/modular_dsp/demos/fx-delay-sync.json', import.meta.url), path.join(bk, 'fx-delay-sync.json'));
  const alt = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = bk;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt; });
  const kern = { gesendet: [], id: 1000 };
  const log = [];
  const ctx = { ...z.ctx, log: (x) => log.push(x),
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  let wand = 5000;
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => wand });
  const roh = {};
  for (const n of ['neu', 'zelle', 'start', 'stopp', 'fuelle']) {
    const orig = bereich[n].bind(bereich);
    roh[n] = async (d, q = 'andreas') => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const verlauf = (platz) => bereich.verlaufLesen(new URL(`http://x/maschine/verlauf?platz=${platz}`)).j.laeufe;
  const datei = () => path.join(z.zugang.offen().ordner, 'maschine_verlauf.json');
  const maschine = async () => {
    assert.equal((await roh.neu({ platz: 1, typ: 'rb338' })).code, 200);
    for (const slot of [1, 2]) assert.equal((await roh.zelle({ platz: 1, spur: 1, slot, zelle: { name: `P${slot}`, farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.5, ton: 36, vel: 100 }] } })).code, 200);
  };
  return { ...z, bereich, roh, verlauf, datei, maschine, log, uhr: (beat) => bereich.ereignis('/uhr', { beat, bpm: 120 }), zeit: (ms) => { wand = ms; } };
}

test('start, fill and stopp are recorded; GET answers newest run first with `offen`; a second run follows the stop', async (t) => {
  const z = await aufbau(t);
  await z.maschine();
  assert.deepEqual(z.verlauf(1), []);
  z.uhr(10.3);   // next bar 12
  assert.equal((await z.roh.start({ platz: 1, muster: 1 })).j.ab_beat, 12);
  z.zeit(5000 + 4000); z.uhr(10.3 + 8);   // beat 18.3 now
  assert.equal((await z.roh.start({ platz: 1, muster: 2 })).j.ab_beat, 20);
  assert.equal((await z.roh.fuelle({ platz: 1, an: 1 })).code, 200);
  const offen = z.verlauf(1);
  assert.deepEqual(offen, [{ nr: 1, start_beat: 12, eintraege: [{ muster: 1, ab_beat: 12 }, { muster: 2, ab_beat: 20 }], fill: [{ an: 1, beat: 18.3 }], offen: true }]);
  z.uhr(20.5);   // muster 2 runs now; a stop before its beat would have replaced it
  assert.equal((await z.roh.stopp({ platz: 1 })).code, 200);
  const nach = z.verlauf(1);
  assert.equal(nach[0].offen, false);
  assert.ok(nach[0].stopp_beat >= 20);
  z.uhr(24.5);   // the stop ran
  assert.equal((await z.roh.start({ platz: 1, muster: 1 })).code, 200);
  const zwei = z.verlauf(1);
  assert.deepEqual(zwei.map((x) => [x.nr, x.offen]), [[2, true], [1, false]], 'newest first');
  assert.deepEqual(z.verlauf(2), []);
});

test('an empty slot on every track is a stop and ends the run; other places stay untouched', async (t) => {
  const z = await aufbau(t);
  await z.maschine();
  z.uhr(10);
  await z.roh.start({ platz: 1, muster: 1 });
  z.uhr(12.5);
  const a = await z.roh.start({ platz: 1, muster: 9 });
  assert.deepEqual(a.j.gestartet, []);
  assert.equal(z.verlauf(1)[0].offen, false);
});

test('the side file is written at most once per second and at once on a stop; a new bereich reads it back', async (t) => {
  const z = await aufbau(t);
  await z.maschine();
  z.uhr(10);
  await z.roh.start({ platz: 1, muster: 1 });      // first write is due at once
  const roh1 = fs.readFileSync(z.datei(), 'utf8');
  assert.equal(JSON.parse(roh1).plaetze['1'][0].eintraege.length, 1);
  z.zeit(5300);
  z.uhr(12.5);
  await z.roh.start({ platz: 1, muster: 2 });      // within the second: debounced
  assert.equal(fs.readFileSync(z.datei(), 'utf8'), roh1, 'not written yet');
  z.uhr(16.5);
  await z.roh.stopp({ platz: 1 });                  // a stop is written at once, with everything before it
  const j = JSON.parse(fs.readFileSync(z.datei(), 'utf8'));
  assert.equal(j.plaetze['1'][0].eintraege.length, 2);
  assert.equal(typeof j.plaetze['1'][0].stopp_beat, 'number');
  const b2 = maschinenBereich({ ...z.ctx, log: () => {} }, z.zugang);
  assert.equal(b2.verlaufLesen(new URL('http://x/maschine/verlauf?platz=1')).j.laeufe.length, 1);
});

test('a broken side file starts an empty history, logged once, never a refusal', async (t) => {
  const z = await aufbau(t);
  await z.maschine();
  fs.writeFileSync(z.datei(), '{kaputt');
  assert.deepEqual(z.verlauf(1), []);
  z.uhr(10);
  assert.equal((await z.roh.start({ platz: 1, muster: 1 })).code, 200);
  assert.equal(z.verlauf(1).length, 1);
  assert.equal(z.log.filter((x) => x.ereignis === 'maschine_verlauf_lesefehler').length, 1);
});

test('GET refuses a bad place; the side file is no project data (project.json and undo untouched)', async (t) => {
  const z = await aufbau(t);
  await z.maschine();
  for (const u of ['http://x/maschine/verlauf', `http://x/maschine/verlauf?platz=${pultPlaces + 1}`]) assert.throws(() => z.bereich.verlaufLesen(new URL(u)), (e) => e.fehler === 'argument_ungueltig');
  const rev = z.projekt().rev;
  z.uhr(10);
  await z.roh.start({ platz: 1, muster: 1 });
  assert.equal(z.projekt().rev, rev, 'a launch writes no project data');
  assert.equal(JSON.stringify(z.projekt()).includes('eintraege'), false);
});

test('a fill already on when a run starts is an open fill range from the run start; a later off closes it; a joining launch does not add one', () => {
  let l = startEintrag([], 1, 4, 1);
  assert.deepEqual(l[0].fill, [{ an: 1, beat: 4 }]);
  l = startEintrag(l, 2, 8, 1);
  assert.deepEqual(l[0].fill, [{ an: 1, beat: 4 }]);
  l = fillEintrag(l, 0, 10);
  assert.deepEqual(l[0].fill, [{ an: 1, beat: 4 }, { an: 0, beat: 10 }]);
  assert.deepEqual(startEintrag([], 1, 0)[0].fill, [], 'fill off: nothing recorded');
  const a = laufZuAbschnitten(startEintrag([], 1, 4, 1).map((x) => ({ ...x, stopp_beat: 8 }))[0], () => 4);
  assert.deepEqual(a[0].fill, [[0, 4]]);
});
