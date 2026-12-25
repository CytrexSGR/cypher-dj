// The dub desk of the page server (areas/desk): momentary throws and drops on the existing sends and isolator kills. Fake core (the sent messages
// are collected), fake timers, no sockets, no audio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deskArea } from '../areas/desk/area.ts';
import { deskTarget, deskName, DESK_TARGETS } from '../areas/desk/targets.ts';
import { zielArt } from '../areas/learn/targets.ts';

const tick = () => new Promise((r) => setImmediate(r));

function setup({ loaded = {}, file, project = null, fx3Assigned = false } = {}) {
  const sent = [], graphs = { ...loaded }, loads = [], timers = [];
  let now = 1000, assigned = fx3Assigned;
  const ctx = {
    sende: (address, fields) => { sent.push([address, fields]); return sent.length; },
    quelle: () => 'andreas', kiGestoppt: () => false, verteile: () => undefined, log: () => undefined, warteQuittung: async () => null,
    projekt: () => project,
    baukasten: {
      geladen: () => ({ ...graphs }),
      setzeGraph: async (channel, name) => { loads.push([channel, name]); graphs[channel] = name; return { code: 200, j: { ok: true } }; },
      autoAus: () => false, graphHash: () => null,
    },
  };
  const area = deskArea(ctx, {
    ...(file ? { file: () => file } : {}), fx3Assigned: () => assigned, now: () => now,
    later: (f, ms) => { const t = { f, at: now + ms, dead: false }; timers.push(t); return t; }, cancel: (t) => { t.dead = true; },
  });
  const advance = (ms) => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter((t) => !t.dead && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      now = due.at; due.dead = true; due.f();
    }
    now = end;
  };
  const event = (a, f) => area.ereignis(a, f);
  const value = (pfad, wert, halter = 'andreas') => event('/e/regler', { pfad, wert, halter });
  // what the core was told since the last call, as {path: value}; the later write of a path wins
  let seen = 0;
  const writes = () => {
    const aus = {};
    for (const [a, f] of sent.slice(seen)) if (a === '/k/teil') aus[f.pfad] = f.nach;
    seen = sent.length;
    return aus;
  };
  const hold = (holds, hand = 'apc20') => area.hold(hand, holds);
  // a channel goes onto an FX unit, as the page server hears it: its own picture first, then the desk
  const assign = (einheit = 3) => { if (einheit === 3) assigned = true; event('/e/fx/zuweisung', { einheit, kanal: 'deck/1', an: 1 }); };
  return { area, sent, loads, graphs, advance, event, value, writes, hold, assign, get now() { return now; } };
}

test('targets: the grammar of the learnable desk paths, and what drives them', () => {
  assert.deepEqual(deskTarget('modul/desk/echo/A'), { art: 'grip', kind: 'echo', at: 'A' });
  assert.deepEqual(deskTarget('modul/desk/spring/bus3'), { art: 'grip', kind: 'spring', at: 'bus3' });
  assert.deepEqual(deskTarget('modul/desk/bass/all'), { art: 'grip', kind: 'bass', at: 'all' });
  assert.deepEqual(deskTarget('modul/desk/morph'), { art: 'morph' });
  assert.deepEqual(deskTarget('modul/desk/morph_a'), { art: 'store', slot: 'a' });
  for (const bad of ['modul/desk/echo/all', 'modul/desk/drums/A', 'modul/desk/echo/Z', 'modul/desk/echo', 'modul/A/blend/drums']) assert.equal(deskTarget(bad), null, bad);
  assert.equal(zielArt('modul/desk/echo/A'), 'aktion');
  assert.equal(zielArt('modul/desk/morph_b'), 'aktion');
  assert.equal(zielArt('modul/desk/morph'), 'regler');
  assert.equal(zielArt('modul/desk/echo/Z'), null);
  assert.match(deskName('modul/desk/echo/L'), /echo.*L/i);
  assert.ok(DESK_TARGETS.length > 40 && DESK_TARGETS.every((p) => p.length <= 47 && deskTarget(p)), 'all fit the 47 bytes of a mapping target');
});

test('a throw opens the send of the source into the echo return and release restores what was there', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.value('deck/1/send/4', -18);
  x.hold([{ kind: 'echo', at: 'A' }]);
  assert.deepEqual(x.writes(), { 'deck/1/send/4': 0 });
  const [, f] = x.sent.find(([a]) => a === '/k/teil');
  assert.deepEqual([f.quelle, f.dauer_beats, f.politik], ['andreas', 0, 1], 'and never dropped as too late');
  assert.ok(f.ab_beat >= 0 && f.ab_beat < 1e-3, 'at once');
  x.hold([]);
  assert.deepEqual(x.writes(), { 'deck/1/send/4': -18 });
});

