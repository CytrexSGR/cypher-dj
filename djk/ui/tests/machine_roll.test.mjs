// Note repeat on a groove machine (POST /maschine/note with `repeat`, machine_roll.ts): the grid beat of the first hit, the commands to the core, the lease, and
// the hits of an armed take on the grid. The core side is a double; the clock is the beat the test sends. 120 bpm, the unit plays slot 1, a 16-step cell from beat 8.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { firstGridBeat, hitBeat, rollLength, rollenVon } from '../areas/live/machine_roll.ts';

const Z = () => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: [{ beat: 0, laenge: 0.125, ton: 36, vel: 100 }] });

test('rollLength takes the eight spacings, rounded forms too, and nothing else', () => {
  assert.equal(rollLength(0.3333), 1 / 3);
  assert.equal(rollLength(0.0625), 1 / 16);
  assert.equal(rollLength(1), 1);
  assert.equal(rollLength(0), 0);
  for (const x of [0.3, 2, -1, '0.25', null, NaN]) assert.equal(rollLength(x), null, String(x));
});

test('firstGridBeat: a little late still counts as that beat, else the next one', () => {
  assert.equal(firstGridBeat(9.0, 0.25), 9.0);
  assert.equal(firstGridBeat(9.05, 0.25), 9.0);
  assert.equal(firstGridBeat(9.1, 0.25), 9.25);
  assert.equal(firstGridBeat(9.02, 0.0625), 9.0625, 'at 1/64 the window is a third of the spacing');
  assert.equal(firstGridBeat(9.5, 1), 10);
});

test('hitBeat: swing moves every second sixteenth and no other spacing', () => {
  assert.equal(hitBeat(4, 0.25, 0.6), 1);
  assert.ok(Math.abs(hitBeat(5, 0.25, 0.6) - 1.3) < 1e-12);
  assert.equal(hitBeat(3, 0.5, 0.7), 1.5);
});

async function aufbau(t) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  const kern = { status: () => ({ status: 1, grund: '' }), gesendet: [], id: 1000 };
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++kern.id; kern.gesendet.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return kern.status(kern.gesendet.find((g) => g.id === id)); },
    kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false, tastenSpur: () => null });
  for (const n of ['neu', 'zelle', 'note', 'aufnahme']) {
    const orig = bereich[n].bind(bereich);
    bereich[n] = async (d, q) => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const spuren = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id).sort((a, b) => a.nr - b.nr); };
  const uhr = (beat) => bereich.ereignis('/uhr', { beat, bpm: 120 });
  const zelleEv = (sp, f) => bereich.ereignis('/zustand/zelle', { spur: spuren()[sp - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0, ...f });
  const noten = () => spuren()[0].mzellen[0].noten;
  const rolls = () => kern.gesendet.filter((g) => g.adresse === '/k/arr/roll').map((g) => g.felder);
  const note = (body) => bereich.note({ platz: 1, spur: 1, ton: 40, vel: 100, ...body }, 'andreas');
  const bereit = async (arm = true) => {
    assert.equal((await bereich.neu({ platz: 1, typ: 'rb338' }, 'andreas')).code, 200);
    assert.equal((await bereich.zelle({ platz: 1, spur: 1, slot: 1, zelle: Z() }, 'andreas')).code, 200);
    uhr(8.5); zelleEv(1, { zelle: 1, ab_beat: 8 });
    if (arm) assert.equal((await bereich.aufnahme({ platz: 1, spur: 1, an: true }, 'andreas')).code, 200);
  };
  return { bereich, kern, uhr, note, noten, rolls, bereit, spuren, ruhe: () => bereich.aufn.ruhe() };
}

