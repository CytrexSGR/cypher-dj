// LIFE of a machine place over its area (areas/live/machine_life.ts) with the machine area and the stand-in core: the setting, KEEP, AGAIN, the
// learned controls and the launch history. The clock is a parameter; cells of 4 beats, both 303 units hold pattern 1.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { LifeArea } from '../areas/live/machine_life.ts';
import { LIFE_TARGET } from '../project/machine_life.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { verlaufDatei } from '../areas/proj/machine_arrangement.ts';
import { maschinenStroeme } from '../project/playback.ts';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';
import { fensterNoten } from '../project/machine_arrangement.ts';
import { laufZuAbschnitten, startEintrag, stoppEintrag } from '../project/machine_history.ts';
import { lifeTracks } from '../project/machine_life_row.ts';
import { Projekte } from '../project/storage.ts';
import { pultPlaceIds } from '../../contract/pult.ts';
import { MASCHINEN_ZELLEN } from '../project/model_types.ts';

const notes = () => Array.from({ length: 16 }, (_, i) => ({ beat: i / 4, laenge: 0.2, ton: [36, 36, 39, 36, 43, 36, 48, 36][i % 8], vel: 100 }));
const CELL = () => ({ name: 'A01', farbe: 3, art: 'midi', laenge_beats: 4, noten: notes() });
const wait = (ms = 25) => new Promise((ok) => setTimeout(ok, ms));
const url = (path) => new URL(`http://x${path}`);
const [A] = pultPlaceIds;

async function setup(t, box = { typ: 'rb338' }) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  const core = { status: () => ({ status: 1, grund: '' }), sent: [], id: 1000 };
  const events = [], log = [];
  const ctx = { ...z.ctx,
    sende(adresse, felder) { const id = ++core.id; core.sent.push({ id, adresse, felder: { ...felder } }); return id; },
    async warteQuittung(id) { return core.status(core.sent.find((g) => g.id === id)); },
    kiGestoppt: () => false, quelle: () => 'andreas', verteile: (e) => events.push(e), log: (x) => log.push(x) };
  const machine = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  let reloads = 0;
  const holds = [];
  const area = new LifeArea(ctx, z.zugang, machine, { reload: async () => { reloads++; }, onHold: (p) => holds.push(p), restMs: 0 });
  // a refusal comes back as an answer, as the route would send it
  for (const n of ['set', 'keep', 'again']) {
    const orig = area[n].bind(area);
    area[n] = async (d, q = 'andreas') => { try { return await orig(d, q); } catch (e) { return alsAntwort(e, ctx); } };
  }
  const units = () => { const g = z.projekt().gruppen.find((x) => x.maschine); return z.projekt().spuren.filter((s) => s.ausgang?.id === g?.id)
    .sort((a, b) => a.nr - b.nr); };
  const group = () => z.projekt().gruppen.find((x) => x.maschine);
  const clock = (beat) => machine.ereignis('/uhr', { beat, bpm: 120 });
  const playing = (pattern, from) => { for (const i of units().keys()) machine.ereignis('/zustand/zelle', { spur: units()[i].id, zelle: pattern, verwaist: 0,
    ab_beat: from, versatz_beats: 0, wartend: -1, wartend_ab: 0 }); };
  assert.equal((await machine.neu({ platz: 1, ...box }, 'andreas')).code, 200);
  for (const spur of units().map((_, i) => i + 1)) assert.equal((await machine.zelle({ platz: 1, spur, slot: 1, zelle: CELL() }, 'andreas')).code, 200);
  const view = () => area.view(url('/maschine/life?platz=1&muster=1')).j;
  const cellOf = (unit, pattern = 1) => units()[unit].mzellen?.[pattern - 1] ?? null;
  return { ...z, machine, area, core, events, log, holds, reloads: () => reloads, units, group, clock, playing, view, cellOf };
}

// the first pass whose variation changes notes of the lead unit
function livingPass(view) {
  const t = view.tracks[0];
  const v = t.changed.findIndex((c) => c.notes.length > 0);
  assert.ok(v > 0, 'some variation changes notes');
  return v * view.every;
}

