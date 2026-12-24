// Groove machines as targets of an automation track (maschine/<place>/muster, maschine/<place>/<unit>/<param>): a launch goes out ahead of its bar
// with that bar as ab_beat, a knob move begins at its bar, and a newer launch names the waiting one it replaces. Real in-process page server, the core
// is a log (receipts answered here), the clock is set by hand (120 BPM, 4 beats per bar).
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { pruefeSpur, plane } from '../track.ts';
import { RB_PARAMETER, RB_EINHEITEN } from '../project/model.ts';

belegeTestInstanz();
const UNITS = Array.from({ length: RB_EINHEITEN }, (_, i) => i + 1);
const SLOTS = [1, 2, 3];
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 20000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) return false; await warte(10); } return true; };
const Z = { name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] };
const start = (nach, ab_takt = 1, platz = 1) => ({ ziel: `maschine/${platz}/muster`, ab_takt, nach });
const knopf = (nach, ab_takt, extra = {}) => ({ ziel: 'maschine/1/1/cutoff', ab_takt, nach, ...extra });

test('machine targets are checked and planned on the bar grid', () => {
  const ok = (fahrten, extra = {}) => pruefeSpur({ name: 'x', fahrten, ...extra }, new Set());
  assert.ok('spur' in ok([start(2), start(0, 3), knopf(0.8, 1, { takte: 2, von: 0.2 }), knopf(0.5, 5)]));
  for (const [fahrten, wort, extra] of [
    [[start(17)], 'nach'], [[start(1.5)], 'nach'], [[{ ...start(1), takte: 2 }], 'takte'], [[{ ...start(1), von: 1 }], 'von'],
    [[knopf(2, 1)], 'nach'], [[knopf(0.5, 1, { von: -1 })], 'von'], [[start(1), start(2)], 'overlaps'],
    [[knopf(0.5, 1, { takte: 2 }), knopf(0.7, 2)], 'overlaps'], [[start(1)], 'loop', { schleife_takte: 4 }],
  ]) {
    const r = ok(fahrten, extra);
    assert.match(r.fehler ?? '', new RegExp(wort), JSON.stringify(fahrten));
  }
  const g = plane({ name: 'x', fahrten: [start(2, 3), knopf(0.8, 2, { takte: 2 })] }, 40);
  assert.deepEqual(g.maschine, [
    { art: 'knob', teil: 1, platz: 1, einheit: 1, param: 'cutoff', ab_beat: 44, dauer_beats: 8, nach: 0.8, form: 'linear' },
    { art: 'start', teil: 0, platz: 1, muster: 2, ab_beat: 48 }]);
  assert.equal(g.teile.length, 0);
  assert.equal(g.ende_beat, 52);
});

let naechsterVersatz = 0;
async function aufbau(t) {
  const s = await echterServer(t, 'sm', naechsterVersatz++);
  s.o.warteQuittung = async () => ({ status: 1, grund: '' });
  const uhr = (beat, bpm = 120) => { s.o.kern.uhr = { beat, bpm, mono_ns: 0 }; s.o.maschine.ereignis('/uhr', { beat, bpm }); };
  uhr(16);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  assert.equal((await s.post('/maschine/neu', { platz: 1, typ: 'rb338' })).code, 200);
  for (const spur of UNITS) for (const slot of SLOTS) assert.equal((await s.post('/maschine/zelle', { platz: 1, spur, slot, zelle: Z })).code, 200);
  const an = (adresse) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === adresse).map((z) => z.felder);
  const starts = () => an('/k/arr/zelle_start').map((f) => [f.zelle, f.ab_beat]);
  const werte = () => an('/k/arr/geraet_wert').filter((f) => f.param === RB_PARAMETER.indexOf('cutoff')).map((f) => Math.round(f.wert * 100) / 100);
  const spur = (name, fahrten, extra = { anker_takt: 11 }, kopf = CYPHER) => s.post('/spur', { spur: { name, fahrten }, ...extra }, kopf);
  const liste = async () => (await fetch(`${s.url}/spur`)).json();
  return { ...s, uhr, an, starts, werte, spur, liste };
}

