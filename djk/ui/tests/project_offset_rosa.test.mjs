// feat humanize-rosa: the pink groove (art rosa, vel) in the MIDI stage and the role offset versatz_ms of an instrument track.
// Project model, commands (midi_stufe_setzen, spur_aendern), playback keys, undo, and the page strip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuehreAus, BefehlFehler } from '../project/commands.ts';
import { neuesProjekt, pruefeProjekt, pruefeFehler, midiStufeFehler } from '../project/model.ts';
import { normalisiere } from '../project/storage.ts';
import { uebersetze } from '../project/playback.ts';
import { nichtAngewandt } from '../project/export_midi_stages.ts';
import { kettenVonSpur, midiFxMarke, koerper, stufeVonSpur } from '../public/production/midi_stufe.js';

const lehntAb = (p, b, grund) => assert.throws(() => fuehreAus(p, b), (e) => e instanceof BefehlFehler && e.grund === grund, `expected ${grund}`);
const opt = { nr: 1, audioOrdner: '/arbeit/arr/audio', frames: () => 24000 };
function projekt() {
  let p = neuesProjekt('T');
  p = fuehreAus(p, { befehl: 'spur_neu', art: 'audio', name: 'A' }).projekt;
  p = fuehreAus(p, { befehl: 'spur_neu', art: 'instrument', name: 'I' }).projekt;
  return p;
}
const ROSA = { groove: { swing: 50, raster: '1/16', humanise: 12, art: 'rosa', vel: 8 }, saat: 99 };
const spurW = (p, nr) => uebersetze(p, opt).spuren.find((s) => s.nr === nr);

test('model: pink groove with a velocity move is accepted and round-trips; white stays the absent value', () => {
  const p = fuehreAus(projekt(), { befehl: 'midi_stufe_setzen', spur_id: 's2', midi: ROSA }).projekt;
  const r = pruefeProjekt(JSON.parse(JSON.stringify(normalisiere(p))));
  assert.ok('projekt' in r, JSON.stringify(r));
  assert.deepEqual(r.projekt.spuren[1].midi.groove, ROSA.groove);
  assert.equal(midiStufeFehler({ groove: { swing: 50, raster: '1/16', humanise: 4, art: 'weiss' } })?.includes('groove.art'), true);
  assert.ok(midiStufeFehler({ groove: { swing: 50, raster: '1/16', humanise: 4, vel: 31 } }));
  assert.ok(midiStufeFehler({ groove: { swing: 50, raster: '1/16', humanise: 4, vel: 1.5 } }));
  assert.equal(midiStufeFehler({ groove: { swing: 50, raster: '1/16', humanise: 0, vel: 30 } }), null);
});

test('playback: art rosa and vel reach the core key; a velocity move alone makes the groove a stage; white writes neither', () => {
  let p = fuehreAus(projekt(), { befehl: 'midi_stufe_setzen', spur_id: 's2', midi: ROSA }).projekt;
  assert.deepEqual(spurW(p, 2).midi, { groove: { swing: 50, raster: 0.25, humanise: 12, art: 'rosa', vel: 8 }, saat: 99 });
  p = fuehreAus(p, { befehl: 'midi_stufe_setzen', spur_id: 's2', midi: { groove: { swing: 50, raster: '1/16', humanise: 0, vel: 5 } } }).projekt;
  assert.deepEqual(spurW(p, 2).midi, { groove: { swing: 50, raster: 0.25, humanise: 0, vel: 5 }, saat: 0 });
  p = fuehreAus(p, { befehl: 'midi_stufe_setzen', spur_id: 's2', midi: { groove: { swing: 60, raster: '1/8', humanise: 3 } } }).projekt;
  assert.deepEqual(spurW(p, 2).midi.groove, { swing: 60, raster: 0.5, humanise: 3 });
});

test('versatz_ms: spur_aendern sets, clears with 0 or null, refuses outside -50..50 and on audio tracks', () => {
  let p = projekt();
  p = fuehreAus(p, { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: 6 }).projekt;
  assert.equal(p.spuren[1].versatz_ms, 6);
  p = fuehreAus(p, { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: -3.256 }).projekt;
  assert.equal(p.spuren[1].versatz_ms, -3.26);
  lehntAb(p, { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: 51 }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: '6' }, 'argument_ungueltig');
  lehntAb(p, { befehl: 'spur_aendern', spur_id: 's1', versatz_ms: 6 }, 'argument_ungueltig');
  assert.equal('versatz_ms' in fuehreAus(p, { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: 0 }).projekt.spuren[1], false);
  assert.equal('versatz_ms' in fuehreAus(p, { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: null }).projekt.spuren[1], false);
});

test('versatz_ms: stored in the project, loads back, playback key only on the track that has one (and forces /2)', () => {
  let p = fuehreAus(projekt(), { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: 6 }).projekt;
  const r = pruefeProjekt(JSON.parse(JSON.stringify(normalisiere(p))));
  assert.ok('projekt' in r, JSON.stringify(r));
  assert.equal(r.projekt.spuren[1].versatz_ms, 6);
  const w = uebersetze(p, opt);
  assert.equal(spurW(p, 2).versatz_ms, 6);
  assert.equal('versatz_ms' in spurW(p, 1), false);
  assert.equal(w.format, 'cypherdj-arr/2');
  const ohne = uebersetze(fuehreAus(p, { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: 0 }).projekt, opt);
  assert.equal(ohne.format, 'cypherdj-arr/1', 'without the offset the old file is written byte for byte');
  assert.ok(pruefeFehler({ ...JSON.parse(JSON.stringify(normalisiere(p))), spuren: [{ ...p.spuren[0], versatz_ms: 3 }, p.spuren[1]] }), 'an audio track refuses the field in a loaded file');
});

test('export to MIDI: the pink velocity move is named as not applied', () => {
  assert.ok(nichtAngewandt(ROSA).includes('groove.humanise'));
  assert.ok(nichtAngewandt({ groove: { swing: 50, raster: '1/16', humanise: 0, vel: 4 } }).includes('groove.vel'));
});

test('page strip: kind, velocity move and offset read from the track; the body keeps them; the head marks a velocity-only groove', () => {
  let p = fuehreAus(projekt(), { befehl: 'midi_stufe_setzen', spur_id: 's2', midi: ROSA }).projekt;
  p = fuehreAus(p, { befehl: 'spur_aendern', spur_id: 's2', versatz_ms: 6 }).projekt;
  const s = p.spuren[1];
  const k = kettenVonSpur(s);
  assert.equal(k.grooveArt, 'rosa'); assert.equal(k.humaniseVel, 8); assert.equal(k.versatz, 6);
  const b = koerper(s.id, { ...stufeVonSpur(s), ...k }, s.midi);
  assert.deepEqual(b.midi.groove, ROSA.groove);
  const weiss = koerper(s.id, { ...stufeVonSpur(s), ...k, grooveArt: 'weiss', humaniseVel: 0 }, s.midi);
  assert.deepEqual(weiss.midi.groove, { swing: 50, raster: '1/16', humanise: 12 });
  const nurVel = { ...s, midi: { groove: { swing: 50, raster: '1/16', humanise: 0, vel: 3 } } };
  assert.equal(midiFxMarke(nurVel).text, 'Groove');
});