test('repeat sends one /k/arr/roll with the grid beat, repeating it renews the velocity, 0 ends it', async (t) => {
  const z = await aufbau(t);
  await z.bereit(false);
  z.uhr(9.1);
  const a = await z.note({ repeat: 0.25 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.ab_beat, 9.25);
  z.uhr(9.6);
  assert.equal((await z.note({ vel: 60, repeat: 0.25 })).code, 200);
  assert.equal((await z.note({ vel: 0, repeat: 0 })).code, 200);
  const r = z.rolls();
  assert.equal(r.length, 3);
  assert.deepEqual([r[0].ton, r[0].vel, r[0].laenge_beats, r[0].ab_beat, r[0].swing], [40, 100, 0.25, 9.25, 0.5]);
  assert.equal(r[1].vel, 60);
  assert.deepEqual([r[2].vel, r[2].laenge_beats], [0, 0]);
  assert.equal(z.kern.gesendet.filter((g) => g.adresse === '/k/arr/note').length, 0, 'the hits are the core\'s, no /k/arr/note');
});

test('a spacing that is none of the eight is refused; without a clock a roll is refused', async (t) => {
  const z = await aufbau(t);
  await z.bereit(false);
  assert.equal((await z.note({ repeat: 0.3 })).j.fehler, 'argument_ungueltig');
  assert.equal(z.rolls().length, 0);
});

test('a plain note off ends a running roll of that note', async (t) => {
  const z = await aufbau(t);
  await z.bereit(false);
  z.uhr(9.0);
  await z.note({ repeat: 0.25 });
  await z.note({ vel: 0 });
  assert.deepEqual(z.rolls().map((f) => f.vel), [100, 0]);
  assert.equal(z.kern.gesendet.filter((g) => g.adresse === '/k/arr/note').length, 1);
});

test('a refused roll is not kept: the server records nothing of it', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.kern.status = () => ({ status: 6, grund: 'kein_platz' });
  z.uhr(9.0);
  assert.equal((await z.note({ repeat: 0.25 })).j.fehler, 'kein_platz');
  z.uhr(10.0); rollenVon({ aufnahme: z.bereich.aufn }).tick();
  z.uhr(11.0); await z.ruhe();
  assert.ok(!z.noten().some((n) => n.ton === 40 && n.beat > 1));
});

test('the hits of a 1/8 roll land on the grid of the armed pattern', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(9.02);
  await z.note({ repeat: 0.5 });          // first hit: beat 9 (just behind)
  z.uhr(10.55); rollenVon({ aufnahme: z.bereich.aufn }).tick();   // 9.5, 10, 10.5
  await z.note({ vel: 0, repeat: 0 });
  z.uhr(11.0); await z.ruhe();
  assert.deepEqual(z.noten().filter((n) => n.ton === 40).map((n) => n.beat).sort(), [1, 1.5, 2, 2.5]);
});

test('hits finer than the step share one note with a retrig (1/32 on a sixteenth step)', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(9.0);
  await z.note({ repeat: 0.125 });
  z.uhr(9.4); rollenVon({ aufnahme: z.bereich.aufn }).tick();     // 9, 9.125, 9.25, 9.375
  await z.note({ vel: 0, repeat: 0 });
  z.uhr(11.0); await z.ruhe();
  const n = z.noten().filter((x) => x.ton === 40).sort((a, b) => a.beat - b.beat);
  assert.deepEqual(n.map((x) => [x.beat, x.laenge, x.retrig?.rate]), [[1, 0.25, 12], [1.25, 0.25, 12]], 'rate 12 = 1/32');
});

test('a triplet roll finer than the step spans two steps with three hits', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(9.0);
  await z.note({ repeat: 0.1667 });
  z.uhr(9.45); rollenVon({ aufnahme: z.bereich.aufn }).tick();
  await z.note({ vel: 0, repeat: 0 });
  z.uhr(11.0); await z.ruhe();
  const n = z.noten().filter((x) => x.ton === 40);
  assert.deepEqual(n.map((x) => [x.beat, x.laenge, x.retrig?.rate]), [[1, 0.5, 11]], 'rate 11 = 1/16 triplet, one note over half a beat');
});

// two hits of one take in one step: the pattern holds one note there, so the note has to keep the denser figure, not the first one it was given
async function zweiTreffer(t, hits) {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(9.0);
  const id = z.spuren()[0].id;
  for (const [beat, len, vel] of hits) assert.equal(z.bereich.aufn.rollHit(id, 40, vel, beat, len), true);
  z.uhr(11.0); await z.ruhe();
  return z.noten().filter((x) => x.ton === 40).map((x) => [x.beat, x.laenge, x.vel, x.retrig?.rate]);
}