test('a launch goes out two beats ahead of its bar with that bar as ab_beat', async (t) => {
  const s = await aufbau(t);
  const r = await s.spur('drop', [start(1), start(2, 3)]);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.anker_beat, r.j.machine_moves], [40, 2]);
  s.uhr(36); await warte(80);
  assert.deepEqual(s.starts(), [], 'not yet');
  s.uhr(38.1);
  assert.ok(await bis(() => s.starts().length === 2));
  assert.deepEqual(s.starts(), [[1, 40], [1, 40]]);
  s.uhr(46.2);
  assert.ok(await bis(() => s.starts().length === 4));
  assert.deepEqual(s.starts().slice(2), [[2, 48], [2, 48]]);
});

test('a launch at the next bar is sent before the answer; 0 stops', async (t) => {
  const s = await aufbau(t);
  s.uhr(19);
  const r = await s.spur('jetzt', [start(3), start(0, 3)], { ab: 'takt' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(s.starts(), [[3, 20], [3, 20]]);
  s.uhr(26.2);
  assert.ok(await bis(() => s.an('/k/arr/zelle_stopp').length === 2));
  assert.deepEqual(s.an('/k/arr/zelle_stopp').map((f) => f.ab_beat), [28, 28]);
});

test('a knob ramp begins at its bar, not at once, and ends on its value', async (t) => {
  const s = await aufbau(t);
  const r = await s.spur('ritt', [knopf(0.8, 1, { takte: 2, von: 0.2 }), knopf(0.1, 4)]);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  s.uhr(39); await warte(80);
  assert.deepEqual(s.werte(), [], 'nothing before the bar');
  s.uhr(44);
  assert.ok(await bis(() => s.werte().length >= 1));
  assert.ok(Math.abs(s.werte()[0] - 0.5) <= 0.06, `half way: ${s.werte()[0]}`);
  s.uhr(48.5);
  assert.ok(await bis(() => s.werte().at(-1) === 0.8), `ends on 0.8: ${s.werte()}`);
  s.uhr(52.3);
  assert.ok(await bis(() => s.werte().at(-1) === 0.1), 'the set of bar 4');
  assert.ok(await bis(async () => (await s.liste()).length === 0 || s.o.spuren.get('ritt').maschine.length === 0));
});

test('a hand write on the knob ends the running ramp; a stopped track sends nothing', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.spur('ritt', [knopf(0.8, 1, { takte: 8, von: 0.2 })])).code, 200);
  s.uhr(44);
  assert.ok(await bis(() => s.werte().length >= 1));
  assert.equal((await s.post('/maschine/live', { platz: 1, spur: 1, param: 'cutoff', wert: 0.3 })).code, 200);
  const n = s.werte().length;
  s.uhr(52); await warte(120);
  assert.equal(s.werte().length, n, 'the ramp is over');
  assert.equal((await s.spur('spaet', [start(2)], { anker_takt: 17 })).code, 200);
  assert.equal((await s.post('/spur/stopp', { name: 'spaet' }, CYPHER)).code, 200);
  s.uhr(62.5); await warte(120);
  assert.deepEqual(s.starts(), []);
});

test('a machine target that cannot sound is refused before anything is sent', async (t) => {
  const s = await aufbau(t);
  for (const [fahrten, fehler] of [[[start(1, 1, 2)], 'maschine_fehlt'], [[start(9)], 'argument_ungueltig'],
    [[{ ziel: 'maschine/1/3/cutoff', ab_takt: 1, nach: 0.5 }], 'argument_ungueltig'], [[{ ziel: 'maschine/1/1/nope', ab_takt: 1, nach: 0.5 }], 'argument_ungueltig']]) {
    const r = await s.spur('nein', fahrten);
    assert.equal(r.j.fehler, fehler, JSON.stringify(r.j));
    assert.ok(r.code >= 400);
  }
  assert.deepEqual(await s.liste(), []);
});

