// The free box by hand (POST /maschine/spur, /maschine/satz), the steps by pitch (POST /maschine/schritt {ton}), the face of a track in
// GET /maschine/stand, and the factory boxes and starting sets as data (djk/starter/boxes).
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { tmpOrdner } from './support/project.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { alsAntwort } from '../areas/proj/area.ts';
import { boxProject, missingParts, readBoxes, BOX_FOLDER, SET_FOLDER } from '../areas/live/machine_box_data.ts';
import { factoryFolder } from '../sampler/bar_kits.ts';
import { neuesProjekt } from '../project/model.ts';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';
import { artenVon, graphenVon } from '../project/machine_kind.ts';
import { klingtAus } from '../graphs.ts';

const DEMOS = new URL('../../instruments/modular_dsp/demos/', import.meta.url);

async function aufbau(t) {
  const bk = maschinenGraphen(t);
  for (const dir of [DEMOS, new URL('recipes/', DEMOS)]) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) fs.copyFileSync(new URL(f, dir), path.join(bk, f));
  }
  fs.mkdirSync(path.join(bk, 'panels'), { recursive: true });
  fs.copyFileSync(new URL('../kategorien.json', DEMOS), path.join(bk, 'panels', 'kategorien.json'));
  fs.mkdirSync(path.join(bk, 'samples'), { recursive: true });
  fs.writeFileSync(path.join(bk, 'samples', 'amiga-rauschen.f32'), Buffer.alloc(4800 * 8));   // the noise of the TAKT placeholder
  const z = await liveAufbau(t);
  let id = 1000;
  const core = { sent: [], refuse: null };   // the core double: what was sent, and a reason it refuses with
  const ctx = { ...z.ctx, sende: (address, fields) => { core.sent.push([address, fields]); return ++id; },
    async warteQuittung() { return core.refuse ? { status: 6, grund: core.refuse } : { status: 1, grund: '' }; }, kiGestoppt: () => false,
    quelle: () => 'andreas', verteile: () => {} };
  const tmp = tmpOrdner(t);
  const bereich = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false,
    samplerOrdner: () => path.join(tmp, 'sampler'), erlaubt: () => [], standardKit: null });
  const call = async (name, d) => {
    try { return await bereich[name](d, 'andreas'); } catch (e) { return alsAntwort(e, ctx); }
  };
  const ok = async (name, d) => { const a = await call(name, d); assert.equal(a.code, 200, `${name} ${JSON.stringify(d)}: ${JSON.stringify(a.j)}`); return a.j; };
  const tracks = () => {
    const g = z.projekt().gruppen.find((x) => x.maschine);
    return g ? z.projekt().spuren.filter((s) => s.ausgang?.id === g.id).sort((a, b) => a.nr - b.nr) : [];
  };
  const stand = () => bereich.stand().j[1].spuren;
  const undo = async () => { const r = await z.s.umkehr('undo', { rev: z.projekt().rev }, 'andreas'); assert.equal(r.code, 200, JSON.stringify(r.j)); };
  // the beat clock and the launch mirror of one track, as the core reports them
  const clock = async (beat) => { bereich.ereignis('/uhr', { beat, bpm: 120 }); for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  const mirror = (nr, f) => bereich.ereignis('/zustand/zelle', { spur: tracks()[nr - 1].id, zelle: 0, verwaist: 0, ab_beat: 0, versatz_beats: 0,
    wartend: -1, wartend_ab: 0, ...f });
  const starts = () => core.sent.filter(([a]) => a === '/k/arr/zelle_start').map(([, f]) => [f.spur, f.zelle, f.ab_beat]);
  return { ...z, bk, bereich, call, ok, tracks, stand, undo, core, clock, mirror, starts };
}
const graphs = (z) => z.tracks().map((s) => (s.geraet.name === 'bk' ? s.geraet.graph : s.geraet.name));
const notes = (s, slot = 1) => (s.mzellen?.[slot - 1]?.noten ?? []).map((n) => [n.beat, n.ton]);
const freeBox = async (z) => z.ok('neu', { platz: 1, typ: 'frei' });

