// The two knobs of the swarm on a controller: `modul/schwarm/menge` and `modul/schwarm/weite` are learnable knobs that the page server runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../server.ts';   // the modules of the page server are loaded from here (the swarm modules import each other through it)
import { LernzielWeiterleitung } from '../areas/lernziele/weiterleitung.ts';
import { zielArt, SWARM_KNOB_PATHS, swarmKnobName } from '../areas/learn/targets.ts';
import { schwarmKnopfGreife } from '../areas/live/schwarm_button.ts';

const ziel = (z, wert) => ['/e/seitenziel', { ziel: z, wert, quelle: 1, sample: 0, beat: 0 }];

test('both are knobs with a name, and nothing else under that prefix is one', () => {
  assert.deepEqual(SWARM_KNOB_PATHS, ['modul/schwarm/menge', 'modul/schwarm/weite']);
  for (const p of SWARM_KNOB_PATHS) assert.equal(zielArt(p), 'regler', p);
  assert.deepEqual(SWARM_KNOB_PATHS.map(swarmKnobName), ['Swarm: MENGE (amount)', 'Swarm: WEITE (width)']);
  assert.equal(zielArt('modul/schwarm/other'), null);
});

test('a knob value reaches the swarm, not the blend, and counts once a gesture', () => {
  const griffe = [], blend = [];
  const w = new LernzielWeiterleitung({ deck: () => undefined, log: () => {},
    blend: () => ({ greife: (...a) => { blend.push(a); return true; } }), schwarm: () => ({ greife: (z, v) => { griffe.push([z, v]); return true; } }) });
  w.ereignis(...ziel('modul/schwarm/menge', 64));
  w.ereignis(...ziel('modul/schwarm/menge', 70));
  w.ereignis(...ziel('modul/schwarm/weite', 0));
  assert.deepEqual(griffe, [['modul/schwarm/menge', 64], ['modul/schwarm/menge', 70], ['modul/schwarm/weite', 0]]);
  assert.deepEqual(blend, []);
  assert.equal(w.zaehler().ausgefuehrt, 2);
});

test('CC values become 0..1 and a flicker of one step is ignored', () => {
  const gedreht = [];
  const o = { qs: { run: (_q, f) => f() }, opt: {}, schwarmKnopf: async (d, von) => { gedreht.push([d, von]); } };
  const greife = (z, w) => schwarmKnopfGreife.call(o, z, w);
  for (const w of [64, 65, 63, 66, 127, 126, 0]) greife('modul/schwarm/menge', w);
  greife('modul/schwarm/weite', 127);
  assert.deepEqual(gedreht.map(([d]) => d), [{ menge: 64 / 127 }, { menge: 66 / 127 }, { menge: 1 }, { menge: 0 }, { weite: 1 }]);
  assert.ok(gedreht.every(([, von]) => von === 'andreas'));
  assert.equal(greife('modul/schwarm/other', 1), false);
});
