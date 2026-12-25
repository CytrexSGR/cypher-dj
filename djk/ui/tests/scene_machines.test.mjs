// Groove machines in live scenes and session setups: what a save holds, and what a load restores without tearing what sounds. Real in-process page
// server, the core is a log (receipts answered here), the clock is set by hand (120 BPM, 4 beats per bar), the launch mirror is fed by the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz, TEST_INSTANZ } from './support/instance.mjs';
import { pultContainerPfad } from '../../contract/pult.ts';
import { RB_PARAMETER, RB_EINHEITEN } from '../project/model.ts';
import { kanalStand } from '../project/machine_channel.ts';
import { aufbauOrdnerVorgabe } from '../paths.ts';

belegeTestInstanz();
process.env.CYPHERDJ_STRUDEL_ZEITLIMIT_MS = '30000';
const CYPHER = { 'x-djk-quelle': 'cypher' };
const CUTOFF = RB_PARAMETER.indexOf('cutoff');
const UNITS = Array.from({ length: RB_EINHEITEN }, (_, i) => i + 1);
const SLOTS = [1, 2];
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const bis = async (f, ms = 20000) => { const t0 = Date.now(); while (!(await f())) { if (Date.now() - t0 > ms) return false; await warte(10); } return true; };
const zelle = (name, ton) => ({ name, farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton, vel: 100 }] });

let port = 0;
async function setup(t) {
  const s = await echterServer(t, 'scm', port++);
  s.o.warteQuittung = async () => ({ status: 1, grund: '' });
  const clock = (beat) => { s.o.kern.uhr = { beat, bpm: 120, mono_ns: 0 }; s.o.maschine.ereignis('/uhr', { beat, bpm: 120 }); };
  clock(16);
  assert.equal((await s.post('/live/oeffnen', {})).code, 200);
  for (const strip of pultContainerPfad) s.o.stand.regler[`${strip}/fader`] = -200;   // every strip closed
  const ok = async (pfad, d, kopf) => { const r = await s.post(pfad, d, kopf); assert.equal(r.code, 200, `${pfad} ${JSON.stringify(r.j)}`); return r.j; };
  const open = (strip, db = 0) => { s.o.stand.regler[`${strip}/fader`] = db; };
  const units = (platz = 1) => {
    const p = s.projekt(), g = p.gruppen.find((x) => x.id === p.plaetze[platz - 1].gruppe);
    return p.spuren.filter((x) => x.ausgang?.id === g?.id && x.mzellen);
  };
  const groupId = (platz = 1) => s.projekt().plaetze[platz - 1].gruppe;
  // a machine with the patterns 1 and 2 on both units; `base` makes its notes its own
  const machine = async (platz = 1, base = 36) => {
    await ok('/maschine/neu', { platz, typ: 'rb338' });
    for (const spur of UNITS) for (const slot of SLOTS) await ok('/maschine/zelle', { platz, spur, slot, zelle: zelle(`P${slot}`, base + slot + 2 * spur) });
  };
  const mirror = (platz, unit, muster) => s.o.maschine.ereignis('/zustand/zelle', { spur: units(platz)[unit - 1].id, zelle: muster, ab_beat: 0, wartend: -1, wartend_ab: 0, verwaist: 0 });
  const running = (platz, ...muster) => muster.forEach((m, i) => mirror(platz, i + 1, m));
  const knob = (platz, spur, wert) => ok('/maschine/live', { platz, spur, param: 'cutoff', wert });
  const save = (name, aktion = 'sichern') => ok('/szene', { aktion, name }, CYPHER);
  const load = (name, extra = {}) => ok('/szene', { aktion: 'laden', name, ...extra }, CYPHER);
  const sent = (adresse) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === adresse).map((z) => z.felder);
  const starts = () => sent('/k/arr/zelle_start').map((f) => [f.spur, f.zelle, f.ab_beat]);
  const stops = () => sent('/k/arr/zelle_stopp').map((f) => [f.spur, f.ab_beat]);
  const cutoffs = () => sent('/k/arr/geraet_wert').filter((f) => f.param === CUTOFF).map((f) => [f.spur, Math.round(f.wert * 100) / 100]);
  // inside the send window of a load taken at beat 16 (anchor 20): launches go out from 18, knobs from 20
  const untouched = async () => {
    clock(18.5); await warte(100); clock(20.2); await warte(100);
    assert.deepEqual([starts(), stops(), sent('/k/arr/geraet_wert')], [[], [], []]);
  };
  const stored = (name) => JSON.parse(fs.readFileSync(path.join(s.o.proj.zugang.offen().ordner, 'szenen', `${name}.json`), 'utf8'));
  const cellsOf = (platz) => units(platz).map((u) => u.mzellen.map((z) => (z ? [z.name, z.noten.map((n) => n.ton)] : null)));
  return { ...s, clock, ok, open, units, groupId, machine, mirror, running, knob, save, load, sent, starts, stops, cutoffs, untouched, stored, cellsOf };
}
const entry = (r, platz) => r.machines.find((m) => m.platz === platz);

