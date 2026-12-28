// The start velocity on the machine page: a track placed there by hand starts with its graph's `anfang` map (+ TRACK, a swapped instrument). A factory
// box and a starting set keep the knob off: their levels were set without it. What is only brought back keeps its values.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { liveAufbau } from './support/live_module.mjs';
import { maschinenBereich } from '../areas/live/machine.ts';
import { spurRoute, satzRoute, werkboxModul, werkboxenLesen } from '../areas/live/machine_box_route.ts';

const DEMOS = new URL('../../instruments/modular_dsp/demos/', import.meta.url).pathname;

async function aufbau(t) {
  const z = await liveAufbau(t);
  const bk = path.join(z.tmp, 'baukasten');
  fs.mkdirSync(bk);
  for (const d of [DEMOS, DEMOS + 'recipes/']) for (const f of fs.readdirSync(d)) if (f.endsWith('.json') && f !== 'MANIFEST.json') fs.copyFileSync(d + f, path.join(bk, f));
  process.env.CYPHERDJ_BK_ORDNER = bk;
  const knob = (graph) => {
    const j = JSON.parse(fs.readFileSync(path.join(bk, `${graph}.json`)));
    return j.anfang?.Velocity === undefined ? null : `k${Object.entries(j.regler_namen).find(([, v]) => v === 'Velocity')[0]}`;
  };
  /** [graph, value of its Velocity knob] of every track of `projekt` whose graph has the knob */
  const velocity = (projekt) => projekt.spuren.flatMap((s) => (s.geraet?.name === 'bk' && knob(s.geraet.graph) ? [[s.geraet.graph, s.geraet.parameter?.[knob(s.geraet.graph)]]] : []));
  let id = 1000;
  const ctx = { ...z.ctx, sende: () => ++id, warteQuittung: async () => ({ status: 1, grund: '' }), kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const b = maschinenBereich(ctx, z.zugang, { jetzt: () => 5000, deckLaeuft: () => false, kanalOffen: () => false });
  return { z, b, velocity, knobOf: knob };
}
const ok = (a) => { assert.equal(a.code, 200, JSON.stringify(a.j)); return a.j; };

test('machine page: an added and a swapped track start with the knob on, a track brought back keeps its value', async (t) => {
  const { z, b, velocity } = await aufbau(t);
  ok(await b.neu({ platz: 2, typ: 'frei' }, 'andreas'));
  ok(await spurRoute({ platz: 2, aktion: 'neu', geraet: 'bk:drums-kick' }, b.boxHost(), 'andreas'));
  assert.deepEqual(velocity(z.projekt()), [['drums-kick', 1]]);
  ok(await spurRoute({ platz: 2, aktion: 'tauschen', spur: 1, geraet: 'bk:drums-snare' }, b.boxHost(), 'andreas'));
  assert.deepEqual(velocity(z.projekt()), [['drums-snare', 1]]);
  // turned off by hand, removed and brought back: it stays off
  const s = z.projekt().spuren.find((x) => x.geraet?.name === 'bk');
  const off = Object.fromEntries(Object.keys(s.geraet.parameter).map((k) => [k, s.geraet.parameter[k] === 1 ? 0 : s.geraet.parameter[k]]));
  ok(await z.zugang.aendern({ rev: z.projekt().rev, label: 'off', befehle: [{ befehl: 'spur_aendern', spur_id: s.id, geraet: { ...s.geraet, parameter: off } }] }, 'andreas'));
  const gone = ok(await spurRoute({ platz: 2, aktion: 'weg', spur: 1 }, b.boxHost(), 'andreas'));
  ok(await spurRoute({ platz: 2, aktion: 'zurueck', rev: gone.rev }, b.boxHost(), 'andreas'));
  assert.deepEqual(velocity(z.projekt()), [['drums-snare', 0]]);
});

test('factory boxes: the knob stays off on every track whose graph has it', async (t) => {
  const { b, velocity } = await aufbau(t);
  const all = [];
  for (const { id } of werkboxenLesen(b.boxHost()).j.boxes) all.push(...velocity((await werkboxModul(id, b.boxHost())).projekt));
  assert.ok(all.length >= 20, `only ${all.length} tracks have the knob`);
  assert.deepEqual(all.filter(([, w]) => w), []);
});

test('a factory box put on a place keeps the knob off there', async (t) => {
  const { z, b, velocity } = await aufbau(t);
  let id = null;
  for (const box of werkboxenLesen(b.boxHost()).j.boxes) if (velocity((await werkboxModul(box.id, b.boxHost())).projekt).length > 0) { id = box.id; break; }
  ok(await b.modul({ werk: id, platz: 2 }, 'andreas'));
  const there = velocity(z.projekt());
  assert.ok(there.length > 0);
  assert.deepEqual(there.filter(([, w]) => w), []);
});

test('starting set: its tracks start with the knob off, unless the set names it', async (t) => {
  const { z, b, velocity, knobOf } = await aufbau(t);
  // no shipped starting set names an instrument with the knob today: one of its own
  const folder = path.join(z.tmp, 'boxes');
  fs.mkdirSync(path.join(folder, 'sets'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'sets', 'one.json'), JSON.stringify({ id: 'one', name: 'One', tracks: [{ nr: 1, device: 'bk:drums-kick' }, { nr: 2, device: 'bk:drums-snare', knobs: { [knobOf('drums-snare')]: 0.5 } }], patterns: [] }));
  ok(await b.neu({ platz: 2, typ: 'frei' }, 'andreas'));
  ok(await satzRoute({ platz: 2, satz: 'one' }, { ...b.boxHost(), boxFolder: folder }, 'andreas'));
  assert.deepEqual(velocity(z.projekt()).map(([g, w]) => [g, w || 0]), [['drums-kick', 0], ['drums-snare', 0.5]]);
});
