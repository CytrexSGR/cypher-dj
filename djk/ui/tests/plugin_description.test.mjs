// ADR 049: the automatic element description of plugin parameters, over the recorded-shape fixtures of the host tests (no live scan).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { autoPanelAusListe, parameterAusListe, pluginAdapter } from '../public/production/plugin_panel.js';
import { artVon, stufenVon, kurzStufe, reglerZeilen, spielIndizes, gruppiere, PANEL_MAX } from '../public/production/plugin_description.js';
import { steuerungen } from '../public/panel.js';
import { pruefePanel } from '../graphs.ts';
import { zeilenAus } from './helpers/plugin_fixture_lines.mjs';

const ORDNER = new URL('../../hosts/carla/tests/data/plugins_beschreibung/', import.meta.url);
const lade = (n) => JSON.parse(readFileSync(new URL(n, ORDNER), 'utf8'));
const dateien = readdirSync(ORDNER).filter((n) => n.endsWith('.json'));

for (const n of dateien) {
  test(`${n}: the automatic panel is valid, bound by index, at most 64 controls in sections of at most 8`, () => {
    const f = lade(n), zeilen = zeilenAus(f);
    const p = autoPanelAusListe(zeilen, f.plugin.name);
    const c = steuerungen(p);
    assert.ok(c.length >= 1 && c.length <= PANEL_MAX);
    assert.ok(p.sections.every((s) => s.controls.length <= 8));
    assert.deepEqual(pruefePanel(p, 'x', {}, c.map((x) => x.bind.param)), []);
    assert.ok(c.filter((x) => x.role === 'play').length <= 8);
    for (const x of c) {   // every bound index is a row that is no output and no read-only parameter
      const z = zeilen.find((q) => String(q.index) === x.bind.param);
      assert.ok(z && z.typ !== 'ausgang' && !(z.hints ?? []).includes('read_only'), `${x.id} is a control of an output or read-only row`);
    }
    parameterAusListe(zeilen);   // does not throw
  });
}

test('ACE Delay: divisor is a knob drawn as select with its ten stages, switches are switches, the output is no control', () => {
  const zeilen = zeilenAus(lade('ace-delay.json'));
  const c = steuerungen(autoPanelAusListe(zeilen, 'ACE Delay'));
  const div = c.find((x) => x.id === 'div');
  assert.equal(div.type, 'knob');
  assert.equal(div.display, 'select');
  assert.equal(div.steps, 10);
  assert.deepEqual(div.scale.labels, ['Whole', 'Half', '♩', '♩³T', '♪', '♪³T', '♬', '♬³T', '32nd', '32ndT']);
  assert.equal(c.find((x) => x.id === 'inv').type, 'switch');
  assert.equal(c.find((x) => x.id === 'inv').steps, 2);
  assert.equal(c.find((x) => x.id === 'delaytime'), undefined);
  assert.equal(c.length, 10);
});

test('log curve of the host reaches the readout entry', () => {
  const zeilen = zeilenAus(lade('ace-delay.json'));
  const par = parameterAusListe(zeilen);
  assert.equal(par['2'].log, true);
  assert.equal(par['4'].log, false);
});

test('LSP compressor: 14 meters are no controls, lists of 2..8 stages are selectors, more than 64 controls keep the playing ones', () => {
  const zeilen = zeilenAus(lade('lsp-compressor-stereo.json'));
  const aus = zeilen.filter((q) => q.typ === 'ausgang').length;
  assert.equal(aus, 14);
  const c = steuerungen(autoPanelAusListe(zeilen, 'LSP'));
  assert.equal(c.length, zeilen.length - aus);
  assert.ok(c.some((x) => x.type === 'selector'));
  const viele = Array.from({ length: 90 }, (_, i) => ({ index: i, name: i === 80 ? 'Dry/Wet' : `P ${i}`, wert: 0.2 }));
  const k = reglerZeilen(viele);
  assert.equal(k.length, 64);
  assert.ok(k.some((q) => q.index === 80));
});