test('a tap right after a tap restores the value from before the first, although the core has only reported the held one', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.hold([{ kind: 'echo', at: 'B' }]);
  x.value('deck/2/send/4', 0);          // the core reports the throw
  x.hold([]);
  assert.deepEqual(x.writes(), { 'deck/2/send/4': -200 });
  x.hold([{ kind: 'echo', at: 'B' }]);  // again, before the core has reported the restore
  x.hold([]);
  assert.equal(x.writes()['deck/2/send/4'], -200, 'the send must not stay open');
});

// The core refuses a set on a control at the same beat as a set that is still running there (I4, `ueberlappung`, measured: a fast ride lost its end).
test('every write of the desk has a beat of its own: a release right after the press is never refused', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.event('/uhr', { beat: 16.0, bpm: 120 });
  for (let n = 0; n < 3; n++) { x.hold([{ kind: 'echo', at: 'A' }, { kind: 'cut', at: 'B' }]); x.hold([]); }
  x.advance(400);                        // a press while a release for beat 17 is pending there
  x.hold([{ kind: 'cut', at: 'A' }]);
  x.hold([]);
  x.advance(50);
  x.hold([{ kind: 'cut', at: 'A' }]);
  const parts = x.sent.filter(([a]) => a === '/k/teil').map(([, f]) => `${f.pfad} @ ${f.ab_beat}`);
  assert.ok(parts.length > 20);
  assert.equal(new Set(parts).size, parts.length);
});

// Measured on the core: after twenty quick taps the send stood at -4.5 instead of -18, a value the core reported in the middle of a switching ramp.
test('a value on its way between the old and the held one is not read as the value from before', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.value('deck/1/send/4', -18, 'frei');
  const tap = () => { x.hold([{ kind: 'echo', at: 'A' }]); x.hold([]); return x.writes()['deck/1/send/4']; };
  assert.equal(tap(), -18);
  x.value('deck/1/send/4', -4.5, 'andreas');
  assert.equal(tap(), -18);
  // but where another hand has put it since, that is the value from before
  x.value('deck/1/send/4', -18, 'frei');
  x.area.handWrote('deck/1/send/4');                     // his mouse
  x.value('deck/1/send/4', -10, 'frei');
  assert.equal(tap(), -10);
  x.value('deck/1/send/4', -10, 'cypher');               // the agent
  x.value('deck/1/send/4', -7, 'frei');
  assert.equal(tap(), -7);
  x.value('deck/1/send/4', -5, 'mensch');                // his controller
  assert.equal(tap(), -5);
});

test('several at once; two grips on one path: the last release restores it', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.hold([{ kind: 'bass', at: 'C' }, { kind: 'cut', at: 'C' }, { kind: 'echo', at: 'L' }]);
  assert.deepEqual(x.writes(), { 'pad/1/kill/tief': 1, 'pad/1/kill/mitte': 1, 'pad/1/kill/hoch': 1, 'loops/1/send/4': 0 });
  x.hold([{ kind: 'bass', at: 'C' }]);   // cut and echo let go
  assert.deepEqual(x.writes(), { 'pad/1/kill/mitte': 0, 'pad/1/kill/hoch': 0, 'loops/1/send/4': -200 }, 'the low band stays killed');
  x.hold([]);
  assert.deepEqual(x.writes(), { 'pad/1/kill/tief': 0 });
});

test('bass out everywhere kills the low band of all nine strips and leaves a kill he had set on', async () => {
  const x = setup();
  x.value('deck/2/kill/tief', 1, 'mensch');
  x.hold([{ kind: 'bass', at: 'all' }]);
  const w = x.writes();
  assert.equal(Object.keys(w).length, 9);
  assert.ok(Object.values(w).every((v) => v === 1));
  assert.ok(x.sent.some(([a, f]) => a === '/k/hand/frei' && f.pfade.split(',').includes('deck/2/kill/tief')), 'a row the hand holds is released first');
  x.hold([]);
  const r = x.writes();
  assert.equal(r['deck/2/kill/tief'], 1, 'it was killed before');
  assert.equal(r['deck/1/kill/tief'], 0);
});

