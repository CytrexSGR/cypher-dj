// Factory presets of the Launch Control 3 (areas/controller/werk/lc3) against the instrument panels (instruments/modular_dsp/paneele): every instrument panel has a
// file, every knob in a file exists in its panel, every panel knob sits in a program (except the ones a hand does not drive), the programs fit the device.
// The generator is werk/build_pages.py; a new panel or a new knob without a regenerated file fails here (S5 of the controller-follows-focus plan, 2026-12-16).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HAND_GESPERRT, OHNE_PROGRAMM } from './helpers/factory_ausnahmen.mjs';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const WERK = path.join(HIER, '..', 'areas', 'controller', 'werk');
const MODULAR = path.join(HIER, '..', '..', 'instruments', 'modular_dsp');
const PANEELE = path.join(MODULAR, 'paneele');
const json = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// The exceptions (knobs a hand does not drive, hand-kept presets, knobs meant to be in no program) come from the ONE table werk/ausnahmen.json (ADR 046).
const AUSNAHMEN = OHNE_PROGRAMM;

// An instrument panel: a Baukasten device (geraet.art bk) whose graph has no node 'eingang' (that is an effect). The graphs come from the installed folder, then the shipped demos and
// recipes; a panel whose graph is not shipped (the sample instruments) is an instrument. Same test as alle_instrumente() in build_pages.py.
function graphVon(name) {
  // the installed folder first (an effect that is installed but not shipped is still an effect), then the shipped demos and recipes
  for (const p of [path.join(os.homedir(), 'cypherdj', 'werke', 'geraete', `${name}.json`), path.join(MODULAR, 'demos', `${name}.json`), path.join(MODULAR, 'demos', 'recipes', `${name}.json`)]) {
    try { return json(p); } catch { /* next */ }
  }
  return null;
}
const instrumente = () => fs.readdirSync(PANEELE).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((g) => {
  const panel = json(path.join(PANEELE, `${g}.json`));
  if (panel.geraet?.art !== 'bk') return false;
  return !(graphVon(g)?.knoten ?? []).some((k) => k.art === 'eingang');
});

const nr = (bind) => { const p = bind?.param; return typeof p === 'string' && /^k\d+$/.test(p) ? Number(p.slice(1)) : null; };
// every knob number a panel offers on the controllers: knobs and faders, selectors/switches/levers, both axes of a pad
function panelKnoepfe(panel) {
  const aus = new Set();
  for (const s of panel.sections) for (const c of s.controls) {
    if (c.type === 'xy') { for (const a of ['x', 'y']) { const k = nr({ param: c.bind?.[a]?.param }); if (k !== null) aus.add(k); } continue; }
    if (!['knob', 'fader', 'selector', 'switch', 'lever'].includes(c.type)) continue;
    const k = nr(c.bind); if (k !== null) aus.add(k);
  }
  return aus;
}
// every knob number the panel binds at all, of any control type (a preset may name any of them)
function panelAlle(panel) {
  const aus = new Set();
  for (const s of panel.sections) for (const c of s.controls) {
    const k = nr(c.bind); if (k !== null) aus.add(k);
    for (const a of ['x', 'y', 'touch']) { const j = nr({ param: c.bind?.[a]?.param }); if (j !== null) aus.add(j); }
  }
  return aus;
}
const lc3 = (g) => path.join(WERK, 'lc3', `${g}.json`);

test('every instrument panel has a Launch Control 3 factory preset', () => {
  const alle = instrumente();
  assert.ok(alle.length > 100, `instrument panels found: ${alle.length}`);
  const fehlt = alle.filter((g) => !fs.existsSync(lc3(g)));
  assert.deepEqual(fehlt, [], 'panels without werk/lc3/<graph>.json (python3 werk/build_pages.py --fehlende)');
  for (const g of ['lowline-stimme', 'rawline-stimme', 'takt-stimme', 'drum-synth', 'synth-mono', 'synth-kraken']) assert.ok(alle.includes(g), `${g} is an instrument panel`);
});

test('every knob of a preset exists in its panel; the preset names its panel and the pages of its programs exist', () => {
  for (const g of instrumente()) {
    if (!fs.existsSync(lc3(g))) continue;
    const preset = json(lc3(g)), panel = json(path.join(PANEELE, `${g}.json`));
    assert.equal(preset.graph, g); assert.equal(preset.modell, 'lc3'); assert.equal(preset.art, 'instrument');
    const bekannt = panelAlle(panel), seiten = new Set((panel.pages ?? []).map((p) => p.id).concat(panel.pages?.length ? [] : ['main']));
    assert.ok(preset.programme.length > 0, `${g} has programs`);
    for (const [i, p] of preset.programme.entries()) {
      assert.ok(seiten.has(p.seite), `${g} program ${i + 1}: page ${p.seite} is a page of the panel`);
      for (const e of p.eintraege) assert.ok(bekannt.has(e.knopf), `${g} program ${i + 1}: ${e.regler} drives k${e.knopf}, which the panel does not have`);
    }
  }
});

