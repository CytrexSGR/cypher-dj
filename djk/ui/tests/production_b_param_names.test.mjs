// PRODUCTION parameters as master knobs (wave B): real knob names instead of "K1" / "Knob n", the MIDI strip as labelled groups, the plugin list in pages.
// Run against the DOM stand-in (the knob itself is covered in a real Chrome by bedien_button_field.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, El } from './helpers/pages_mock.mjs';

installiere();
const { merkeGraphKnoepfe, bkKnopfName, gliedParameter, gliedZiele } = await import('../public/production/inserts.js');
const { zielLabel, freieZiele } = await import('../public/production/lanes.js');
const { baueParameterListe, SEITE } = await import('../public/production/plugin_parameter.js');
const { bindeMidiStufe } = await import('../public/production/midi_stufe_operation.js');

const bkSpur = (graph) => ({ id: 's1', art: 'instrument', geraet: { art: 'intern', name: 'bk', graph } });

test('lane targets of a Baukasten track carry the knob names of its graph, else "Knob n"', () => {
  assert.equal(zielLabel('geraet.k2', bkSpur('wobble')), 'Knob 2', 'the graph is not known yet');
  merkeGraphKnoepfe('wobble', { 1: 'Cutoff', 2: ' Drive ', 4: '' });
  assert.equal(zielLabel('geraet.k1', bkSpur('wobble')), 'Cutoff');
  assert.equal(zielLabel('geraet.k2', bkSpur('wobble')), 'Drive', 'trimmed');
  assert.equal(zielLabel('geraet.k4', bkSpur('wobble')), 'Knob 4', 'an empty name falls back');
  assert.equal(zielLabel('geraet.k1', bkSpur('other')), 'Knob 1', 'another graph, its own names');
  assert.equal(zielLabel('geraet.k1'), 'Knob 1', 'without a track the table label stays');
  assert.equal(zielLabel('geraet.cutoff', bkSpur('wobble')), 'Cutoff', 'a non-knob device target keeps its label');
  assert.equal(zielLabel('pan', bkSpur('wobble')), 'Pan');
  // the menu of the track offers the 64 knobs; their labels come from zielLabel with the track
  const k = freieZiele(bkSpur('wobble')).filter((z) => /^geraet\.k\d+$/.test(z));
  assert.equal(k.length, 64);
  assert.deepEqual(k.slice(0, 2).map((z) => zielLabel(z, bkSpur('wobble'))), ['Cutoff', 'Drive']);
});

test('rack member knobs of a Baukasten member carry the graph names', () => {
  merkeGraphKnoepfe('rack-graph', { 3: 'Mix' });
  const g = { art: 'intern', name: 'bk', graph: 'rack-graph' };
  const p = gliedParameter(g);
  assert.deepEqual(p[2], ['k3', 'Mix']);
  assert.deepEqual(p[0], ['k1', 'Knob 1']);
  assert.deepEqual(p.at(-1), ['gain_db', 'Gain']);
  const ziele = gliedZiele({ geraet: { art: 'rack', glieder: [{ id: 'm1', geraet: g }] } });
  assert.ok(ziele.some((z) => z.param === 'k3' && z.text.endsWith('· Mix')));
  assert.equal(bkKnopfName('nirgends', 7), 'Knob 7');
});

test('MIDI strip: labelled groups, every knob with its own full name (the two Humanise knobs stay apart)', () => {
  const spur = { id: 's1', name: 's1', art: 'instrument' };
  const ctx = { st: { projekt: { spuren: [spur] } }, aendere: () => Promise.resolve(true) };
  const wurzel = new El('div');
  bindeMidiStufe(ctx, wurzel).zeige(spur);
  const gruppen = wurzel.querySelectorAll('.p-ms-gruppe');
  assert.deepEqual(gruppen.map((g) => g.dataset.gruppe), ['Arp', 'Chord', 'Scale', 'Velocity', 'Chance', 'Groove', 'Seed']);
  const titel = (m) => wurzel.querySelector(`[data-m="${m}"]`).title;
  assert.equal(titel('humanise'), 'Humanise (timing)');
  assert.equal(titel('humanise_vel'), 'Humanise (velocity)');
  assert.notEqual(titel('humanise'), titel('humanise_vel'));
  for (const m of ['gate', 'kurve', 'zufall', 'chance', 'swing']) assert.ok(wurzel.querySelector(`[data-m="${m}"]`).title, `${m} has a name`);
  assert.ok(wurzel.querySelector('.p-ms-gruppe[data-gruppe="Groove"] [data-m="groove_an"]'), 'the Groove switch sits in the Groove group');
});

test('plugin list: a page of knobs, the filter narrows the whole list, the rest follows the scroll', async () => {
  const liste = Array.from({ length: SEITE * 2 + 30 }, (_, i) => ({ index: i, name: `Param ${i}`, wert: 0.5 }));
  const el = new El('div');
  baueParameterListe(el, { holeListe: async () => ({ status: 200, j: liste }), sende: async () => ({ status: 200, j: { werte: {} } }) });
  await Promise.resolve(); await Promise.resolve();
  const l = el.querySelector('.p-hp-liste');
  assert.equal(l.querySelectorAll('.p-hp-zeile').length, SEITE, 'one page at first');
  assert.equal(el.querySelector('.p-hp-zahl').textContent, `${liste.length} parameters`, 'the count is the whole list');
  const feld = el.querySelector('.p-hp-filter'); feld.value = 'Param 25';
  for (const f of feld.listeners.input ?? []) f({ target: feld });
  assert.ok(l.querySelectorAll('.p-hp-zeile').length >= 1, 'the filter searches every parameter, not only the page shown');
  assert.match(el.querySelector('.p-hp-zahl').textContent, /^\d+ of \d+$/);
});
