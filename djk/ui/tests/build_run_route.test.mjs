// Build Up in the page server: the events of the core drive the run of a chain slot; every page hears a change (`build_run`), the start frame and
// GET /graph/chain carry it, and it goes with its graph. Real in-process server without a core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Oberflaeche } from '../server.ts';
import { schreibeLeerenRing } from './support/ring.mjs';
import { K, TEST_INSTANZ, belegeTestInstanz, starteOberflaeche } from './support/instance.mjs';

belegeTestInstanz();
const hol = (u, o = {}) => fetch(u, { ...o, headers: { connection: 'close', ...(o.headers ?? {}) } });

async function stapel(t) {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const huellen = path.join(tmp('bup-huellen-'), 'huellen'); schreibeLeerenRing(huellen);
  const alt = process.env.CYPHERDJ_INSTANZ;
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: tmp('bup-bestand-'), arbeitsbestand: tmp('bup-ab-'),
    mutationen: [], loops: tmp('bup-loops-'), kits: tmp('bup-kits-'), welleCache: tmp('bup-welle-'), musterOrdner: tmp('bup-muster-'), hotcueOrdner: tmp('bup-hc-'),
    rasterOrdner: tmp('bup-raster-'), huellen, wirtOrdner: tmp('bup-wirt-'), sammlungen: tmp('bup-sets-'), musterBibliothek: tmp('bup-mb-'), musterSets: tmp('bup-ms-'),
    mediathek: path.join(tmp('bup-med-'), 'nix.sqlite'), katalog: path.join(tmp('bup-kat-'), 'nix.sqlite'), digitalout: path.join(tmp('bup-do-'), 'nix'),
    kernPruefmodus: true, geraete: { konfigPfad: path.join(tmp('bup-ger-'), 'geraete.json'), kantenPfad: path.join(tmp('bup-ger-'), 'kanten'), cacheMs: 0, erkenne: async () => ({ audio: [], midi: [] }) },
    log: () => {} });
  await starteOberflaeche(o);
  t.after(async () => {
    await o.stoppe();
    if (alt === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt;
  });
  const url = `http://127.0.0.1:${47300 + K}`;
  const told = [];
  const verteile = o.verteile.bind(o);
  o.verteile = (n) => { if (n.a === 'build_run') told.push(n.f); verteile(n); };
  const kern = (adresse, felder) => o.vomKern({ adresse, felder });
  let sample = 0, beat = 0;
  const clock = (to) => {
    sample += Math.round((to - beat) * 24000); beat = to;   // 120 BPM
    kern('/uhr', { sample, mono_ns: 0, beat, bpm: 120, bpm_pro_s: 0 });
  };
  const fire = (slot, wert, at) => kern('/e/regler', { pfad: `${slot}/bk/1`, wert, halter: 'andreas', sample: 0, beat: at });
  const startFrame = async () => {
    const abort = new AbortController();
    const r = await hol(`${url}/strom`, { signal: abort.signal });
    const reader = r.body.getReader();
    let text = '';
    while (!text.includes('\n\n')) text += new TextDecoder().decode((await reader.read()).value);
    abort.abort();
    return JSON.parse(text.slice('data: '.length, text.indexOf('\n\n'))).f;
  };
  const chain = async () => (await (await hol(`${url}/graph/chain?channel=deck/2`)).json()).slots;
  return { o, kern, clock, fire, told, startFrame, chain };
}

test('a press is told to the pages, stands in the start frame and in GET /graph/chain, and ends on the drop', async (t) => {
  const { kern, clock, fire, told, startFrame, chain } = await stapel(t);
  clock(1);
  kern('/e/graph', { kanal: 'deck/2.2', name: 'fx-build-up' });
  kern('/e/regler', { pfad: 'deck/2.2/bk/2', wert: 0.4, halter: '', sample: 0, beat: 1 });
  kern('/e/regler', { pfad: 'deck/2.2/bk/1', wert: 0, halter: '', sample: 0, beat: 1 });
  clock(2);
  assert.deepEqual(told, []);
  fire('deck/2.2', 1, 6);
  fire('deck/2.2', 0, 6.5);
  assert.deepEqual(told, [{ slot: 'deck/2.2', fired: true, run: { state: 'waiting', start_beat: 8, drop_beat: 24, gap_beats: 0.5 } }]);
  clock(6.5);
  assert.deepEqual((await startFrame()).build_runs, { 'deck/2.2': told[0].run });
  assert.deepEqual((await chain())[0].build, { state: 'waiting', start_beat: 8, drop_beat: 24, bars_left: 4 });
  clock(8);
  assert.equal(told.at(-1).run.state, 'building');
  clock(13);
  assert.deepEqual((await chain())[0].build, { state: 'building', start_beat: 8, drop_beat: 24, bars_left: 3 });
  clock(24);
  assert.deepEqual(told.at(-1), { slot: 'deck/2.2', run: null, dropped_at: 24 });
  assert.deepEqual((await startFrame()).build_runs, {});
  assert.equal((await chain())[0].build, undefined);
});

test('a slot that is off takes no Fire, switching it off ends a run, and so does the overload protection', async (t) => {
  const { kern, clock, fire, told, startFrame } = await stapel(t);
  const on = (wert, at) => kern('/e/regler', { pfad: 'deck/1/on', wert, halter: '', sample: 0, beat: at });
  clock(1);
  kern('/e/graph', { kanal: 'deck/1', name: 'fx-build-up' });
  fire('deck/1', 0, 1);
  clock(2);
  on(0, 2);
  kern('/zustand/chain', { strip: 'deck/1', order: 0, slot: 1, on: 0, mix: 1, asleep: 1, leaving: 0, cost: 0 });
  fire('deck/1', 1, 5);
  fire('deck/1', 0, 5.5);
  assert.deepEqual(told, []);
  assert.deepEqual((await startFrame()).build_runs, {});
  on(1, 6);
  clock(9);
  fire('deck/1', 1, 9);
  assert.equal(told.at(-1).run.start_beat, 12);
  on(0, 10);
  assert.deepEqual(told.at(-1), { slot: 'deck/1', run: null });
  assert.deepEqual((await startFrame()).build_runs, {});
  on(1, 11);
  fire('deck/1', 0, 12);
  fire('deck/1', 1, 13);
  assert.equal(told.at(-1).run.start_beat, 16);
  kern('/e/chain_overload', { strip: 'deck/1', slot: 1, cost: 31, load: 92 });
  assert.deepEqual(told.at(-1), { slot: 'deck/1', run: null });
  assert.deepEqual((await startFrame()).build_runs, {});
});

test('the run goes with the graph: replaced, taken out, or a new core', async (t) => {
  const { kern, clock, fire, told, startFrame } = await stapel(t);
  clock(1);
  for (const [i, gone] of [() => kern('/e/graph', { kanal: 'master', name: 'fx-mangler' }), () => kern('/e/graph', { kanal: 'master', name: '' }),
    () => kern('/e/neustart', { generation: 7, sample: 0 })].entries()) {
    const at = 5 + i * 16;
    kern('/e/graph', { kanal: 'master', name: 'fx-build-up' });
    clock(at);
    fire('master', 0, at);
    fire('master', 1, at + 0.5);
    assert.ok((await startFrame()).build_runs.master, `run ${i}`);
    gone();
    assert.deepEqual(told.at(-1), { slot: 'master', run: null }, `gone ${i}`);
    assert.deepEqual((await startFrame()).build_runs, {});
  }
});