test('a newer launch names the waiting one it replaces', async (t) => {
  const s = await aufbau(t);
  let r = await s.post('/maschine/start', { platz: 1, muster: 1, raster: '4takte' });
  assert.deepEqual([r.code, r.j.ab_beat, r.j.replaced], [200, 32, undefined]);
  r = await s.post('/maschine/start', { platz: 1, muster: 2, raster: '4takte' });
  assert.deepEqual(r.j.replaced, [{ platz: 1, muster: 1, takt: 9, spuren: UNITS }]);
  r = await s.post('/maschine/stopp', { platz: 1, raster: '4takte' });
  assert.deepEqual(r.j.replaced, [{ platz: 1, muster: 2, takt: 9, spuren: UNITS }]);
  // what the mirror of the core holds counts too
  const id = s.projekt().spuren.find((x) => x.mzellen).id;
  s.o.maschine.ereignis('/zustand/zelle', { spur: id, zelle: 1, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: 3, wartend_ab: 36 });
  r = await s.post('/maschine/start', { platz: 1, muster: 2, raster: '4takte', spur: 1 });
  assert.deepEqual(r.j.replaced, [{ platz: 1, muster: 3, takt: 10, spuren: [1] }]);
});

test('a manual start replaces the start a track still holds up to its bar, a later one stays', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.spur('plan', [start(2), start(3, 5)])).code, 200);   // bars 11 and 15
  s.uhr(33);
  const r = await s.post('/maschine/start', { platz: 1, muster: 1, raster: '4takte' }, CYPHER);   // bar 13
  assert.deepEqual(r.j.replaced, [{ platz: 1, muster: 2, takt: 11, spuren: UNITS, track: 'plan' }], JSON.stringify(r.j));
  s.uhr(39); await warte(100);
  assert.deepEqual(s.starts(), [[1, 48], [1, 48]], 'the replaced start is never sent');
  s.uhr(54.5);
  assert.ok(await bis(() => s.starts().length === 4));
  assert.deepEqual(s.starts().slice(2), [[3, 56], [3, 56]]);
});

test('a second track on the same bar replaces the first, and a track names a launch that waits in the core', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.spur('eins', [start(1)])).code, 200);
  let r = await s.spur('zwei', [start(2)], { anker_takt: 11, probe: true });
  assert.deepEqual(r.j.replaced, [{ platz: 1, muster: 1, takt: 11, spuren: UNITS, track: 'eins' }]);
  r = await s.spur('zwei', [start(2)]);
  assert.deepEqual(r.j.replaced, [{ platz: 1, muster: 1, takt: 11, spuren: UNITS, track: 'eins' }]);
  s.uhr(38.5);
  assert.ok(await bis(() => s.starts().length >= 2)); await warte(60);
  assert.deepEqual(s.starts(), [[2, 40], [2, 40]]);
  s.uhr(41);
  assert.equal((await s.post('/maschine/start', { platz: 1, muster: 3, raster: '4takte' })).code, 200);   // waits for beat 48
  r = await s.spur('drei', [start(1)], { anker_takt: 13 });
  assert.deepEqual(r.j.replaced, [{ platz: 1, muster: 3, takt: 13, spuren: UNITS }]);
});

test('a track never sends over a launch that waits for an earlier beat', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.spur('drop', [start(2)])).code, 200);   // beat 40, due at 38
  const id = s.projekt().spuren.find((x) => x.mzellen).id;
  s.uhr(37);
  s.o.maschine.ereignis('/zustand/zelle', { spur: id, zelle: 1, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: 3, wartend_ab: 39 });
  s.uhr(38.2); await warte(80);
  assert.deepEqual(s.starts(), [], 'bar 11 waits until beat 39 has run');
  s.uhr(39.1);
  assert.ok(await bis(() => s.starts().length === 2));
  assert.deepEqual(s.starts(), [[2, 40], [2, 40]]);
});