test('every panel knob sits in a program, except the ones a hand does not drive', () => {
  for (const g of instrumente()) {
    if (!fs.existsSync(lc3(g))) continue;
    const preset = json(lc3(g)), panel = json(path.join(PANEELE, `${g}.json`));
    const drin = new Set(preset.programme.flatMap((p) => p.eintraege.map((e) => e.knopf)));
    const frei = new Set([...(HAND_GESPERRT[g] ?? []), ...Object.keys(AUSNAHMEN[g] ?? {}).map(Number)]);
    const fehlt = [...panelKnoepfe(panel)].filter((k) => !drin.has(k) && !frei.has(k)).sort((a, b) => a - b);
    assert.deepEqual(fehlt, [], `${g}: panel knobs in no program (regenerate with build_pages.py, or for synth-kraken add them by hand)`);
    for (const k of HAND_GESPERRT[g] ?? []) assert.ok(!drin.has(k), `${g}: k${k} is not hand-operable and gets no encoder`);
  }
});

test('programs fit the device: at most 16 encoders and 8 buttons, each control once, the first program is the entry list, every page has its first program', () => {
  for (const g of instrumente()) {
    if (!fs.existsSync(lc3(g))) continue;
    const preset = json(lc3(g));
    for (const [i, p] of preset.programme.entries()) {
      const namen = p.eintraege.map((e) => e.regler);
      assert.equal(new Set(namen).size, namen.length, `${g} program ${i + 1}: a control twice`);
      const enc = namen.filter((n) => /^Enc (\d+)$/.test(n)).map((n) => Number(n.slice(4))), btn = namen.filter((n) => /^Btn (\d+)$/.test(n)).map((n) => Number(n.slice(4)));
      assert.equal(enc.length + btn.length, namen.length, `${g} program ${i + 1}: only Enc and Btn`);
      assert.ok(enc.length <= 16 && enc.every((n) => n >= 1 && n <= 16), `${g} program ${i + 1}: at most 16 encoders (Enc 1..16)`);
      assert.ok(btn.length <= 8 && btn.every((n) => n >= 1 && n <= 8), `${g} program ${i + 1}: at most 8 buttons (Btn 1..8)`);
      const knoepfe = p.eintraege.map((e) => e.knopf);
      assert.equal(new Set(knoepfe).size, knoepfe.length, `${g} program ${i + 1}: a knob twice`);
      for (const e of p.eintraege.filter((x) => x.regler.startsWith('Btn '))) assert.ok(e.stufen >= 2 && e.stufen <= 16, `${g} ${e.regler} has stufen`);
    }
    assert.deepEqual(preset.eintraege, preset.programme[0].eintraege, `${g}: entries = program 1`);
    for (const [seite, liste] of Object.entries(preset.seiten)) assert.deepEqual(liste, preset.programme.find((p) => p.seite === seite).eintraege, `${g}: page ${seite}`);
  }
});

test('the generator finds no difference (build_pages.py --pruefe), the Kraken order excepted (it checks only that the Kraken file agrees with itself)', (t) => {
  const r = spawnSync('python3', [path.join(WERK, 'build_pages.py'), '--pruefe'], { encoding: 'utf8' });
  if (r.error) return t.skip('python3 is not available');
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('LOWLINE programs follow the reading order of the full view: OSCILLATOR, FILTER, COLOUR, MOD; AMP; the acid knobs on the top row; no box straddles encoder 8/9', () => {
  const preset = json(lc3('lowline-stimme')), panel = json(path.join(PANEELE, 'lowline-stimme.json'));
  const knoepfeVon = (id) => panel.sections.find((s) => s.id === id).controls.filter((c) => c.type === 'knob').map((c) => Number(c.bind.param.slice(1)));
  assert.equal(preset.programme.length, 2);
  const enc = (p) => new Map(p.eintraege.filter((e) => e.regler.startsWith('Enc ')).map((e) => [Number(e.regler.slice(4)), e.knopf]));
  const [p1, p2] = preset.programme.map(enc);
  assert.deepEqual([...p1].filter(([n]) => n <= 8).map(([, k]) => k), [4, 5, 9, 10, 8, 11], 'top row: Sub, Noise, then Cutoff, Resonance, Filter env amount, Filter decay');
  assert.deepEqual([...p1].filter(([n]) => n > 8).map(([, k]) => k), [1, 2, 3, 20, 13, 14, 21], 'bottom row: COLOUR, then MOD');
  assert.deepEqual([...p2].map(([, k]) => k), [6, 23, 24], 'AMP on its own program, without the accent switch k25');
  for (const [id, p] of [['farbe', p1], ['mod', p1], ['amp', p2], ['filter', p1], ['osc', p1]]) {
    const nrn = [...p].filter(([, k]) => knoepfeVon(id).includes(k)).map(([n]) => n);
    assert.equal(nrn.length, knoepfeVon(id).length, `${id}: the whole box is in one program`);
    assert.ok(Math.max(...nrn) <= 8 || Math.min(...nrn) >= 9, `${id}: not across encoder 8/9`);
  }
  assert.deepEqual(preset.programme[0].eintraege.filter((e) => e.regler.startsWith('Btn ')).map((e) => [e.knopf, e.stufen]), [[7, 3], [15, 2], [12, 2], [16, 2], [17, 2], [18, 2], [19, 8]]);
});
