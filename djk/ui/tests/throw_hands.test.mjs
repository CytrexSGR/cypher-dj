// Several hands on one send: a learned throw, a built-in throw key, the agent's hold_beats and the held key of the page. Whoever lets go last puts the
// send back to what it was before the first of them. Fake core, no sockets for the unit part; the wiring is checked on the real page server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echterServer } from './support/echter_server.mjs';
import { belegeTestInstanz } from './support/instance.mjs';
import { deskArea } from '../areas/desk/area.ts';
import { SendThrows } from '../areas/lernziele/send_throw.ts';
import { HandRows } from '../hand_rows.ts';

// one fake core table: both holders write into it, the desk hears the reports
function world(start = {}, { project = null, agentBack } = {}) {
  const values = { ...start }, parts = [];
  let area = null;
  const report = (pfad, wert) => { values[pfad] = wert; area.ereignis('/e/regler', { pfad, wert, halter: 'andreas' }); };
  const ctx = {
    sende: (a, f) => { if (a === '/k/teil') { parts.push(f); report(f.pfad, f.nach); } return 1; }, quelle: () => 'andreas', log: () => undefined,
    projekt: () => project,
    baukasten: { geladen: () => ({ 'fx/3': 'fx-echo', 'fx/4': 'fx-federtank' }), setzeGraph: async () => ({ code: 200, j: {} }) },
  };
  const hand = new HandRows();   // the one ledger of the desk's keys and the learned throws, as the server wires it
  area = deskArea(ctx, { hand, ...(agentBack ? { agentBack } : {}) });
  for (const [p, v] of Object.entries(start)) report(p, v);
  const throws = new SendThrows({
    zugang: () => ({ lies: (p) => values[p], setze: async (p, v) => { area.handWrote(p); report(p, v); return true; } }), log: () => undefined,
    hand, ...(agentBack ? { agentBack } : {}),
  });
  return { values, parts, area, throws };
}
const echoRow = () => {
  const w = world();
  w.area.hold('probe', [{ kind: 'echo', at: 'A' }]);
  return w.parts[0].pfad;
};

for (const [name, steps] of [
  ['learned down, key down, learned up, key up', 'LKlk'], ['key down, learned down, key up, learned up', 'KLkl'],
  ['learned down, key down, key up, learned up', 'LKkl'], ['key down, learned down, learned up, key up', 'KLlk'],
  ['a learned tap right after the key', 'KkLl'], ['a key right after a learned tap', 'LlKk'],
]) {
  test(`a learned throw and a built-in key on one send: ${name}`, async () => {
    const row = echoRow();
    const w = world({ [row]: -18 });
    const step = {
      L: () => w.throws.behandle(`modul/throw/${row}`, 1), l: () => w.throws.behandle(`modul/throw/${row}`, 0),
      K: () => w.area.hold('s8', [{ kind: 'echo', at: 'A' }]), k: () => w.area.hold('s8', []),
    };
    let down = 0;
    for (const s of steps) {
      step[s]();
      await w.throws.leer();
      down += s === s.toUpperCase() ? 1 : -1;
      assert.equal(w.values[row], down > 0 ? 0 : -18, `after ${s} of ${steps}`);
    }
  });
}

test('the press of a throw key is a grip of his hand: the agent parts on the row end', () => {
  const row = echoRow();
  const w = world({ [row]: -200 }, { agentBack: (p) => (p === row ? -200 : undefined) });
  w.values[row] = 0;
  w.area.ereignis('/e/regler', { pfad: row, wert: 0, halter: 'cypher' });   // the agent's hold is open
  w.area.hold('s8', [{ kind: 'echo', at: 'A' }]);
  w.area.hold('s8', []);
  assert.deepEqual(w.parts.map((f) => [f.nach, f.hoerschein]), [[0, 'hand'], [-200, 'hand']]);
});

test('the held key of the page: a send row of a strom track is held, any other project row is not', () => {
  const project = { spuren: [{ id: 's1', nr: 11, art: 'strom', strom: 1 }] };
  const w = world({ 'spur/11/send/1': -12, 'spur/12/send/1': -12 }, { project });
  w.area.hold('pageab12', [{ kind: 'send', at: 'spur/11/send/1' }, { kind: 'send', at: 'spur/12/send/1' }]);
  assert.deepEqual([w.values['spur/11/send/1'], w.values['spur/12/send/1']], [0, -12]);
  w.area.hold('pageab12', []);
  assert.equal(w.values['spur/11/send/1'], -12);
  assert.throws(() => w.area.hold('pageab12', [{ kind: 'send', at: 'master/pegel' }]), /holds/);
});

