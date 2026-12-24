// Groove machines: the exact shape of the studio bug "a freshly created RB-338 machine with one written pattern cannot start (core: zelle_leer)".
// Cause: the playback view (wiedergabeSicht) did not know the machine cells, so a pattern write was "no new playback" and the core kept the playback of
// `neu` (one null cell). Two sides are pinned: (1) the translator hands the core a stream for (machine track, cell 1), the same file the core test
// test_arr_mstart_live loads and starts (djk/contract/maschine_start_live.json); (2) the write itself makes the live container load a new playback.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenGraphen } from './support/machine_graphs.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { wiedergabeSicht } from '../project/model_view.ts';

const TEXT = 'muster 1 1bar\nspur 1\nnoten bass 1/16 c1! . c1 c2^ d#1 . c1 . g1! . c1 c1^ a#1 . c2 .';
const FIXTURE = new URL('../../contract/maschine_start_live.json', import.meta.url);

async function aufbau(t) {
  maschinenGraphen(t);
  const z = await liveAufbau(t);
  let id = 1000;
  const ctx = { ...z.ctx, sende: () => ++id, async warteQuittung() { return { status: 1, grund: '' }; }, kiGestoppt: () => false, quelle: () => 'andreas',
    verteile: () => {} };
  const roh = maschinenBereich(ctx, z.zugang, {});
  await roh.neu({ platz: 1, typ: 'rb338' }, 'andreas');
  return { ...z, roh };
}
// the highest playback file of the container's work folder
const letzteWiedergabe = (z) => {
  const out = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const q = path.join(d, f.name); if (f.isDirectory()) walk(q);
    else { const m = /wiedergabe-(\d+)\.json$/.exec(f.name); if (m) out.push([Number(m[1]), q]); } } };
  walk(z.tmp);
  const [nr, datei] = out.sort((a, b) => a[0] - b[0]).at(-1);
  return { nr, w: JSON.parse(fs.readFileSync(datei, 'utf8')) };
};

test('translator: the written machine is the playback the core test loads and starts (id, place, stream in cell 1)', async (t) => {
  const z = await aufbau(t);
  const a = await z.roh.text({ platz: 1, text: TEXT }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const w = JSON.parse(JSON.stringify(z.s.uebersetzeFuer(z.projekt(), 2)));
  // the RB-338 has two units now; the fixture (shared with the core test) holds unit 1, unit 2 is empty
  // the machine tracks sit behind the loop player's tracks, so they are found by their cells, not by their number
  const einheiten = w.spuren.filter((x) => x.mzellen);
  const unit2 = einheiten.slice(1);
  assert.equal(einheiten.length, 2);
  assert.deepEqual(unit2[0].mzellen, [null], 'unit 2 holds no cell');
  // the strips of a new machine (three stages per strand, the DELAY return) are in the playback from the start, so a strip write never reloads it;
  // the fixture shared with the core test holds the cells only
  // the machine's own strands: the loop player's group and tracks have no chain of the machine
  const gruppen = w.gruppen.filter((g) => g.chain);
  for (const x of [...einheiten, ...gruppen]) assert.deepEqual(x.chain.map((c) => c.art), ['saett', 'eq', 'komp']);
  assert.deepEqual(w.returns.map((r) => r.chain.map((c) => c.graph)), [['fx-delay-sync']]);
  const ohneKanal = (x) => { const { chain: _c, ...rest } = x; return rest; };
  const { returns: _r, ...rest } = w;
  assert.deepEqual({ ...rest, gruppen: gruppen.map(ohneKanal), spuren: einheiten.slice(0, 1).map(ohneKanal).map((x) => ({ ...x, nr: 1, id: 's1' })) },   // numbered as in a project without the player's tracks
    JSON.parse(fs.readFileSync(FIXTURE, 'utf8')));
});

test('a pattern write is a new playback: the last playback of the live container carries the stream in cell 1', async (t) => {
  const z = await aufbau(t);
  assert.deepEqual(letzteWiedergabe(z).w.spuren.find((s) => s.mzellen).mzellen, [null], 'neu: one empty cell');
  const vor = letzteWiedergabe(z).nr;
  const a = await z.roh.text({ platz: 1, text: TEXT }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const { nr, w } = letzteWiedergabe(z);
  assert.ok(nr > vor, 'a playback was written for the write');
  assert.notEqual(w.spuren.find((s) => s.mzellen).mzellen[0], null);
});

test('wiedergabeSicht: a cell change and a machine setting that reaches the unroller differ, a rename and a recolour do not', async (t) => {
  const z = await aufbau(t);
  await z.roh.text({ platz: 1, text: TEXT }, 'andreas');
  const p = z.projekt();
  const kopie = () => structuredClone(p);
  const sicht = (q) => JSON.stringify(wiedergabeSicht(q));
  const mspur = (q) => q.spuren.find((s) => s.mzellen);
  const mgr = (q) => q.gruppen.find((g) => g.maschine);
  const q1 = kopie(); mspur(q1).mzellen[0].name = 'x'; mspur(q1).mzellen[0].farbe = 9; mgr(q1).maschine.raster = '1';
  assert.equal(sicht(q1), sicht(p), 'name, colour and the launch grid are no playback');
  const q2 = kopie(); mspur(q2).mzellen[0].noten[0].ton += 1;
  assert.notEqual(sicht(q2), sicht(p), 'a note');
  const q3 = kopie(); mgr(q3).maschine.swing = 60;
  assert.notEqual(sicht(q3), sicht(p), 'swing');
  const q4 = kopie(); mspur(q4).mzellen[0] = null;
  assert.notEqual(sicht(q4), sicht(p), 'an emptied cell');
});

test('a note diff while playing is a new playback with the new stream in that slot', async (t) => {
  const z = await aufbau(t);
  await z.roh.text({ platz: 1, text: TEXT }, 'andreas');
  z.roh.ereignis('/uhr', { beat: 8, bpm: 120 });
  const spur = z.projekt().spuren.find((s) => s.mzellen).id;
  z.roh.ereignis('/zustand/zelle', { spur, zelle: 1, verwaist: 0, ab_beat: 8, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  const vor = letzteWiedergabe(z).nr;
  const a = await z.roh.noten({ platz: 1, spur: 1, slot: 1, dazu: [{ beat: 0.5, laenge: 0.125, ton: 52, vel: 100 }] }, 'andreas');
  assert.equal(a.code, 200, JSON.stringify(a.j));
  const { nr, w } = letzteWiedergabe(z);
  assert.ok(nr > vor, 'a playback was written for the diff');
  const strom = w.spuren.find((s) => s.mzellen).mzellen[0];
  assert.notEqual(strom, null);
  const an = strom.einlauf.n.filter((e) => Math.abs(e[0] - 0.5) < 1e-9 && e[3] === 1);
  assert.ok(an.some((e) => e[1] === 52), 'a note on at beat 0.5 with the new pitch');
});
