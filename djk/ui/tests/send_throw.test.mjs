// Held send throws: a learned button or pad on `modul/throw/<strip>/send/<n>` opens that send while it is held and puts it back on release.
// Part 1: the names and paths. Part 2: the forwarder against a fake control table (no sockets).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { THROW_PATHS, THROW_LEVEL_DB, throwTarget, throwName, SendThrows } from '../areas/lernziele/send_throw.ts';
import { deskArea } from '../areas/desk/area.ts';
import { HandRows } from '../hand_rows.ts';
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { eintragsArt, zielArt } from '../areas/learn/targets.ts';

const later = () => new Promise((r) => setTimeout(r, 5));

// A fake control table: values by core path, every write recorded; `slow` holds the answer of a write back until released.
function desk(start = {}) {
  const values = { ...start }, writes = [];
  return {
    values, writes,
    access: { lies: (p) => values[p], setze: async (p, v) => { writes.push([p, v]); await later(); values[p] = v; return true; } },
  };
}

test('one target per strip and send, a button or pad target (held), named for people', () => {
  assert.ok(THROW_PATHS.includes('modul/throw/deck/1/send/3'));
  assert.ok(THROW_PATHS.includes('modul/throw/loops/1/send/1'));
  assert.ok(THROW_PATHS.includes('modul/throw/place/8/send/4'));
  assert.equal(new Set(THROW_PATHS).size, THROW_PATHS.length);
  assert.equal(throwTarget('modul/throw/pad/2/send/2'), 'pad/2/send/2');
  assert.equal(throwTarget('modul/throw/deck/9/send/1'), null);
  assert.equal(throwTarget('modul/throw/deck/1/fader'), null);
  assert.equal(throwTarget('deck/1/send/1'), null);
  assert.equal(throwName('modul/throw/deck/1/send/3'), 'Throw A into send 3 (held)');
  assert.equal(throwName('modul/throw/loops/1/send/1'), 'Throw loop player into send 1 (held)');
  assert.equal(throwName('modul/A/blend/drums'), null);
  assert.equal(zielArt('modul/throw/deck/1/send/3'), 'aktion');
  assert.equal(zielArt('modul/throw/deck/1/send/9'), null);
  assert.equal(eintragsArt('aktion', 'note'), 'taste');
  assert.equal(eintragsArt('aktion', 'cc'), 'taste');
});

test('the DJ view of the controller window lists the send throws: that is where a throw from a deck is looked for', async () => {
  const { zielZeilen } = await import('../public/register_view.js');
  const ziele = THROW_PATHS.map((pfad) => ({ pfad, art: 'aktion', name: throwName(pfad) }));
  const rows = zielZeilen(ziele, { geraete: [] }, { sicht: 'dj' });
  assert.deepEqual(rows.map((z) => z.pfad), [...THROW_PATHS]);
  assert.equal(rows[0].modul, 'Send throws');
});

test('press opens the send, release puts it back where it was', async () => {
  const d = desk({ 'deck/1/send/3': -18 });
  const t = new SendThrows({ zugang: () => d.access, log: () => undefined });
  t.behandle('modul/throw/deck/1/send/3', 1);
  t.behandle('modul/throw/deck/1/send/3', 0);
  await t.leer();
  assert.deepEqual(d.writes, [['deck/1/send/3', THROW_LEVEL_DB], ['deck/1/send/3', -18]]);
});

test('a send nothing is known about goes back to off; a second press of a held send keeps the first value', async () => {
  const d = desk();
  const t = new SendThrows({ zugang: () => d.access, log: () => undefined });
  t.behandle('modul/throw/pad/1/send/1', 1);
  await t.leer();
  t.behandle('modul/throw/pad/1/send/1', 1);   // a lost release, or a second key on the same send
  t.behandle('modul/throw/pad/1/send/1', 0);
  await t.leer();
  // the second press opens the send again (it may have been turned down meanwhile); the value to return to stays the one from before the first press
  assert.deepEqual(d.writes, [['pad/1/send/1', THROW_LEVEL_DB], ['pad/1/send/1', THROW_LEVEL_DB], ['pad/1/send/1', -200]]);
  t.behandle('modul/throw/pad/1/send/1', 0);   // a release without a press writes nothing
  await t.leer();
  assert.equal(d.writes.length, 3);
});

