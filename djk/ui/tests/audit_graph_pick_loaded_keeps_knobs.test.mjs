// Audit G1: choosing the graph that is already loaded must not send the panel defaults, or every knob of the playing instrument jumps back to them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const panel = { panel: { sections: [{ controls: [{ type: 'knob', bind: { param: 'k1' }, default: 0.2 }] }] }, regler: {} };
installiere({ html: readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'), antworten: { 'GET /graphen/panel': { j: panel },
  'POST /graph': { j: { quittung: { status: 2 } } }, 'POST /regler': { j: { ok: true } } } });
window.djkGesendet = [];
const { waehleGraph, graphenInfo, setzeGraphenGeladen } = await import('../public/graphs_view.js');
graphenInfo.graphen = [{ name: 'synth-x', art: 'instrument', regler_namen: {} }, { name: 'synth-y', art: 'instrument', regler_namen: {} }];
const gesendet = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && (a.url === '/regler' || a.url === '/graph')).map((a) => a.url);

test('choosing the loaded instrument again sends no knob', async () => {
  setzeGraphenGeladen({ 'erz/5': 'synth-x' });
  attrappe.anrufe.length = 0;
  await waehleGraph('erz/5', 'synth-x');
  assert.deepEqual(gesendet(), ['/graph']);
});

test('choosing another instrument still sends its defaults first', async () => {
  setzeGraphenGeladen({ 'erz/5': 'synth-x' });
  attrappe.anrufe.length = 0;
  await waehleGraph('erz/5', 'synth-y');
  assert.deepEqual(gesendet(), ['/regler', '/graph']);
});
