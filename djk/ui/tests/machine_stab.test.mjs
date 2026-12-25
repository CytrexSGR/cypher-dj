// `stab` on a free box: the chord knob is latched in the graph, so a step can set the chord (`werte k1`), and no other sound knob can be locked.
// The graph file is the shipped one (instruments/modular_dsp/demos/stab.json); pure model and text test, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rastendeKnoepfe, reglerBereiche } from '../graphs.ts';
import { seitenAusPanel } from '../public/maschine/bar_model.js';
import { programmeVon } from '../areas/controller/plugin_pages.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';
import { maschinenTextBefehle, schreibeMusterText } from '../project/machine_text.ts';
import { livePlayer } from './support/project.mjs';

const DEMOS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'instruments', 'modular_dsp', 'demos');
const rastend = (name) => rastendeKnoepfe(name, DEMOS);
const lauf = (p, ...b) => fuehreListeAus(p, b, { rastend }).projekt;
const box = () => lauf(livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live'),
  { befehl: 'maschine_neu', platz: 1, typ: 'frei', spuren: ['bk:stab'] });
const spur = (p) => p.spuren.find((s) => s.ausgang?.id === p.plaetze[0].gruppe);
// chord n of the nine is knob position n / 8: minor on step 1, sus4 (3) from step 9
const TEXT = 'muster 1  1bar\nspur 1\nnoten c  48 1/8  x.x. x.x.\nwerte k1  1/8  0 . . . .375 . . .\n';

test('chord, inversion and spread are the latched knobs of the graph', () => {
  assert.deepEqual([...rastend('stab')].sort((a, b) => a - b), [0, 9, 10]);
});

const lies = (...teile) => JSON.parse(fs.readFileSync(path.resolve(DEMOS, '..', ...teile), 'utf8'));

test('chord, inversion, spread and echo time are on the step face of a box, so a hand can set and lock them there', () => {
  const panel = lies('paneele', 'stab.json');
  const seiten = seitenAusPanel(panel, reglerBereiche(lies('demos', 'stab.json')), {});
  const alle = Object.values(seiten).flat();
  const nach = new Map(alle.map((e) => [e.nr, e]));
  for (const [nr, name, rastet] of [[1, 'Chord', true], [10, 'Inversion', true], [11, 'Spread', true], [18, 'Echo time', false]]) {
    assert.deepEqual([nach.get(nr)?.name, nach.get(nr)?.rastet], [name, rastet], `knob ${nr} on the step face`);
  }
});

test('on the controllers the inversion and the spread stay buttons and the first eight encoders stay', () => {
  const [erstes] = programmeVon(lies('paneele', 'stab.json'));
  assert.deepEqual(erstes.dreh.slice(0, 8), ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']);
  assert.deepEqual(erstes.wahl.slice(0, 2), [{ k: 'k10', n: 4 }, { k: 'k11', n: 4 }]);
});

test('a lock lane on the chord knob is written into the cell and reaches the hits', () => {
  const p = box();
  const befehle = maschinenTextBefehle(p, 1, TEXT);
  assert.ok(Array.isArray(befehle), JSON.stringify(befehle));
  const q = lauf(p, ...befehle);
  const zelle = spur(q).mzellen[0];
  assert.deepEqual(zelle.huellkurven.map((h) => h.ziel), ['geraet.k1']);
  assert.deepEqual(zelle.huellkurven[0].punkte.map((x) => x.wert), [0, 0.375]);
  // the writer spells the pattern on its own finest grid (1/16), the chord change stays on the third beat
  assert.match(schreibeMusterText(q, 1, 1), /^werte k1 {2}1\/16 {2}0( \.){7} \.375/m, 'the writer says the lane again');
  const { strom } = rolleZeileAus(q.gruppen.find((g) => g.id === q.plaetze[0].gruppe).maschine, [zelle], { rastend: () => rastend('stab'), arten: ['bk'] });
  assert.match(JSON.stringify(strom[0]), /0\.375/, 'the second half of the bar plays with the other chord');
});

test('a sound knob of the stab cannot be locked per step', () => {
  const p = box();
  const befehle = maschinenTextBefehle(p, 1, 'muster 1  1bar\nspur 1\nnoten c  48 1/8  x.x.\nwerte k2  1/8  .5 . . .\n');
  assert.ok(Array.isArray(befehle), JSON.stringify(befehle));
  assert.throws(() => lauf(p, ...befehle), /not a latched knob/);
});