test('drops released shortly before a beat wait for the beat, throws never wait', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.event('/uhr', { beat: 16.0, bpm: 120 });
  x.hold([{ kind: 'cut', at: 'A' }, { kind: 'echo', at: 'A' }]);
  x.writes();
  x.advance(400);                        // beat 16.8: the next beat is 0.2 beats (100 ms) away
  x.hold([]);
  assert.deepEqual(x.writes(), { 'deck/1/send/4': -200 }, 'the throw ends at once, the cut waits');
  x.advance(200);
  const w = x.writes();
  assert.equal(w['deck/1/kill/tief'], 0);
  const last = x.sent.filter(([a]) => a === '/k/teil').at(-1)[1];
  assert.ok(Math.abs(last.ab_beat - 17) < 1e-3, 'on the beat itself');
  x.hold([{ kind: 'cut', at: 'A' }]);
  x.writes();
  x.advance(100);                        // early in a beat: at once
  x.hold([]);
  assert.equal(x.writes()['deck/1/kill/tief'], 0);
});

test('a drop pressed again while its release waits stays dropped', async () => {
  const x = setup();
  x.event('/uhr', { beat: 16.0, bpm: 120 });
  x.hold([{ kind: 'cut', at: 'A' }]);
  x.advance(400);
  x.hold([]);
  x.hold([{ kind: 'cut', at: 'A' }]);
  x.writes();
  x.advance(1000);
  x.hold([{ kind: 'cut', at: 'A' }]);
  assert.deepEqual(x.writes(), {}, 'nothing was released');
});

test('a drop pressed again when its release for the beat is already on its way is still out after that beat', async () => {
  const x = setup();
  x.event('/uhr', { beat: 16.0, bpm: 120 });
  x.hold([{ kind: 'cut', at: 'A' }]);
  x.advance(400);                       // beat 16.8
  x.hold([]);
  x.advance(50);                        // the release for beat 17 is sent, the beat is not there yet
  assert.equal(x.writes()['deck/1/kill/tief'], 0);
  x.hold([{ kind: 'cut', at: 'A' }]);
  const parts = x.sent.filter(([a, f]) => a === '/k/teil' && f.pfad === 'deck/1/kill/tief').slice(-2).map(([, f]) => [Math.round(f.ab_beat), f.nach]);
  assert.deepEqual(parts, [[0, 1], [17, 1]], 'at once, and again where the pending release would open it');
});

test('a hand that stops reporting (bridge gone) gets everything released after two seconds', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.hold([{ kind: 'echo', at: 'A' }]);
  x.writes();
  x.advance(900); x.hold([{ kind: 'echo', at: 'A' }]);
  x.advance(900); x.hold([{ kind: 'echo', at: 'A' }]);
  assert.deepEqual(x.writes(), {});
  x.advance(3000);
  assert.deepEqual(x.writes(), { 'deck/1/send/4': -200 });
});

test('learned keys: press and release; a controller that is unplugged releases its keys', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.event('/zustand/ein', { verbunden: 1 << 9 });   // midi_ein_2 connected
  x.area.learned('modul/desk/echo/A', 1, 2);
  assert.deepEqual(x.writes(), { 'deck/1/send/4': 0 });
  x.area.learned('modul/desk/echo/A', 0, 2);
  assert.deepEqual(x.writes(), { 'deck/1/send/4': -200 });
  x.area.learned('modul/desk/cut/B', 1, 2);
  x.writes();
  x.advance(60000);
  assert.deepEqual(x.writes(), {}, 'a learned key has no heartbeat: it holds as long as the key');
  x.event('/zustand/ein', { verbunden: 0 });
  assert.equal(x.writes()['deck/2/kill/tief'], 0);
});

