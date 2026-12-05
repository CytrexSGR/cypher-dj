// A new insert stage and a new device start as the panel of their graph says (plan 2026-12-05 follow-up, lane START, S3). A value the caller gives wins; the
// stored form stays canonical (a knob at 0.5 beyond k8 is absent); a stored project is not changed by loading it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { bkInsertAuffuellen, bkInsertKanonisch, setzeStartwerteQuelle, setzeVorgabenQuelle } from '../project/modular.ts';
import { startwerteVon } from '../graph_startwerte.ts';
import { vorgabenVon } from '../graphs.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const BK = path.resolve(HIER, '..', '..', 'instruments', 'modular_dsp');
const ORDNER = fs.mkdtempSync(path.join(os.tmpdir(), 'insw-'));
fs.mkdirSync(path.join(ORDNER, 'panels'));
const GRAPHEN = ['fx-diatonik-acht', 'fx-hall-typen', 'fx-zerrstufe', 'granular-drone', 'synth-poly'];
for (const n of GRAPHEN) {
  for (const dir of [path.join(BK, 'demos'), path.join(BK, 'demos', 'recipes')]) if (fs.existsSync(path.join(dir, `${n}.json`))) fs.copyFileSync(path.join(dir, `${n}.json`), path.join(ORDNER, `${n}.json`));
  fs.copyFileSync(path.join(BK, 'paneele', `${n}.json`), path.join(ORDNER, 'panels', `${n}.json`));
}
// The shipped instrument panels all agree with their graphs now, so this folder's copy of the granular panel names one start value of its own (Density 0.7),
// the way a new instrument device would whose panel is the home of its start values.
{
  const datei = path.join(ORDNER, 'panels', 'granular-drone.json');
  const text = fs.readFileSync(datei, 'utf8');
  const neu = text.replace(/("param": "k2"\},\s*"format": "raw",\s*"unit": "\/s",\s*"default": )0\.5/, (_, kopf) => `${kopf}0.7`);
  assert.notEqual(neu, text, 'the Density control of the granular panel');
  fs.writeFileSync(datei, neu);
}
process.on('exit', () => { try { fs.rmSync(ORDNER, { recursive: true, force: true }); } catch { /* gone */ } });
const art = (n) => (JSON.parse(fs.readFileSync(path.join(ORDNER, `${n}.json`), 'utf8')).knoten.some((k) => k.art === 'eingang') ? 'effekt' : 'instrument');
const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas', graphArt: art }).projekt;
const basis = () => lauf(neuesProjekt('Start values'), [{ befehl: 'spur_neu', art: 'audio', name: 'A' }]);
const stufe = (p) => p.spuren[0].inserts.at(-1);
const setze = (p, graph, werte) => lauf(p, [{ befehl: 'insert_setzen', strang_id: p.spuren[0].id, pos: (p.spuren[0].inserts ?? []).length, art: 'bk', graph, ...(werte ? { werte } : {}) }]);
const erwartet = (graph, gegeben = {}) => {
  const s = startwerteVon(graph, ORDNER);
  return Object.fromEntries(s.map((w, i) => [`k${i + 1}`, gegeben[`k${i + 1}`] ?? w]));
};

// as the project session wires them
test.beforeEach(() => { setzeStartwerteQuelle((n) => startwerteVon(n, ORDNER)); setzeVorgabenQuelle((n) => vorgabenVon(n, ORDNER)); });
test.afterEach(() => { setzeStartwerteQuelle(null); setzeVorgabenQuelle(null); });

test('a new stage with fx-diatonik-acht, fx-hall-typen and fx-zerrstufe carries the panel defaults as its values', () => {
  for (const g of ['fx-diatonik-acht', 'fx-hall-typen', 'fx-zerrstufe']) {
    const w = stufe(setze(basis(), g)).werte;
    assert.deepEqual(Object.fromEntries(Object.entries(erwartet(g)).filter(([k]) => k in w)), w, g);
    assert.ok(Object.keys(erwartet(g)).some((k) => erwartet(g)[k] !== 0.5), `${g}: the panel names a start away from 0.5`);
    assert.notDeepEqual(w, Object.fromEntries(Object.keys(w).map((k) => [k, 0.5])), `${g}: not the bare 0.5 state`);
  }
});

test('two explicit values win, the rest comes from the panel', () => {
  const g = 'fx-diatonik-acht';
  const w = stufe(setze(basis(), g, { k1: 0.1, k9: 0.9 })).werte;
  assert.equal(w.k1, 0.1); assert.equal(w.k9, 0.9);
  const soll = erwartet(g, { k1: 0.1, k9: 0.9 });
  for (const k of Object.keys(w)) assert.equal(w[k], soll[k], k);
  assert.equal(w.k17, soll.k17);
  assert.notEqual(soll.k25, 0.5, 'a knob beyond the two given ones starts as the panel says');
});

