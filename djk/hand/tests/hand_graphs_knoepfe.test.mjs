// graphen {name}: the one-graph answer carries `knoepfe`, one row per knob with its index k<n>, name, range, default and unit.
// The rows come from GET /geraete/panel (the server's parameter table of the graph, ranges from the graph file) and the display maths of
// ui/devices_parameter.ts anzeigeWert; the hand adds nothing it cannot read there. Other graphen calls keep their answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { knoepfeForm } from '../hand_graphs_knoepfe.ts';
import { anzeigeWert } from '../../ui/devices_parameter.ts';
import { voll } from './support/proj_change_full.mjs';

const r6 = (x) => Number(x.toPrecision(6));   // the hand rounds display values to six significant digits
const HAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'hand.ts');

// the shape the server answers for bass-sub (copied from GET /geraete/panel?art=bk&graph=bass-sub, panel shortened)
const PANEL = {
  geraet: { art: 'bk', graph: 'bass-sub' },
  parameter: [
    { name: 'k1', label: 'Tone', min: 1.517241, max: 3.19, log: true, vorgabe: 0.5 },
    { name: 'k2', label: 'Upper octave', min: 0, max: 0.7, log: false, vorgabe: 0.5 },
    { name: 'k3', label: 'Drive', min: -6, max: 6, log: false, vorgabe: 0.5 },
    { name: 'k4', label: 'Decay', min: 0.2, max: 1.25, log: true, vorgabe: 0.5 },
    { name: 'k5', label: 'Release', min: 0.032, max: 0.2, log: true, vorgabe: 0.25, mitte: undefined },
  ],
  panel: { sections: [
    { id: 'tone', controls: [
      { id: 'tone', type: 'knob', label: 'Tone', bind: { param: 'k1' }, format: 'raw', unit: 'x', default: 0.5 },
      { id: 'upper', type: 'knob', label: 'Upper octave', bind: { param: 'k2' }, format: 'percent', default: 0.5 },
      { id: 'drive', type: 'knob', label: 'Drive', bind: { param: 'k3' }, format: 'db', default: 0.5 },
      { id: 'tnote', type: 'label', text: 'Sine plus a quiet triangle one octave up' }] },
    { id: 'amp', controls: [
      { id: 'ahue', type: 'huelle', of: { a: 0.001, d: 'decay', s: 0.85, r: 'release' } },
      { id: 'decay', type: 'knob', label: 'Decay', bind: { param: 'k4' }, format: 'raw', unit: 's', default: 0.5 },
      { id: 'release', type: 'knob', label: 'Release', bind: { param: 'k5' }, format: 'ms', default: 0.5 }] }] },
  quelle: 'datei', fehler: [],
};
const GRAPHEN = { graphen: [{ name: 'bass-sub', art: 'instrument', regler_namen: { 1: 'Tone', 2: 'Upper octave', 3: 'Drive', 4: 'Decay', 5: 'Release', 6: 'Unused name' }, latenz: 0, kategorie: 'bass' },
  { name: 'andere', art: 'effekt', regler_namen: { 1: 'X' }, latenz: 0 }], geladen: {}, uebersprungen: [] };
const eintrag = (j) => ({ code: 200, j: { ...j, graphen: [j.graphen[0]] } });