test('pending machine moves survive a restart of the track table', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.spur('drop', [start(2)])).code, 200);
  for (const l of s.o.spuren.values()) for (const z of l.timer) clearTimeout(z);
  s.o.spuren.clear();
  s.o.spurenLaden();
  s.uhr(38.5);
  assert.ok(await bis(() => s.starts().length === 2));
  assert.deepEqual(s.starts(), [[2, 40], [2, 40]]);
});

const trackUnits = (s) => s.projekt().spuren.filter((x) => x.mzellen);
// what the mirror of the core reports: every unit of place 1 plays this pattern
const running = (s, muster) => { for (const x of trackUnits(s)) {
  s.o.maschine.ereignis('/zustand/zelle', { spur: x.id, zelle: muster, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, verwaist: 0 }); } };
const stops = (s) => s.an('/k/arr/zelle_stopp').map((f) => f.ab_beat);

const discards = (s) => s.an('/k/arr/zelle_verwerfen').map((f) => f.ab_beat);
// a core that no longer can take the launch back (it has run, or an older core)
const tooLate = (s) => {
  s.o.warteQuittung = async (id) => (s.log.some((z) => z.typ === 'an_kern' && z.adresse === '/k/arr/zelle_verwerfen' && Number(z.felder.id) === Number(id))
    ? { status: 6, grund: 'zu_spaet' } : { status: 1, grund: '' });
};
const history = async (s) => (await (await fetch(`${s.url}/maschine/verlauf?platz=1`)).json()).laeufe
  .map((l) => [l.eintraege.map((e) => [e.muster, e.ab_beat]), l.stopp_beat ?? null]);

test('stopping a track after its launch left takes the launch back: nothing restarts, the history stays', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.post('/maschine/start', { platz: 1, muster: 1, raster: 'takt' })).code, 200);
  running(s, 1);
  const before = await history(s);
  assert.equal((await s.spur('drop', [start(2)])).code, 200);
  s.uhr(38.5);
  assert.ok(await bis(() => s.starts().filter((x) => x[0] === 2).length === 2));
  const sent = s.starts().length;
  const r = await s.post('/spur/stopp', { name: 'drop' }, CYPHER);
  assert.deepEqual(discards(s), [40, 40], JSON.stringify(r.j));
  assert.equal(s.starts().length, sent, 'no counter start');
  assert.deepEqual(stops(s), []);
  assert.deepEqual(r.j.taken_back, [{ platz: 1, muster: 1, takt: 11, spuren: UNITS, track: 'drop' }]);
  assert.deepEqual(await history(s), before);
});

test('a launch the core can no longer take back is answered with what runs now, on the same beat', async (t) => {
  const s = await aufbau(t);
  tooLate(s);
  running(s, 1);
  assert.equal((await s.spur('drop', [start(2)])).code, 200);
  s.uhr(38.5);
  assert.ok(await bis(() => s.starts().length === 2));
  const r = await s.post('/spur/stopp', { name: 'drop' }, CYPHER);
  assert.deepEqual(s.starts().slice(2), [[1, 40], [1, 40]], JSON.stringify(r.j));
  assert.deepEqual(r.j.taken_back, [{ platz: 1, muster: 1, takt: 11, spuren: UNITS, track: 'drop' }]);
});

