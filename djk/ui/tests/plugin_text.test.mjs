// ADR 049: the printed value of a plugin knob row in GET /lernen (`text`): the position of the page's knob read through the plugin's own description
// (stage name, integer, switch, log curve with its unit). Pure functions plus the path through the page generator and zuordnungsText.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pluginText, setzePluginStellen, pluginStelle } from '../areas/learn/plugin_stellen.ts';
import { zuordnungsText } from '../areas/learn/value_text.ts';
import { pluginSeiten } from '../areas/controller/plugin_pages.ts';
import { pluginPanel } from '../plugins/plugin_panel_build.ts';
import { zeilenAus } from './helpers/plugin_fixture_lines.mjs';

const ACE = { format: 'lv2', pfad: 'urn:ardour:a-delay', uid: 'urn:ardour:a-delay', name: 'ACE Delay' };
const zeilen = zeilenAus(JSON.parse(fs.readFileSync(new URL('../../hosts/carla/tests/data/plugins_beschreibung/ace-delay.json', import.meta.url), 'utf8')));
const zeile = (symbol) => zeilen.find((r) => r.symbol === symbol);

test('pluginText reads a position as the described mapping prints it', () => {
  const div = zeile('div'), time = zeile('time'), fb = zeile('feedback'), gain = zeile('gain'), inv = zeile('inv');
  const l = (z) => ({ art: z.art, min: z.min, max: z.max, einheit: z.einheit, kurve: z.kurve, stufen: z.stufen, punkte: z.punkte });
  assert.equal(pluginText(l(div), 0), 'a - Whole note');
  assert.equal(pluginText(l(div), 1), 'j - 32nd note (Triplet)');
  assert.equal(pluginText(l(time), 0), '1.00 ms');
  assert.equal(pluginText(l(time), 0.5), '89.4 ms', 'log curve: 1 * 8000^0.5');
  assert.equal(pluginText(l(fb), 0.5), '50.0 %');
  assert.equal(pluginText(l(gain), 0.75), '0.00 dB');
  assert.equal(pluginText(l(inv), 0.2), 'Off');
  assert.equal(pluginText(l(inv), 0.8), 'On');
  assert.equal(pluginText({ art: 'stetig', min: NaN, max: NaN, einheit: '' }, 0.25), '25 %', 'no range: the position in percent');
  assert.equal(pluginText({ art: 'ganzzahl', min: 1, max: 8, einheit: '' }, 0.5), '5', 'integer: rounded to a step');
});

test('the generated pages carry the reading of each row; /lernen text follows the page assignment and ends with it', () => {
  const panel = pluginPanel(zeilen, ACE, 'ACE Delay').panel;
  const s = pluginSeiten(panel, 'plugin:lv2:urn:ardour:a-delay', 'ACE Delay', undefined, zeilen);
  assert.ok(s);
  const st = s.stellen[0];
  assert.ok(st.every((x) => x === undefined || x.lesung), 'every assigned row has a reading');
  const ohne = pluginSeiten(panel, 'plugin:lv2:urn:ardour:a-delay', 'ACE Delay');
  assert.ok(ohne.stellen[0].every((x) => x === undefined || x.lesung === undefined), 'without rows no reading, no text');
  setzePluginStellen(1, st);
  const ctx = { baukasten: undefined, projekt: () => null };
  const i = s.belegungen[0].indexOf(zeile('feedback').index);
  assert.ok(i >= 0);
  assert.equal(zuordnungsText(ctx, `plug/1/k${i + 1}`, 0.5), '50.0 %');
  assert.equal(zuordnungsText(ctx, `plug/1/k${i + 1}`, undefined), undefined);
  setzePluginStellen(1, null);
  assert.equal(pluginStelle(`plug/1/k${i + 1}`), undefined);
  assert.equal(zuordnungsText(ctx, `plug/1/k${i + 1}`, 0.5), undefined, 'no assignment: no text');
});