test('saving says in one sentence what it holds of the machines; a scene without machines says so', async (t) => {
  const s = await setup(t);
  const empty = await s.save('empty');
  assert.equal(empty.machines_text, 'Holds no machine.');
  assert.deepEqual(s.stored('empty').machines, {});
  await s.machine(1);
  await s.machine(5);
  s.running(1, 1, 1);
  await s.knob(1, 1, 0.3);
  const r = await s.save('drop');
  assert.equal(r.machines_text, 'Holds 2 machines with patterns, knobs and strips: place 1 RB-338 on pattern 1 (4 cells), place 5 RB-338 stopped (4 cells).');
  const shown = await s.ok('/szene', { aktion: 'zeige', name: 'drop' }, { ...CYPHER, 'x-djk-aktion': 'zeige' });
  const m = shown.szene.machines['1'];
  assert.equal(m.box, undefined, 'the stored copy of the machine is not spelled out');
  assert.deepEqual([m.typ, m.cells, m.units.map((u) => u.muster)], ['rb338', 4, [1, 1]]);
  assert.equal(m.units[0].werte.cutoff, 0.3);
});

test('a machine with one stored cell is counted as "1 cell"', async (t) => {
  const s = await setup(t);
  await s.ok('/maschine/neu', { platz: 1, typ: 'rb338' });
  await s.ok('/maschine/zelle', { platz: 1, spur: 1, slot: 1, zelle: zelle('P1', 36) });
  const r = await s.save('one');
  assert.match(r.machines_text, /place 1 RB-338 stopped \(1 cell\)\.$/);
});

test('what lies and runs as saved keeps running: no write, no launch, no knob', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 1);
  await s.knob(1, 1, 0.3);
  await s.save('a');
  s.log.length = 0;
  const rev = s.projekt().rev;
  const r = await s.load('a');
  assert.deepEqual(r.machines, [{ platz: 1, action: 'kept' }]);
  assert.deepEqual(r.ausgelassen, []);
  assert.equal(s.projekt().rev, rev);
  await s.untouched();
});

test('another pattern and a turned knob come back on the next downbeat, not before', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 1);
  await s.knob(1, 1, 0.3);
  await s.save('a');
  s.running(1, 2, 2);
  await s.knob(1, 1, 0.9);
  s.log.length = 0;
  s.clock(16.5);
  const r = await s.load('a');
  assert.equal(r.anker_takt, 6);
  assert.deepEqual(entry(r, 1), { platz: 1, action: 'kept', launch: [{ muster: 1 }], knobs: 1 });
  await warte(80);
  assert.deepEqual([s.starts(), s.cutoffs()], [[], []], 'nothing before the bar is near');
  s.clock(18.5);
  const [a, b] = s.units(1).map((u) => u.id);
  assert.ok(await bis(() => s.starts().length === 2));
  assert.deepEqual(s.starts(), [[a, 1, 20], [b, 1, 20]]);
  assert.deepEqual(s.cutoffs(), [], 'a knob waits for the downbeat itself');
  s.clock(20.2);
  assert.ok(await bis(() => s.cutoffs().length >= 1));
  assert.deepEqual(s.cutoffs(), [[a, 0.3]]);
});

test('only the unit that differs is launched; the other one plays on', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 1);
  await s.save('a');
  s.running(1, 1, 2);
  s.log.length = 0;
  s.clock(16.5);
  const r = await s.load('a');
  assert.deepEqual(entry(r, 1).launch, [{ einheit: 2, muster: 1 }]);
  s.clock(18.5);
  const b = s.units(1)[1].id;
  assert.ok(await bis(() => s.starts().length >= 1));
  await warte(80);
  assert.deepEqual(s.starts(), [[b, 1, 20]]);
  assert.deepEqual(s.stops(), []);
});