test('a free box starts empty; tracks are added, swapped with their notes and removed, each one undo step', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  assert.deepEqual(z.tracks(), []);
  assert.equal((await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drums-909' })).spur, 1);
  assert.equal((await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'rb338' })).spur, 2);
  assert.equal((await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-poly' })).spur, 3);
  assert.deepEqual(graphs(z), ['drums-909', 'rb338', 'synth-poly']);
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 1 });
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 3 });
  const before = notes(z.tracks()[0]);
  await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 1, geraet: 'bk:drum-synth' });
  assert.deepEqual(graphs(z), ['drum-synth', 'rb338', 'synth-poly']);
  assert.deepEqual(notes(z.tracks()[0]), before, 'a swap keeps the notes');
  await z.undo();
  assert.deepEqual(graphs(z), ['drums-909', 'rb338', 'synth-poly']);
  await z.ok('spur', { platz: 1, aktion: 'weg', spur: 2 });
  assert.deepEqual(graphs(z), ['drums-909', 'synth-poly']);
  await z.undo();
  assert.deepEqual(graphs(z), ['drums-909', 'rb338', 'synth-poly']);
  const bad = await z.call('spur', { platz: 1, aktion: 'weg', spur: 9 });
  assert.equal(bad.code, 400, JSON.stringify(bad.j));
});

test('a device that is no rb338, bk:<graph> or ext:<device>: the refusal names the field geraet and the form', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  const add = await z.call('spur', { platz: 1, aktion: 'neu', geraet: 'Stab' });
  assert.equal(add.code, 400, JSON.stringify(add.j));
  assert.equal(add.j.text, "geraet: 'rb338', 'bk:<graph>' or 'ext:<device>' expected, not Stab");
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'rb338' });
  const swap = await z.call('spur', { platz: 1, aktion: 'tauschen', spur: 1, geraet: 'Stab' });
  assert.equal(swap.j.text, add.j.text, JSON.stringify(swap.j));
});

test('a removed track comes back with its patterns and place after other changes, also when its number is taken meanwhile', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  for (const geraet of ['bk:drums-909', 'bk:synth-poly', 'rb338']) await z.ok('spur', { platz: 1, aktion: 'neu', geraet });
  await z.ok('schritt', { platz: 1, spur: 2, slot: 1, schritt: 1 });
  await z.ok('schritt', { platz: 1, spur: 2, slot: 1, schritt: 5 });
  const gone = z.tracks()[1], before = notes(gone);
  const removed = await z.ok('spur', { platz: 1, aktion: 'weg', spur: 2 });
  // unrelated changes: a note in this box, and another place gets a track that takes the number the removed one had
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 3 });
  await z.ok('neu', { platz: 2, typ: 'frei' });
  await z.ok('spur', { platz: 2, aktion: 'neu', geraet: 'bk:synth-mono' });
  assert.ok(z.projekt().spuren.some((s) => s.nr === gone.nr), 'the number is taken');
  const back = await z.ok('spur', { platz: 1, aktion: 'zurueck', rev: removed.rev });
  assert.equal(back.spur, 2);
  const tracks = () => z.projekt().spuren.filter((s) => s.ausgang?.id === gone.ausgang.id);
  assert.deepEqual(tracks().map((s) => [s.geraet.graph ?? 'rb338', s.name]), [['drums-909', 'A.1'], ['synth-poly', 'A.2'], ['rb338', 'A.3']]);
  assert.equal(tracks()[1].id, gone.id);
  assert.deepEqual(notes(tracks()[1]), before);
  assert.deepEqual(notes(tracks()[0]).length, 1, 'the later change stays');
  assert.equal(new Set(z.projekt().spuren.map((s) => s.nr)).size, z.projekt().spuren.length, 'every track has its own number');
  const twice = await z.call('spur', { platz: 1, aktion: 'zurueck', rev: removed.rev });
  assert.equal(twice.code, 409, JSON.stringify(twice.j));
  assert.match(twice.j.text, /back already/);
  const other = await z.call('spur', { platz: 1, aktion: 'zurueck', rev: z.projekt().rev });
  assert.equal(other.code, 400, JSON.stringify(other.j));
  assert.match(other.j.text, /no track of this box/);
});