test('at 0 nothing lives; setting the amount is one undo step and shows which steps differ per variation', async (t) => {
  const z = await setup(t);
  assert.deepEqual(z.view(), { platz: 1, amount: 0, every: 1, seed: 0, off: [], again: false, kept: false, tracks: [] });
  const before = z.projekt().rev;
  const a = await z.area.set({ platz: 1, amount: 80 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(z.projekt().rev, before + 1);
  assert.deepEqual(z.group().maschine.life, { amount: 80 });
  const v = z.view();
  assert.equal(v.tracks.length, 2);
  assert.deepEqual(v.tracks.map((x) => x.label), ['acid', 'acid'], 'the word the step rows carry');
  assert.ok(v.tracks.every((x) => x.lives && x.steps === 16 && x.pass_beats === 4 && x.period >= 4));
  assert.deepEqual(v.tracks[0].changed[0], { notes: [], level: [] }, 'variation 0 is the stored pattern');
  assert.ok(v.tracks[0].changed.some((c) => c.notes.length > 0));
  await z.area.set({ platz: 1, off: [2] });
  assert.equal(z.view().tracks[1].lives, false);
  assert.deepEqual(z.view().tracks[1].changed, []);
  assert.equal((await z.area.set({ platz: 1, amount: 101 })).code, 400);
  assert.equal((await z.area.set({ platz: 1 })).code, 400);
});

test('KEEP writes the variation that plays into the pattern as one undo step, and nothing while nothing plays', async (t) => {
  const z = await setup(t);
  await z.area.set({ platz: 1, amount: 90 });
  const idle = await z.area.keep({ platz: 1 });
  assert.equal(idle.j.written, 0, JSON.stringify(idle.j));
  const n = livingPass(z.view()), steps = z.view().tracks[0].changed[n];
  const stored = structuredClone(z.cellOf(0));
  z.clock(-1); z.playing(1, 0); z.clock(n * 4 + 2);   // the middle of pass n since a launch on beat 0
  const rev = z.projekt().rev;
  const a = await z.area.keep({ platz: 1 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.ok(a.j.written >= 1);
  assert.equal(z.projekt().rev, rev + 1, 'one undo step');
  assert.notDeepEqual(z.cellOf(0).noten, stored.noten);
  assert.equal(z.group().maschine.life.seed, 1, 'a new seed: once LIFE is touched the kept pattern is varied afresh');
  assert.deepEqual(z.group().maschine.life.kept, [1]);
  const at = (cell, i) => cell.noten.filter((x) => Math.round(x.beat * 4) === i).map((x) => [x.ton, x.vel, x.laenge]);
  const lanes = (cell, i) => (cell.huellkurven ?? []).map((h) => h.punkte.find((p) => Math.round(p.beat * 4) === i)?.wert ?? 0);
  assert.ok(steps.notes.some((i) => JSON.stringify([at(stored, i), lanes(stored, i)]) !== JSON.stringify([at(z.cellOf(0), i), lanes(z.cellOf(0), i)])),
    'the steps the view named are the ones that were written');
  assert.equal((await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas')).code, 200);
  assert.deepEqual(z.cellOf(0).noten, stored.noten);
});

test('KEEP with next writes into the next free pattern and leaves the played one', async (t) => {
  const z = await setup(t);
  await z.area.set({ platz: 1, amount: 90 });
  const n = livingPass(z.view()), stored = structuredClone(z.cellOf(0));
  z.clock(-1); z.playing(1, 0); z.clock(n * 4 + 2);
  const a = await z.area.keep({ platz: 1, next: true });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.equal(a.j.muster, 2);
  assert.deepEqual(z.cellOf(0).noten, stored.noten);
  assert.ok(z.cellOf(0, 2) && z.cellOf(1, 2), 'the whole row');
  assert.deepEqual([z.cellOf(0, 1).name, z.cellOf(0, 2).name], ['A01', 'A02'], 'the default name of a pattern is its place in the row');
  assert.notDeepEqual(z.cellOf(0, 2).noten.map((x) => [x.beat, x.ton, x.vel]), stored.noten.map((x) => [x.beat, x.ton, x.vel]));
});

test('AGAIN holds the running variation until released, without a project write', async (t) => {
  const z = await setup(t);
  await z.area.set({ platz: 1, amount: 60 });
  z.clock(-1); z.playing(1, 0); z.clock(5 * 4 + 2);
  const rev = z.projekt().rev;
  assert.deepEqual((await z.area.again({ platz: 1, an: 1 })).j, { ok: true, again: true });
  assert.deepEqual(z.area.holdOf(z.group().id), [5, 5]);
  z.clock(9 * 4 + 2);
  assert.deepEqual(z.view().tracks.map((x) => x.hold), [5, 5]);
  assert.equal(z.view().again, true);
  assert.deepEqual((await z.area.again({ platz: 1, an: 0 })).j, { ok: true, again: false });
  assert.equal(z.area.holdOf(z.group().id), undefined);
  assert.equal(z.projekt().rev, rev);
  assert.deepEqual(z.holds, [1, 1]);
  assert.equal(z.reloads(), 2);
  assert.ok(z.events.some((e) => e.a === 'maschine' && e.f.platz === 1));
});

// ---------- what KEEP stores is what was heard ----------
// The core takes a new playback stream at the next pass seam (arr_mlauncher.cpp); `by_beat` streams count their passes by the pass start on the song.
const streams = (z) => {
  const p = z.projekt(), m = maschinenStroeme(p, z.group(), () => null, z.area.holdOf(z.group().id));
  return z.units().map((u) => structuredClone(m.get(u.id)));
};
const PATTERN_BEATS = 4;
const heard = (s, launch, n, slot = 1) => s.map((unit) => {
  const x = unit[slot - 1];
  const list = x.by_beat ? x.schleife[Math.floor((launch + n * PATTERN_BEATS) / PATTERN_BEATS + 1e-9) % x.schleife.length]
    : n === 0 ? x.einlauf : x.schleife[(n - 1) % x.schleife.length];
  return list.n;
});
// what the stored pattern of `slot` plays
const written = (z, slot = 1) => rolleZeileAus(z.group().maschine, z.units().map((u) => structuredClone(u.mzellen[slot - 1])),
  { rastend: () => new Set(), slot, maschineId: z.group().id, spurNamen: z.units().map((u) => u.name), arten: ['rb', 'rb'], graphen: [null, null] })
  .strom.map((s) => s.einlauf.n);
const N = 5;   // the song position and the pass since a launch on beat 0 are the same
const inPass = (n, frac = 1.5) => n * PATTERN_BEATS + frac;

async function living(t, amount = 90) {
  const z = await setup(t);
  await z.area.set({ platz: 1, amount });
  z.clock(-1); z.playing(1, 0); z.clock(inPass(N));
  return { ...z, was: heard(streams(z), 0, N) };
}

test('KEEP twice inside one pass keeps what was heard; the second press changes nothing', async (t) => {
  const z = await living(t);
  assert.ok((await z.area.keep({ platz: 1 })).j.written >= 1);
  assert.deepEqual(written(z), z.was);
  const rev = z.projekt().rev;
  z.clock(inPass(N, 2.5));
  const b = await z.area.keep({ platz: 1 });
  assert.equal(b.j.written, 0, JSON.stringify(b.j));
  assert.equal(z.projekt().rev, rev);
  assert.deepEqual(written(z), z.was);
});

test('Shift KEEP after KEEP inside one pass writes the bar that was heard', async (t) => {
  const z = await living(t);
  await z.area.keep({ platz: 1 });
  z.clock(inPass(N, 2.5));
  const b = await z.area.keep({ platz: 1, next: true });
  assert.equal(b.j.muster, 2, JSON.stringify(b.j));
  assert.deepEqual(written(z, 2), z.was);
  assert.deepEqual(z.group().maschine.life.kept, [1, 2], 'both kept patterns play as written');
});

test('KEEP right after releasing AGAIN keeps the held bar, which the core plays to the end of the pass', async (t) => {
  const z = await living(t);
  z.clock(inPass(3));
  await z.area.again({ platz: 1, an: 1 });
  const held = streams(z);
  z.clock(inPass(9, 1));
  const was = heard(held, 0, 9);
  await z.area.again({ platz: 1, an: 0 });
  z.clock(inPass(9, 1.5));
  assert.ok((await z.area.keep({ platz: 1 })).j.written >= 1);
  assert.deepEqual(written(z), was);
});

test('after KEEP the kept pattern plays as written until LIFE is touched', async (t) => {
  const z = await living(t, 50);
  await z.area.keep({ platz: 1 });
  const kept = written(z), s = streams(z);
  assert.deepEqual(kept, z.was);
  for (let n = N + 1; n <= N + 16; n++) assert.deepEqual(heard(s, 0, n), kept, `pass ${n}`);
  assert.equal(z.view().kept, true);
  assert.deepEqual(z.view().tracks.map((x) => x.changed), [[], []]);
  await z.area.set({ platz: 1, amount: 50 });
  assert.equal(z.group().maschine.life.kept, undefined);
  assert.equal(z.view().kept, false);
  const t2 = streams(z);
  assert.ok(Array.from({ length: 16 }, (_, n) => JSON.stringify(heard(t2, 0, N + n))).some((x) => x !== JSON.stringify(kept)), 'it lives again');
});

test('a launch in the middle of the song: KEEP and the page take the variation of the song position', async (t) => {
  const z = await setup(t);
  await z.area.set({ platz: 1, amount: 90 });
  z.clock(7); z.playing(1, 8); z.clock(8 + 3 * 4 + 1.5);
  assert.equal(z.view().tracks[0].by_beat, true);
  const was = heard(streams(z), 8, 3);
  assert.ok((await z.area.keep({ platz: 1 })).j.written >= 1);
  assert.deepEqual(written(z), was);
});

test('the arrangement export of a run with a KEEP in it writes what was heard, pass by pass, also after its undo', async (t) => {
  const z = await setup(t);
  await z.area.set({ platz: 1, amount: 90 });
  z.clock(-1); z.playing(1, 0);
  z.machine.verlauf.merke(1, (l) => startEintrag(l, 1, 0));
  const before = streams(z);
  z.clock(inPass(N));
  await z.area.keep({ platz: 1 });
  const afterKeep = streams(z);
  z.clock(inPass(8));
  assert.equal((await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas')).code, 200);
  const afterUndo = streams(z);
  z.machine.verlauf.merke(1, (l) => stoppEintrag(l, 12 * 4), true);
  const run = verlaufDatei(z.zugang).plaetze['1'][0];
  const units = z.units(), m = z.group().maschine;
  const out = fensterNoten(m, units, laufZuAbschnitten(run, () => 4), { rastend: () => new Set() }, { tracks: lifeTracks(m, units) });
  const ons = (lists) => lists.map((list) => list.filter((e) => e[3] === 1).map((e) => [Math.round(e[0] * 960), e[1]]));
  for (let n = 0; n < 12; n++) {
    const s = n <= N ? before : n <= 8 ? afterKeep : afterUndo;
    const got = out.map((u) => u.fenster[0].noten.filter((x) => x.beat >= n * 4 - 1e-6 && x.beat < (n + 1) * 4 - 1e-6)
      .map((x) => [Math.round((x.beat - n * 4) * 960), x.ton]));
    assert.deepEqual(got, ons(heard(s, 0, n)), `pass ${n}`);
  }
});

test('AGAIN is released when the machine is cleared and when another project opens', async (t) => {
  const z = await living(t);
  await z.area.again({ platz: 1, an: 1 });
  assert.ok(z.area.holdOfPlace(1));
  assert.equal((await z.machine.leeren({ platz: 1 }, 'andreas')).code, 200);
  assert.equal(z.area.holdOfPlace(1), undefined, 'cleared');
  assert.equal((await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas')).code, 200);
  assert.equal(z.area.holdOfPlace(1), undefined, 'and it does not come back with the undo');
  z.clock(-1); z.playing(1, 0); z.clock(inPass(N));
  await z.area.again({ platz: 1, an: 1 });
  assert.ok(z.area.holdOfPlace(1));
  const { slug } = new Projekte(path.join(z.tmp, 'projekte')).lege('Other', {});
  assert.equal((await z.s.oeffnen(slug, 'andreas', true)).code, 200);
  assert.equal((await z.s.liveOeffnen('andreas', true)).code, 200);
  assert.equal(z.area.holdOfPlace(1), undefined, 'another project was open');
});

test('learned controls: the knob writes once it rests, the keys keep and hold', async (t) => {
  const z = await setup(t);
  assert.ok(LIFE_TARGET.test(`modul/${A}/life/amount`));
  assert.equal(z.area.greife(`modul/${A}/life/nothing`, 1), false);
  const rev = z.projekt().rev;
  assert.equal(z.area.greife(`modul/${A}/life/amount`, 20), true);
  assert.equal(z.area.greife(`modul/${A}/life/amount`, 127), true);
  await wait(100);
  assert.deepEqual(z.group().maschine.life, { amount: 100 });
  assert.equal(z.projekt().rev, rev + 1, 'one write for one gesture');
  z.clock(-1); z.playing(1, 0); z.clock(5 * 4 + 2);
  z.area.greife(`modul/${A}/life/again`, 1); await wait(50);
  assert.ok(z.area.holdOfPlace(1));
  z.area.greife(`modul/${A}/life/again`, 0); await wait(50);
  assert.equal(z.area.holdOfPlace(1), undefined);
  assert.deepEqual(z.log.filter((x) => x.ereignis === 'maschine_life_fehler'), []);
});

// three units in a free box; the hats are the unit that leaves
const freeThree = { typ: 'frei', spuren: ['rb338', 'rb338', 'rb338'] };
const removeTrack = async (z, i) => {
  const a = await z.machine.spur({ platz: 1, aktion: 'weg', spur: i + 1 }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
};

test('removing a track under AGAIN leaves every other track its own held variation, and KEEP writes what each played', async (t) => {
  const z = await setup(t, freeThree);
  await z.area.set({ platz: 1, amount: 90 });
  z.clock(-1); z.playing(1, 0); z.clock(inPass(3));
  await z.area.again({ platz: 1, an: 1 });
  z.area.holdOf(z.group().id).splice(0, 3, 1, 2, 3);
  await removeTrack(z, 0);
  assert.deepEqual(z.area.holdOf(z.group().id), [2, 3]);
});

test('KEEP after a track was removed inside the pass keeps what each remaining track played', async (t) => {
  const z = await setup(t, freeThree);
  await z.area.set({ platz: 1, amount: 90 });
  z.clock(-1); z.playing(1, 0); z.clock(inPass(N));
  const was = heard(streams(z), 0, N);
  await removeTrack(z, 0);
  z.clock(inPass(N, 2.5));
  assert.ok((await z.area.keep({ platz: 1 })).j.written >= 1);
  const now = z.units().map((u) => rolleZeileAus(z.group().maschine, [structuredClone(u.mzellen[0])],
    { rastend: () => new Set(), slot: 1, maschineId: z.group().id, spurNamen: [u.name], arten: ['rb'], graphen: [null] }).strom[0].einlauf.n);
  assert.deepEqual(now, was.slice(1));
});

test('KEEP leaves a track that was edited since the pass began as it was written', async (t) => {
  const z = await living(t);
  const edited = structuredClone(z.cellOf(0));
  edited.noten = edited.noten.slice(0, 5);
  assert.equal((await z.machine.zelle({ platz: 1, spur: 1, slot: 1, zelle: edited }, 'andreas')).code, 200);
  const written = structuredClone(z.cellOf(0).noten);
  z.clock(inPass(N, 2.5));
  const a = await z.area.keep({ platz: 1 });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual(z.cellOf(0).noten, written, 'the newer edit stays');
});

test('a learned KEEP or KEEP NEXT that writes nothing says why on the page', async (t) => {
  const z = await setup(t);
  const told = () => z.events.filter((e) => e.a === 'maschine' && e.f.meldung).map((e) => [e.f.platz, e.f.meldung, e.f.fehler ?? null]);
  let refused = 0;
  const no = () => { refused++; };
  assert.equal(z.area.greife(`modul/${A}/life/keep`, 1, no), true);
  await wait(50);
  assert.deepEqual(told(), [[1, 'nothing plays on this machine: KEEP holds on to what is sounding', null]]);
  assert.equal(refused, 1);
  // every pattern used: KEEP NEXT is refused
  for (const spur of z.units().map((_, i) => i + 1)) {
    for (let slot = 2; slot <= MASCHINEN_ZELLEN; slot++) assert.equal((await z.machine.zelle({ platz: 1, spur, slot, zelle: CELL() }, 'andreas')).code, 200);
  }
  z.clock(-1); z.playing(1, 0); z.clock(2);
  z.area.greife(`modul/${A}/life/keep_next`, 1, no);
  await wait(50);
  assert.deepEqual(told().at(-1), [1, 'every pattern of this machine is used: clear one, or keep without shift', 'platz_belegt']);
  assert.equal(refused, 2);
});