test('abort and Stop Cypher take back a launch that left; a stopped machine stays stopped', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.spur('a', [start(2)])).code, 200);
  s.uhr(38.5);
  assert.ok(await bis(() => s.starts().length === 2));
  const r = await s.post('/abbruch', {}, CYPHER);
  assert.deepEqual(discards(s), [40, 40], JSON.stringify(r.j));
  assert.deepEqual(r.j.taken_back, [{ platz: 1, muster: null, takt: 11, spuren: UNITS, track: 'a' }]);
  assert.equal((await s.spur('b', [start(3)], { anker_takt: 13 })).code, 200);
  s.uhr(46.5);
  assert.ok(await bis(() => s.starts().length === 4));
  // the core drops Cypher's waiting launch itself at Stop Cypher and reports nothing waiting: the page still takes back what it wrote
  for (const x of trackUnits(s)) s.o.maschine.ereignis('/zustand/zelle', { spur: x.id, zelle: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, verwaist: 0 });
  assert.equal((await s.post('/hand/bremse', { an: true })).code, 200);
  assert.ok(await bis(() => discards(s).length === 4), JSON.stringify(discards(s)));
  assert.deepEqual(discards(s).slice(2), [48, 48]);
  assert.deepEqual(stops(s), []);
});

test('a silent unit gets its old value back when the start that carried a knob is taken back', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.post('/maschine/live', { platz: 1, spur: 1, param: 'cutoff', wert: 0.7 })).code, 200);
  assert.equal((await s.spur('a', [knopf(0.02, 1), start(1)])).code, 200);
  s.uhr(38.2);
  assert.ok(await bis(() => s.an('/k/arr/geraet_wert_start').length === 1));
  assert.equal((await s.post('/spur/stopp', { name: 'a' }, CYPHER)).code, 200);
  s.uhr(38.5);
  assert.ok(await bis(() => s.werte().length === 2), JSON.stringify(s.werte()));
  assert.deepEqual(s.werte(), [0.7, 0.7]);
});

test('a chain that ran goes on after a track is taken back', async (t) => {
  const s = await aufbau(t);
  s.uhr(19);
  assert.equal((await s.post('/maschine/start', { platz: 1, kette: [1, 1, 1, 1, 1, 1, 1, 1, 2], raster: 'takt' })).code, 200);   // beat 20, pattern 2 at 52
  for (const x of trackUnits(s)) s.o.maschine.ereignis('/zustand/zelle', { spur: x.id, zelle: 1, ab_beat: 20, versatz_beats: 0, wartend: -1, wartend_ab: 0, verwaist: 0 });
  assert.ok(await bis(() => s.starts().some((x) => x[0] === 2)));
  const queued = async () => (await (await fetch(`${s.url}/maschine/stand`)).json())['1'].kette;
  const chain = await queued();
  assert.equal((await s.spur('drop', [start(3)])).code, 200);
  s.uhr(38.5);
  assert.ok(await bis(() => s.starts().filter((x) => x[0] === 3).length === 2));
  assert.equal(await queued(), null, 'the launch of the track ends the chain');
  assert.equal((await s.post('/spur/stopp', { name: 'drop' }, CYPHER)).code, 200);
  assert.deepEqual(await queued(), chain);
  assert.deepEqual(s.starts().slice(-2), [[2, 52], [2, 52]], 'its queued pattern is sent again');
});

test('a launch that a hand replaced in the meantime is not taken back', async (t) => {
  const s = await aufbau(t);
  running(s, 1);
  assert.equal((await s.spur('drop', [start(2)])).code, 200);
  s.uhr(38.5);
  assert.ok(await bis(() => s.starts().length === 2));
  assert.equal((await s.post('/maschine/start', { platz: 1, muster: 3, raster: 'takt' })).code, 200);
  const r = await s.post('/spur/stopp', { name: 'drop' }, CYPHER);
  assert.equal(r.j.taken_back, undefined, JSON.stringify(r.j));
  assert.deepEqual(s.starts().slice(2), [[3, 40], [3, 40]]);
});