test('a machine that was taken away is put back with patterns, strips and knobs, then launched', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  await s.machine(5);
  s.running(1, 2, 2);
  s.running(5, 1, 1);
  await s.knob(1, 1, 0.3);
  await s.ok('/maschine/kanal', { platz: 1, ziel: 1, fader_db: -6 });
  const cells = [s.cellsOf(1), s.cellsOf(5)];
  await s.save('a');
  await s.ok('/maschine/leeren', { platz: 1 });
  await s.ok('/maschine/leeren', { platz: 5 });
  s.log.length = 0;
  s.clock(16.5);
  const r = await s.load('a');
  assert.deepEqual(r.machines.map((m) => [m.platz, m.action]), [[1, 'placed'], [5, 'placed']], JSON.stringify(r));
  assert.deepEqual([s.cellsOf(1), s.cellsOf(5)], cells);
  assert.equal(kanalStand(s.projekt(), 1, 1).fader_db, -6);
  s.clock(18.5);
  assert.ok(await bis(() => s.starts().length === 4));
  assert.deepEqual(s.starts().map((x) => [x[1], x[2]]).sort(), [[1, 20], [1, 20], [2, 20], [2, 20]]);
  s.clock(20.2);
  assert.ok(await bis(() => s.cutoffs().some((x) => x[1] === 0.3)), JSON.stringify(s.cutoffs()));
});

test('a sounding place is never replaced: the load names it and leaves it whole; closed, it is swapped and the old machine kept as a box', async (t) => {
  const s = await setup(t);
  await s.machine(1, 36);
  s.running(1, 1, 1);
  await s.save('a');
  await s.ok('/maschine/leeren', { platz: 1 });
  await s.machine(1, 60);
  const other = s.groupId(1), cells = s.cellsOf(1);
  s.open('deck/1');
  s.running(1, 2, 2);
  s.log.length = 0;
  const rev = s.projekt().rev;
  const r = await s.load('a');
  assert.deepEqual(entry(r, 1), { platz: 1, action: 'refused' });
  const left = r.ausgelassen.find((x) => x.ziel === 'maschine/1');
  assert.equal(left.grund, 'platz_offen', JSON.stringify(r.ausgelassen));
  assert.match(left.text, /place 1 .*deck\/1 is open/);
  assert.ok(!r.regler.some((p) => p.startsWith('deck/1/')), 'the strip of a refused place is left alone: ' + JSON.stringify(r.regler));
  assert.equal(s.projekt().rev, rev);
  assert.equal(s.groupId(1), other);
  assert.deepEqual(s.cellsOf(1), cells);
  await s.untouched();

  s.open('deck/1', -200);
  s.clock(32.5);
  const again = await s.load('a');
  assert.equal(entry(again, 1).action, 'replaced', JSON.stringify(again));
  assert.notEqual(s.groupId(1), other);
  assert.equal(s.cellsOf(1)[0][0][1][0], 39, 'the patterns of the scene');
  const boxes = (await (await fetch(`${s.url}/maschine/boxen`)).json()).boxen;
  assert.ok(boxes.some((b) => /\(removed\)$/.test(b.name)), JSON.stringify(boxes));
});

test('a sounding machine the scene does not have stays, and the load names it', async (t) => {
  const s = await setup(t);
  await s.save('none');
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 1);
  s.log.length = 0;
  const r = await s.load('none');
  assert.deepEqual(entry(r, 1), { platz: 1, action: 'refused' });
  assert.match(r.ausgelassen.find((x) => x.ziel === 'maschine/1').text, /place 1 .*no machine/);
  assert.ok(s.groupId(1));
  await s.untouched();
});

test('patterns edited since the save come back in place: same machine, no relaunch', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 1);
  const cells = s.cellsOf(1), group = s.groupId(1);
  await s.save('a');
  await s.ok('/maschine/zelle', { platz: 1, spur: 1, slot: 1, zelle: zelle('edited', 70) });
  await s.ok('/maschine/zelle', { platz: 1, spur: 2, slot: 5, zelle: zelle('new', 71) });
  s.log.length = 0;
  const r = await s.load('a');
  assert.deepEqual(entry(r, 1), { platz: 1, action: 'updated' });
  assert.deepEqual(s.cellsOf(1), cells);
  assert.equal(s.groupId(1), group);
  await s.untouched();
});

