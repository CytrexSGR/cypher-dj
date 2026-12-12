// TAKT-16 kick (card t_72dc34e7): track 1 of a new takt16 machine carries the kick knob preset, the other 15 tracks stay plain.
// The preset is pinned to the measured one of djk/instruments/modular_dsp/tests/takt_kick_pegel.rs (level over the hat, body at 45..100 Hz).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { neuesProjekt, pruefeProjekt, TAKT_GRAPH, TAKT_KICK_PARAMETER } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';

const live = () => { const p = neuesProjekt('live'); p.live = true; p.plaetze = [{ typ: 'track' }, { typ: 'track' }, { typ: 'leer' }, { typ: 'track' }]; return p; };
const maschine = (typ) => {
  const p = fuehreListeAus(live(), [{ befehl: 'maschine_neu', platz: 1, typ }]).projekt;
  const g = p.gruppen.find((x) => x.maschine);
  return { p, spuren: p.spuren.filter((s) => s.ausgang?.id === g.id) };
};

test('a new takt16 machine: track 1 plays the kick preset, tracks 2..16 have no knob preset, the model passes', () => {
  const { p, spuren } = maschine('takt16');
  assert.equal(spuren.length, 16);
  assert.deepEqual(spuren[0].geraet.parameter, TAKT_KICK_PARAMETER);
  assert.notEqual(spuren[0].geraet.parameter, TAKT_KICK_PARAMETER, 'a copy: editing the track must not edit the constant');
  assert.equal(spuren[0].geraet.graph, TAKT_GRAPH);
  for (const s of spuren.slice(1)) assert.deepEqual(s.geraet.parameter, {}, s.name);
  assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(p))));
});

test('the other machine types get no kick preset', () => {
  assert.deepEqual(maschine('lowline').spuren[0].geraet.parameter, {});
});

test('the preset is the one the Rust level test measured', () => {
  const rs = fs.readFileSync(new URL('../../instruments/modular_dsp/tests/takt_kick_pegel.rs', import.meta.url), 'utf8');
  const m = /const KICK_PARAMETER: &str = r#"(\{.*?\})"#;/.exec(rs);
  assert.ok(m, 'KICK_PARAMETER not found in takt_kick_pegel.rs');
  assert.deepEqual(JSON.parse(m[1]), TAKT_KICK_PARAMETER);
});