test('a removed kick that ducks the box comes back as the duck source', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  for (const geraet of ['bk:drums-909', 'bk:synth-poly', 'bk:drums-808']) await z.ok('spur', { platz: 1, aktion: 'neu', geraet });
  const gruppe = () => z.projekt().gruppen.find((g) => g.maschine);
  const kick = z.tracks()[2];
  const rev = (await z.s.aendern({ rev: z.projekt().rev, label: 'duck', befehle: [{ befehl: 'maschine_duck', platz: 1, from: kick.id }] }, 'andreas')).j.rev;
  assert.ok(rev);
  const removed = await z.ok('spur', { platz: 1, aktion: 'weg', spur: 3 });
  assert.equal(gruppe().maschine.duck?.from, undefined);
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 1 });
  await z.ok('spur', { platz: 1, aktion: 'zurueck', rev: removed.rev });
  assert.equal(gruppe().maschine.duck.from, kick.id);
});

test('a box holds sixteen tracks and the studio 32 graph tracks; the refusal says what to do', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  for (let i = 0; i < 16; i++) await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-mono' });
  const full = await z.call('spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-mono' });
  assert.equal(full.code, 409, JSON.stringify(full.j));
  assert.equal(full.j.fehler, 'maschine_voll');
  assert.match(full.j.text, /remove one/);
  await z.ok('neu', { platz: 2, typ: 'frei' });
  for (let i = 0; i < 16; i++) await z.ok('spur', { platz: 2, aktion: 'neu', geraet: 'bk:synth-mono' });
  await z.ok('neu', { platz: 3, typ: 'frei' });
  const pool = await z.call('spur', { platz: 3, aktion: 'neu', geraet: 'bk:synth-mono' });
  assert.equal(pool.code, 409, JSON.stringify(pool.j));
  assert.equal(pool.j.fehler, 'zu_viele_bk');
  assert.match(pool.j.text, /32 Cypher Modular tracks/);
  for (const r of [await z.call('neu', { platz: 4, typ: 'takt16' }), await z.call('modul', { werk: 'dub-techno-124', platz: 3, ersetzen: true })]) {
    assert.equal(r.j.fehler, 'zu_viele_bk');
    assert.match(r.j.text, /32/);
    assert.doesNotMatch(r.j.text, /section/, 'the sentence names the machine and who uses the tracks, not a section');
  }
});

test('a step toggles one pitch with ton; a new step is the kick on a kit and the face names the lanes', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drums-808' });
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-poly' });
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-mono' });
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 1 });
  assert.deepEqual(notes(z.tracks()[0]), [[0, 36]]);
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 1, ton: 42 });
  assert.deepEqual(notes(z.tracks()[0]).map((n) => n[1]).sort(), [36, 42]);
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 1, ton: 36 });
  assert.deepEqual(notes(z.tracks()[0]), [[0, 42]], 'the other drum of the step stays');
  for (const ton of [57, 60, 64]) await z.ok('schritt', { platz: 1, spur: 2, slot: 1, schritt: 5, ton });
  assert.deepEqual(notes(z.tracks()[1]).map((n) => n[1]).sort(), [57, 60, 64]);
  assert.equal((await z.call('schritt', { platz: 1, spur: 2, slot: 1, schritt: 5, ton: 128 })).code, 400);
  const [drum, poly, mono] = z.stand();
  assert.deepEqual([drum.label, poly.label, mono.label], ['hats', 'chord', 'bass'], 'the rows are named after what they play');
  assert.equal(drum.face.kind, 'drum');
  assert.equal(drum.face.lanes[0].ton, 35);
  assert.equal(poly.face.kind, 'poly');
  assert.equal(mono.face, undefined);
});

test('a factory break becomes a break track: slice mode, the slices in order, a new step takes the slice of its place', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/dust-170-a.flac', slices: 32 });
  const [s] = z.tracks();
  assert.match(s.geraet.graph, /^tk-/);
  assert.equal(s.geraet.parameter.k1, 1);
  assert.deepEqual(notes(s), Array.from({ length: 32 }, (_, k) => [k / 4, k]));
  assert.deepEqual(z.stand()[0].face, { kind: 'slice', slices: 32 });
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 9, ton: 8 });   // off
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 9 });
  assert.ok(notes(z.tracks()[0]).some(([beat, ton]) => beat === 2 && ton === 8));
  await z.ok('klang', { platz: 1, spur: 1, slices: 0 });
  assert.equal(z.tracks()[0].geraet.parameter.k1, undefined, 'one hit again');
  assert.ok(notes(z.tracks()[0]).every(([, ton]) => ton === 60));
  assert.equal(z.stand()[0].face, undefined);
});