test('rows: index, name, range in display units, default in both units, unit and format from the panel', () => {
  const r = knoepfeForm(eintrag(GRAPHEN), { code: 200, j: PANEL });
  assert.equal(r.code, 200);
  const k = r.j.graphen[0].knoepfe;
  assert.deepEqual(k.map((x) => x.k), ['k1', 'k2', 'k3', 'k4', 'k5', 'k6']);
  assert.deepEqual(k.map((x) => x.nr), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(k[0], { k: 'k1', nr: 1, name: 'Tone', min: 1.517241, max: 3.19, log: true, vorgabe_norm: 0.5, vorgabe: r6(anzeigeWert(PANEL.parameter[0], 0.5)), einheit: 'x', format: 'raw' });
  assert.ok(Math.abs(k[0].vorgabe - 2.2) < 0.01, `log default ${k[0].vorgabe}`);
  assert.deepEqual(k[1], { k: 'k2', nr: 2, name: 'Upper octave', min: 0, max: 0.7, log: false, vorgabe_norm: 0.5, vorgabe: 0.35, format: 'percent' });
  assert.equal(k[2].vorgabe, 0); assert.equal(k[2].format, 'db'); assert.equal(k[2].einheit, undefined);
  assert.equal(k[4].vorgabe_norm, 0.25); assert.equal(k[4].format, 'ms');
  // a knob the graph names but has no regler node for: name only, no range
  assert.deepEqual(k[5], { k: 'k6', nr: 6, name: 'Unused name', min: null, max: null });
  // the rest of the answer is the old one-graph answer
  assert.equal(r.j.graphen[0].name, 'bass-sub'); assert.deepEqual(r.j.graphen[0].regler_namen, GRAPHEN.graphen[0].regler_namen);
  assert.deepEqual(r.j.geladen, {});
});

test('where the panel starts a knob elsewhere than the graph, the row says the panel value; a knob with steps names its choices', () => {
  const panel = { code: 200, j: {
    parameter: [{ name: 'k1', label: 'Bars', min: 0, max: 5, log: false, vorgabe: 0.5, start: 0.4 }, { name: 'k2', label: 'Size', min: 0, max: 1, log: false, vorgabe: 0.5 },
      { name: 'k3', label: 'Hold', min: 0, max: 1, log: false, vorgabe: 0.5, start: 0 }, { name: 'k4', label: 'Filter', min: 0, max: 1, log: false, vorgabe: 0.5 }],
    panel: { sections: [{ controls: [{ type: 'selector', bind: { param: 'k1' }, options: ['1', '2', '4', '8', '16', '32'] }, { type: 'knob', bind: { param: 'k2' }, steps: 2, scale: { labels: ['1/8', '1/4'] } },
      { type: 'switch', bind: { param: 'k3' } }, { type: 'knob', bind: { param: 'k4' }, scale: { labels: ['LP', 'off', 'HP'] } }] }] } } };
  const k = knoepfeForm(eintrag({ graphen: [{ name: 'g', regler_namen: {} }] }), panel).j.graphen[0].knoepfe;
  assert.deepEqual([k[0].vorgabe_norm, k[0].vorgabe, k[0].choices], [0.4, 2, ['1', '2', '4', '8', '16', '32']]);
  assert.deepEqual([k[1].vorgabe_norm, k[1].choices], [0.5, ['1/8', '1/4']]);
  assert.deepEqual([k[2].vorgabe_norm, k[2].vorgabe, 'choices' in k[2]], [0, 0, false]);
  // the words around a knob without steps are marks of its scale, never positions of a switch
  assert.deepEqual([k[3].marks, 'choices' in k[3], 'marks' in k[1]], [['LP', 'off', 'HP'], false, false]);
});

test('a centre value (mitte) goes through the same display maths as the page', () => {
  const p = { ...PANEL, parameter: [{ name: 'k1', label: 'Pitch', min: -12, max: 12, log: false, vorgabe: 0.5, mitte: 0 }], panel: { sections: [] } };
  const r = knoepfeForm(eintrag({ graphen: [{ name: 'g', regler_namen: { 1: 'Pitch' } }] }), { code: 200, j: p });
  const k = r.j.graphen[0].knoepfe[0];
  assert.equal(k.mitte, 0); assert.equal(k.vorgabe, r6(anzeigeWert(p.parameter[0], 0.5)));
});

test('no panel answer: the graph answer stays, knoepfe is null with the reason; an other call is not touched', () => {
  const alt = eintrag(GRAPHEN);
  const r = knoepfeForm(alt, { code: 404, j: { fehler: 'unbekannt' } });
  assert.equal(r.code, 200); assert.equal(r.j.graphen[0].knoepfe, null); assert.deepEqual(r.j.graphen[0].knoepfe_fehler, { code: 404, fehler: 'unbekannt' });
  const liste = { code: 200, j: { graphen: GRAPHEN.graphen.map((g) => ({ name: g.name })), zahl: 2, gesamt: 2 } };
  assert.equal(knoepfeForm(liste, undefined), liste, 'no name asked: same object');
  const nicht = { code: 404, j: { fehler: 'graph_unbekannt' } };
  assert.equal(knoepfeForm(nicht, undefined), nicht);
});

test('hand: graphen with name asks the panel route, without name it does not', async (t) => {
  const gesehen = [];
  const s = http.createServer((q, a) => {
    q.resume(); gesehen.push(q.url);
    a.writeHead(200, { 'content-type': 'application/json' });
    a.end(JSON.stringify(q.url.startsWith('/geraete/panel') ? PANEL : GRAPHEN));
  });
  await new Promise((fertig) => s.listen(0, '127.0.0.1', fertig));
  const c = new Client({ name: 'test', version: '0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [HAND, '--seite', `http://127.0.0.1:${s.address().port}`] }));
  t.after(async () => { await c.close(); s.close(); });
  const ruf = async (args) => JSON.parse((await c.callTool({ name: 'graphen', arguments: args })).content[0].text);
  const ohne = await ruf({});
  assert.equal(ohne.graphen[0].knoepfe, undefined); assert.deepEqual(gesehen, ['/graphen']);
  gesehen.length = 0;
  const mit = await ruf({ name: 'bass-sub' });
  assert.equal(mit.graphen[0].knoepfe.length, 6); assert.equal(mit.graphen[0].knoepfe[0].k, 'k1');
  assert.deepEqual(gesehen, ['/graphen', '/geraete/panel?art=bk&graph=bass-sub']);
  gesehen.length = 0;
  const unbekannt = await c.callTool({ name: 'graphen', arguments: { name: 'gibt-es-nicht' } });
  assert.equal(JSON.parse(unbekannt.content[0].text).fehler, 'graph_unbekannt');
  assert.deepEqual(gesehen, ['/graphen'], 'an unknown graph does not ask for a panel');
});

test('table: the graphen entry (hand_live.ts) tells the agent about knoepfe', async () => {
  const { WERKZEUGE_LIVE } = await import('../hand_live.ts');
  const g = WERKZEUGE_LIVE.find((w) => w.name === 'graphen');
  assert.match(voll(g), /knoepfe/); assert.match(g.inputSchema.properties.name.description, /knoepfe/);
  assert.match(voll(g), /eingebaut/); assert.match(voll(g), /tempo_gebunden/); assert.match(voll(g), /set its mix knob to 0 \(regler <channel>\/bk\/<nr> 0\)/); assert.match(voll(g), /art lfo, sh or chaos/); assert.match(voll(g), /tempo \/ 60 times n/); assert.match(voll(g), /tonhoehe \{folgt_noten: false/); assert.match(voll(g), /tief_regler \[\{nr, name, wert\}\]/); assert.match(voll(g), /regler erz\/<n>\/bk\/<nr> 0/);
  assert.equal(g.aktion, undefined);
});

test('eingebaut and leise_vorgaben of the panel answer land in the graph entry; without them the entry has neither key', () => {
  const eingebaut = [{ art: 'delay', baustein: 'delay', block: 'echo', tempo_gebunden: false, zeit_s: 0.33, mix_knopf: { nr: 5, name: 'Echo', vorgabe: 0.25 } }];
  const leise = [{ was: 'attack', attack_s: 0.6, kurze_note_s: 0.125, spitze_db: -13.6, text: 'slow' }];
  const r = knoepfeForm(eintrag(GRAPHEN), { code: 200, j: { ...PANEL, eingebaut, leise_vorgaben: leise } });
  assert.deepEqual(r.j.graphen[0].eingebaut, eingebaut); assert.deepEqual(r.j.graphen[0].leise_vorgaben, leise);
  assert.equal(r.j.graphen[0].knoepfe.length, 6);
  const nur = knoepfeForm(eintrag(GRAPHEN), { code: 200, j: { ...PANEL, eingebaut } });
  assert.equal('leise_vorgaben' in nur.j.graphen[0], false);
  const leer = knoepfeForm(eintrag(GRAPHEN), { code: 200, j: PANEL });
  assert.equal('eingebaut' in leer.j.graphen[0], false); assert.equal('leise_vorgaben' in leer.j.graphen[0], false);
  const tonhoehe = { folgt_noten: false, knopf: { nr: 5, name: 'Key follow', vorgabe: 0 } };
  assert.deepEqual(knoepfeForm(eintrag(GRAPHEN), { code: 200, j: { ...PANEL, tonhoehe } }).j.graphen[0].tonhoehe, tonhoehe);
  assert.equal('tonhoehe' in leer.j.graphen[0], false);
  const tief = [{ nr: 7, name: 'Sub', wert: 0.25 }];   // wave 31 G5
  assert.deepEqual(knoepfeForm(eintrag(GRAPHEN), { code: 200, j: { ...PANEL, tief_regler: tief } }).j.graphen[0].tief_regler, tief);
  assert.equal('tief_regler' in leer.j.graphen[0], false);
});

test('hinweis: the musical note of the panel control (ADR 047) rides on the row of its knob, a control without a note gets none', () => {
  const panel = { ...PANEL, panel: { sections: [{ id: 'tone', controls: [
    { id: 'tone', type: 'knob', label: 'Tone', bind: { param: 'k1' }, format: 'raw', unit: 'x', default: 0.5, note: 'Brightness of the oscillator; raise before the filter' },
    { id: 'upper', type: 'knob', label: 'Upper octave', bind: { param: 'k2' }, format: 'percent', default: 0.5 }] }] } };
  const k = knoepfeForm(eintrag(GRAPHEN), { code: 200, j: panel }).j.graphen[0].knoepfe;
  assert.equal(k[0].hinweis, 'Brightness of the oscillator; raise before the filter');
  assert.equal('hinweis' in k[1], false);
});
