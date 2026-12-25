// Ready effect rows: the data fits the shipped graphs and panels, a row loads onto a strip with every knob row right behind each load, and the picker
// offers the rows closed and behind the effects in a search.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Oberflaeche } from '../server.ts';
import { CHAIN_STRIPS, chainSlotNames } from '../chain.ts';
import { knobPositions, rowHands, rowSlots } from '../chain_rows.ts';
import { findeGraph, ladePanel, reglerVonGraph } from '../graphs.ts';
import { CHAIN_ROWS, chainRowById, chainRowLine } from '../public/live_dock/chain_rows.js';
import { effectSources } from '../public/live_dock/chain_model.js';
import { schreibeLeerenRing } from './support/ring.mjs';
import { K, TEST_INSTANZ, belegeTestInstanz, starteOberflaeche } from './support/instance.mjs';

belegeTestInstanz();
const MODULAR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'instruments', 'modular_dsp');
const DEVICES = [...new Set(CHAIN_ROWS.flatMap((r) => r.slots.map((s) => s.graph)))];

/** A graph folder as installed: the shipped graph files and their panels under panels/. */
function graphFolder() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'rows-'));
  fs.mkdirSync(path.join(folder, 'panels'));
  fs.mkdirSync(path.join(folder, 'samples'));
  for (const name of DEVICES) {
    fs.copyFileSync(path.join(MODULAR, 'demos', `${name}.json`), path.join(folder, `${name}.json`));
    fs.copyFileSync(path.join(MODULAR, 'paneele', `${name}.json`), path.join(folder, 'panels', `${name}.json`));
  }
  return folder;
}
const FOLDER = graphFolder();

test('every row names each knob of each device once, with a value the knob can take', () => {
  assert.equal(new Set(CHAIN_ROWS.map((r) => r.id)).size, CHAIN_ROWS.length);
  for (const row of CHAIN_ROWS) {
    assert.ok(row.slots.length >= 2 && row.slots.length <= chainSlotNames(CHAIN_STRIPS[0]).length, row.id);
    const latency = row.slots.reduce((sum, s) => sum + (findeGraph(s.graph, FOLDER)?.latenz ?? 0), 0);
    assert.ok(latency <= (row.for.startsWith('master') ? 0 : 128), `${row.id}: ${latency} samples of latency (a strip takes 128, the master none)`);
    for (const s of row.slots) {
      const g = findeGraph(s.graph, FOLDER);
      assert.ok(g && g.art === 'effekt', `${row.id} ${s.graph}`);
      assert.ok(ladePanel(s.graph, FOLDER)?.panel, `${row.id} ${s.graph} panel`);
      assert.deepEqual(Object.keys(s.knobs).sort(), Object.values(g.regler_namen).sort(), `${row.id} ${s.graph}`);
      // a position is clamped to 0..1, so a number outside the range of its knob would pass unnoticed: check the number itself
      const ranges = reglerVonGraph(s.graph, FOLDER);
      for (const [nr, name] of Object.entries(g.regler_namen)) {
        const v = s.knobs[name], r = ranges[nr];
        if (typeof v === 'number' && r) assert.ok(v >= Math.min(r.min, r.max) && v <= Math.max(r.min, r.max), `${row.id} ${s.graph} ${name} ${v} is outside ${r.min}..${r.max}`);
      }
      for (const w of Object.values(knobPositions(s.graph, s.knobs, FOLDER))) assert.ok(Number.isFinite(w) && w >= 0 && w <= 1, `${row.id} ${s.graph} ${w}`);
      assert.ok(s.mix > 0 && s.mix <= 1);
    }
    assert.equal(row.hands.length, 2, row.id);
    for (const [slot, knob] of row.hands) assert.ok(knob in row.slots[slot - 1].knobs, `${row.id} hand ${knob}`);
    assert.ok(row.moment && row.for && row.bpm > 0);
  }
});

test('a knob value that does not exist is refused by name', () => {
  assert.throws(() => knobPositions('fx-press', { Character: 'Velvet' }, FOLDER), /Character: no option Velvet/);
  assert.throws(() => knobPositions('fx-press', { Nothing: 1 }, FOLDER), /no knob Nothing/);
  assert.throws(() => knobPositions('fx-gone', {}, FOLDER), /no effect graph fx-gone/);
});

test('the slots of a row write every knob, on and mix of their slot; the hands name the two played paths', () => {
  const row = chainRowById('dub-desk'), slots = rowSlots(row, 'deck/1', FOLDER);
  assert.deepEqual(slots.map((s) => [s.id, s.graph]), [['deck/1', 'fx-filter-regler'], ['deck/1.2', 'fx-tape-dub'], ['deck/1.3', 'fx-federtank']]);
  const tape = Object.fromEntries(slots[1].rows.map((z) => [z.pfad, z.wert]));
  assert.equal(tape['deck/1.2/on'], 1);
  assert.equal(tape['deck/1.2/mix'], 1);
  assert.equal(tape['deck/1.2/bk/4'], 5 / 6, 'Heads 1+3 is the sixth of seven');
  assert.equal(Object.keys(tape).length, Object.keys(row.slots[1].knobs).length + 2);
  assert.deepEqual(rowHands(row, 'deck/1', FOLDER).map((h) => [h.path, h.knob]), [['deck/1.2/bk/3', 'Send'], ['deck/1/bk/1', 'Cutoff']]);
});

const hol = (u, o = {}) => fetch(u, { ...o, headers: { connection: 'close', ...(o.headers ?? {}) } });