test('a track added to a playing free box joins at the next pass with its first note, and again when UNDO brings it back', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drums-909' });
  await z.ok('schritt', { platz: 1, spur: 1, slot: 2, schritt: 1 });
  await z.clock(9);
  z.mirror(1, { zelle: 2, ab_beat: 8 });   // pattern 2 runs since beat 8, four beats long
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drums-808' });
  await z.clock(13);
  assert.deepEqual(z.starts(), [], 'an empty track has nothing to play yet');
  await z.ok('schritt', { platz: 1, spur: 2, slot: 2, schritt: 1 });
  const id = z.tracks()[1].id;
  await z.clock(13);
  assert.deepEqual(z.starts(), [[id, 2, 16]], 'on the next pass of the box, in phase with the run from beat 8');
  await z.clock(13.5);
  assert.equal(z.starts().length, 1, 'once');
  z.mirror(2, { zelle: 2, ab_beat: 16 });
  await z.ok('schritt', { platz: 1, spur: 2, slot: 2, schritt: 5 });
  await z.clock(17);
  assert.equal(z.starts().length, 1, 'a track that runs is left alone');

  await z.ok('spur', { platz: 1, aktion: 'weg', spur: 2 });
  await z.clock(17.5);
  await z.undo();
  await z.clock(18);
  assert.deepEqual(z.starts().slice(1), [[id, 2, 20]], 'the restored track comes back in');
});

test('joining: only the pattern that plays or waits; a stopped box stays stopped; a refusal is tried again', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drums-909' });
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 1 });
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drums-808' });
  await z.ok('schritt', { platz: 1, spur: 2, slot: 1, schritt: 1 });
  await z.clock(5);
  assert.deepEqual(z.starts(), [], 'nothing plays: PLAY starts them');
  z.mirror(1, { zelle: 1, ab_beat: 4 });
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drum-synth' });
  await z.ok('schritt', { platz: 1, spur: 3, slot: 3, schritt: 1 });
  await z.clock(5);
  assert.deepEqual(z.starts(), [], 'pattern 3 does not play');
  z.mirror(1, { zelle: 1, ab_beat: 4, wartend: 0, wartend_ab: 8 });   // a stop waits
  await z.ok('schritt', { platz: 1, spur: 3, slot: 1, schritt: 1 });
  await z.clock(6);
  assert.deepEqual(z.starts(), [], 'the box is stopping');

  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drum-synth' });
  z.mirror(1, { zelle: 1, ab_beat: 4, wartend: 3, wartend_ab: 8 });   // pattern 3 comes at beat 8
  await z.ok('schritt', { platz: 1, spur: 4, slot: 3, schritt: 1 });
  z.core.refuse = 'zelle_leer';   // the core has not loaded the new cell yet
  await z.clock(6);
  z.core.refuse = null;
  await z.clock(6.5);
  const id = z.tracks()[3].id;
  assert.deepEqual(z.starts(), [[id, 3, 8], [id, 3, 8]], 'the waiting pattern, and once more after the refusal');
  await z.clock(7);
  assert.equal(z.starts().length, 2);
});

test('the first step on an empty track joins on every machine type: TAKT-16 and RB-338 too', async (t) => {
  for (const [typ, empty] of [['takt16', 5], ['rb338', 2]]) {
    const z = await aufbau(t);
    await z.ok('neu', { platz: 1, typ });
    await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 1 });
    await z.clock(3);
    z.mirror(1, { zelle: 1, ab_beat: 0 });   // PLAY found track 1 only
    await z.ok('schritt', { platz: 1, spur: empty, slot: 1, schritt: 1 });
    await z.clock(5);
    assert.deepEqual(z.starts(), [[z.tracks()[empty - 1].id, 1, 8]], `${typ}: on the next pass`);
  }
});

test('SWAP away from a break gives its notes the pitch of one hit: the slice numbers are no pitches', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/dust-170-a.flac', slices: 32 });
  const beats = notes(z.tracks()[0]).map(([b]) => b);
  for (const [geraet, ton] of [['bk:synth-mono', 60], ['bk:drums-909', 36], ['rb338', 36]]) {
    await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 1, geraet });
    assert.deepEqual(notes(z.tracks()[0]), beats.map((b) => [b, ton]), geraet);
    await z.undo();
    assert.equal(notes(z.tracks()[0])[31][1], 31, 'one undo step brings the slices back');
  }
  await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 1, factory: 'breaks/dust-170-a.flac', slices: 16 });
  assert.equal(z.tracks()[0].geraet.parameter.k1, 1, 'onto another break it stays a break');
});