test('the strips of a machine that keeps playing move on the downbeat', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 1);
  await s.save('a');
  await s.ok('/maschine/kanal', { platz: 1, ziel: 2, mute: true });
  s.clock(16.5);
  const r = await s.load('a');
  assert.deepEqual(entry(r, 1), { platz: 1, action: 'kept', strips: 1 });
  s.clock(19.5); await warte(120);
  assert.equal(kanalStand(s.projekt(), 1, 2).mute, true, 'not before the bar');
  s.clock(20.2);
  assert.ok(await bis(() => kanalStand(s.projekt(), 1, 2).mute === false));
});

test('a knob alone rides back over the bars of the load, a saved stop stops on the downbeat', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 0);
  await s.knob(1, 1, 0.2);
  await s.save('a');
  s.running(1, 1, 2);
  await s.knob(1, 1, 0.8);
  s.log.length = 0;
  s.clock(16.5);
  const r = await s.load('a', { takte: 2 });
  assert.deepEqual(entry(r, 1), { platz: 1, action: 'kept', launch: [{ einheit: 2, muster: 0 }], knobs: 1 });
  s.clock(18.5);
  const b = s.units(1)[1].id;
  assert.ok(await bis(() => s.stops().length === 1));
  assert.deepEqual(s.stops(), [[b, 20]]);
  assert.deepEqual(s.cutoffs(), []);
  s.clock(24);
  assert.ok(await bis(() => s.cutoffs().length >= 1));
  assert.ok(Math.abs(s.cutoffs()[0][1] - 0.5) <= 0.06, `half way: ${s.cutoffs()[0][1]}`);
  s.clock(28.5);
  assert.ok(await bis(() => s.cutoffs().at(-1)[1] === 0.2), JSON.stringify(s.cutoffs()));
});

test('a running chain is stored and started again', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  await s.ok('/maschine/start', { platz: 1, kette: SLOTS });
  s.running(1, 1, 1);
  await s.save('a');
  await s.ok('/maschine/start', { platz: 1, muster: 2 });
  s.running(1, 2, 2);
  s.log.length = 0;
  s.clock(32.5);
  const r = await s.load('a');
  assert.deepEqual(entry(r, 1).launch, [{ muster: 1, kette: [1, 2] }]);
  s.clock(34.5);
  assert.ok(await bis(() => s.starts().length >= 2));
  assert.deepEqual(s.starts().slice(0, 2).map((x) => [x[1], x[2]]), [[1, 36], [1, 36]]);
  const stand = await (await fetch(`${s.url}/maschine/stand`)).json();
  assert.deepEqual(stand['1'].kette.muster, [1, 2]);
});

// "place 2 stays as it is, its strip too": the effects on that strip are part of the strip. What the load takes off elsewhere, it says.
for (const [db, action] of [[0, 'refused'], [-200, 'left']]) {
  test(`a load leaves the effects of a place it ${action} and names the ones it takes off elsewhere`, async (t) => {
    const s = await setup(t);
    s.o.setzeGraphenGeladen({ 'deck/1': 'fx-a' });
    s.o.stand.regler['deck/2.3/on'] = 1;
    await s.save('a');
    await s.machine(2);
    s.open('deck/2', db);
    s.running(2, 1, 1);
    const kept = { 'deck/2': 'fx-b', 'deck/2.3': 'fx-c' };
    s.o.setzeGraphenGeladen({ 'deck/1': 'fx-a', ...kept, 'fx/3': 'fx-tape-dub', 'erz/5': 'dub-siren' });
    s.o.stand.regler['deck/2.3/on'] = 0;
    const writes = [];
    s.o.graphSetzen = async (d) => { writes.push([d.kanal, d.name]); return { code: 200, j: { ok: true } }; };
    const r = await s.load('a');
    assert.equal(entry(r, 2).action, action, JSON.stringify(r));
    assert.deepEqual(writes.sort(), [['erz/5', ''], ['fx/3', '']], JSON.stringify(r));
    assert.ok(!r.regler.some((p) => p.startsWith('deck/2')), `no row of the kept strip or its slots moves: ${JSON.stringify(r.regler)}`);
    assert.deepEqual(r.graphen, [], 'nothing was loaded');
    assert.deepEqual(r.graphen_entfernt.map((x) => [x.kanal, x.name]).sort(), [['erz/5', 'dub-siren'], ['fx/3', 'fx-tape-dub']]);
    assert.ok(r.graphen_entfernt.every((x) => typeof x.titel === 'string' && x.titel !== ''), JSON.stringify(r.graphen_entfernt));
  });
}

