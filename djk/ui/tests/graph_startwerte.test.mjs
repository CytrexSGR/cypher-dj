// The start values of a graph (graph_startwerte.ts): the panel default per knob where the panel names one, else the graph's own `vorgabe`, else 0.5.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startwerteVon } from '../graph_startwerte.ts';
import { vorgabenVon, reglerVonGraph } from '../graphs.ts';
import { vorgaben as panelVorgaben } from '../public/panel.js';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const BK = path.resolve(HIER, '..', '..', 'instruments', 'modular_dsp');
const THIRTY = ['fx-eq-para', 'fx-eq-kerb', 'fx-zeitausgleich', 'fx-dynamik-wende', 'fx-zerrstufe', 'fx-phaser-klassik', 'fx-flanger-klassik',
  'fx-chor-drei', 'fx-tremolo-fm', 'fx-rotor', 'fx-kanalzug', 'fx-kanalzug-gross', 'fx-taps', 'fx-filterstimmen', 'fx-pitch-roh', 'fx-pitch-roh-dual',
  'fx-pitch-glatt', 'fx-pitch-glatt-dual', 'fx-feinpitch', 'fx-rueck-pitch', 'fx-diatonik-acht', 'fx-diatonik-vier', 'fx-werkbank', 'fx-hall-weit',
  'fx-hall-stereoraum', 'fx-hall-typen', 'fx-drei-mikro', 'fx-hall-zerr', 'fx-hall-schimmer', 'fx-feder-physik',
  'fx-filter-chaos',   // the last one of 2026-12-08: Mix starts at 100 %, so its panel carries the start values like the thirty
  'fx-filter-motion', 'fx-pump', 'fx-rumble', 'fx-press', 'fx-mangler', 'fx-chord-resonator', 'fx-grain-cloud',
  'fx-build-up', 'fx-talker', 'fx-exit',
  // of 2026-12-24: knobs that start at an end of their range (Mix, Width, Dust, Bits) cannot sit at the graph's 0.5, so the panel carries the start
  'fx-old-sampler', 'fx-level-keeper', 'fx-punch', 'fx-amp'];

// the graph folder as djk-start installs it: demos and recipes side by side, the panels in panels/
const ORDNER = fs.mkdtempSync(path.join(os.tmpdir(), 'startw-'));
fs.mkdirSync(path.join(ORDNER, 'panels'));
for (const dir of [path.join(BK, 'demos'), path.join(BK, 'demos', 'recipes')]) {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) fs.copyFileSync(path.join(dir, f), path.join(ORDNER, f));
}
for (const f of fs.readdirSync(path.join(BK, 'paneele')).filter((x) => x.endsWith('.json'))) fs.copyFileSync(path.join(BK, 'paneele', f), path.join(ORDNER, 'panels', f));
process.on('exit', () => { try { fs.rmSync(ORDNER, { recursive: true, force: true }); } catch { /* gone */ } });
const NAMEN = fs.readdirSync(ORDNER).filter((x) => x.endsWith('.json')).map((x) => x.replace(/\.json$/, ''));

test('a graph without a panel starts at its own vorgabe, an unknown graph and a bad name give null', () => {
  let ohne = 0;
  for (const n of NAMEN) {
    if (fs.existsSync(path.join(ORDNER, 'panels', `${n}.json`))) continue;
    ohne++;
    assert.deepEqual(startwerteVon(n, ORDNER), vorgabenVon(n, ORDNER), n);
  }
  assert.ok(ohne >= 1, `graphs without a panel: ${ohne}`);
  assert.equal(startwerteVon('gibt-es-nicht', ORDNER), null);
  assert.equal(startwerteVon('../x', ORDNER), null);
});

test('the thirty devices of wave 32 start at the panel defaults, every knob a panel control names', () => {
  for (const n of THIRTY) {
    const panel = JSON.parse(fs.readFileSync(path.join(ORDNER, 'panels', `${n}.json`), 'utf8'));
    const soll = reglerVonGraph(n, ORDNER), s = startwerteVon(n, ORDNER), g = vorgabenVon(n, ORDNER);
    let abweichend = 0;
    for (const [param, wert] of Object.entries(panelVorgaben(panel))) {
      const m = /^k(\d+)$/.exec(param);
      if (!m || !(m[1] in soll)) continue;
      assert.ok(Math.abs(s[Number(m[1]) - 1] - wert) < 1e-9, `${n} ${param}: ${s[Number(m[1]) - 1]} against the panel ${wert}`);
      if (g[Number(m[1]) - 1] !== wert) abweichend++;
    }
    assert.ok(abweichend > 0, `${n}: the panel names a start value that differs from the graph (0.5)`);
  }
});

test('nothing else changes: every graph outside the thirty starts at its own defaults, but the sixteen selector and touch pairs and the four gains of fx-eq-pult', () => {
  // the panel of an older device shows the value the device has always started with; the only numbers that differ are the option values of selectors
  // (index / (n-1) lands in the zone the graph reads at 0.5) and the touch knob of the remix pad (pushed 0, read as not touched at 0.5)
  let paare = 0;
  const graphen = new Set();
  for (const n of NAMEN) {
    if (THIRTY.includes(n)) continue;
    const s = startwerteVon(n, ORDNER), g = vorgabenVon(n, ORDNER);
    if (g === null) { assert.equal(s, null, n); continue; }   // a json file that is no graph
    for (let i = 0; i < 64; i++) if (s[i] !== g[i]) { paare++; graphen.add(n); assert.equal(g[i], 0.5, `${n} k${i + 1}: only a knob the graph keeps at 0.5 may move`); }
  }
  assert.equal(paare, 20);   // sixteen selector and touch pairs (same zone, same sound) and the four gains of fx-eq-pult (flat start, decided 2026-12-05)
  assert.deepEqual([...graphen].sort(), ['fx-chorus', 'fx-drive', 'fx-echo', 'fx-eq-pult', 'fx-filterbox', 'fx-flanger-sync', 'fx-labor', 'fx-phaser-sync', 'fx-polaritaet', 'fx-remix', 'fx-tremolo', 'fx-wahl-filter']);
});

test('fx-crunch and the Space graphs start as the graph says: panel and graph agree on every knob', () => {
  for (const n of ['fx-crunch', 'fx-space', 'space-raum', 'space-platte', 'space-kammer', 'fx-filter-regler', 'granular-drone']) {
    assert.deepEqual(startwerteVon(n, ORDNER), vorgabenVon(n, ORDNER), n);
  }
});

test('a broken or changed panel file never throws and is picked up', () => {
  const n = 'fx-hall-typen', datei = path.join(ORDNER, 'panels', `${n}.json`), heil = fs.readFileSync(datei, 'utf8');
  const vorher = startwerteVon(n, ORDNER);
  try {
    fs.writeFileSync(datei, '{ not json');
    assert.deepEqual(startwerteVon(n, ORDNER), vorgabenVon(n, ORDNER), 'a broken panel: the graph defaults');
    fs.writeFileSync(datei, heil + ' ');
    assert.deepEqual(startwerteVon(n, ORDNER), vorher, 'the panel is back');
  } finally { fs.writeFileSync(datei, heil); }
});