// A break that arrives by SWAP is cut also when `slices` is not said: without it the whole break restarts on every note of the slice pattern.
test('SWAP onto a break cuts it: a break track keeps its rearranged slices, another track takes the slice of each step', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/dust-170-a.flac', slices: 32 });
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 9, ton: 8 });   // off
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 9, ton: 1 });   // step 9 now repeats slice 1
  const rearranged = notes(z.tracks()[0]), graph = z.tracks()[0].geraet.graph;
  assert.ok(rearranged.some(([beat, ton]) => beat === 2 && ton === 1), JSON.stringify(rearranged));
  for (const d of [{}, { slices: 32 }]) {
    await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 1, factory: 'breaks/dust-170-b.flac', ...d });
    assert.notEqual(z.tracks()[0].geraet.graph, graph, 'the other break');
    assert.equal(z.tracks()[0].geraet.parameter.k1, 1, 'still a break track');
    assert.deepEqual(z.stand()[0].face, { kind: 'slice', slices: 32 });
    assert.deepEqual(notes(z.tracks()[0]), rearranged, 'the slice pattern stays');
    await z.undo();
  }
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'techno/closed-hat.flac' });
  for (const schritt of [1, 5, 9, 13]) await z.ok('schritt', { platz: 1, spur: 2, slot: 1, schritt });
  const beats = notes(z.tracks()[1]).map(([b]) => b);
  await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 2, factory: 'breaks/dust-170-b.flac' });
  assert.equal(z.tracks()[1].geraet.parameter.k1, 1);
  assert.deepEqual(notes(z.tracks()[1]).map(([b]) => b), beats, 'the rhythm stays');
  assert.deepEqual(z.stand()[1].face, { kind: 'slice', slices: 32 });
  assert.deepEqual(notes(z.tracks()[1]).map(([, ton]) => ton), beats.map((b) => Math.floor(b * 4) % 32), 'each step plays the slice of its sixteenth');
  await z.ok('spur', { platz: 1, aktion: 'tauschen', spur: 1, factory: 'breaks/dust-170-b.flac', slices: 0 });
  assert.equal(z.tracks()[0].geraet.parameter.k1, undefined, 'slices: 0 asks for one hit');
});

test('LOAD KIT in a free box leaves a break track as it is and says so', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/dust-170-a.flac', slices: 32 });
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'techno/closed-hat.flac' });
  const [brk, hat] = z.tracks();
  const r = await z.ok('kit', { platz: 1, kit: 'hard' });
  assert.equal(z.tracks()[0].geraet.graph, brk.geraet.graph, 'the break keeps its sound');
  assert.equal(z.tracks()[0].geraet.parameter.k1, 1);
  assert.deepEqual(notes(z.tracks()[0]), notes(brk), 'and its slices');
  assert.notEqual(z.tracks()[1].geraet.graph, hat.geraet.graph, 'the other sample track takes the kit');
  assert.match(r.note, /break on track 1 stays/);
});

// The kit has sixteen sounds, a box has the tracks it has: only those that take one are named, and nothing to do is said.
test('LOAD KIT names the tracks that got a sound and says when there is nothing to change', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/dust-170-a.flac', slices: 32 });
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-mono' });
  const rev = z.projekt().rev;
  const none = await z.ok('kit', { platz: 1, kit: 'hard' });
  assert.deepEqual([none.sounds, none.changed, z.projekt().rev], [[], false, rev], JSON.stringify(none));
  assert.match(none.note, /^Nothing changed: no track here takes a drum sound\. The break on track 1 stays/);
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'techno/closed-hat.flac' });
  const one = await z.ok('kit', { platz: 1, kit: 'hard' });
  assert.deepEqual([one.sounds.map((x) => x.spur), one.changed], [[3], true], JSON.stringify(one));
  const again = await z.ok('kit', { platz: 1, kit: 'hard' });
  assert.equal(again.changed, false);
  assert.match(again.note, /^Nothing changed: the drum tracks have the sounds of this kit already\./);
});

