// ADR 049: the curated panel of a plugin the schema library knows (ACE Delay), and the automatic panel of one it does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pluginPanel, pluginMaschine } from '../plugins/plugin_panel_build.ts';
import { steuerungen } from '../public/panel.js';
import { pruefePanel } from '../graphs.ts';
import { zeilenAus } from './helpers/plugin_fixture_lines.mjs';

const lade = (n) => JSON.parse(readFileSync(new URL(`../../hosts/carla/tests/data/plugins_beschreibung/${n}`, import.meta.url), 'utf8'));
const ACE = { format: 'lv2', pfad: 'urn:ardour:a-delay', uid: 'urn:ardour:a-delay', name: 'ACE Delay' };

test('the library recognises ACE Delay by format and URI, and nothing else', () => {
  assert.equal(pluginMaschine(ACE), 'plugin-ace-delay');
  assert.equal(pluginMaschine({ format: 'vst3', pfad: 'urn:ardour:a-delay' }), null);
  assert.equal(pluginMaschine({ format: 'lv2', pfad: 'http://x' }), null);
  assert.equal(pluginMaschine(null), null);
});

test('ACE Delay: three boxes of fixed families, controls bound by index, valid, described from the schema', () => {
  const zeilen = zeilenAus(lade('ace-delay.json'));
  const { panel, maschine } = pluginPanel(zeilen, ACE, 'ACE Delay');
  assert.equal(maschine, 'plugin-ace-delay');
  const c = steuerungen(panel);
  assert.deepEqual(pruefePanel(panel, 'x', {}, c.map((x) => x.bind.param)), []);
  assert.deepEqual(panel.sections.map((s) => [s.id, s.schema]), [['time', 'plugin-ace-delay.time'], ['feedback', 'plugin-ace-delay.feedback'], ['out', 'plugin-ace-delay.out']]);
  const nach = Object.fromEntries(c.map((x) => [x.id, x]));
  assert.equal(nach.time.bind.param, '3');          // Divisor
  assert.equal(nach.time.steps, 10);
  assert.equal(nach.time.display, 'select');
  assert.equal(nach.time.role, 'play');
  assert.equal(nach.time.short, 'TIME');
  assert.equal(nach.free.bind.param, '2');          // Time in ms
  assert.equal(nach.sync.steps, 2);
  assert.equal(nach.mix.bind.param, '4');
  assert.equal(nach.mix.prio, 3);
  assert.equal(nach.high_cut.bind.param, '6');
  assert.equal(c.length, 10);                        // the Delaytime output is no control
  assert.deepEqual(panel.sections.find((s) => s.id === 'time').with, ['feedback']);
  assert.ok(c.every((x) => typeof x.note === 'string' && x.note.length > 10));
});

test('an unknown plugin gets the automatic panel; a parameter the mapping does not name follows in its own box', () => {
  const zeilen = zeilenAus(lade('dragonfly-hall.json'));
  const r = pluginPanel(zeilen, { format: 'lv2', pfad: 'http://x' }, 'Hall');
  assert.equal(r.maschine, null);
  const mehr = zeilenAus(lade('ace-delay.json')).concat([{ index: 40, name: 'Extra', symbol: 'extra', typ: 'eingang', wert: 0.1 }]);
  const k = pluginPanel(mehr, ACE, 'ACE Delay');
  const c = steuerungen(k.panel);
  assert.equal(c.length, 11);
  assert.deepEqual(pruefePanel(k.panel, 'x', {}, c.map((x) => x.bind.param)), []);
  assert.equal(k.panel.sections.at(-1).id, 'x1');
});
