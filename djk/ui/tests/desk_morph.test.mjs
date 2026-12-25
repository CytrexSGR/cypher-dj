// The morph fader of the dub desk (areas/desk/morph.ts through the area): two remembered states of the knobs he touched. Fake core and machine.
// A write of the page server reaches the desk the way the real core tells it: the OLD value with the writer as holder, then the NEW value with `frei`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deskArea } from '../areas/desk/area.ts';

const tick = () => new Promise((r) => setImmediate(r));

function setup({ machine = null, klang = null } = {}) {
  const sent = [], lives = [], timers = [];
  let now = 1000;
  const ctx = {
    sende: (address, fields) => { sent.push([address, fields]); return sent.length; },
    quelle: () => 'andreas', kiGestoppt: () => false, verteile: () => undefined, log: () => undefined, warteQuittung: async () => null, projekt: () => null,
  };
  let area = null;
  const werte = machine ? { ...machine } : null;
  const desk = werte && {
    stand: () => ({ j: { 3: { spuren: [{ klang, werte: { ...werte } }] }, 4: null } }),
    live: async (d, quelle) => { lives.push([d, quelle]); werte[d.param] = d.wert; area.machineTouched(d.platz, d.spur, d.param); return { code: 200 }; },
  };
  area = deskArea(ctx, {
    ...(desk ? { machine: () => desk } : {}), now: () => now,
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
  const value = (pfad, wert, halter = 'mensch') => area.ereignis('/e/regler', { pfad, wert, halter });
  // POST /regler by his hand (page, tablet, bridge), and by the agent's
  const page = (pfad, old, wert) => { area.handWrote(pfad); value(pfad, old, 'andreas'); value(pfad, wert, 'frei'); };
  const agent = (pfad, old, wert) => { value(pfad, old, 'cypher'); value(pfad, wert, 'frei'); };
  let seen = 0;
  const writes = () => {
    const out = {};
    for (const [a, f] of sent.slice(seen)) if (a === '/k/teil') out[f.pfad] = f.nach;
    seen = sent.length;
    return out;
  };
  const turn = (platz, track, param, v) => { werte[param] = v; area.machineTouched(platz, track, param); };
  return { area, sent, lives, value, page, agent, writes, turn, werte, advance };
}

// A: filter open, feedback low; B: filter half closed, feedback high
function twoStates(x) {
  x.value('deck/1/filter', 0, 'frei');
  x.value('fx/3/bk/4', 0.5, 'frei');
  x.value('fx/3/bk/5', 0.5, 'frei');
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.value('deck/1/filter', 0.8, 'mensch');
  x.page('fx/3/bk/4', 0.5, 1);
  x.agent('fx/3/bk/5', 0.5, 0.9);            // the agent's hand: stays out
  x.area.learned('modul/desk/morph_b', 1, 1);
  x.writes();
}

test('the knobs he moved between A and B blend; the agent stays out', () => {
  const x = setup();
  twoStates(x);
  x.area.learned('modul/desk/morph', 127, 1);   // meets the position of B
  x.area.learned('modul/desk/morph', 64, 1);
  const w = x.writes();
  assert.deepEqual(Object.keys(w).sort(), ['deck/1/filter', 'fx/3/bk/4']);
  assert.ok(Math.abs(w['deck/1/filter'] - 0.8 * 64 / 127) < 1e-4);
  assert.ok(Math.abs(w['fx/3/bk/4'] - (0.5 + 0.5 * 64 / 127)) < 1e-4);
  x.area.learned('modul/desk/morph', 0, 1);
  assert.deepEqual(x.writes(), { 'deck/1/filter': 0, 'fx/3/bk/4': 0.5 });
  assert.equal(x.area.state().morph.knobs, 2);
});

test('an absolute fader takes over softly: nothing until it meets the position the sound stands at', () => {
  const x = setup();
  twoStates(x);                                  // the sound stands at B (1)
  x.area.learned('modul/desk/morph', 20, 1);
  x.area.learned('modul/desk/morph', 60, 1);
  assert.deepEqual(x.writes(), {}, 'no jump');
  x.area.learned('modul/desk/morph', 126, 1);
  x.area.learned('modul/desk/morph', 0, 1);
  assert.deepEqual(x.writes(), { 'deck/1/filter': 0, 'fx/3/bk/4': 0.5 });
});

test('an endless knob moves from where the sound stands', () => {
  const x = setup();
  twoStates(x);
  assert.equal(x.area.state().morph.x, 1);
  x.area.morphStep(-0.25);
  const w = x.writes();
  assert.ok(Math.abs(w['deck/1/filter'] - 0.6) < 1e-4);
});

test('a hardware grip on one knob takes it out until the next store', () => {
  const x = setup();
  twoStates(x);
  x.area.morphStep(-0.5);
  x.writes();
  x.value('deck/1/filter', -0.3, 'mensch');
  x.area.morphStep(-0.5);
  assert.deepEqual(x.writes(), { 'fx/3/bk/4': 0.5 });
});

test('a send that was closed rises from the floor of the level scale, and ends exactly where it was', () => {
  const x = setup();
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.value('deck/1/send/2', 0, 'mensch');
  x.area.learned('modul/desk/morph_b', 1, 1);
  x.writes();
  x.area.morphStep(-0.5);
  assert.equal(x.writes()['deck/1/send/2'], -30);
  x.area.morphStep(-0.5);
  assert.equal(x.writes()['deck/1/send/2'], -200);
  assert.ok(x.sent.some(([a, f]) => a === '/k/hand/frei' && f.pfade === 'deck/1/send/2'), 'the knob in his hand is released before the write');
});

test('faders, switches and the master never morph', () => {
  const x = setup();
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.value('deck/1/fader', 0, 'mensch');
  x.value('master/pegel', -6, 'mensch');
  x.value('deck/1/kill/tief', 1, 'mensch');
  x.value('deck/1/pfl', 1, 'mensch');
  x.value('cue/mix', 0.5, 'mensch');
  x.area.learned('modul/desk/morph_b', 1, 1);
  assert.equal(x.area.state().morph.knobs, 0);
});

test('machine knobs blend as live values, never as a kit write', async () => {
  const x = setup({ machine: { k3: 0.2, k4: 0.5 } });
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.turn(3, 1, 'k3', 0.8);
  x.area.learned('modul/desk/morph_b', 1, 1);
  x.area.morphStep(-1);
  await tick(); await tick();
  assert.deepEqual(x.lives, [[{ platz: 3, spur: 1, param: 'k3', wert: 0.2 }, 'andreas']]);
  assert.equal(x.area.state().morph.knobs, 1, 'the write of the morph itself is no touch of his');
});

test('a page knob he has moved before still morphs: the core says the old value with his name, the new one as free', () => {
  const x = setup();
  x.value('deck/2/filter', 0, 'frei');         // the desk already knows the row
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.page('deck/2/filter', 0, 0.6);
  x.area.learned('modul/desk/morph_b', 1, 1);
  assert.equal(x.area.state().morph.knobs, 1);
  x.writes();
  x.area.morphStep(-1);
  assert.deepEqual(x.writes(), { 'deck/2/filter': 0 });
});

test('a knob somebody else moved leaves the morph until the next store: no jump', () => {
  const x = setup();
  twoStates(x);                                // at B: filter 0.8, feedback 1
  x.agent('deck/1/filter', 0.8, 0.3);
  x.area.morphStep(-0.01);
  assert.deepEqual(Object.keys(x.writes()), ['fx/3/bk/4']);
  assert.equal(x.area.state().morph.knobs, 1);
  x.page('fx/3/bk/4', 0.995, 0.2);             // his mouse
  x.advance(2000);                             // the morph's own write is long reported
  x.area.morphStep(-0.5);
  assert.deepEqual(x.writes(), {});
});

test('reports that come late are no other hand: a fast ride keeps its knobs', () => {
  const x = setup();
  twoStates(x);
  x.area.morphStep(-0.1);                      // filter 0.72
  x.advance(20);
  x.area.morphStep(-0.1);                      // filter 0.64, nothing reported yet
  x.advance(20);
  x.value('deck/1/filter', 0.72, 'frei');      // the report of the first tick
  x.value('fx/3/bk/4', 0.95, 'frei');
  x.writes();
  x.area.morphStep(-0.1);
  assert.deepEqual(Object.keys(x.writes()).sort(), ['deck/1/filter', 'fx/3/bk/4']);
  x.advance(5000);                             // and after a rest, at the value the morph wrote
  x.value('deck/1/filter', 0.56, 'frei');
  x.value('fx/3/bk/4', 0.85, 'frei');
  x.area.morphStep(-0.1);
  assert.equal(Object.keys(x.writes()).length, 2);
});

test('the envelope of a launched cell is no knob value: the knob stays in the morph', () => {
  const x = setup();
  twoStates(x);                                // at B: filter 0.8
  x.value('deck/1/filter', -0.6, 'huelle');    // the envelope drives the filter for a while (halter huelle)
  x.area.morphStep(-0.5);
  assert.deepEqual(Object.keys(x.writes()).sort(), ['deck/1/filter', 'fx/3/bk/4']);
});

test('a held throw is left alone by the morph, and its send stays in the morph afterwards', () => {
  const x = setup();
  x.value('deck/1/send/2', -30, 'frei');
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.page('deck/1/send/2', -30, -12);
  x.area.learned('modul/desk/morph_b', 1, 1);
  x.area.hold('apc20', [{ kind: 'spring', at: 'A' }]);   // no graph library here: the hall send, -6 dB
  x.value('deck/1/send/2', -6, 'frei');
  x.writes();
  x.area.morphStep(-0.5);
  assert.deepEqual(x.writes(), {}, 'the held send is not pulled away under the pad');
  x.area.hold('apc20', []);
  x.writes();
  x.area.morphStep(-0.25);                     // before the core has reported the restore
  assert.deepEqual(x.writes(), {});
  x.value('deck/1/send/2', -12, 'frei');
  x.advance(2000);
  x.area.morphStep(0.25);
  assert.ok('deck/1/send/2' in x.writes(), 'still a morph knob');
});

test('a machine knob nobody had set when A was pressed travels back to where its graph starts it', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-bk-'));
  fs.writeFileSync(path.join(dir, 'takt-stimme.json'), JSON.stringify({ knoten: [{ art: 'regler', nr: 1, min: 0, max: 1, vorgabe: 0.25 }] }));
  const before = process.env.CYPHERDJ_BK_ORDNER;
  process.env.CYPHERDJ_BK_ORDNER = dir;
  t.after(() => { if (before === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = before; fs.rmSync(dir, { recursive: true, force: true }); });
  const x = setup({ machine: { k3: 0.2 }, klang: 'takt-stimme' });
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.turn(3, 1, 'k1', 0.9);
  x.turn(3, 1, 'k3', 0.8);
  x.area.learned('modul/desk/morph_b', 1, 1);
  assert.equal(x.area.state().morph.knobs, 2);
  x.area.morphStep(-1);
  await tick(); await tick();
  assert.deepEqual(Object.fromEntries(x.lives.map(([d]) => [d.param, d.wert])), { k1: 0.25, k3: 0.2 });
});

test('a machine knob somebody else turned leaves the morph', async () => {
  const x = setup({ machine: { k3: 0.2 } });
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.turn(3, 1, 'k3', 0.8);
  x.area.learned('modul/desk/morph_b', 1, 1);
  x.werte.k3 = 0.4;                            // the agent or a track of the arrangement
  x.area.morphStep(-0.5);
  await tick(); await tick();
  assert.deepEqual(x.lives, []);
});

// The real core: a first life starts at generation 0 and says only /k/willkommen; /e/neustart comes from generation 1 on.
const hello = (x, generation, sample) => x.area.ereignis('/k/willkommen', { generation, sample, kern_version: '1', protokoll: '1' });

for (const [name, after] of [['generation 1', (x) => { hello(x, 1, 900_000); x.area.ereignis('/e/neustart', { generation: 1 }); }],
  ['generation 0 again, the sample counter fallen', (x) => hello(x, 0, 500)]]) {
  test(`the first restart of the core releases learned keys and forgets the morph: ${name}`, () => {
    const x = setup();
    hello(x, 0, 500_000);
    twoStates(x);
    x.area.learned('modul/desk/bass/B', 1, 1);
    hello(x, 0, 600_000);                      // the core answers every keep-alive: no restart
    assert.equal(x.area.state().morph.a, true);
    assert.equal(x.area.state().held.length, 1);
    after(x);
    assert.equal(x.area.state().morph.a, false);
    assert.equal(x.area.state().morph.b, false);
    x.advance(1600);
    assert.deepEqual(x.area.state().held, []);
  });
}

test('nothing happens before both states are stored', () => {
  const x = setup();
  x.area.learned('modul/desk/morph', 0, 1);
  x.area.learned('modul/desk/morph', 127, 1);
  x.area.morphStep(-0.5);
  x.area.learned('modul/desk/morph_a', 1, 1);
  x.value('deck/1/filter', 0.4, 'mensch');
  x.area.morphStep(0.5);
  assert.deepEqual(x.writes(), {});
});

test('the morph fader is his grip on every row it writes', () => {
  const x = setup();
  twoStates(x);
  const from = x.sent.length;
  x.area.morphStep(-1);
  const marks = x.sent.slice(from).filter(([a]) => a === '/k/teil').map(([, f]) => f.hoerschein);
  assert.ok(marks.length > 0);
  assert.ok(marks.every((m) => m === 'hand'), JSON.stringify(marks));
});