test('a new step from a grid controller is the kick on a drum kit and the slice of its place on a break', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:drums-909' });
  await z.ok('spur', { platz: 1, aktion: 'neu', factory: 'breaks/dust-170-a.flac', slices: 32 });
  await z.ok('spur', { platz: 1, aktion: 'neu', geraet: 'bk:synth-mono' });
  await z.ok('schrittAendern', { platz: 1, spur: 1, slot: 1, schritt: 5, art: 'an' });
  assert.deepEqual(notes(z.tracks()[0]), [[1, 36]]);
  await z.ok('schrittAendern', { platz: 1, spur: 2, slot: 1, schritt: 9, art: 'an' });   // off: the break has a note there
  await z.ok('schrittAendern', { platz: 1, spur: 2, slot: 1, schritt: 9, art: 'an' });
  assert.ok(notes(z.tracks()[1]).some(([beat, ton]) => beat === 2 && ton === 8), JSON.stringify(notes(z.tracks()[1])));
  await z.ok('schrittAendern', { platz: 1, spur: 3, slot: 1, schritt: 5, art: 'an' });
  assert.deepEqual(notes(z.tracks()[2]), [[1, 60]]);
});

// The starting sets this checkout can play. Without the list of breaks the files of a set such as Jungle are not there and the set is not offered
// (bar_breaks.test.mjs loads it on files of its own); with the list every set has to be complete.
const HAS_BREAK_LIST = fs.existsSync(path.join(factoryFolder(), 'breaks', 'breaks.json'));
const playableSets = () => readBoxes(SET_FOLDER).filter((b) => HAS_BREAK_LIST || !missingParts(b, undefined).some((m) => m.startsWith('sound breaks/')));

test('every starting set fills an empty free box with one click and nothing else', async (t) => {
  const z = await aufbau(t);
  const { sets } = z.bereich.saetze().j;
  assert.deepEqual(sets.map((s) => s.id).sort(), playableSets().map((s) => s.id).sort());
  for (const id of ['acid', 'break', 'drums-bass-chord']) assert.ok(sets.some((s) => s.id === id), id);
  assert.ok(sets.every((s) => s.name && s.text));
  await freeBox(z);
  for (const s of sets) {
    const r = await z.ok('satz', { platz: 1, satz: s.id });
    assert.equal(r.left_out, undefined, `${s.id}: ${JSON.stringify(r.left_out)}`);
    assert.ok(z.tracks().length >= 2);
    assert.ok(z.tracks().every((x) => (x.mzellen?.[0]?.noten.length ?? 0) > 0), `${s.id}: every track has a figure`);
    const again = await z.call('satz', { platz: 1, satz: s.id });
    assert.equal(again.code, 409, JSON.stringify(again.j));
    await z.undo();
    assert.deepEqual(z.tracks(), [], `${s.id} is one undo step`);
  }
});

test('every factory box in the repository is offered and loads onto a place with its tracks, knobs and patterns', async (t) => {
  const z = await aufbau(t);
  const boxes = readBoxes(BOX_FOLDER);
  assert.equal(boxes.length, fs.readdirSync(BOX_FOLDER).filter((f) => f.endsWith('.json')).length, 'no file is silently left out');
  for (const b of [...boxes, ...playableSets()]) assert.deepEqual(missingParts(b, undefined), [], b.id);
  assert.ok(boxes.some((b) => b.typ === 'takt16'));
  const offered = z.bereich.werkboxListe().j.boxes.map((b) => b.id).sort();
  assert.deepEqual(offered, boxes.map((b) => b.id).sort());
  const host = z.bereich.boxHost();   // private in TS: the folders and command context the routes use
  for (const b of [...boxes, ...playableSets()]) {
    const leer = neuesProjekt(b.name);
    leer.werkbank = { schema: 1 };
    const built = boxProject(leer, b, { kontext: host.kontext(), ordner: host.ordner() });
    assert.deepEqual(built.leftOut, [], `${b.id}: a level or effect of the box did not fit`);
  }
  for (const b of boxes) {
    const r = await z.ok('modul', { werk: b.id, platz: 1, ersetzen: true });
    assert.ok(r.rev !== undefined || r.ok, b.id);
    const tracks = z.tracks();
    assert.equal(tracks.length, b.typ === 'takt16' ? 16 : b.tracks.length, b.id);
    assert.ok(tracks.some((s) => (s.mzellen ?? []).some((c) => c && c.noten.length > 0)), `${b.id}: notes`);
    for (const bt of b.tracks) {
      for (const [k, v] of Object.entries(bt.knobs ?? {})) assert.equal(tracks[bt.nr - 1].geraet.parameter?.[k], v, `${b.id} track ${bt.nr} ${k}`);
    }
  }
});