test('a machine that runs behind a closed strip and is not in the scene keeps its strip closed', async (t) => {
  const s = await setup(t);
  s.open('deck/1', -3);
  await s.save('none');
  s.open('deck/1', -200);
  await s.machine(1);
  s.running(1, 1, 1);
  const r = await s.load('none');
  assert.deepEqual(entry(r, 1), { platz: 1, action: 'left' });
  assert.ok(!r.regler.includes('deck/1/fader'), JSON.stringify(r.regler));
  assert.deepEqual(r.ausgelassen, []);
});

test('a launch a track still holds for the same bar is named when a load replaces it', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 1);
  await s.save('a');
  s.running(1, 2, 2);
  s.clock(16.5);
  await s.ok('/spur', { spur: { name: 'drop', fahrten: [{ ziel: 'maschine/1/muster', ab_takt: 1, nach: 2 }] }, anker_takt: 6 }, CYPHER);
  const r = await s.load('a');
  assert.deepEqual(r.replaced, [{ platz: 1, muster: 2, takt: 6, spuren: UNITS, track: 'drop' }]);
});

test('a second load before the bar takes back the launches the first one still holds', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 2, 2);
  await s.save('two');
  s.running(1, 1, 1);
  await s.save('one');
  s.log.length = 0;
  s.clock(16.5);
  assert.deepEqual(entry(await s.load('two'), 1).launch, [{ muster: 2 }]);
  assert.deepEqual(entry(await s.load('one'), 1), { platz: 1, action: 'kept' });
  s.clock(18.5); await warte(150);   // inside the window in which the first load's launch would go out
  assert.deepEqual([s.starts(), s.stops()], [[], []]);
});

test('plan tells what a load would do with the machines and writes nothing', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.running(1, 1, 1);
  await s.save('a');
  s.running(1, 2, 2);
  s.log.length = 0;
  const rev = s.projekt().rev;
  const r = await s.ok('/szene', { aktion: 'plan', name: 'a' }, { ...CYPHER, 'x-djk-aktion': 'plan' });
  assert.deepEqual(r.machines, [{ platz: 1, action: 'kept', launch: [{ muster: 1 }] }]);
  assert.equal(s.projekt().rev, rev);
  await s.ok('/maschine/zelle', { platz: 1, spur: 1, slot: 5, zelle: zelle('new', 71) });
  s.running(1, 1, 1);
  const edited = await s.ok('/szene', { aktion: 'plan', name: 'a' }, { ...CYPHER, 'x-djk-aktion': 'plan' });
  assert.deepEqual(edited.machines, [{ platz: 1, action: 'updated' }], 'an edited machine that runs as stored is not launched');
  await s.untouched();
});

test('a scene saved without machines loads as before', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.running(1, 1, 1);
  await s.save('a');
  const datei = path.join(s.o.proj.zugang.offen().ordner, 'szenen', 'a.json');
  const old = s.stored('a');
  delete old.machines;
  fs.writeFileSync(datei, JSON.stringify(old));
  s.running(1, 2, 2);
  s.open('deck/1');
  s.log.length = 0;
  const r = await s.load('a');
  assert.equal(r.machines, undefined);
  assert.ok(r.regler.includes('deck/1/fader'), JSON.stringify(r.regler));
  s.clock(18.5); await warte(150);
  assert.deepEqual([s.starts(), s.stops()], [[], []]);
});

