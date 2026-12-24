// The riser controls as a box schema (plan task 6, ADR 046 to 048): the base schema `vox_riser` is in the library, the panel describes itself like a voice box,
// and GET /riser/stand carries the panel and what every value means in words.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { liveAufbau } from './support/live_module.mjs';
import { loopdeckBereich } from '../areas/live/loopdeck.ts';
import { riserBereich } from '../areas/riser/area.ts';
import { beschreibePanel, elementTafel } from '../panel_schemata.ts';
import { riserPanel, riserTexte } from '../riser/panel.ts';
import { RISER_VORGABE } from '../riser/model.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const MODULAR = path.join(HIER, '..', '..', 'instruments', 'modular_dsp');
const lies = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));
const steuerung = (panel) => Object.fromEntries(panel.sections[0].controls.map((c) => [c.id, c]));

test('the library knows vox_riser and its generated files are current (schema_library.py --pruefe)', () => {
  const r = spawnSync('python3', [path.join(MODULAR, 'schema_library.py'), '--pruefe'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Object.hasOwn(elementTafel().schemas, 'vox_riser'));
  assert.deepEqual(elementTafel().schemas.vox_riser.map((e) => e.id), ['menge', 'art', 'charakter', 'bewegung', 'raster', 'gefuehl', 'mix']);
  const farbe = lies(MODULAR, 'schemas', 'index.json').families.vox_riser.colour;
  assert.notDeepEqual(farbe, [127, 51, 127], 'that colour is reserved for another behaviour family');
});

test('the described riser panel: steps 2/3/2/6/3 on the stepped controls, the play controls with role and prio, no control without a note', () => {
  const c = steuerung(riserPanel());
  assert.deepEqual(['art', 'charakter', 'bewegung', 'raster', 'gefuehl'].map((k) => c[k].steps), [2, 3, 2, 6, 3]);
  assert.deepEqual(['art', 'charakter', 'raster', 'gefuehl'].map((k) => c[k].display), ['select', 'select', 'select', 'select']);
  assert.deepEqual([c.menge.role, c.menge.prio, c.menge.short], ['play', 1, 'AMOUNT']);
  assert.deepEqual([c.mix.role, c.mix.prio, c.mix.short], ['play', 2, 'MIX']);
  for (const k of ['art', 'charakter', 'bewegung', 'raster', 'gefuehl']) assert.equal(c[k].role, 'setup', k);
  assert.match(c.menge.note, /Pre-Verb: swell length 0\.5 to 5 s; Reverse Echo: 2 to 14 repeats on the grid/);
  for (const [k, x] of Object.entries(c)) assert.ok(typeof x.note === 'string' && x.note.length >= 20, `${k} has a note`);
  assert.equal(riserPanel().sections[0].role, 'play');
  assert.deepEqual(riserPanel(), beschreibePanel(lies(HIER, '..', 'riser', 'panel.json'), 'vox-riser'));
  assert.deepEqual(beschreibePanel(riserPanel(), 'vox-riser'), riserPanel(), 'idempotent');
});

test('the options of the panel are the words of the model, in the order of the stage index', () => {
  const c = steuerung(riserPanel());
  assert.deepEqual(c.art.options, ['Pre-Verb', 'Reverse Echo']);
  assert.deepEqual(c.charakter.options, ['Full', 'Narrow', 'Wide']);
  assert.deepEqual(c.raster.options, ['1/2', '1/4', '1/8', '1/16', '1/32', '1/64']);
  assert.deepEqual(c.gefuehl.options, ['Straight', 'Dotted', 'Triplet']);
});

test('the words of a value: a swell length in seconds for Pre-Verb, repeats on the grid for Reverse Echo, the option labels', () => {
  const verb = riserTexte({ ...RISER_VORGABE, art: 'verb', menge: 0.5 });
  assert.equal(verb.menge, '2.33 s');
  const echo = riserTexte({ ...RISER_VORGABE, art: 'echo', menge: 0.5 });
  assert.equal(echo.menge, '8 × 1/16');
  assert.equal(riserTexte({ ...RISER_VORGABE, art: 'echo', menge: 1, raster: '1/8', gefuehl: 'punktiert' }).menge, '14 × 1/8 dotted');
  assert.equal(riserTexte({ ...RISER_VORGABE, art: 'echo', menge: 0, raster: '1/8', gefuehl: 'triole' }).menge, '2 × 1/8 triplet');
  assert.deepEqual(riserTexte({ ...RISER_VORGABE, art: 'echo', charakter: 'breit', bewegung: true, raster: '1/32', gefuehl: 'triole', mix: 0.7 }),
    { menge: '8 × 1/32 triplet', art: 'Reverse Echo', charakter: 'Wide', bewegung: 'On', raster: '1/32', gefuehl: 'Triplet', mix: '70 %' });
  assert.equal(riserTexte({ ...RISER_VORGABE, art: 'verb', menge: 0 }).menge, '0.50 s');
  assert.equal(riserTexte({ ...RISER_VORGABE, art: 'verb', menge: 1 }).menge, '5.00 s');
});

async function bereichMitDeck(t) {
  const z = await liveAufbau(t);
  const ctx = { ...z.ctx, sende: () => 1, warteQuittung: async () => ({ status: 1, grund: '' }), kiGestoppt: () => false, quelle: () => 'andreas', verteile: () => {} };
  const ld = loopdeckBereich(ctx, z.zugang, { jetzt: () => 5000, frames: () => 48000 });
  return riserBereich(ctx, z.zugang, { loopdeck: ld, ruheMs: 25 });
}

test('GET /riser/stand carries the panel and the words of the current settings, also for a deck without pads', async (t) => {
  const bereich = await bereichMitDeck(t);
  const j = (await bereich.stand({ haelfte: 1 }, 'andreas')).j;
  assert.deepEqual(j.panel, riserPanel());
  assert.deepEqual(j.text, riserTexte(RISER_VORGABE));
  assert.equal(j.text.menge, '2.33 s', 'the default is a Pre-Verb at 0.5');
  assert.deepEqual(j.einstellung, RISER_VORGABE);
});
