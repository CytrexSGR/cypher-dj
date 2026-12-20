// ADR 049: the controller pages of a plugin panel (areas/controller/plugin_pages.ts). The packing rule is the one of werk/build_pages.py; the golden file of the
// echo effect pins both. Then the plugin shapes: ACE Delay (curated) and an automatic panel from a recorded fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { programmeVon, spielKnoepfe, pluginSeiten, boxenVon, artVon, PluginSeitenSpeicher, fuerModell } from '../areas/controller/plugin_pages.ts';
import { beschreibePanel, elementTafel } from '../panel_schemata.ts';
import { pluginPanel } from '../plugins/plugin_panel_build.ts';
import { zeilenAus } from './helpers/plugin_fixture_lines.mjs';

const lies = (rel) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const GOLDEN = lies('../../tools/tests/daten/baue_seiten_fx-echo.json');
const ACE = { format: 'lv2', pfad: 'urn:ardour:a-delay', uid: 'urn:ardour:a-delay', name: 'ACE Delay' };
const fixture = (n) => lies(`../../hosts/carla/tests/data/plugins_beschreibung/${n}`);
const knopfNr = (k) => Number(k.slice(1));

test('the packing of the echo effect is the golden program of build_pages.py', () => {
  const panel = beschreibePanel(lies('../../instruments/modular_dsp/paneele/fx-echo.json'), 'fx-echo', elementTafel());
  const p = programmeVon(panel);
  const soll = GOLDEN.lc3.programme;
  assert.equal(p.length, soll.length);
  p.forEach((x, i) => {
    assert.equal(x.name, soll[i].name);
    assert.equal(x.seite, soll[i].seite);
    const e = [
      ...x.dreh.flatMap((k, n) => (k === null ? [] : [{ regler: `Enc ${n + 1}`, knopf: knopfNr(k) }])),
      ...x.wahl.map((w, j) => ({ regler: `Btn ${j + 1}`, knopf: knopfNr(w.k), stufen: w.n })),
    ];
    assert.deepEqual(e, soll[i].eintraege);
  });
});

test('the play knobs of the echo effect are the golden Launchkey knobs', () => {
  const panel = beschreibePanel(lies('../../instruments/modular_dsp/paneele/fx-echo.json'), 'fx-echo', elementTafel());
  assert.deepEqual(spielKnoepfe(panel).map(knopfNr), GOLDEN.launchkey.eintraege.map((e) => e.knopf));
});

test('a limit of 16 shared rows: encoders with their gaps plus buttons, a box never straddles 8 and 9', () => {
  const knob = (n) => ({ type: 'knob', id: `k${n}`, bind: { param: String(n) } });
  const wahl = (n) => ({ type: 'switch', id: `s${n}`, bind: { param: String(n) } });
  const sek = (id, ids, w = []) => ({ id, title: id, controls: [...ids.map(knob), ...w.map(wahl)] });
  const panel = { sections: [sek('a', [0, 1, 2, 3, 4], [100]), sek('b', [5, 6, 7, 8], [101, 102]), sek('c', [11, 12, 13, 14, 15, 16, 17, 18, 19])] };
  const p = programmeVon(panel, 16);
  for (const x of p) assert.ok(x.dreh.length + x.wahl.length <= 16, `${x.name} ${x.dreh.length}+${x.wahl.length}`);
  assert.deepEqual(p[0].dreh, ['0', '1', '2', '3', '4', null, null, null, '5', '6', '7', '8']);
  assert.equal(p[0].wahl.length, 3);
  assert.ok(p.length >= 2 && p[1].dreh.includes('11'));
});

test('a stepped enum is a button with its steps, a knob an encoder, an output nothing', () => {
  assert.deepEqual(artVon({ type: 'knob', display: 'select', steps: 10 }), { art: 'wahl', stufen: 10 });
  assert.deepEqual(artVon({ type: 'switch' }), { art: 'wahl', stufen: 2 });
  assert.deepEqual(artVon({ type: 'knob' }), { art: 'dreh' });
  assert.equal(artVon({ type: 'meter' }), null);
});

test('ACE Delay: PLAY first by the curated prio, then whole boxes, every row bound to the parameter index of the recording', () => {
  const zeilen = zeilenAus(fixture('ace-delay.json'));
  const { panel } = pluginPanel(zeilen, ACE, 'ACE Delay');
  const s = pluginSeiten(panel, 'plugin:lv2:urn:ardour:a-delay', 'ACE Delay');
  assert.ok(s);
  const prog = s.preset.programme;
  assert.equal(prog[0].name, 'PLAY');
  assert.ok(prog.length >= 2);
  const idx = (q) => zeilen.find((r) => r.symbol === q).index;
  // the curated play prios: time 1 (a select: a button), feedback 2, mix 3, low-pass 4 (encoders in prio order)
  assert.deepEqual(s.belegungen[0].slice(0, 3), [idx('feedback'), idx('drywet'), idx('lpf')]);
  for (const [i, p] of prog.entries()) {
    assert.ok(p.eintraege.length <= 16);
    for (const e of p.eintraege) {
      assert.ok(e.knopf >= 1 && e.knopf <= 16);
      assert.equal(typeof s.belegungen[i][e.knopf - 1], 'number', `${p.name} row ${e.knopf} has a parameter`);
    }
  }
  // the Divisor (steps 10) is on a button with stufen 10 somewhere
  const tasten = prog.flatMap((p) => p.eintraege.filter((e) => e.regler.startsWith('Btn')));
  assert.ok(tasten.some((e) => e.stufen === 10));
  // each parameter once per program
  for (const b of s.belegungen) { const g = b.filter((x) => x !== null); assert.equal(new Set(g).size, g.length); }
});

test('an automatic panel (a compressor of recorded shape) gets pages too', () => {
  const zeilen = zeilenAus(fixture('lsp-compressor-stereo.json'));
  const { panel } = pluginPanel(zeilen, { format: 'lv2', pfad: 'http://lsp-plug.in/plugins/lv2/compressor_stereo' }, 'Compressor');
  const s = pluginSeiten(panel, 'plugin:lv2:x', 'Compressor');
  assert.ok(s && s.preset.programme.length >= 1);
  assert.ok(boxenVon(panel).length >= 1);
  for (const b of s.belegungen) for (const x of b) assert.ok(x === null || Number.isInteger(x));
});

test('a panel without a control gives no pages', () => {
  assert.equal(pluginSeiten({ sections: [] }, 'plugin:x', 'X'), null);
});

test('the Launchkey borrows the programs of the Launch Control 3: Knob n is Enc n, no buttons; any other model gets nothing', () => {
  const zeilen = zeilenAus(fixture('ace-delay.json'));
  const { panel } = pluginPanel(zeilen, ACE, 'ACE Delay');
  const sp = new PluginSeitenSpeicher();
  sp.setze('k', pluginSeiten(panel, 'k', 'ACE Delay'));
  const lc3 = sp.preset('lc3', 'k'), lk = sp.preset('launchkey-mini-mk4', 'k');
  assert.equal(lc3.modell, 'lc3');
  assert.equal(lk.modell, 'launchkey-mini-mk4');
  assert.ok(lk.programme[0].eintraege.length >= 1 && lk.programme[0].eintraege.every((e) => /^Knob [1-8]$/.test(e.regler)));
  assert.equal(sp.preset('lpd8', 'k'), null);
  assert.equal(fuerModell(lc3, 'apc20'), null);
  assert.equal(sp.belegung('k', 0)?.length > 0, true);
});