test('a fast second throw does not remember the open send as the resting value', async () => {
  const d = desk({ 'deck/2/send/2': -30 });
  const stale = { ...d.access, lies: () => 0 };   // the core's report still says "open"
  let access = d.access;
  const t = new SendThrows({ zugang: () => access, log: () => undefined });
  t.behandle('modul/throw/deck/2/send/2', 1);
  t.behandle('modul/throw/deck/2/send/2', 0);
  await t.leer();
  access = stale;
  t.behandle('modul/throw/deck/2/send/2', 1);
  t.behandle('modul/throw/deck/2/send/2', 0);
  await t.leer();
  assert.equal(d.writes.at(-1)[1], -30);
});

test('two sends can be held at once', async () => {
  const d = desk({ 'deck/1/send/1': -200, 'deck/2/send/1': -6 });
  const t = new SendThrows({ zugang: () => d.access, log: () => undefined });
  t.behandle('modul/throw/deck/1/send/1', 1);
  t.behandle('modul/throw/deck/2/send/1', 1);
  t.behandle('modul/throw/deck/1/send/1', 0);
  await t.leer();
  assert.equal(d.values['deck/1/send/1'], -200);
  assert.equal(d.values['deck/2/send/1'], 0);
  t.behandle('modul/throw/deck/2/send/1', 0);
  await t.leer();
  assert.equal(d.values['deck/2/send/1'], -6);
});

test('a release the core did not carry out is logged and kept: the next greeting of the core puts the send back', async () => {
  const d = desk({ 'deck/1/send/1': -18 }), lines = [], later_ = [];
  let taken = true;
  const access = { lies: d.access.lies, setze: async (p, v) => (taken ? d.access.setze(p, v) : false) };
  const t = new SendThrows({ zugang: () => access, log: (z) => lines.push(z.typ), spaeter: (f) => later_.push(f) });
  t.behandle('modul/throw/deck/1/send/1', 1);
  await t.leer();
  taken = false;
  t.behandle('modul/throw/deck/1/send/1', 0);
  await t.leer();
  assert.deepEqual(lines, ['throw_refused']);
  taken = true;
  t.willkommen();
  for (const f of later_.splice(0)) f();
  await t.leer();
  assert.equal(d.values['deck/1/send/1'], -18, 'the send does not stay open');
});

// The dub desk (its echo key) and a learned throw on one send, over one fake core that reports every write back.
function deskAndThrows() {
  const values = { 'deck/1/send/4': -30 }, hand = new HandRows();
  let area;
  const report = (p, v) => { values[p] = v; area.ereignis('/e/regler', { pfad: p, wert: v, halter: 'andreas' }); };
  const ctx = {
    sende: (address, f) => { if (address === '/k/teil') report(f.pfad, f.nach); return 1; },
    quelle: () => 'andreas', kiGestoppt: () => false, verteile: () => undefined, log: () => undefined, warteQuittung: async () => null, projekt: () => null,
    baukasten: { geladen: () => ({ 'fx/4': 'fx-echo' }), setzeGraph: async () => ({ code: 200, j: { ok: true } }), autoAus: () => false, graphHash: () => null },
  };
  area = deskArea(ctx, { hand, fx3Assigned: () => false, later: () => ({}), cancel: () => undefined });
  report('deck/1/send/4', -30);
  const throws = new SendThrows({ hand, zugang: () => ({ lies: (p) => values[p], setze: async (p, v) => { report(p, v); return true; } }), log: () => undefined });
  const act = {
    key: async (down) => area.hold('apc20', down ? [{ kind: 'echo', at: 'A' }] : []),
    pad: async (down) => { throws.behandle('modul/throw/deck/1/send/4', down ? 1 : 0); await throws.leer(); },
  };
  return { values, act };
}

test('a desk echo key and a learned throw on the same send share the value from before: it closes again in every order', async () => {
  for (const [first, second] of [['key', 'pad'], ['pad', 'key']]) for (const [early, late] of [['key', 'pad'], ['pad', 'key']]) {
    const x = deskAndThrows(), order = `press ${first} then ${second}, release ${early} then ${late}`;
    await x.act[first](true);
    await x.act[second](true);
    assert.equal(x.values['deck/1/send/4'], 0, order);
    await x.act[early](false);
    assert.equal(x.values['deck/1/send/4'], 0, `still held: ${order}`);
    await x.act[late](false);
    assert.equal(x.values['deck/1/send/4'], -30, order);
  }
});