test('a finer roll in the step of a plain hit keeps its retrig', async (t) => {
  assert.deepEqual(await zweiTreffer(t, [[9.0, 0.25, 100], [9.0, 0.125, 100], [9.125, 0.125, 100]]), [[1, 0.25, 100, 12]]);
});

test('a roll that gets finer within one step keeps the finer rate', async (t) => {
  assert.deepEqual(await zweiTreffer(t, [[9.0, 0.125, 100], [9.0625, 0.0625, 100]]), [[1, 0.25, 100, 15]]);
});

test('a plain or coarser hit after a fine one in the same step does not take the retrig away', async (t) => {
  assert.deepEqual(await zweiTreffer(t, [[9.0, 0.0625, 100], [9.125, 0.125, 100], [9.0, 0.25, 100]]), [[1, 0.25, 100, 15]]);
});

test('a plain hit after a fine roll in the same step keeps the roll', async (t) => {
  assert.deepEqual(await zweiTreffer(t, [[9.0, 0.125, 90], [9.125, 0.125, 90], [9.0, 0.25, 120]]), [[1, 0.25, 127, 12]], 'the accent of the plain hit');
});

test('tightening from a triplet to 1/32 does not double the following step', async (t) => {
  const noten = await zweiTreffer(t, [[9.0, 1 / 6, 100], [9.25, 0.125, 100], [9.0, 0.125, 100]]);
  noten.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < noten.length; i++) assert.ok(noten[i - 1][0] + noten[i - 1][1] <= noten[i][0] + 1e-9, JSON.stringify(noten));
});

test('a new spacing just after a hit takes the next point of the new grid, never a second hit on top', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(9.0);
  await z.note({ repeat: 0.25 });
  z.uhr(9.26);                                                   // the hit at 9.25 just sounded
  const a = await z.note({ repeat: 0.125 });
  assert.equal(a.j.ab_beat, 9.375, 'not 9.25 again');
  assert.equal((await z.note({ repeat: 0.125 })).j.ab_beat, 9.375, 'saying it again moves nothing');
  z.uhr(9.4); rollenVon({ aufnahme: z.bereich.aufn }).tick();
  await z.note({ vel: 0, repeat: 0 });
  z.uhr(11.0); await z.ruhe();
  const n = z.noten().filter((x) => x.ton === 40).sort((x, y) => x.beat - y.beat);
  assert.deepEqual(n.map((x) => x.beat), [1, 1.25], 'one note a step');
});

test('a tap between two grid points is in the take once, on the beat the core plays it', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  z.uhr(9.1);
  await z.note({ repeat: 0.25 });
  z.uhr(9.12);
  assert.equal((await z.note({ vel: 0, repeat: 0 })).code, 200);
  assert.deepEqual(z.rolls().map((f) => f.vel), [100, 0], 'the core is told the pad is up');
  z.uhr(9.9); rollenVon({ aufnahme: z.bereich.aufn }).tick();
  assert.equal(rollenVon({ aufnahme: z.bereich.aufn }).has(1, z.spuren()[0].id, 40), false, 'one hit and gone');
  z.uhr(11.0); await z.ruhe();
  assert.deepEqual(z.noten().filter((x) => x.ton === 40).map((x) => x.beat), [1.25]);
});

test('a roll nobody repeats ends after the lease', async (t) => {
  const z = await aufbau(t);
  await z.bereit();
  let jetzt = 1000;
  z.uhr(9.0);
  await z.note({ repeat: 0.25 });
  const rolls = rollenVon({ aufnahme: z.bereich.aufn });
  const alt = rolls.clock.now;
  rolls.clock.now = () => jetzt;
  t.after(() => { rolls.clock.now = alt; });
  await z.note({ repeat: 0.25 });
  jetzt += 2500; rolls.tick();
  assert.equal(rolls.has(1, z.spuren()[0].id, 40), false);
});
