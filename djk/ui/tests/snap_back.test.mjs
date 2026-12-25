// Tweak and snap back (areas/snap_back): what is turned while a place is held goes back on release, the rest is never written. Fake core (the sent
// messages are collected), fake clock and timers, no sockets, no audio. 120 BPM: a beat is 500 ms.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SnapArea, KEEP_MS, LOST_MS } from '../areas/snap_back/area.ts';
import { placeOfRow, snapName, snapTarget, SNAP_PLACES, SNAP_TARGETS } from '../areas/snap_back/targets.ts';
import { zielArt } from '../areas/learn/targets.ts';

const PROJECT = { plaetze: [{ typ: 'track' }, { typ: 'leer' }, { typ: 'strudel' }], spuren: [{ art: 'strom', nr: 3, strom: 1 }] };

function setup({ rows = {}, project = PROJECT, steps = [] } = {}) {
  const sent = [], events = [], timers = [], fxSent = [], assigns = [], lives = [], inserts = [];
  const value = { ...rows }, graphs = {}, fx = {}, assigned = {}, knobs = {}, insert = {};
  let now = 100_000, beat = 4, source = 'andreas', stopped = false, key = 'set', areaRef = null, auto = true;
  const owner = {};
  const ctx = {
    sende: (address, fields) => { sent.push([address, fields]); return sent.length; },
    quelle: () => source, kiGestoppt: () => stopped, verteile: (e) => events.push(e), log: () => undefined,
  };
  const area = new SnapArea(ctx, {
    value: (p) => value[p], replayed: () => true, graphs: () => graphs, steps: () => new Set(steps), project: () => project, projectKey: () => key,
    machine: () => ({ stand: () => ({ j: knobs }), live: async (d, q) => { lives.push([d, q]); knobs[d.platz].spuren[d.spur - 1].werte[d.param] = d.wert; area.machineKnob(d.platz, d.spur, d.param, d.wert, q); } }),
    fx: (u) => fx[u] ?? null, fxSend: (u, s, by) => { fxSent.push([u, s, by]); fx[u] = s; }, fxOwner: (u) => owner[u] ?? null, agentMayWrite: () => auto,
    assigned: (u, c) => assigned[`${u} ${c}`] === true, assign: (u, c, on) => { assigns.push([u, c, on]); assigned[`${u} ${c}`] = on; },
    insertValue: (t, i, p) => insert[`${t} ${i} ${p}`], insertWrite: async (t, i, p, v) => { inserts.push([t, i, p, v]); insert[`${t} ${i} ${p}`] = v; },
    now: () => now,
    later: (f, ms) => { const t = { f, at: now + ms, dead: false }; timers.push(t); return t; }, cancel: (t) => { t.dead = true; },
  });
  areaRef = area;
  const tickClock = () => areaRef.ereignis('/uhr', { beat, bpm: 120 });
  const advance = (ms, beats = ms / 500) => {
    const end = now + ms, endBeat = beat + beats;
    for (;;) {
      const due = timers.filter((t) => !t.dead && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      beat += (due.at - now) / 500; now = due.at; due.dead = true; tickClock(); due.f();
    }
    now = end; beat = endBeat; tickClock();
  };
  tickClock();
  const report = (pfad, wert, halter = 'andreas') => { value[pfad] = wert; area.ereignis('/e/regler', { pfad, wert, halter }); };
  // a hand turns a row: the route tells the area first, then the core reports the value
  const turn = (pfad, wert, who = 'andreas') => { area.row(pfad, wert, who); report(pfad, wert, who); };
  let seen = 0;
  const writes = () => { const out = sent.slice(seen).filter(([a]) => a === '/k/teil').map(([, f]) => f); seen = sent.length; return out; };
  const back = () => Object.fromEntries(writes().map((f) => [f.pfad, f.nach]));
  return { area, sent, events, fx, fxSent, assigned, assigns, knobs, lives, insert, inserts, graphs, advance, report, turn, writes, back,
    owner, autoOff: () => { auto = false; }, as: (s) => { source = s; }, stop: () => { stopped = true; }, load: (k) => { key = k; } };
}

test('targets: a held key per place, and the place a row belongs to', () => {
  assert.equal(SNAP_TARGETS.length, SNAP_PLACES.length);
  for (const t of SNAP_TARGETS) { assert.ok(t.length <= 47); assert.equal(zielArt(t), 'aktion'); }
  assert.equal(snapTarget('modul/snap/A'), 'A');
  assert.equal(snapTarget('modul/snap/Z'), null);
  assert.equal(snapName('modul/snap/L'), 'Snap back: hold, loop player (L)');
  assert.equal(placeOfRow('deck/1/filter', PROJECT), 'A');
  assert.equal(placeOfRow('deck/1.2/mix', PROJECT), 'A');
  assert.equal(placeOfRow('pad/1/send/1', PROJECT), 'C');
  assert.equal(placeOfRow('loops/1/fader', PROJECT), 'L');
  assert.equal(placeOfRow('erz/1/bk/3', PROJECT), 'C', 'a stream of the strudel module');
  assert.equal(placeOfRow('spur/3/fader', PROJECT), 'C');
  assert.equal(placeOfRow('master/pegel', PROJECT), null);
  assert.equal(placeOfRow('deck/1/pfl', PROJECT), null, 'the headphones are not playing');
});

test('hold, turn, let go: what was turned glides back on the next beat, the rest is not written', () => {
  const s = setup({ rows: { 'deck/1/filter': 0, 'deck/1/eq/tief': 0 } });
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/filter', 0.6);
  s.turn('deck/1/filter', 0.8);
  s.turn('deck/1/send/1', -6);     // never reported: it stood at its default
  s.turn('deck/2/filter', 0.4);    // another place
  s.advance(700);                  // beat 5.4
  s.area.lift('A', 'andreas', 'page');
  assert.deepEqual(s.writes(), [], 'not before the beat');
  s.advance(300);
  const w = s.writes();
  assert.deepEqual(Object.fromEntries(w.map((f) => [f.pfad, f.nach])), { 'deck/1/filter': 0, 'deck/1/send/1': -200 });
  for (const f of w) { assert.equal(f.ab_beat, 6); assert.equal(f.dauer_beats, 0.25); assert.equal(f.form, 1); assert.equal(f.politik, 1); assert.equal(f.quelle, 'andreas'); }
});

test('nothing held: a move is not noted', () => {
  const s = setup();
  s.turn('deck/1/filter', 0.6);
  s.area.press('A', 'andreas', 'page');
  s.area.lift('A', 'andreas', 'page');
  s.advance(1000);
  assert.deepEqual(s.writes(), []);
});

test('a switch jumps back, a graph knob that is a selector too', () => {
  const s = setup({ rows: { 'deck/1/kill/tief': 0, 'deck/1/bk/2': 0.25 }, steps: [2] });
  s.graphs['deck/1'] = 'some_effect';
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/kill/tief', 1);
  s.turn('deck/1/bk/2', 0.75);
  s.area.lift('A', 'andreas', 'page');
  s.advance(1000);
  assert.deepEqual(s.writes().map((f) => [f.pfad, f.nach, f.dauer_beats]), [['deck/1/kill/tief', 0, 0], ['deck/1/bk/2', 0.25, 0]]);
});

test('a second press right after the release keeps the new state, before and after the beat', () => {
  const early = setup({ rows: { 'deck/1/filter': 0 } });
  early.area.press('A', 'andreas', 'page');
  early.turn('deck/1/filter', 0.7);
  early.advance(700);   // beat 5.4: the way back waits for beat 6
  early.area.lift('A', 'andreas', 'page');
  early.advance(100);
  assert.equal(early.area.press('A', 'andreas', 'page'), true);
  early.area.lift('A', 'andreas', 'page');
  early.advance(1000);
  assert.deepEqual(early.writes(), [], 'kept: nothing goes back');
  const late = setup({ rows: { 'deck/1/filter': 0 } });
  late.area.press('A', 'andreas', 'page');
  late.turn('deck/1/filter', 0.7);
  late.advance(940);   // just before a beat
  late.area.lift('A', 'andreas', 'page');
  late.advance(200);
  assert.deepEqual(late.back(), { 'deck/1/filter': 0 });
  late.report('deck/1/filter', 0);
  assert.equal(late.area.press('A', 'andreas', 'page'), true);
  assert.deepEqual(late.back(), { 'deck/1/filter': 0.7 });
  assert.deepEqual(late.area.state().held, []);
});

test('a press long after the release holds again', () => {
  const s = setup();
  s.area.press('A', 'andreas', 'page');
  s.area.lift('A', 'andreas', 'page');
  s.advance(KEEP_MS + 50);
  assert.equal(s.area.press('A', 'andreas', 'page'), false);
  assert.deepEqual(s.area.state().held, [{ place: 'A', by: 'andreas', touched: 0 }]);
});

test('held again while the way back still runs: home stays the value before the first hold', () => {
  const s = setup({ rows: { 'deck/1/filter': 0 } });
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/filter', 0.7);
  s.advance(1000);
  s.area.lift('A', 'andreas', 'page');
  s.advance(KEEP_MS + 20);
  s.writes();
  s.report('deck/1/filter', 0.3);   // on the way
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/filter', 0.9);
  s.area.lift('A', 'andreas', 'page');
  s.advance(1000);
  assert.deepEqual(s.back(), { 'deck/1/filter': 0 });
});

test('what somebody else moved since stays: the agent, a track, another project', () => {
  const s = setup({ rows: { 'deck/1/filter': 0, 'deck/1/fader': 0, 'deck/1/send/1': -200 } });
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/filter', 0.7);
  s.turn('deck/1/fader', -20);
  s.turn('deck/1/send/1', -3);
  s.turn('deck/1/filter', -0.5, 'cypher');
  s.report('deck/1/fader', -9);   // a track wrote it, not through the routes
  s.advance(1000);
  s.area.lift('A', 'andreas', 'page');
  s.advance(1000);
  assert.deepEqual(s.back(), { 'deck/1/send/1': -200 });
  s.report('deck/1/send/1', -200);
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/send/1', -6);
  s.load('another');
  s.area.lift('A', 'andreas', 'page');
  s.advance(1000);
  assert.deepEqual(s.writes(), []);
});

test('a scene takes over what it writes; the rest of what he turned still goes back', () => {
  const s = setup({ rows: { 'deck/1/filter': 0, 'deck/1/eq/mitte': 0 } });
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/filter', 0.7);
  s.turn('deck/1/eq/mitte', -9);
  s.area.aside(() => { s.turn('deck/1/eq/tief', -6); s.turn('deck/1/eq/mitte', -9); });
  s.turn('deck/1/eq/hoch', -3);
  s.area.lift('A', 'andreas', 'page');
  s.advance(1000);
  assert.deepEqual(s.back(), { 'deck/1/filter': 0, 'deck/1/eq/hoch': 0 }, 'the filter the scene never wrote goes back; the mid it wrote stays');
});

test('a write of the agent that still waits for its bar is taken back after it has landed', () => {
  const s = setup({ rows: { 'deck/1/filter': 0 } });
  s.area.press('A', 'cypher', 'ai', 100);
  s.area.row('deck/1/filter', 0.6, 'cypher', 0, 8);   // at beat 4: it starts on beat 8
  s.advance(800);
  s.area.lift('A', 'cypher', 'ai');
  s.advance(800);
  const way = s.writes();
  assert.deepEqual(way.map((f) => [f.pfad, f.nach]), [['deck/1/filter', 0]]);
  assert.ok(way[0].ab_beat > 8, `after the waiting write, not before it: ${way[0].ab_beat}`);
});

test('AUTO off during a hold of the agent: nothing of it is written back', () => {
  const s = setup({ rows: { 'deck/1/filter': 0 } });
  s.area.press('A', 'cypher', 'ai', 100);
  s.turn('deck/1/filter', 0.6, 'cypher');
  s.autoOff();
  s.area.lift('A', 'cypher', 'ai');
  s.advance(2000);
  assert.deepEqual(s.writes(), []);
});

test('a beat FX unit goes back to whoever had it: the agent stays its owner', () => {
  const s = setup();
  const before = { art: 1, beats: 1, wet: 0.2, param1: 0.5, param2: 0.5, param3: 0.5, an: 1 };
  s.fx[1] = before;
  s.owner[1] = 'cypher';
  s.area.press('A', 'andreas', 'page');
  s.area.fxUnit(1, { ...before, wet: 0.9 }, 'andreas');
  s.fx[1] = { ...before, wet: 0.9 };
  s.advance(700);
  s.area.lift('A', 'andreas', 'page');
  s.advance(2000);
  assert.deepEqual(s.fxSent.at(-1), [1, before, 'cypher']);
});

test('a hardware grip is noted from the core report and freed before the way back', () => {
  const s = setup();
  s.area.press('B', 'andreas', 'seite1');
  s.report('deck/2/filter', 0.3, 'mensch');   // never reported before: it stood at its default
  s.report('deck/2/filter', 0.5, 'mensch');
  s.report('deck/2/fader', 0.5, 'huelle');    // the envelope of a cell is not the knob
  s.area.lift('B', 'andreas', 'seite1');
  s.advance(1000);
  assert.deepEqual(s.sent.filter(([a]) => a === '/k/hand/frei').map(([, f]) => f.pfade), ['deck/2/filter']);
  assert.deepEqual(s.back(), { 'deck/2/filter': 0 });
});

test('a learned key holds while it is down; an unplugged controller lets go', () => {
  const s = setup({ rows: { 'deck/1/filter': 0 } });
  assert.equal(s.area.learned('modul/snap/A', 1, 2), true);
  assert.equal(s.area.learned('modul/desk/echo/A', 1, 2), false);
  s.turn('deck/1/filter', 0.7);
  s.advance(5000);   // no page, no silence rule for a controller
  assert.equal(s.area.state().held.length, 1);
  s.area.ereignis('/zustand/ein', { verbunden: 1 << 9 });
  s.area.ereignis('/zustand/ein', { verbunden: 0 });
  s.advance(1000);
  assert.deepEqual(s.area.state().held, []);
  assert.deepEqual(s.back(), { 'deck/1/filter': 0 });
});

test('a page that goes silent lets go', () => {
  const s = setup({ rows: { 'deck/1/filter': 0 } });
  s.area.press('A', 'andreas', 'page-1');
  s.turn('deck/1/filter', 0.7);
  s.advance(LOST_MS + 700);
  assert.deepEqual(s.area.state().held, []);
  assert.deepEqual(s.back(), { 'deck/1/filter': 0 });
});

test('two places at once, and the beat FX unit they share goes back when the last one lets go', () => {
  const s = setup({ rows: { 'deck/1/filter': 0, 'deck/2/filter': 0 } });
  const off = { art: 3, beats: 1, wet: 0, param1: 0.5, param2: 0.5, param3: 0.5, an: 0 };
  s.fx[1] = off;
  s.area.press('A', 'andreas', 'seite1');
  s.area.press('B', 'andreas', 'seite2');
  const on = { ...off, wet: 0.8, an: 1 };
  s.area.fxUnit(1, on, 'andreas');
  s.fx[1] = on;
  s.turn('deck/1/filter', 0.5);
  s.turn('deck/2/filter', -0.5);
  s.area.lift('A', 'andreas', 'seite1');
  s.advance(1000);
  assert.deepEqual(s.back(), { 'deck/1/filter': 0 });
  assert.deepEqual(s.fxSent, []);
  s.area.lift('B', 'andreas', 'seite2');
  s.advance(2000);
  assert.deepEqual(s.back(), { 'deck/2/filter': 0 });
  assert.deepEqual(s.fxSent.at(-1), [1, off, 'andreas']);
  assert.ok(s.fxSent.length > 2 && s.fxSent[0][1].an === 1 && s.fxSent[0][1].wet < 0.8, 'the effect fades out before it goes off');
});

test('FX assignment, a machine knob and a stream insert go back too', async () => {
  const s = setup();
  s.knobs[1] = { spuren: [{ klang: null, werte: { cutoff: 0.3 } }] };
  s.insert['t9 komp schwelle'] = -12;
  s.area.press('A', 'andreas', 'page');
  s.area.press('C', 'andreas', 'page');
  s.area.fxAssign(2, 'deck/1', true, 'andreas');
  s.assigned['2 deck/1'] = true;
  s.area.machineKnob(1, 1, 'cutoff', 0.9, 'andreas');
  s.knobs[1].spuren[0].werte.cutoff = 0.9;
  s.area.insert('erz/1/komp/schwelle', 't9', 'komp', 'schwelle', -30, 'andreas');
  s.insert['t9 komp schwelle'] = -30;
  s.area.lift('A', 'andreas', 'page');
  s.area.lift('C', 'andreas', 'page');
  s.advance(2000);
  assert.deepEqual(s.assigns, [[2, 'deck/1', false]]);
  assert.equal(s.knobs[1].spuren[0].werte.cutoff, 0.3);
  assert.ok(s.lives.length > 2 && s.lives.every(([, q]) => q === 'andreas'), 'glided, in steps');
  assert.deepEqual(s.inserts, [['t9', 'komp', 'schwelle', -12]]);
});

test('a loaded graph forgets its knobs', () => {
  const s = setup({ rows: { 'deck/1/bk/1': 0.5, 'deck/1/filter': 0 } });
  s.graphs['deck/1'] = 'one';
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/bk/1', 0.9);
  s.turn('deck/1/filter', 0.9);
  s.area.ereignis('/e/graph', { kanal: 'deck/1', name: 'two' });
  s.area.lift('A', 'andreas', 'page');
  s.advance(1000);
  assert.deepEqual(s.back(), { 'deck/1/filter': 0 });
});

test('a restarted core forgets everything and writes nothing', () => {
  const s = setup({ rows: { 'deck/1/filter': 0 } });
  s.area.ereignis('/k/willkommen', { generation: 1, sample: 10 });
  s.area.press('A', 'andreas', 'page');
  s.turn('deck/1/filter', 0.9);
  s.area.ereignis('/e/neustart', { generation: 2 });
  s.advance(3000);
  assert.deepEqual(s.area.state().held, []);
  assert.deepEqual(s.writes(), []);
});

const answer = () => { const a = { code: 0, body: null, writeHead: (c) => { a.code = c; return a; }, setHeader: () => undefined, end: (t) => { a.body = JSON.parse(t); } }; return a; };
const post = async (area, body) => {
  const route = area.routen().find((r) => r.methode === 'POST');
  const q = (async function* () { yield Buffer.from(JSON.stringify(body)); })();
  q.headers = { 'content-type': 'application/json' };
  const a = answer();
  await route.handler(q, a);
  return a;
};

test('POST /snap-back: the agent holds for a length of beats and only what it turns goes back', async () => {
  const s = setup({ rows: { 'deck/1/filter': 0, 'deck/1/send/1': -200 } });
  s.as('cypher');
  assert.equal((await post(s.area, { place: 'Z', action: 'hold' })).code, 400);
  assert.equal((await post(s.area, { place: 'A', action: 'turn' })).code, 400);
  assert.equal((await post(s.area, { place: 'A', action: 'hold', beats: 0 })).code, 400);
  const r = await post(s.area, { place: 'a', action: 'hold', beats: 4 });
  assert.equal(r.code, 200);
  assert.equal(r.body.until, 8);
  s.turn('deck/1/filter', -0.8, 'cypher');
  s.turn('deck/1/send/1', -6, 'andreas');   // his turning is not the agent's to take back
  s.advance(1500);                            // beat 7
  assert.deepEqual(s.writes(), []);
  s.advance(700);
  const w = s.writes();
  assert.deepEqual(w.map((f) => [f.pfad, f.nach, f.ab_beat]), [['deck/1/filter', 0, 8]]);
  assert.deepEqual(s.area.state().held, []);
});

test('Stop Cypher lets its holds go at once; his stay', async () => {
  const s = setup({ rows: { 'deck/1/filter': 0 } });
  s.area.press('B', 'andreas', 'seite1');
  s.as('cypher');
  await post(s.area, { place: 'A', action: 'hold' });
  s.turn('deck/1/filter', -0.8, 'cypher');
  s.stop();
  s.area.stopAgent();
  s.advance(1000);
  assert.deepEqual(s.back(), { 'deck/1/filter': 0 });
  assert.deepEqual(s.area.state().held.map((h) => [h.place, h.by]), [['B', 'andreas']]);
  assert.equal((await post(s.area, { place: 'A', action: 'hold' })).code, 409);
});

test('POST /snap-back keep: the new state stays', async () => {
  const s = setup({ rows: { 'deck/1/filter': 0 } });
  await post(s.area, { place: 'A', action: 'hold', hand: 'page-7' });
  s.turn('deck/1/filter', 0.7);
  assert.equal((await post(s.area, { place: 'A', action: 'keep' })).body.kept, true);
  s.advance(3000);
  assert.deepEqual(s.writes(), []);
  assert.deepEqual(s.area.state().held, []);
});

test('a learned key reaches snap back through the learned-target area of the page server', async () => {
  const { lernzieleBereich } = await import('../areas/lernziele/area.ts');
  const got = [];
  const bereich = lernzieleBereich({ log: () => undefined }, { snap: () => ({ learned: (ziel, wert) => { got.push([ziel, wert]); return true; } }) });
  bereich.ereignis('/e/seitenziel', { ziel: 'modul/snap/A', wert: 1, quelle: 3 });
  bereich.ereignis('/e/seitenziel', { ziel: 'modul/snap/A', wert: 0, quelle: 3 });
  assert.deepEqual(got, [['modul/snap/A', 1], ['modul/snap/A', 0]]);
});

test('the hand: regler snap_back posts to /snap-back, hold by default, and goes alone', async () => {
  const { reglerSnap } = await import('../../hand/hand_snap.ts');
  const calls = [], real = globalThis.fetch;
  globalThis.fetch = async (url, o) => { calls.push([new URL(url).pathname, JSON.parse(o.body)]); return new Response('{"ok":true}', { status: 200 }); };
  try {
    assert.equal((await reglerSnap({ snap_back: { place: 'B', beats: 16 } })).code, 200);
    assert.equal((await reglerSnap({ snap_back: { place: 'B', action: 'keep' } })).code, 200);
    assert.equal((await reglerSnap({ snap_back: { place: 'B' }, pfad: 'deck/2/filter', nach: 1 })).code, 400);
  } finally { globalThis.fetch = real; }
  assert.deepEqual(calls, [['/snap-back', { place: 'B', action: 'hold', beats: 16 }], ['/snap-back', { place: 'B', action: 'keep' }]]);
});

test('the XY pad tells snap back before it writes, with the whole unit', async () => {
  const { xyPadZugang } = await import('../areas/xy_pad/access.ts');
  const calls = [];
  const z = xyPadZugang.call({ snap: { row: (...a) => calls.push(['row', ...a]), fxUnit: (...a) => calls.push(['fx', ...a]) }, kern: { sende: (a) => calls.push([a]) },
    stand: { fx: [{ art: 1, wet: 0 }] }, id: 0, gesendet: 0, angefasst: new Set(), planVon: () => '', abVon: () => 0, fxVon: () => null });
  z.reglerSchreiben('deck/1/bk/1', 0.5, 'andreas');
  z.fxSchreiben(1, { wet: 0.5 }, 'andreas');
  assert.deepEqual(calls, [['row', 'deck/1/bk/1', 0.5, 'andreas'], ['/k/teil'], ['fx', 1, { art: 1, wet: 0.5 }, 'andreas'], ['/k/fx']]);
});
