// The runner of the visible plan (areas/fahrplan/runner.ts) on a fake clock: arming, NOT, halts, the spare. No server, no core.
// The beat clock is set by hand; `at(bar)` stands for "the clock reaches the first beat of that bar".
import test from 'node:test';
import assert from 'node:assert/strict';
import { Laeufer } from '../areas/fahrplan/runner.ts';
import { leerPlan, ausDatei } from '../areas/fahrplan/model.ts';

const fahrt = (nach) => [{ ziel: 'deck/1/eq/mitte', ab_takt: 1, takte: 2, nach }];
const schritt = (text, opt = {}) => ({ akt: 'open', takte: 16, energie: 2, text, fahrten: fahrt(-6), statt: opt.spare ? { text: opt.spare, fahrten: fahrt(-12) } : null });

function bank(o = {}) {
  const w = { beat: 16, ms: 0, ki: false, keineUhr: false, gestartet: [], gestoppt: [], gesichert: null, gemeldet: 0, laufend: new Set(), weigern: o.weigern ?? (() => null) };
  const l = new Laeufer({
    uhr: () => (w.keineUhr ? null : { beat: w.beat }), proTakt: () => 4, kiGestoppt: () => w.ki, jetzt: () => w.ms,
    starte: async (name, fahrten, takt) => {
      w.gestartet.push({ name, takt, fahrten });
      const grund = w.weigern(name);
      if (grund) return { ok: false, grund };
      w.laufend.add(name);
      return { ok: true };
    },
    stoppe: async (name) => { w.gestoppt.push(name); return w.laufend.delete(name); },
    sichere: (p) => { w.gesichert = structuredClone(p); },
    melde: () => { w.gemeldet++; },
  }, o.plan ?? leerPlan());
  w.tick = async () => { l.tick(); await l.ruhe(); };
  w.at = async (bar, beats = 0) => { w.beat = (bar - 1) * 4 + beats; w.ms += 1000; await w.tick(); };
  w.not = async () => { w.ms += 1000; const r = l.not(); await l.ruhe(); return r; };
  return { l, w };
}
const stand = (l) => l.plan.eintraege.map((e) => `${e.text}:${e.stand}`);

test('start takes the first phrase bar at least 3 bars ahead and arms the block 2 bars before it, as fp-<nr>', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats'), schritt('bring the bass')]);
  await w.at(5);
  assert.equal(w.gestartet.length, 0, 'a plan that is only laid starts nothing');
  assert.equal(l.plan.zustand, 'bereit');
  assert.equal(l.los().ok, true);
  assert.equal(l.plan.naechster_takt, 9);
  await w.at(6);
  assert.equal(w.gestartet.length, 0);
  await w.at(7);
  assert.deepEqual(w.gestartet.map((g) => [g.name, g.takt]), [['fp-1', 9]]);
  await w.at(8);
  assert.equal(w.gestartet.length, 1, 'only one block is ever armed');
  await w.at(9);
  assert.deepEqual(stand(l), ['open the hats:laeuft', 'bring the bass:geplant']);
  assert.equal(l.plan.naechster_takt, 25);
  await w.at(23);
  assert.deepEqual(w.gestartet.map((g) => [g.name, g.takt]), [['fp-1', 9], ['fp-2', 25]]);
  await w.at(25);
  assert.deepEqual(stand(l), ['open the hats:gespielt', 'bring the bass:laeuft']);
});

test('NOT before arming changes the sentence to the spare, a second NOT drops the step; nothing goes to the core', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats', { spare: 'ride the filter' }), schritt('bring the bass')]);
  l.los();
  await w.not();
  assert.deepEqual(stand(l), ['ride the filter:geplant', 'bring the bass:geplant']);
  assert.equal(l.plan.naechster_takt, 9, 'the spare takes the same start');
  await w.not();
  assert.deepEqual(stand(l), ['ride the filter:nein', 'bring the bass:geplant']);
  assert.equal(w.gestartet.length, 0);
  assert.equal(w.gestoppt.length, 0);
  assert.deepEqual(l.plan.ereignisse.filter((e) => e.art === 'not').map((e) => e.text), ['open the hats', 'ride the filter']);
  await w.at(7);
  assert.deepEqual(w.gestartet.map((g) => [g.name, g.takt]), [['fp-2', 9]], 'the next step moves up to that start');
});