test('a box or a starting set made for another tempo says so when it loads; near its tempo it says nothing', async (t) => {
  const z = await aufbau(t);
  const load = async (bpm) => { z.bereich.ereignis('/uhr', { beat: 0, bpm }); return (await z.ok('modul', { werk: 'breaks-jungle-168', platz: 1, ersetzen: true })).tempo_note; };
  assert.equal(await load(128), 'Yard Shears is made for 168 BPM, the studio runs at 128');
  assert.equal(await load(178.5), 'Yard Shears is made for 168 BPM, the studio runs at 178.5');
  assert.equal(await load(172), undefined);
  const s = await aufbau(t);
  await freeBox(s);
  s.bereich.ereignis('/uhr', { beat: 0, bpm: 128 });
  assert.match((await s.ok('satz', { platz: 1, satz: 'break' })).tempo_note, /is made for 170 BPM, the studio runs at 128$/);
  await s.undo();
  assert.equal((await s.ok('satz', { platz: 1, satz: 'acid' })).tempo_note, undefined, 'a set without a tempo');
});

test('the break boxes load their break as a break track: slice mode, only slices the break has, eight patterns', async (t) => {
  const z = await aufbau(t);
  await freeBox(z);
  const boxes = readBoxes(BOX_FOLDER).filter((b) => b.id.startsWith('breaks-'));
  assert.deepEqual(boxes.map((b) => b.id).sort(), ['breaks-jungle-168', 'breaks-roller-172', 'breaks-techno-140']);
  for (const b of boxes) {
    assert.equal(b.patterns.length, 8, b.id);
    await z.ok('modul', { werk: b.id, platz: 1, ersetzen: true });
    const breaks = b.tracks.filter((bt) => bt.sample?.slices);
    assert.ok(breaks.length > 0, `${b.id}: a break track`);
    for (const bt of breaks) {
      const s = z.tracks()[bt.nr - 1];
      assert.equal(s.geraet.parameter?.k1, 1, `${b.id} track ${bt.nr}: slice mode`);
      const tones = (s.mzellen ?? []).flatMap((c) => c?.noten.map((n) => n.ton) ?? []);
      assert.ok(tones.length > 0, `${b.id} track ${bt.nr}: notes`);
      // note n plays slice n, n+64 backwards
      assert.deepEqual(tones.filter((ton) => ton % 64 >= bt.sample.slices), [], `${b.id} track ${bt.nr}: no slice beyond the break`);
    }
  }
});

test('the ring-out rule of polyphonic instruments moves no event of any other track in any factory box', async (t) => {
  const z = await aufbau(t);
  const host = z.bereich.boxHost();
  let moved = 0, kept = 0;
  for (const b of [...readBoxes(BOX_FOLDER), ...playableSets()]) {
    const leer = neuesProjekt(b.name);
    leer.werkbank = { schema: 1 };
    const p = boxProject(leer, b, { kontext: host.kontext(), ordner: host.ordner() }).projekt;
    const g = p.gruppen.find((x) => x.maschine);
    const members = p.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen).sort((a, c) => a.nr - c.nr);
    const graphen = graphenVon(members);
    const klingt = graphen.map((n) => n !== null && klingtAus(n));
    for (let r = 0; r < 16; r++) {
      const zeile = members.map((s) => s.mzellen[r] ?? null);
      if (zeile.every((c) => c === null)) continue;
      const unroll = (ring) => rolleZeileAus(g.maschine, zeile, { rastend: () => new Set(Array.from({ length: 64 }, (_, k) => k)), slot: r + 1, spurNamen: members.map((s) => s.name),
        maschineId: g.id, arten: artenVon(g.maschine, members), graphen, klingt: ring }).strom;
      const before = unroll(members.map(() => false)), after = unroll(klingt);
      for (let i = 0; i < members.length; i++) {
        const same = JSON.stringify(before[i]) === JSON.stringify(after[i]);
        if (!klingt[i]) assert.ok(same, `${b.id} pattern ${r + 1} track ${i + 1} (${graphen[i]}) moved`);
        else if (same) kept++;
        else { moved++; t.diagnostic(`${b.id} pattern ${r + 1} track ${i + 1} (${graphen[i]}): notes ring longer`); }
      }
    }
  }
  assert.ok(moved + kept > 0, 'the boxes hold polyphonic tracks');
});