test('replacing a stage and an effect return start from the panel as well', () => {
  let p = setze(basis(), 'fx-zerrstufe');
  p = lauf(p, [{ befehl: 'insert_setzen', strang_id: p.spuren[0].id, pos: 0, art: 'bk', graph: 'fx-hall-typen', ersetzen: true }]);
  assert.equal(stufe(p).graph, 'fx-hall-typen');
  assert.equal(stufe(p).werte.k2, erwartet('fx-hall-typen').k2);
  const r = lauf(basis(), [{ befehl: 'return_neu', name: 'R', effekt: { graph: 'fx-zerrstufe' } }]);
  assert.equal(r.returns[0].inserts[0].werte.k2, erwartet('fx-zerrstufe').k2);
});

test('the stored form stays canonical: a knob at 0.5 beyond k8 is absent; a stage that exists keeps its values and absent stays 0.5', () => {
  const w = { ...stufe(setze(basis(), 'fx-zerrstufe')).werte };
  bkInsertKanonisch(w);
  for (const k of Object.keys(w)) if (Number(k.slice(1)) > 8) assert.notEqual(w[k], 0.5, `${k} is stored only because it is away from 0.5`);
  // an old project: every knob absent beyond k8, k1..k8 at 0.5; loading it (bkInsertAuffuellen) gives 0.5 everywhere and no start value is added
  const alt = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`k${i + 1}`, 0.5]));
  bkInsertAuffuellen(alt);
  assert.ok(Object.values(alt).every((v) => v === 0.5));
  assert.equal(Object.keys(alt).length, 64);
  const roh = { ...alt }; bkInsertKanonisch(roh);
  assert.equal(Object.keys(roh).length, 8, 'saved as it was');
});

test('without a source the stage starts as before (all 0.5)', () => {
  setzeStartwerteQuelle(null);
  const w = stufe(setze(basis(), 'fx-diatonik-acht')).werte;
  assert.ok(Object.values(w).every((v) => v === 0.5));
});

test('a track device: only a panel that differs from the graph is written, a value the caller gives wins, a device whose panel agrees stays as it was', () => {
  const dev = (graph, parameter) => lauf(neuesProjekt('D'), [{ befehl: 'spur_neu', art: 'instrument', name: 'I', geraet: { art: 'intern', name: 'bk', graph, ...(parameter ? { parameter } : {}) } }]).spuren[0].geraet;
  const s = startwerteVon('granular-drone', ORDNER), g = vorgabenVon('granular-drone', ORDNER);
  const diff = s.map((w, i) => [i, w, g[i]]).filter(([, w, v]) => w !== v);
  assert.ok(diff.length >= 1, 'granular-drone: a knob whose panel differs from the graph');
  const d1 = dev('granular-drone');
  for (const [i, w] of diff) assert.equal(d1.parameter[`k${i + 1}`], w);
  assert.equal(Object.keys(d1.parameter).length, diff.length);
  const [i0] = diff[0];
  assert.equal(dev('granular-drone', { [`k${i0 + 1}`]: 0.123 }).parameter[`k${i0 + 1}`], 0.123);
  assert.deepEqual(dev('synth-poly').parameter, {});
});

test('a device that already exists keeps its knobs: editing it never moves an absent knob to the panel start', () => {
  const g = vorgabenVon('granular-drone', ORDNER), s = startwerteVon('granular-drone', ORDNER);
  const diff = s.map((w, i) => [i, w, g[i]]).filter(([, w, v]) => w !== v);
  assert.ok(diff.length >= 1);
  const absent = { art: 'intern', name: 'bk', graph: 'granular-drone', parameter: {} };
  let p = lauf(neuesProjekt('D'), [{ befehl: 'spur_neu', art: 'instrument', name: 'I', geraet: absent }]);
  const id = p.spuren[0].id;
  // the stored track has its start values (a new track); an OLD track is simulated by clearing them
  p.spuren[0].geraet.parameter = {};
  p = lauf(p, [{ befehl: 'spur_aendern', spur_id: id, geraet: { ...p.spuren[0].geraet, parameter: { k1: 0.3 } } }]);
  for (const [i] of diff) assert.equal(p.spuren[0].geraet.parameter[`k${i + 1}`], undefined, `edit: k${i + 1} stays absent`);
});