test('a turned knob keeps its value when taking back restarts the pattern and its kit', async (t) => {
  const s = await aufbau(t);
  tooLate(s);
  for (const spur of UNITS) assert.equal((await s.post('/maschine/zelle', { platz: 1, spur, slot: 1, zelle: { ...Z, regler: { cutoff: 0.7 } } })).code, 200);
  running(s, 1);
  assert.equal((await s.post('/maschine/live', { platz: 1, spur: 1, param: 'cutoff', wert: 0.3 })).code, 200);
  assert.equal((await s.spur('drop', [start(2)])).code, 200);
  s.uhr(38.5);
  assert.ok(await bis(() => s.starts().length === 2));
  assert.equal((await s.post('/spur/stopp', { name: 'drop' }, CYPHER)).code, 200);
  s.uhr(39.5); await warte(80);
  assert.deepEqual(s.werte(), [0.3], 'not before the bar');
  s.uhr(40.1); await warte(80);
  assert.deepEqual(s.werte(), [0.3], 'not before the core reports the restarted cell: only then its kit counts');
  for (const x of trackUnits(s)) s.o.maschine.ereignis('/zustand/zelle', { spur: x.id, zelle: 1, ab_beat: 40, versatz_beats: 0, wartend: -1, wartend_ab: 0, verwaist: 0 });
  assert.ok(await bis(() => s.werte().length === 2), JSON.stringify(s.werte()));
  assert.deepEqual(s.werte(), [0.3, 0.3]);
});

// two patterns with DIFFERENT kits: the launch writes the kit of the target pattern into the value map two beats early
const zweiKits = async (s) => {
  for (const spur of UNITS) for (const [slot, regler] of [[1, { cutoff: 0.15 }], [2, { cutoff: 0.85, resonanz: 0.8 }]]) {
    assert.equal((await s.post('/maschine/zelle', { platz: 1, spur, slot, zelle: { ...Z, regler } })).code, 200);
  }
};
const unitValues = async (s) => (await (await fetch(`${s.url}/maschine/stand`)).json())['1'].spuren.map((u) => u.werte);

test('taking back a launch leaves the knobs of what runs, not of the pattern that was cancelled', async (t) => {
  for (const [hand, late] of [[null, false], [0.5, false], [null, true], [0.5, true]]) {
    const s = await aufbau(t);
    if (late) tooLate(s);
    await zweiKits(s);
    assert.equal((await s.post('/maschine/start', { platz: 1, muster: 1, raster: 'takt' })).code, 200);
    running(s, 1);
    if (hand !== null) assert.equal((await s.post('/maschine/live', { platz: 1, spur: 1, param: 'cutoff', wert: hand })).code, 200);
    const before = await unitValues(s);
    assert.equal((await s.spur('drop', [start(2)])).code, 200);
    s.uhr(38.5);
    assert.ok(await bis(() => s.starts().filter((x) => x[0] === 2).length === 2));
    assert.equal((await s.post('/spur/stopp', { name: 'drop' }, CYPHER)).code, 200);
    s.log.length = 0;
    s.uhr(40.1); await warte(100);
    const after = await unitValues(s);
    for (const [i, u] of after.entries()) for (const k of ['cutoff', 'resonanz']) assert.equal(u[k], before[i][k], `unit ${i + 1} ${k} (hand ${hand})`);
    assert.ok(!s.werte().includes(0.85), `the core never gets the cancelled kit: ${s.werte()}`);
  }
});

// the values that ride on a waiting start (/k/arr/geraet_wert_start): [value, ab_beat]
const atStart = (s) => s.an('/k/arr/geraet_wert_start').filter((f) => f.param === RB_PARAMETER.indexOf('cutoff')).map((f) => [Math.round(f.wert * 100) / 100, f.ab_beat]);