test('kinds: list of 9..16 is a select knob, 17..128 a stepped knob, longer is a plain knob; scale labels fit 6 characters', () => {
  assert.equal(artVon({ index: 0, art: 'liste', stufen: Array.from({ length: 12 }, (_, i) => `stage number ${i}`) }).art, 'rastknopf');
  assert.equal(artVon({ index: 0, art: 'ganzzahl', schritte: 40 }).art, 'stufenknopf');
  assert.equal(artVon({ index: 0, schritte: 400 }).art, 'knopf');
  assert.equal(artVon({ index: 0, art: 'schalter' }).art, 'schalter');
  assert.equal(artVon({ index: 0, stufen: ['a', 'b', 'c'] }).art, 'waehler');
  assert.ok(kurzStufe('Something very long').length <= 6);
});

test('play heuristic: at most eight, the word list first, setup switches never play', () => {
  const z = [{ index: 0, name: 'Bypass', art: 'schalter' }, { index: 1, name: 'Output Gain' }, { index: 2, name: 'Cutoff' }, { index: 3, name: 'Dry/Wet' },
    ...Array.from({ length: 12 }, (_, i) => ({ index: 10 + i, name: `Other ${i}` }))];
  const s = spielIndizes(z);
  assert.equal(s.length, 8);
  assert.deepEqual(s.slice(0, 3).map((q) => q.index), [3, 2, 1]);
  assert.ok(!s.some((q) => q.index === 0));
});

test('groups: the plugin\'s own groups become the sections, a group over 8 is cut, no groups gives blocks of 8', () => {
  const g = gruppiere([...Array.from({ length: 10 }, (_, i) => ({ index: i, name: `a${i}`, gruppe: 'Filter' })), { index: 20, name: 'x', gruppe: 'Amp' }]);
  assert.deepEqual(g.map((x) => [x.titel, x.rows.length]), [['Filter 1', 8], ['Filter 2', 2], ['Amp', 1]]);
  const b = gruppiere(Array.from({ length: 12 }, (_, i) => ({ index: i, name: `n${i}` })));
  assert.deepEqual(b.map((x) => x.titel), ['PARAMETERS 1-8', 'PARAMETERS 9-12']);
});

test('an integer parameter 0..3 names its options 0..3, not 1..4 (the same numbers the knob variant shows)', () => {
  assert.deepEqual(stufenVon({ index: 0, art: 'ganzzahl', schritte: 4, min: 0, max: 3 }), ['0', '1', '2', '3']);
  assert.deepEqual(stufenVon({ index: 0, art: 'ganzzahl', schritte: 5, min: -2, max: 2 }), ['-2', '-1', '0', '1', '2']);
  assert.deepEqual(stufenVon({ index: 0, schritte: 3 }), ['1', '2', '3']);   // no range known: counted from 1
});

test('groups: a few rows of the root group do not discard the plugin\'s own groups; they follow as OTHER', () => {
  const z = [{ index: 0, name: 'Bypass' }, { index: 1, name: 'Program' },
    ...Array.from({ length: 4 }, (_, i) => ({ index: 10 + i, name: `c${i}`, gruppe: 'Filter' })), ...Array.from({ length: 4 }, (_, i) => ({ index: 20 + i, name: `d${i}`, gruppe: 'Amp' }))];
  assert.deepEqual(gruppiere(z).map((x) => [x.titel, x.rows.length]), [['Filter', 4], ['Amp', 4], ['OTHER', 2]]);
  // a plugin whose rows are mostly ungrouped keeps the old fallback (blocks of 8)
  const meist = [...Array.from({ length: 12 }, (_, i) => ({ index: i, name: `n${i}` })), { index: 90, name: 'a', gruppe: 'G1' }, { index: 91, name: 'b', gruppe: 'G2' }];
  assert.deepEqual(gruppiere(meist).map((x) => x.titel), ['PARAMETERS 1-8', 'PARAMETERS 9-14']);
});

test('the panel reads the position of the described mapping, the list reads wert: a row where they differ carries both', () => {
  const zeilen = [{ index: 2, name: 'Time', min: 1, max: 8000, wert: 0.5, position: 0.5, kurve: 'log' }, { index: 3, name: 'Divisor', min: 1, max: 48, wert: 0.5, position: 4 / 9, art: 'liste', stufen: ['a', 'b'] }];
  const par = parameterAusListe(zeilen);
  assert.equal(par['3'].vorgabe, 4 / 9);      // the panel
  assert.equal(zeilen[1].wert, 0.5);          // the list's own value is untouched
  const gesendet = [];
  const ad = pluginAdapter(zeilen, { sende: async (w) => { gesendet.push(w); return { status: 200, j: { werte: w } }; } });
  assert.equal(ad.get(3), 4 / 9);
});