test('NOT twice within 300 ms counts once', async () => {
  const { l } = bank();
  l.dazu([schritt('open the hats', { spare: 'ride the filter' })]);
  l.not();
  l.not();
  await l.ruhe();
  assert.deepEqual(stand(l), ['ride the filter:geplant']);
});

test('NOT after arming takes the run back and puts the spare on the next phrase bar; NOT again drops it', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats', { spare: 'ride the filter' }), schritt('bring the bass')]);
  l.los();
  await w.at(7);
  await w.at(8);
  await w.not();
  assert.deepEqual(w.gestoppt, ['fp-1']);
  assert.equal(l.plan.naechster_takt, 17, 'bar 9 is one bar away: the next phrase bar at least 2 bars ahead');
  assert.equal(stand(l)[0], 'ride the filter:geplant');
  await w.at(15);
  assert.deepEqual(w.gestartet.map((g) => [g.name, g.takt]), [['fp-1', 9], ['fp-1-s', 17]]);
  assert.equal(w.gestartet[1].fahrten[0].nach, -12, 'the spare brings its own moves');
  await w.not();
  assert.deepEqual(w.gestoppt, ['fp-1', 'fp-1-s']);
  assert.deepEqual(stand(l), ['ride the filter:nein', 'bring the bass:geplant']);
  assert.equal(l.plan.naechster_takt, 17, 'the next step takes the first phrase bar at least 2 bars ahead');
});

test('NOT in the last 2 beats before a start goes to the step after it: the block is already on its way', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats'), schritt('bring the bass')]);
  l.los();
  await w.at(7);
  w.beat = 8 * 4 - 1.5;   // 1.5 beats before bar 9
  await w.not();
  assert.equal(w.gestoppt.length, 0);
  assert.deepEqual(stand(l), ['open the hats:scharf', 'bring the bass:nein']);
});

test('Stop Cypher halts the plan and takes the armed block back; releasing it starts nothing', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats')]);
  l.los();
  await w.at(7);
  w.ki = true;
  await w.at(8);
  assert.equal(l.plan.zustand, 'gehalten');
  assert.equal(l.plan.halt_grund, 'stopp_cypher');
  assert.deepEqual(w.gestoppt, ['fp-1']);
  assert.deepEqual(stand(l), ['open the hats:geplant']);
  w.ki = false;
  await w.at(9);
  await w.at(30);
  assert.equal(w.gestartet.length, 1);
  assert.equal(l.plan.zustand, 'gehalten');
  assert.equal(l.los().ok, true);
  assert.equal(l.plan.naechster_takt, 33, 'START lays it on the next phrase, never catching up');
});

test('a clock that stands still or is gone halts the plan', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats')]);
  l.los();
  await w.at(6);
  w.ms += 4000;
  await w.tick();
  assert.equal(l.plan.halt_grund, 'uhr');
  l.los();
  w.keineUhr = true;
  await w.tick();
  assert.equal(l.plan.halt_grund, 'uhr');
  assert.equal(w.gestartet.length, 0);
});