test('the factory boxes become workbench modules once', async (t) => {
  const z = await aufbau(t);
  const first = await z.ok('werkboxen', { typ: 'takt16' });
  assert.equal(first.angelegt.length, readBoxes(BOX_FOLDER).filter((b) => b.typ === 'takt16').length);
  const again = await z.ok('werkboxen', { typ: 'takt16' });
  assert.equal(again.angelegt.length, 0);
  assert.equal(again.vorhanden.length, first.angelegt.length);
});

test('a box whose strips he dialled in is kept when it is swapped: REV, DUCK, the hall and the filter are work, a fader and a mute are playing', async (t) => {
  const z = await aufbau(t);
  const load = async (werk) => z.ok('modul', { werk, platz: 1, ersetzen: true });
  const copies = () => z.zugang.projektListe().map((e) => e.name).filter((n) => n.includes('(removed'));
  await load('schranz-147');
  await z.ok('kanal', { platz: 1, ziel: 2, fader_db: -9, mute: true });
  await z.ok('kanal', { platz: 1, ziel: 'master', fader_db: -3 });
  await load('schranz-150');
  assert.deepEqual(copies(), [], 'only played');
  for (const [i, dial] of [{ ziel: 2, duck: 0.6 }, { ziel: 3, rev: -14 }, { ziel: 'master', rev_decay: 4 }, { ziel: 'master', pcf: { an: true, modus: 'hp', freq: 300, reso: 0.2 } }].entries()) {
    await load('schranz-147');
    const before = copies().length;
    await z.ok('kanal', { platz: 1, ...dial });
    await load('schranz-150');
    assert.equal(copies().length, before + 1, `step ${i}: ${JSON.stringify(dial)} is on the shelf`);
  }
});

test('a box brings its name to the place; swapping an untouched box leaves no copy, a changed one is kept under its name', async (t) => {
  const z = await aufbau(t);
  const load = async (werk) => z.ok('modul', { werk, platz: 1, ersetzen: true });
  const name = () => z.projekt().gruppen.find((g) => g.maschine).name;
  const copies = () => z.zugang.projektListe().map((e) => e.name).filter((n) => n.includes('(removed'));
  await load('schranz-147');
  assert.equal(name(), 'Stanzwerk');
  await load('schranz-150');
  assert.equal(name(), 'Walzwerk');
  assert.deepEqual(copies(), [], 'the factory still has it');
  // playing with it is no change: LIFE, the launch grid, a fader
  await z.ok('befehle', { platz: 1, befehle: [{ befehl: 'maschine_aendern', platz: 1, raster: '1', life: { amount: 40 } }] });
  await z.ok('kanal', { platz: 1, ziel: 1, fader_db: -6 });
  await load('schranz-147');
  assert.deepEqual(copies(), []);
  // a step, a new instrument or a turned knob is
  await z.ok('schritt', { platz: 1, spur: 1, slot: 1, schritt: 2 });
  await load('schranz-150');
  assert.deepEqual(copies(), ['Stanzwerk (removed)']);
  const s = z.tracks()[0];
  z.bereich.werte.setze(z.bereich.bereichJetzt(), s, 'k5', 0.123);
  await load('schranz-147');
  assert.deepEqual(copies().sort(), ['Stanzwerk (removed)', 'Walzwerk (removed)']);
  // a kept copy loads under the name of the box
  const copy = z.zugang.projektListe().find((e) => e.name === 'Walzwerk (removed)');
  await z.ok('modul', { slug: copy.slug, platz: 1, ersetzen: true });
  assert.equal(name(), 'Walzwerk');
  assert.deepEqual(z.bereich.boxen().j.boxen.map((b) => b.removed), [true, true]);
});
