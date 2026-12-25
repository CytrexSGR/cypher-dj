// Device cards (djk/instruments/modular_dsp/device_cards): every device has one card, and everything a card names exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deviceCards, CARD_FOLDER, withCardLines } from '../device_cards.ts';
import { graphWahlOptionen, graphWahlHtml, instrumentWahlHtml, htmlText, GRAPH_KANAL_ART } from '../public/effects.js';
import { effectSources } from '../public/live_dock/chain_model.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DSP = path.join(HERE, '..', '..', 'instruments', 'modular_dsp');
const FACTORY = path.join(HERE, '..', 'presets', 'factory');
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const devices = read(path.join(DSP, 'geraete.json'));
const raw = fs.readdirSync(CARD_FOLDER).filter((f) => f.endsWith('.json')).flatMap((f) => read(path.join(CARD_FOLDER, f)));
const graphOf = (name) => { const p = path.join(DSP, 'demos', `${name}.json`); return fs.existsSync(p) ? read(p) : null; };
const PRESET = /^werk:(baukasten|rb338)\/([a-z0-9-]+)$/;
const presetOf = (ref) => {
  const m = PRESET.exec(ref);
  const p = m && path.join(FACTORY, m[1] === 'baukasten' ? 'modular' : 'rb338', `${m[2]}.preset.json`);
  return p && fs.existsSync(p) ? read(p) : null;
};
const position = (v) => typeof v === 'number' && v >= 0 && v <= 1;
const sentence = (s) => typeof s === 'string' && s.trim().length > 0;

test('every device in geraete.json has exactly one card, and no card is without a device', () => {
  const names = raw.map((c) => c.graph);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], 'two cards for one device');
  assert.deepEqual(devices.map((d) => d.name).filter((n) => !deviceCards().has(n)), [], 'devices without a card: write one into device_cards/<family>.json');
  assert.deepEqual(names.filter((n) => !devices.some((d) => d.name === n)), [], 'cards without a device');
});

test('each card has the fields of the format, and no two cards share a line', () => {
  const families = Object.fromEntries(devices.map((d) => [d.name, d.familie]));
  const lines = new Set();
  for (const c of raw) {
    const at = c.graph;
    assert.ok(sentence(c.line) && c.line.length <= 140, `${at}: line of 1..140 characters`);
    assert.ok(!lines.has(c.line.toLowerCase()), `${at}: the line of another card`); lines.add(c.line.toLowerCase());
    for (const k of ['roles', 'genres']) assert.ok(Array.isArray(c[k]) && c[k].length && c[k].every((x) => /^[a-z]+( [a-z]+)?$/.test(x)), `${at}: ${k}`);
    for (const k of ['with', 'avoid']) assert.ok(sentence(c[k]), `${at}: ${k}`);
    assert.ok(['light', 'medium', 'heavy'].includes(c.cost), `${at}: cost`);
    assert.ok(c.ride.length >= 2 && c.ride.length <= 4, `${at}: two to four knobs to ride`);
    assert.ok(c.settings.length >= 3 && c.settings.length <= 5, `${at}: three to five settings`);
    for (const r of c.ride) assert.ok(position(r.from) && position(r.to) && sentence(r.why) && sentence(r.name), `${at}: ride ${r.knob}`);
    for (const s of c.settings) {
      assert.ok(sentence(s.name) && sentence(s.for) && Object.values(s.knobs).every(position), `${at}: setting ${s.name}`);
      assert.ok(s.preset !== null || Object.keys(s.knobs).length, `${at}: setting ${s.name} changes nothing`);
    }
    if (families[at] === 'fx') assert.ok(c.range === undefined && c.notes === undefined && c.pattern === null, `${at}: an effect has no range, notes or pattern`);
    else if (c.pattern !== null) assert.ok(sentence(c.pattern.text) && c.pattern.bpm >= 60 && c.pattern.bpm <= 200, `${at}: pattern`);
  }
});

test('every knob and preset a card names exists, and a knob carries the name of the graph', () => {
  for (const c of raw) {
    const graph = graphOf(c.graph);
    const names = graph?.regler_namen ?? {};
    const knobs = graph ? new Set([...Object.keys(names), ...graph.knoten.filter((n) => n.art === 'regler').map((n) => String(n.nr))].map((n) => `k${n}`)) : null;
    for (const r of c.ride) {
      if (!knobs) continue;                                   // rb338 and surge are not graphs: their knobs carry parameter names
      assert.ok(knobs.has(r.knob), `${c.graph}: no knob ${r.knob}`);
      const name = names[r.knob.slice(1)];
      if (name) assert.equal(r.name, name, `${c.graph}: name of ${r.knob}`);
    }
    for (const s of c.settings) {
      if (knobs) for (const k of Object.keys(s.knobs)) assert.ok(knobs.has(k), `${c.graph}: setting ${s.name} has no knob ${k}`);
      if (s.preset === null) continue;
      const preset = presetOf(s.preset);
      assert.ok(preset, `${c.graph}: preset ${s.preset} does not exist`);
      if (preset.graph !== undefined) assert.equal(preset.graph, c.graph, `${c.graph}: preset ${s.preset} belongs to another graph`);
    }
  }
});

test('cards carry no dash characters', () => {
  for (const c of raw) assert.doesNotMatch(JSON.stringify(c), /[\u2013\u2014]/, c.graph);
});

test('the pickers carry the line of the card', () => {
  const graphen = withCardLines({ graphen: [{ name: 'juno-pad', art: 'instrument', text: 'old words' },
    { name: 'fx-filterbox', art: 'effekt' }, { name: 'own-thing', art: 'instrument', text: 'my words' }] }).graphen;
  const line = (name) => deviceCards().get(name).line;
  assert.deepEqual(graphen.map((g) => g.card_line), [line('juno-pad'), line('fx-filterbox'), undefined]);
  const kanal = Object.keys(GRAPH_KANAL_ART).find((k) => GRAPH_KANAL_ART[k] === 'instrument');
  assert.equal(graphWahlOptionen(kanal, graphen, '').find((o) => o.wert === 'juno-pad').card_line, line('juno-pad'));
  assert.ok(instrumentWahlHtml(kanal, graphen, 'juno-pad').includes(htmlText(line('juno-pad'))));
  assert.ok(instrumentWahlHtml(kanal, graphen, 'own-thing').includes('my words'), 'a graph without card keeps its own text');
  assert.ok(graphWahlHtml('deck/1', graphen, '').includes(htmlText(line('fx-filterbox'))), 'the option of an effect has it as tooltip');
  const effects = effectSources({ graphen, geladen: {}, latenzMax: {} }, 'deck/1', []).zusatz.find((s) => s.id === 'effects');
  assert.equal(effects.eintraege[0].card_line, line('fx-filterbox'));
});