test('a refused block falls to its spare; a refused spare leaves the step out with the reason and the next phrase part takes over', async () => {
  const { l, w } = bank({ weigern: (name) => (name.startsWith('fp-1') ? 'channel is held by hand' : null) });
  l.dazu([schritt('open the hats', { spare: 'ride the filter' }), schritt('bring the bass')]);
  l.los();
  await w.at(7);
  assert.equal(stand(l)[0], 'ride the filter:geplant');
  await w.at(7, 1);
  assert.equal(stand(l)[0], 'ride the filter:ausgelassen');
  assert.equal(l.plan.eintraege[0].grund, 'channel is held by hand');
  assert.equal(l.plan.naechster_takt, 17);
  assert.ok(l.plan.ereignisse.some((e) => e.art === 'refused' && e.grund === 'channel is held by hand'), 'the refusal reaches her as an event');
  await w.at(15);
  assert.equal(w.gestartet.at(-1).name, 'fp-2');
});

test('a saved running plan comes back held, with the armed step planned again', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats')]);
  l.los();
  await w.at(7);
  const neu = ausDatei(JSON.stringify(w.gesichert));
  assert.equal(neu.zustand, 'gehalten');
  assert.equal(neu.halt_grund, 'neustart');
  assert.deepEqual(neu.eintraege.map((e) => e.stand), ['geplant']);
  const zweite = bank({ plan: neu });
  await zweite.w.at(30);
  assert.equal(zweite.w.gestartet.length, 0);
});

test('an AI cannot take out or clear a step that starts in less than 16 bars; the owner can', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats'), schritt('bring the bass'), schritt('drop the kick')]);
  l.los();
  await w.at(5);
  assert.equal(l.weg(1, 'cypher').fehler, 'zu_nah');
  assert.equal(l.leer('cypher').fehler, 'zu_nah');
  assert.equal(l.weg(2, 'cypher').ok, true, 'bar 25 is 20 bars away');
  assert.equal(l.weg(1, 'andreas').ok, true);
  assert.equal(l.leer('andreas').ok, true);
  assert.equal(l.plan.zustand, 'bereit');
  assert.equal(l.plan.eintraege.filter((e) => e.stand === 'geplant').length, 0);
});

test('the queue running dry is an event, once', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats')]);
  l.los();
  await w.at(7);
  await w.at(9);
  await w.at(10);
  assert.equal(l.plan.ereignisse.filter((e) => e.art === 'empty').length, 1);
});

test('a plan that ran dry is over 32 bars after its last block: steps laid later wait for START; laid sooner they run on', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats')]);
  l.los();
  await w.at(7);
  await w.at(9);
  await w.at(25);
  await w.at(40);
  assert.equal(l.plan.zustand, 'laeuft', 'inside the 32 bars after bar 25 she may still lay the next step');
  l.dazu([schritt('bring the bass')]);
  await w.at(41);
  await w.at(l.plan.naechster_takt - 2);
  assert.equal(w.gestartet.at(-1).name, 'fp-2');
  await w.at(l.plan.naechster_takt);
  const ende = l.plan.naechster_takt;
  await w.at(ende);
  await w.at(ende + 32);
  assert.deepEqual([l.plan.zustand, l.plan.naechster_takt], ['bereit', null]);
  l.dazu([schritt('drop the kick')]);
  await w.at(ende + 60);
  await w.at(ende + 90);
  assert.equal(w.gestartet.length, 2, 'nothing starts by itself after the set was over');
});

test('silence takes the running block back too; Stop Cypher and a halt by the AI leave that to the track routes', async () => {
  for (const [grund, gestoppt] of [['stille', ['fp-1']], ['halt', []]]) {
    const { l, w } = bank();
    l.dazu([schritt('open the hats'), schritt('bring the bass')]);
    l.los();
    await w.at(7);
    await w.at(9);
    l.halt(grund);
    await l.ruhe();
    assert.deepEqual(w.gestoppt, gestoppt, grund);
  }
});

test('a run that is already gone is not asked to stop again and again', async () => {
  const { l, w } = bank();
  l.dazu([schritt('open the hats')]);
  l.los();
  await w.at(7);
  w.laufend.clear();   // POST /abbruch ended it first
  l.halt('abbruch');
  await l.ruhe();
  for (let i = 0; i < 20; i++) await w.tick();
  assert.deepEqual(w.gestoppt, ['fp-1']);
});