test('a session setup holds the machines too', async (t) => {
  const ordner = aufbauOrdnerVorgabe(TEST_INSTANZ);
  const clean = () => fs.rmSync(ordner, { recursive: true, force: true });
  clean();
  t.after(clean);
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1', -4);
  s.running(1, 2, 2);
  const saved = await s.ok('/aufbau', { aktion: 'sichern', name: 'set' }, CYPHER);
  assert.match(saved.machines_text, /^Holds 1 machine .*place 1 RB-338 on pattern 2/);
  const shown = await s.ok('/aufbau', { aktion: 'zeige', name: 'set' }, { ...CYPHER, 'x-djk-aktion': 'zeige' });
  assert.equal(shown.aufbau.szene.machines['1'].box, undefined);
  await s.ok('/maschine/leeren', { platz: 1 });
  s.open('deck/1', -200);
  s.log.length = 0;
  s.clock(16.5);
  const r = await s.ok('/aufbau', { aktion: 'laden', name: 'set' }, CYPHER);
  assert.equal(entry(r, 1).action, 'placed', JSON.stringify(r));
  assert.deepEqual(r.kanaele.map((k) => [k.kanal, k.nach]), [['deck/1', -4]]);
  s.clock(18.5);
  assert.ok(await bis(() => s.starts().length === 2));
  assert.deepEqual(s.starts().map((x) => [x[1], x[2]]), [[2, 20], [2, 20]]);
});

test('before a silence a running machine counts as sound; a second silence keeps that snapshot', async (t) => {
  const s = await setup(t);
  assert.equal((await s.save('_vor_stille')).geschrieben, false);
  await s.machine(1);
  s.running(1, 1, 1);
  assert.match((await s.save('_vor_stille')).machines_text, /on pattern 1/);
  assert.equal((await s.save('_vor_stille')).grund, 'schon_still');
  s.running(1, 2, 2);
  assert.match((await s.save('_vor_stille')).machines_text, /on pattern 2/);
});

test('a silence over a section without streams stores that section, not the streams and faders of an earlier one', async (t) => {
  for (const change of ['machines', 'fader', 'knob']) {
    const s = await setup(t);
    await s.machine(1);
    await s.machine(5);
    s.open('deck/1', -8);
    s.running(1, 1, 1);
    s.running(5, 1, 1);
    await s.ok('/strudel', { strom: 2, text: 's("hh*8")' });
    await s.save('_vor_stille');
    await s.ok('/strudel', { strom: 2, text: 'silence' });
    assert.equal((await s.save('_vor_stille')).grund, 'schon_still', `${change}: the silence alone changes nothing`);
    // later: something else sounds, without streams
    if (change === 'machines') { s.running(5, 0, 0); s.running(1, 2, 2); }
    if (change === 'fader') s.open('deck/1', -20);
    if (change === 'knob') await s.ok('/maschine/live', { platz: 1, spur: 1, param: 'cutoff', wert: 0.11 });
    await s.save('_vor_stille');
    const kept = s.stored('_vor_stille');
    assert.notEqual(kept.muster['2'], 's("hh*8")', `${change}: ${JSON.stringify(kept.muster)}`);
    assert.equal(kept.regler['deck/1/fader'], change === 'fader' ? -20 : -8, change);
    assert.deepEqual(['1', '5'].map((p) => kept.machines[p].units.map((u) => u.muster)),
      change === 'machines' ? [UNITS.map(() => 2), UNITS.map(() => 0 || null)] : [UNITS.map(() => 1), UNITS.map(() => 1)], change);
    assert.equal(s.stored('_vor_stille-1').muster['2'], 's("hh*8")', 'the older picture is one step down');
    assert.equal((await s.save('_vor_stille')).grund, 'schon_still', 'nothing new since');
  }
});

test('a load opens a closed machine strip over one bar, also with takte 0', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1', -3);
  s.running(1, 1, 1);
  await s.save('a');
  s.open('deck/1', -200);
  s.log.length = 0;
  s.clock(16.5);
  const r = await s.load('a');
  assert.ok(r.regler.includes('deck/1/fader'), JSON.stringify(r));
  assert.deepEqual(r.ausgelassen, []);
  const move = s.sent('/k/teil').find((f) => f.pfad === 'deck/1/fader');
  assert.deepEqual([move.ab_beat, move.dauer_beats, move.nach], [20, 4, -3]);
});

test('a load names the running tracks that still hold targets on the restored machines', async (t) => {
  const s = await setup(t);
  await s.machine(1);
  s.open('deck/1');
  s.running(1, 1, 1);
  await s.save('a');
  assert.equal((await s.load('a')).hinweise, undefined);
  s.clock(20.2);
  await s.ok('/spur', { spur: { name: 'weg', fahrten: [{ ziel: 'maschine/1/muster', ab_takt: 1, nach: 0 }] }, anker_takt: 20 }, CYPHER);
  const r = await s.load('a');
  assert.match((r.hinweise ?? []).join(' '), /track weg is still running .*place 1.*spur_stopp/, JSON.stringify(r));
});
