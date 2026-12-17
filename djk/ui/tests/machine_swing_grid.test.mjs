// S-FEIN F1: the swing grid of a cell. A 1/32 cell of every machine but RAWLINE swings on the sixteenth (swingSchrittBeats), RAWLINE on its own step;
// cells without `schritt` sound exactly as before. Bit-equal means toEqual on the event lists, no tolerance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';
import { swingSchrittBeats, schrittIndex } from '../project/machine_direction.ts';
import { verfeinere } from '../public/maschine/schritt_grid.js';

const info = (rast = []) => ({ rastend: () => new Set(rast) });
const MASCHINEN = ['takt16', 'rb338', 'lowline', 'rawline'].map((typ) => ({ typ, raster: 'takt' }));
const takt = MASCHINEN[0];
let nr = 0;
const note = (beat, laenge, ton, extra = {}) => ({ id: `n${++nr}`, beat, laenge, ton, vel: 100, ...extra });
const zelle = (noten, extra = {}) => ({ id: 'c1', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten, ...extra });
const ereignisse = (m, z) => rolleZeileAus(m, [z], info()).strom[0].einlauf.n;
const prng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const einmalig = (r, n) => { const f = new Set(); while (f.size < n) f.add(Math.floor(r() * 16)); return [...f]; };
const rund = (x) => Math.round(x * 1e9) / 1e9;

test('swingSchrittBeats: the sixteenth on 1/32 except RAWLINE, the cell step otherwise', () => {
  for (const typ of ['takt16', 'rb338', 'lowline', 'frei']) {
    assert.equal(swingSchrittBeats({ schritt: 0.125 }, typ), 0.25);
    assert.equal(swingSchrittBeats({}, typ), 0.25);
    assert.equal(swingSchrittBeats({ schritt: 0.5 }, typ), 0.5);
  }
  assert.equal(swingSchrittBeats({ schritt: 0.125 }, 'rawline'), 0.125);
  assert.equal(swingSchrittBeats({ schritt: 0.5 }, 'rawline'), 0.5);
  assert.equal(swingSchrittBeats({}, 'rawline'), 0.25);
});

test('cells without schritt: the swing is the old rule on odd sixteenths, on every machine', () => {
  const r = prng(11);
  for (const m of MASCHINEN) for (const swing of [50, 58, 66, 75, 80]) for (let k = 0; k < 20; k++) {
    const noten = einmalig(r, 1 + Math.floor(r() * 8)).map((st, i) => note(st / 4, 0.125, 36, r() < 0.4 ? { versatz: [-40, 25, 60][Math.floor(r() * 3)] } : {}));
    const z = zelle(noten, { swing });
    const ev = ereignisse(m, z);
    const ons = ev.filter((e) => e[3] === 1);
    // old rule written out: the odd step of 0.25 moves by 0.25 * (2 * swing / 100 - 1), versatz is a percent of the step
    const erwartet = noten.map((n) => Math.max(0, rund(n.beat + (Math.floor(n.beat / 0.25 + 1e-6) % 2 === 1 ? 0.25 * (2 * swing / 100 - 1) : 0) + (n.versatz ?? 0) / 100 * 0.25))).filter((t) => t < 4).sort((a, b) => a - b);   // hits behind the pass end are dropped
    assert.deepEqual(ons.map((e) => e[0]).sort((a, b) => a - b), erwartet, `${m.typ} swing ${swing}`);
  }
});

test('a 1/32 cell on TAKT, RB-338 and LOWLINE swings on the sixteenth, a 1/32 note between two stays with its sixteenth', () => {
  for (const m of MASCHINEN.slice(0, 3)) {
    const z = zelle([note(0, 0.1, 36), note(0.125, 0.1, 36), note(0.25, 0.1, 36), note(0.375, 0.1, 36)], { schritt: 0.125, swing: 66 });
    const ons = ereignisse(m, z).filter((e) => e[3] === 1).map((e) => e[0]);
    const s = 0.25 * (2 * 66 / 100 - 1);
    assert.deepEqual(ons, [0, 0.125, rund(0.25 + s), rund(0.375 + s)], m.typ);
  }
});

test('RAWLINE keeps its own step: a 1/32 cell swings on every odd 1/32 step', () => {
  const z = zelle([note(0, 0.05, 40), note(0.125, 0.05, 40), note(0.25, 0.05, 40), note(0.375, 0.05, 40)], { schritt: 0.125, swing: 66 });
  const ons = ereignisse(MASCHINEN[3], z).filter((e) => e[3] === 1).map((e) => e[0]);
  const s = 0.125 * (2 * 66 / 100 - 1);
  assert.deepEqual(ons, [0, rund(0.125 + s), 0.25, rund(0.375 + s)]);
});

test('a 1/16 cell and its 1/32 conversion give the same hits with swing (TAKT)', () => {
  const r = prng(5);
  let paare = 0;
  for (let k = 0; k < 120; k++) {
    const swing = [50, 55, 62, 66, 75, 80][Math.floor(r() * 6)];
    const noten = einmalig(r, 1 + Math.floor(r() * 6)).map((st, i) => note(st / 4, 0.125, 36, r() < 0.5 ? { versatz: [-45, -20, 10, 30, 48, 60, 90][Math.floor(r() * 7)] } : {}));
    const z = zelle(noten, { swing });
    const f = verfeinere(z, swing);
    if (f.grund) continue;
    paare++;
    const ons = (c) => ereignisse(takt, c).filter((e) => e[3] === 1).map((e) => [e[1], e[0]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const a = ons(z), b = ons(f.zelle);
    assert.equal(a.length, b.length);
    a.forEach(([ton, t], i) => { assert.equal(ton, b[i][0]); assert.ok(Math.abs(t - b[i][1]) < 1e-8, `swing ${swing}: ${t} vs ${b[i][1]}`); });
  }
  assert.ok(paare > 60);
});

test('schrittIndex on the sixteenth grid is what the swing counts in', () => {
  assert.equal(schrittIndex(0.125, 0.25), 0);
  assert.equal(schrittIndex(0.25, 0.25), 1);
  assert.equal(schrittIndex(0.375, 0.25), 1);
});