test('returns: an echo and a spring that are there are used; free returns are loaded and set wet; a remix on FX3 stays', async () => {
  const a = setup();
  a.hold([{ kind: 'echo', at: 'A' }, { kind: 'spring', at: 'A' }]);
  await tick(); await tick();
  assert.deepEqual(a.loads, [['fx/4', 'fx-echo'], ['fx/3', 'fx-federtank']]);
  const w = a.writes();
  assert.equal(w['deck/1/send/4'], 0);
  assert.equal(w['fx/4/bk/11'], 1, 'a send return carries the echo only');
  assert.ok(Math.abs(w['fx/4/bk/1'] - 2 / 7) < 1e-9, 'dotted eighth');
  assert.equal(w['fx/3/bk/1'], 1);
  assert.ok(w['deck/1/send/3'] <= 0);

  const b = setup({ loaded: { 'fx/3': 'fx-remix' } });
  b.hold([{ kind: 'spring', at: 'A' }, { kind: 'echo', at: 'A' }]);
  await tick(); await tick();
  assert.deepEqual(b.loads, [['fx/4', 'fx-echo']], 'the only free return goes to the echo; the spring takes the hall');
  assert.ok('deck/1/send/2' in b.writes());
  assert.equal(b.graphs['fx/3'], 'fx-remix');

  const c = setup({ fx3Assigned: true });
  c.hold([{ kind: 'spring', at: 'A' }, { kind: 'echo', at: 'A' }]);
  await tick(); await tick();
  assert.deepEqual(c.loads, [['fx/4', 'fx-echo']], 'channels are assigned to FX3: nothing is put on it');

  const d = setup({ loaded: { 'fx/3': 'fx-echo', 'fx/4': 'fx-federhall' } });
  d.hold([{ kind: 'echo', at: 'B' }, { kind: 'spring', at: 'B' }]);
  await tick();
  assert.deepEqual(d.loads, []);
  assert.deepEqual(Object.keys(d.writes()).sort(), ['deck/2/send/3', 'deck/2/send/4']);
});

// FX3 is an insert: with a graph on fx/3 a channel assigned to it goes through the graph WHOLE, and the desk's spring is fully wet.
test('a channel put on FX3 takes the spring the desk loaded off it again; a graph he loaded or mixed himself stays', async () => {
  const a = setup();
  a.hold([{ kind: 'spring', at: 'A' }, { kind: 'echo', at: 'A' }]);
  await tick(); await tick();
  a.hold([]);
  a.assign(1);                                                  // a beat FX unit is no business of this
  assert.equal(a.graphs['fx/3'], 'fx-federtank');
  a.assign();
  await tick();
  assert.equal(a.graphs['fx/3'], '', 'the dry signal of the channel is back');
  assert.equal(a.graphs['fx/4'], 'fx-echo', 'the echo stays');
  a.writes();
  a.hold([{ kind: 'spring', at: 'A' }]);
  await tick();
  assert.deepEqual(Object.keys(a.writes()), ['deck/1/send/2'], 'the spring throw takes the hall now');

  const b = setup({ loaded: { 'fx/3': 'fx-federtank' } });   // he put it there
  b.hold([{ kind: 'spring', at: 'A' }]);
  b.assign();
  await tick();
  assert.equal(b.graphs['fx/3'], 'fx-federtank');

  const c = setup();                                          // the desk put it there, he turned its mix down: his insert now
  c.hold([{ kind: 'spring', at: 'A' }]);
  await tick(); await tick();
  c.hold([]);
  c.value('fx/3/bk/1', 0.4, 'frei');
  c.assign();
  await tick();
  assert.equal(c.graphs['fx/3'], 'fx-federtank');

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-')), 'desk_held.json');
  const d = setup({ file });                                  // and the desk still knows after a restart of the page server
  d.hold([{ kind: 'spring', at: 'A' }]);
  await tick(); await tick();
  d.hold([]);
  const e = setup({ file, loaded: { 'fx/3': 'fx-federtank' } });
  e.assign();
  await tick();
  assert.equal(e.graphs['fx/3'], '');
});

test('swell: the echo feedback goes to the edge while held and returns', async () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  x.value('fx/4/bk/3', 0.8);
  x.hold([{ kind: 'swell', at: 'all' }]);
  const w = x.writes();
  assert.ok(w['fx/4/bk/3'] > 0.95);
  x.hold([]);
  assert.deepEqual(x.writes(), { 'fx/4/bk/3': 0.8 });
});