async function stapel(t) {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const huellen = path.join(tmp('rows-huellen-'), 'huellen'); schreibeLeerenRing(huellen);
  const log = [];
  const alt = { inst: process.env.CYPHERDJ_INSTANZ, bk: process.env.CYPHERDJ_BK_ORDNER };
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  process.env.CYPHERDJ_BK_ORDNER = FOLDER;
  const o = new Oberflaeche({ port: 47300 + K, kernPort: 47100 + K, aboPort: 47150 + K, leitstandWs: 47200 + K, bestand: tmp('rows-bestand-'), arbeitsbestand: tmp('rows-ab-'),
    mutationen: [], loops: tmp('rows-loops-'), kits: tmp('rows-kits-'), welleCache: tmp('rows-welle-'), musterOrdner: tmp('rows-muster-'), hotcueOrdner: tmp('rows-hc-'),
    rasterOrdner: tmp('rows-raster-'), huellen, wirtOrdner: tmp('rows-wirt-'), sammlungen: tmp('rows-sets-'), musterBibliothek: tmp('rows-mb-'), musterSets: tmp('rows-ms-'),
    mediathek: path.join(tmp('rows-med-'), 'nix.sqlite'), katalog: path.join(tmp('rows-kat-'), 'nix.sqlite'), digitalout: path.join(tmp('rows-do-'), 'nix'),
    kernPruefmodus: true, geraete: { konfigPfad: path.join(tmp('rows-ger-'), 'geraete.json'), kantenPfad: path.join(tmp('rows-ger-'), 'kanten'), cacheMs: 0, erkenne: async () => ({ audio: [], midi: [] }) },
    log: (z) => log.push(z) });
  Object.defineProperty(o.kern, 'zustand', { get: () => 'verbunden', configurable: true });
  await starteOberflaeche(o);
  t.after(async () => {
    await o.stoppe();
    if (alt.inst === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt.inst;
    if (alt.bk === undefined) delete process.env.CYPHERDJ_BK_ORDNER; else process.env.CYPHERDJ_BK_ORDNER = alt.bk;
  });
  const loads = () => log.filter((z) => z.typ === 'an_kern' && z.adresse === '/k/kanal/graph');
  // the core stand-in: every graph load is taken and reported at once
  let answered = 0;
  const pump = setInterval(() => {
    for (const s = loads(); answered < s.length; answered++) {
      for (const status of [1, 3]) o.vomKern({ adresse: '/q', felder: { id: s[answered].felder.id, quelle: s[answered].felder.quelle, status, ist_sample: 0, ist_beat: 0, grund: '' } });
    }
  }, 5);
  t.after(() => clearInterval(pump));
  const post = (body) => hol(`http://127.0.0.1:${47300 + K}/graph/chain`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then(async (r) => ({ code: r.status, j: await r.json() }));
  return { o, log, post, loads };
}

test('POST /graph/chain {channel, row} empties what the row does not use and loads its slots in order', async (t) => {
  const { o, post, loads } = await stapel(t);
  o.setzeGraphenGeladen({ 'deck/1.4': 'fx-press' });
  const r = await post({ channel: 'deck/1.2', row: 'dub-desk' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.row, 'dub-desk');
  assert.equal(r.j.hands.length, 2);
  assert.deepEqual(loads().map((z) => [z.felder?.kanal, z.felder?.name]), [['deck/1.4', ''], ['deck/1', 'fx-filter-regler'], ['deck/1.2', 'fx-tape-dub'], ['deck/1.3', 'fx-federtank']]);
});

test('POST /graph/chain refuses an unknown row and a row together with other chain fields; nothing is loaded', async (t) => {
  const { post, loads } = await stapel(t);
  for (const body of [{ channel: 'deck/1', row: 'velvet' }, { channel: 'deck/1', row: 'dub-desk', mix: 0.5 }, { channel: 'erz/2', row: 'dub-desk' }]) {
    const r = await post(body);
    assert.equal(r.code, 400, JSON.stringify([body, r.j]));
  }
  assert.deepEqual(loads(), []);
  const late = await post({ channel: 'master', row: 'warehouse-wall' });
  assert.deepEqual([late.code, late.j.fehler, late.j.latenz_samples, late.j.latenz_max], [409, 'latenz_zu_hoch', 23, 0]);
  assert.deepEqual(loads(), []);
});

test('the picker offers the rows of a chain strip, closed and behind the effects in a search, only when their devices exist', () => {
  const graphen = DEVICES.map((name) => ({ name, art: 'effekt', latenz: 0 }));
  const all = effectSources({ graphen }, 'deck/1.2', []).zusatz;
  assert.deepEqual(all.map((z) => z.id), ['rows', 'effects']);
  assert.deepEqual([all[0].zu, all[0].nachSuche, all[0].eintraege.length], [true, true, CHAIN_ROWS.length]);
  assert.equal(all[0].eintraege.find((e) => e.row === 'dub-desk').text, chainRowLine(chainRowById('dub-desk')));
  assert.match(chainRowLine(chainRowById('dub-desk')), /hands: Send, Cutoff$/, 'the two played knobs stand where the row is picked');
  assert.deepEqual(effectSources({ graphen }, 'fx/3', []).zusatz.map((z) => z.id), ['effects']);
  const few = effectSources({ graphen: graphen.filter((g) => g.name !== 'fx-federtank') }, 'master', []).zusatz;
  assert.ok(!few[0].eintraege.some((e) => e.row === 'dub-desk'));
  const late = graphen.map((g) => (g.name === 'fx-hall-stereoraum' ? { ...g, latenz: 23 } : g));
  const onMaster = effectSources({ graphen: late, latenzMax: { master: 0 } }, 'master', []).zusatz[0].eintraege.map((e) => e.row);
  assert.ok(!onMaster.includes('warehouse-wall') && onMaster.includes('break-wash'));
});
