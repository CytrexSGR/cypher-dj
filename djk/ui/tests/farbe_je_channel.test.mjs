// Colour type per channel: the hand notice for a global change, the accepted paths, the erz alias, the page's effective type.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stromSpur } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { loeseAlias, rueckAlias } from '../stream_alias.ts';
import { PFAD } from '../hand_operation.ts';
import { farbeGlobalHinweis } from '../areas/live/path_hints.ts';
import { LAGE_FARBE } from '../server_kopf.ts';
import { zustand } from '../public/page_state.js';
import { colorArtVon } from '../public/color_kinds.js';

test('farbeGlobalHinweis: two channels off the dead zone without an own type are named, nothing is refused', () => {
  const h = farbeGlobalHinweis({ 'color/art': 0, 'deck/1/filter': 0.5, 'pad/2/filter': -0.4, 'deck/2/filter': 0.01 }, 2);
  assert.equal(h.length, 1);
  assert.match(h[0], /2 channels \(deck\/1, pad\/2\) into DUB ECHO/);
  assert.match(h[0], /<channel>\/color\/art/);
});

test('farbeGlobalHinweis: silent for one channel, an unchanged type, a knob in the dead zone and channels with an own type', () => {
  assert.deepEqual(farbeGlobalHinweis({ 'color/art': 0, 'deck/1/filter': 0.5 }, 2), []);
  assert.deepEqual(farbeGlobalHinweis({ 'color/art': 2, 'deck/1/filter': 0.5, 'pad/1/filter': 0.5 }, 2), []);
  assert.deepEqual(farbeGlobalHinweis({ 'color/art': 0, 'deck/1/filter': 0.04, 'pad/1/filter': -0.04 }, 2), []);
  assert.deepEqual(farbeGlobalHinweis({ 'color/art': 0, 'deck/1/filter': 0.5, 'pad/1/filter': 0.5, 'pad/1/color/art': 3 }, 2), []);
  assert.equal(farbeGlobalHinweis({ 'color/art': 0, 'deck/1/filter': 0.5, 'pad/1/filter': 0.5, 'pad/1/color/art': -1 }, 2).length, 1);
});

test('PFAD accepts <strip>/color/art, spur/<n>/color/art and erz/<n>/color/art and nothing else of that shape', () => {
  for (const p of ['deck/1/color/art', 'pad/2/color/art', 'bus/4/color/art', 'spur/5/color/art', 'spur/128/color/art', 'erz/3/color/art']) assert.ok(PFAD.test(p), p);
  for (const p of ['deck/5/color/art', 'bus/5/color/art', 'spur/129/color/art', 'deck/1/color/param']) assert.ok(!PFAD.test(p), p);
});

test('LAGE_FARBE matches the strip rows only', () => {
  assert.ok(LAGE_FARBE.test('deck/1/color/art'));
  assert.ok(LAGE_FARBE.test('bus/2/color/art'));
  assert.ok(!LAGE_FARBE.test('color/art'));
});

test('erz/<n>/color/art resolves to the strom track row and back', () => {
  let p = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }]);
  p = fuehreListeAus(p, [{ befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 2 }]).projekt;
  const s = stromSpur(p, 2);
  const r = loeseAlias(p, 'erz/2/color/art', () => null);
  assert.deepEqual(r, { art: 'zeile', pfad: `spur/${s.nr}/color/art`, strom: 2, spur_id: s.id });
  assert.equal(rueckAlias(p, `spur/${s.nr}/color/art`), 'erz/2/color/art');
});

test('colorArtVon: own type wins, -1 or missing follows the global one', () => {
  zustand.regler = { 'color/art': 2, 'deck/1/color/art': 4, 'deck/2/color/art': -1 };
  assert.equal(colorArtVon('deck/1'), 4);
  assert.equal(colorArtVon('deck/2'), 2);
  assert.equal(colorArtVon('pad/1'), 2);
  zustand.regler = {};
});