test('the forwarder hands press and release of a throw target to the throws, not to the stem blend', async () => {
  const d = desk({ 'deck/1/send/2': -12 });
  let blends = 0;
  const w = new LernzielWeiterleitung({ throws: () => d.access, blend: () => ({ greife: () => { blends++; return true; } }), log: () => undefined });
  w.ereignis('/e/seitenziel', { ziel: 'modul/throw/deck/1/send/2', wert: 1, quelle: 1, sample: 0, beat: 0 });
  w.ereignis('/e/seitenziel', { ziel: 'modul/throw/deck/1/send/2', wert: 0, quelle: 1, sample: 0, beat: 0 });
  await w.throwsIdle();
  assert.deepEqual(d.writes, [['deck/1/send/2', 0], ['deck/1/send/2', -12]]);
  assert.equal(blends, 0);
  assert.equal(w.zaehler().ausgefuehrt, 1);
});

// The page server restarts while a pad is held: the value from before is kept in a file, and the new life closes what nobody closed.
function restarted(t, start) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'throws-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'throws_held.json'), d = desk(start), later_ = [];
  const life = () => new SendThrows({ zugang: () => d.access, log: () => undefined, datei: () => file, spaeter: (f) => later_.push(f) });
  return { d, file, life, settle: () => { for (const f of later_.splice(0)) f(); } };
}

test('released while the page server restarted: the new life puts the send back once the core has told its values', async (t) => {
  const x = restarted(t, { 'deck/1/send/1': -18 });
  const first = x.life();
  first.behandle('modul/throw/deck/1/send/1', 1);
  await first.leer();
  const second = x.life();   // the release was lost: no server heard it
  second.willkommen();
  assert.equal(x.d.writes.length, 1, 'nothing is written before the values are there');
  x.settle();
  await second.leer();
  assert.deepEqual(x.d.writes.at(-1), ['deck/1/send/1', -18]);
  assert.equal(fs.existsSync(x.file), false, 'nothing is held any more');
});

test('after a restart a press and release of the pad closes the send: the open value is not taken as the value from before', async (t) => {
  const x = restarted(t, {});
  const first = x.life();
  first.behandle('modul/throw/deck/1/send/1', 1);
  await first.leer();
  const second = x.life();
  second.behandle('modul/throw/deck/1/send/1', 1);
  second.behandle('modul/throw/deck/1/send/1', 0);
  await second.leer();
  assert.equal(x.d.values['deck/1/send/1'], -200);
  second.willkommen();
  x.settle();
  await second.leer();
  assert.equal(x.d.writes.length, 3, 'the settle has nothing left to do');
});

test('a send he moved himself after the restart is left alone', async (t) => {
  const x = restarted(t, { 'deck/1/send/1': -18 });
  const first = x.life();
  first.behandle('modul/throw/deck/1/send/1', 1);
  await first.leer();
  x.d.values['deck/1/send/1'] = -9;
  const second = x.life();
  second.willkommen();
  x.settle();
  await second.leer();
  assert.equal(x.d.values['deck/1/send/1'], -9);
  assert.equal(x.d.writes.length, 1);
});

test('a controller that is unplugged while its throw is held lets go; other inputs keep theirs', async () => {
  const d = desk({ 'deck/1/send/1': -18, 'deck/2/send/1': -12 });
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: () => undefined, throws: () => d.access });
  const there = (...inputs) => w.ereignis('/zustand/ein', { verbunden: inputs.reduce((m, n) => m | (1 << (7 + n)), 0) });
  const press = (ziel, quelle) => w.ereignis('/e/seitenziel', { ziel, wert: 1, quelle });
  there(1, 2);
  press('modul/throw/deck/1/send/1', 1);
  press('modul/throw/deck/2/send/1', 2);
  await w.throwsIdle();
  there(2);                                   // input 1 is gone: no release will come from it
  await w.throwsIdle();
  assert.equal(d.values['deck/1/send/1'], -18);
  assert.equal(d.values['deck/2/send/1'], THROW_LEVEL_DB, 'still held on input 2');
  there(2);                                   // nothing new is lost: nothing is written
  w.ereignis('/e/seitenziel', { ziel: 'modul/throw/deck/2/send/1', wert: 0, quelle: 2 });
  await w.throwsIdle();
  assert.equal(d.values['deck/2/send/1'], -12);
  assert.equal(d.writes.length, 4);
});