test('a knob value on the bar of a start goes with that start, to a stopped and to a playing unit, and again on the bar', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.spur('a', [knopf(0.02, 1), start(1)])).code, 200);
  s.uhr(38.2);
  assert.ok(await bis(() => atStart(s).length === 1), JSON.stringify(atStart(s)));
  assert.deepEqual(atStart(s), [[0.02, 40]]);
  assert.deepEqual(s.werte(), [], 'nothing is turned before the bar');
  const order = s.log.filter((z) => z.typ === 'an_kern' && ['/k/arr/geraet_wert_start', '/k/arr/zelle_start'].includes(z.adresse)).map((z) => z.adresse);
  assert.equal(order.at(-1), '/k/arr/geraet_wert_start', 'behind the start it belongs to');
  s.uhr(40.1);
  assert.ok(await bis(() => s.werte().length === 1), 'and again on the bar');
  running(s, 1);
  assert.equal((await s.spur('b', [knopf(0.9, 1), start(2)], { anker_takt: 13 })).code, 200);
  s.uhr(46.5);
  assert.ok(await bis(() => atStart(s).length === 2), JSON.stringify(atStart(s)));
  assert.deepEqual(atStart(s)[1], [0.9, 48]);
  assert.equal(s.werte().length, 1, 'the old pattern does not hear the value early');
});

test('the value a ramp starts from goes with the start too', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.spur('a', [knopf(0.8, 1, { takte: 2, von: 0.2 }), start(1)])).code, 200);
  s.uhr(38.2);
  assert.ok(await bis(() => atStart(s).length === 1));
  assert.deepEqual(atStart(s), [[0.2, 40]]);
});

test('a launch of a pattern with no notes left is allowed and says so', async (t) => {
  const s = await aufbau(t);
  assert.equal((await s.post('/maschine/muster', { platz: 1, aktion: 'leeren', muster: 2 })).code, 200);
  const r = await s.spur('leer', [start(2)]);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match((r.j.hinweise ?? []).join(' '), /pattern 2 has no notes/);
  const ok = await s.spur('voll', [start(1)], { anker_takt: 13 });
  assert.equal((ok.j.hinweise ?? []).some((h) => /no notes/.test(h)), false);
});

test('a probe lists the machine launches with their bars', async (t) => {
  const s = await aufbau(t);
  const r = await s.spur('p', [start(2), start(0, 3), knopf(0.5, 1)], { anker_takt: 11, probe: true });
  assert.deepEqual(r.j.machine_starts, [{ platz: 1, muster: 2, takt: 11 }, { platz: 1, muster: null, takt: 13 }], JSON.stringify(r.j));
  assert.equal(r.j.machine_moves, 3);
});

test('a launch that was replaced before it ran leaves no trace in the launch history', async (t) => {
  const s = await aufbau(t);
  const runs = async () => (await (await fetch(`${s.url}/maschine/verlauf?platz=1`)).json()).laeufe
    .map((l) => [l.eintraege.map((e) => [e.muster, e.ab_beat]), l.stopp_beat ?? null]).reverse();
  const go = async (muster, raster) => assert.equal((await s.post(muster ? '/maschine/start' : '/maschine/stopp', { platz: 1, raster, ...(muster ? { muster } : {}) })).code, 200);
  // the clock stands: at 120 BPM two beats passed per second between the lines, so on a loaded machine the launch meant for beat 20 landed on 24
  const steht = (beat) => s.uhr(beat, 0.001);
  steht(17);
  await go(1, '4takte');
  await go(0, 'takt');
  assert.deepEqual(await runs(), [], 'the waiting start was replaced by a stop: nothing ran');
  await go(1, 'takt');              // beat 20
  steht(21);
  await go(2, '4takte');            // waits for 32
  await go(3, 'takt');              // 24, instead of it
  assert.deepEqual(await runs(), [[[[1, 20], [3, 24]], null]]);
  steht(25);
  await go(0, '4takte');            // a stop waits for 32
  await go(2, 'takt');              // 28, instead of it
  assert.deepEqual(await runs(), [[[[1, 20], [3, 24], [2, 28]], null]]);
});