test('drums out: the drum machines and the drum stems of loaded decks', async () => {
  const unit = (nr, graph, group) => ({ id: `s${nr}`, nr, art: 'instrument', ausgang: { art: 'gruppe', id: group }, mzellen: [], geraet: { art: 'intern', name: 'bk', graph } });
  const on = (gruppe) => ({ typ: 'maschine', gruppe });
  const leer = { typ: 'leer' };
  const project = {
    live: true, spuren: [unit(1, 'takt-stimme', 'g1'), unit(2, 'lowline-stimme', 'g2'), unit(3, 'drums-909', 'g3'), unit(4, 'synth-poly', 'g3')],
    gruppen: [{ id: 'g1', maschine: { typ: 'takt16' } }, { id: 'g2', maschine: { typ: 'lowline' } }, { id: 'g3', maschine: { typ: 'frei' } }],
    plaetze: [leer, leer, on('g1'), leer, on('g2'), on('g3'), leer, leer, leer],
  };
  const x = setup({ project });
  x.event('/zustand/deck', { deck: 2, status: 2 });
  x.hold([{ kind: 'drums', at: 'all' }]);
  const w = x.writes();
  assert.equal(w['pad/1/kill/tief'], 1, 'the TAKT-16 on place C');
  assert.equal(w['pad/1/kill/hoch'], 1);
  assert.equal(w['deck/2/stem/drums'], -200);
  assert.ok(!('place/5/kill/tief' in w), 'the bass machine stays');
  assert.ok(!('place/6/kill/tief' in w), 'a box with a synth in it stays');
  assert.ok(!('deck/1/stem/drums' in w), 'deck 1 is empty');
});

test('a restart of the core keeps what is held and puts it on again; a learned key does not survive it', async () => {
  const x = setup();
  x.event('/e/neustart', { generation: 1 });
  x.hold([{ kind: 'cut', at: 'A' }]);
  x.area.learned('modul/desk/bass/B', 1, 1);
  x.writes();
  x.event('/e/neustart', { generation: 2 });
  x.event('/k/willkommen', { generation: 2 });
  x.hold([{ kind: 'cut', at: 'A' }]);
  x.advance(1600);
  const w = x.writes();
  assert.equal(w['deck/1/kill/hoch'], 1);
  assert.equal(w['deck/2/kill/tief'], 0, 'the learned key is released');
  x.hold([]);
  assert.equal(x.writes()['deck/1/kill/tief'], 0, 'and release still restores the value from before the press');
});

test('a restart of the page server restores what was held, but only where the held value still stands', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'desk-')), 'desk_held.json');
  const a = setup({ file, loaded: { 'fx/4': 'fx-echo' } });
  a.value('deck/1/send/4', -12);
  a.hold([{ kind: 'echo', at: 'A' }, { kind: 'cut', at: 'B' }]);
  assert.ok(fs.existsSync(file));

  const b = setup({ file, loaded: { 'fx/4': 'fx-echo' } });
  b.event('/k/willkommen', { generation: 1 });
  b.value('deck/1/send/4', 0, 'frei');       // the core still holds the throw
  b.value('deck/2/kill/tief', 0, 'frei');    // somebody took this one back meanwhile
  b.value('deck/2/kill/mitte', 1, 'frei');
  b.value('deck/2/kill/hoch', 1, 'frei');
  b.advance(1600);
  assert.deepEqual(b.writes(), { 'deck/1/send/4': -12, 'deck/2/kill/mitte': 0, 'deck/2/kill/hoch': 0 });
  assert.ok(!fs.existsSync(file), 'nothing is held any more');
});

test('the route: only his hand, bad grips are refused', async () => {
  const x = setup();
  assert.throws(() => x.area.hold('apc20', [{ kind: 'echo', at: 'all' }]), /kind|at/);
  assert.throws(() => x.area.hold('Bad Hand!', []), /hand/);
  const names = x.area.routen().map((r) => `${r.methode} ${r.pfad}`).sort();
  assert.deepEqual(names, ['GET /controller/desk', 'POST /controller/desk/arm', 'POST /controller/desk/hold', 'POST /controller/desk/morph']);
  assert.ok(x.area.routen().every((r) => typeof r.nurAgent === 'string'), 'the callers are the controller bridge');
});

// §4.3 field 12: only a part marked `hand` ends a ramp of cypher; every other one is refused while the ramp runs on the row (sort_in.cpp).
test('a key press and its release are his grip, so a ramp of cypher cannot refuse them; what is put on again after a core restart is not', () => {
  const x = setup({ loaded: { 'fx/4': 'fx-echo' } });
  const marks = (from) => x.sent.slice(from).filter(([a]) => a === '/k/teil').map(([, f]) => f.hoerschein);
  x.event('/e/neustart', { generation: 1 });
  x.value('deck/1/send/4', -30, 'plan:cypher');
  x.hold([{ kind: 'echo', at: 'A' }]);
  x.hold([]);
  assert.deepEqual(marks(0), ['hand', 'hand']);
  x.hold([{ kind: 'cut', at: 'A' }]);
  const from = x.sent.length;
  x.event('/e/neustart', { generation: 2 });
  x.advance(1600);
  assert.deepEqual(marks(from), ['', '', '']);
});