// --- on the real page server ---------------------------------------------------------------------------------------------------------------------
belegeTestInstanz();
const CYPHER = { 'x-djk-quelle': 'cypher' };
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const teile = (s) => s.log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/teil').map((z) => z.felder);
const ack = (o, f) => o.vomKern({ adresse: '/q', felder: { id: f.id, quelle: f.quelle, status: 2, ist_sample: 0, ist_beat: 0, grund: '' } });
async function call(s, route, body, kopf) {   // the core double acks every part that arrives while the call waits
  let n = teile(s).length, fertig = false;
  const p = s.post(route, body, kopf);
  void p.then(() => { fertig = true; });
  for (let i = 0; i < 1500 && !fertig; i++) {
    while (teile(s).length > n) { ack(s.o, teile(s)[n]); n++; }
    await warte(20);
  }
  return p;
}
const report = (s, pfad, wert, halter) => s.o.vomKern({ adresse: '/e/regler', felder: { pfad, wert, halter } });
async function until(cond) { for (let i = 0; i < 500 && !cond(); i++) await warte(20); assert.ok(cond(), 'timed out'); }

test('the agent holds a row, his key takes it over: release writes the value from before the agent', async (t) => {
  const s = await echterServer(t, 'th', 0);
  s.o.kern.uhr = { beat: 100.5, bpm: 170, mono_ns: 0 };
  report(s, 'deck/1/kill/tief', 0, 'niemand');
  const hold = await call(s, '/regler', { pfad: 'deck/1/kill/tief', nach: 1, hold_beats: 8 }, CYPHER);
  assert.equal(hold.code, 200, JSON.stringify(hold.j));
  report(s, 'deck/1/kill/tief', 1, 'cypher');
  s.log.length = 0;
  await call(s, '/controller/desk/hold', { hand: 's8', holds: [{ kind: 'bass', at: 'A' }] });
  await call(s, '/controller/desk/hold', { hand: 's8', holds: [] });
  const last = teile(s).filter((f) => f.pfad === 'deck/1/kill/tief').at(-1);
  assert.deepEqual([last.nach, last.quelle, last.hoerschein], [0, 'andreas', 'hand'], JSON.stringify(teile(s)));
});

test('the agent cannot hold a row he holds on a key', async (t) => {
  const s = await echterServer(t, 'th', 1);
  s.o.kern.uhr = { beat: 100.5, bpm: 170, mono_ns: 0 };
  report(s, 'deck/1/kill/tief', 0, 'niemand');
  await call(s, '/controller/desk/hold', { hand: 's8', holds: [{ kind: 'bass', at: 'A' }] });
  const r = await call(s, '/regler', { pfad: 'deck/1/kill/tief', nach: 1, hold_beats: 2 }, CYPHER);
  assert.deepEqual([r.code, r.j.fehler], [409, 'hold_beats'], JSON.stringify(r.j));
  await call(s, '/controller/desk/hold', { hand: 's8', holds: [] });
});

test('a learned throw takes over the agent hold on its send', async (t) => {
  const s = await echterServer(t, 'th', 2);
  s.o.kern.uhr = { beat: 100.5, bpm: 170, mono_ns: 0 };
  report(s, 'deck/1/send/2', -200, 'niemand');
  const hold = await call(s, '/regler', { pfad: 'deck/1/send/2', nach: 0, hold_beats: 8 }, CYPHER);
  assert.equal(hold.code, 200, JSON.stringify(hold.j));
  report(s, 'deck/1/send/2', 0, 'cypher');
  s.log.length = 0;
  let acked = 0;
  const press = (wert) => s.o.vomKern({ adresse: '/e/seitenziel', felder: { ziel: 'modul/throw/deck/1/send/2', wert, quelle: 1, sample: 0, beat: 0 } });
  const written = async (n) => { await until(() => teile(s).length >= n); while (acked < teile(s).length) ack(s.o, teile(s)[acked++]); };
  press(1); await written(1);
  press(0); await written(2);
  assert.deepEqual(teile(s).map((f) => f.nach), [0, -200]);
});
