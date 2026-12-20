// Pattern swarm, task T1: the pure model. No I/O, no clock; every run is deterministic for a seed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { N, raster, rasterText, abstand, neuerSchwarm, schritt, setzeHeim, renderStrom, zufall } from '../schwarm_model.ts';

const GERADE = 'x...x...x...x...';
const GEBROCHEN = 'x..x..x...x..x..';
const PLAN = [...Array(8).fill(GERADE), ...Array(4).fill(GEBROCHEN), ...Array(4).fill(GERADE)];

const drums = () => [
  { name: 'hat', strom: 7, heim: '..x...x...x...x.', dichte: 5, ferne: 3, unruhe: 1 },
  { name: 'rim', strom: 7, heim: '...x......x..x..', dichte: 3, ferne: 2, unruhe: 1 },
  { name: 'conga', strom: 6, heim: '..x..x....x..x.x', dichte: 6, ferne: 4, unruhe: 1 },
  { name: 'bass', strom: 9, heim: '..x...x..x....x.', dichte: 4, ferne: 3, unruhe: 1, meidet_fuehrer: true },
];
const umg = (f) => ({ fuehrer: raster(f), fremd: raster(f).map((b) => (b ? 1 : 0)) });
const lauf = (stimmen, seed, plan) => {
  let z = neuerSchwarm(seed, stimmen);
  assert.ok(!('fehler' in z), 'start refused');
  const verlauf = [z];
  for (const f of plan) { z = schritt(z, umg(f)); verlauf.push(z); }
  return verlauf;
};
const treffer = (m) => m.reduce((n, b) => n + (b ? 1 : 0), 0);

test('determinism: same seed gives equal runs over 12 generations, another seed differs', () => {
  const plan = PLAN.slice(0, 12);
  const a = lauf(drums(), 7, plan), b = lauf(drums(), 7, plan), c = lauf(drums(), 8, plan);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.at(-1).stimmen.map((s) => s.jetzt), c.at(-1).stimmen.map((s) => s.jetzt));
  assert.equal(a.at(-1).generation, 13);
  // the PRNG is a pure function of seed, generation and name
  assert.equal(zufall(7, 3, 'hat')(), zufall(7, 3, 'hat')());
  assert.notEqual(zufall(7, 3, 'hat')(), zufall(7, 3, 'rim')());
});

test('distance from home never exceeds ferne, unruhe 3, 40 generations', () => {
  const st = drums().map((s) => ({ ...s, unruhe: 3 }));
  const plan = Array.from({ length: 40 }, (_, i) => PLAN[i % PLAN.length]);
  for (const z of lauf(st, 11, plan)) {
    for (const s of z.stimmen) assert.ok(abstand(s.jetzt, s.heim) <= s.ferne, `${s.name} too far`);
  }
});

test('meidet_fuehrer: no sounding hit on a leader step across straight, broken, straight', () => {
  const verlauf = lauf(drums(), 7, PLAN);
  verlauf.slice(1).forEach((z, g) => {
    const f = raster(PLAN[g]);
    const text = renderStrom(z, 9, f);
    const noten = text.match(/note\("\[([^\]]*)\]"\)/)[1].split(' ');
    const vels = text.match(/velocity\("\[([^\]]*)\]"\)/)[1].split(' ');
    for (let i = 0; i < N; i++) if (f[i]) { assert.equal(noten[i], '~', `gen ${g + 2} step ${i}`); assert.equal(vels[i], '0'); }
  });
});

test('unruhe 0 freezes the voice', () => {
  const st = drums().map((s) => ({ ...s, unruhe: 0 }));
  for (const z of lauf(st, 5, PLAN)) for (const s of z.stimmen) { assert.deepEqual(s.jetzt, s.heim); assert.deepEqual(s.neu, []); }
});

test('unruhe 1 moves at most one hit per generation', () => {
  const v = lauf(drums(), 3, PLAN);
  for (let g = 1; g < v.length; g++) v[g].stimmen.forEach((s, k) => {
    assert.ok(abstand(s.jetzt, v[g - 1].stimmen[k].jetzt) <= 1, `${s.name} gen ${g + 1}`);
  });
});

test('every rendered voice has 16 note and 16 velocity tokens, no <...>', () => {
  for (const z of lauf(drums(), 7, PLAN)) for (const strom of [6, 7, 9]) {
    const t = renderStrom(z, strom, raster(GERADE));
    assert.ok(!/[<>]/.test(t));
    const n = [...t.matchAll(/note\("\[([^\]]*)\]"\)/g)], v = [...t.matchAll(/velocity\("\[([^\]]*)\]"\)/g)];
    assert.equal(n.length, v.length);
    assert.ok(n.length >= 1);
    for (const m of [...n, ...v]) assert.equal(m[1].split(' ').length, 16);
  }
  // stream 7 carries two voices as a stack, stream 6 one bare pattern
  const z = neuerSchwarm(1, drums());
  assert.match(renderStrom(z, 7, null), /^stack\(\n  note\(.*\),\n  note\(.*\)\n\)$/);
  assert.match(renderStrom(z, 6, null), /^note\(/);
});

test('a shifted hit carries its tone', () => {
  const st = [{ name: 'mel', strom: 1, heim: 'x..x..x.........', toene: ['c3', 'e3', 'g3'], dichte: 3, ferne: 3, unruhe: 3 }];
  let z = neuerSchwarm(2, st);
  let beweise = 0;
  for (let g = 0; g < 30; g++) {
    const vor = z.stimmen[0];
    z = schritt(z, { fuehrer: null, fremd: new Array(N).fill(0) });
    const s = z.stimmen[0];
    // every hit stands on a tone, every rest on null; tones stay a permutation of the home tones plus copies
    for (let i = 0; i < N; i++) assert.equal(s.jetzt[i], s.ton[i] !== null);
    for (const i of s.neu) if (!vor.jetzt[i]) beweise++;
  }
  assert.ok(beweise > 0, 'no hit ever moved');
  // direct case: a lone hit moved by one voice keeps its note
  let y = neuerSchwarm(9, [{ name: 'x', strom: 1, heim: 'x...............', note: 'a4', dichte: 1, ferne: 2, unruhe: 1 }]);
  for (let g = 0; g < 20; g++) y = schritt(y, { fuehrer: null, fremd: new Array(N).fill(0) });
  const s = y.stimmen[0];
  s.ton.forEach((t, i) => { if (s.jetzt[i]) assert.equal(t, 'a4'); });
});

test('validation and home', () => {
  assert.equal(neuerSchwarm(1, []).fehler, 'zu_viele_stimmen');
  assert.equal(neuerSchwarm(1, [{ name: 'a', strom: 1, heim: 'x.x' }]).fehler, 'raster_ungueltig');
  assert.equal(neuerSchwarm(1, [{ name: 'a', strom: 1, heim: GERADE, toene: ['c3'] }]).fehler, 'raster_ungueltig');
  assert.equal(neuerSchwarm(1, Array.from({ length: 9 }, (_, i) => ({ name: 'v' + i, strom: 1, heim: GERADE }))).fehler, 'zu_viele_stimmen');
  assert.equal(rasterText(raster('x... x... x... x...')), GERADE);
  assert.equal(raster('x.q.............'), null);
  let z = lauf(drums(), 7, PLAN.slice(0, 6)).at(-1);
  assert.equal(setzeHeim(z, ['nobody']).fehler, 'stimme_unbekannt');
  const h = setzeHeim(z, ['hat']);
  assert.deepEqual(h.stimmen[0].heim, z.stimmen[0].jetzt);
  assert.equal(h.stimmen[0].profil, null);
  assert.deepEqual(h.stimmen[1].heim, z.stimmen[1].heim);
  assert.equal(treffer(neuerSchwarm(1, drums()).stimmen[0].heim), 4);
});

// ---------- slice B: tones wander ----------

import { toeneMidi, leseTonart } from '../schwarm_model.ts';
const MELODIE = { name: 'melodie', strom: 10, heim: 'x.x.x.x.x.x.x.x.', toene: ['f3', 'ab3', 'c4', 'ab3', 'f3', 'ab3', 'c4', 'eb4'], unruhe: 0, tonweite: 3 };
const BASS = { name: 'bass', strom: 9, heim: '..x...x..x....x.', note: 'f1', unruhe: 1, tonweite: 2, meidet_fuehrer: true };
const tonLauf = (stimmen, seed, n, tonart = 'F:minor') => {
  let z = neuerSchwarm(seed, stimmen, tonart);
  assert.ok(!('fehler' in z), 'start refused');
  const alle = [z];
  for (let i = 0; i < n; i++) { z = schritt(z, umg(i % 2 ? GEBROCHEN : GERADE)); alle.push(z); }
  return alle;
};

test('tonart: parsing and refusal', () => {
  assert.deepEqual(leseTonart('F:minor'), { wurzel: 5, leiter: [0, 2, 3, 5, 7, 8, 10] });
  assert.equal(leseTonart('C:major').leiter[2], 4);
  assert.equal(leseTonart('Bb:major').wurzel, 10);
  for (const bad of ['F', 'F minor', 'H:minor', 'F:dorian', 5]) assert.equal(leseTonart(bad), null);
  const r = neuerSchwarm(1, [MELODIE], 'F-moll');
  assert.equal(r.fehler, 'tonart_ungueltig');
  assert.match(r.text, /F:minor/);
});

test('tones stay within tonweite of home, one tone moves per generation, MIDI numbers', () => {
  const alle = tonLauf([MELODIE], 5, 40);
  const heim = toeneMidi(alle[0], alle[0].stimmen[0]);
  assert.equal(heim.length, 8);
  assert.equal(heim[0], 53);                       // f3
  let bewegt = 0;
  for (let g = 1; g < alle.length; g++) {
    const s = alle[g].stimmen[0], v = alle[g - 1].stimmen[0];
    assert.equal(s.jetzt.join(), s.heim.join(), 'rhythm frozen');
    const diff = s.grad.filter((d, i) => d !== v.grad[i]).length;
    assert.ok(diff <= 1, `generation ${g}: ${diff} tones moved`);
    bewegt += diff;
    s.grad.forEach((d, i) => { if (d !== null) assert.ok(Math.abs(d - s.heimGrad[i]) <= 3, 'within tonweite'); });
    for (const t of s.ton) assert.ok(t === null || Number.isInteger(t));
  }
  assert.ok(bewegt >= 20, `tones should wander, moved ${bewegt}`);
});

test('bass: first hit of the bar stays degree 0 over 40 generations', () => {
  const alle = tonLauf([BASS, MELODIE], 9, 40);
  for (const z of alle) {
    const b = z.stimmen[0];
    const f = b.jetzt.findIndex(Boolean);
    assert.equal(b.grad[f], 0, `generation ${z.generation}: first hit left the root`);
    assert.equal(b.ton[f] % 12, 5);                // an f
  }
});

test('tonvorrat: a closed set of degrees', () => {
  const b = { ...BASS, name: 'b2', tonweite: 4, tonvorrat: [-3, -1, 0, 2, 4], meidet_fuehrer: false };
  for (const z of tonLauf([b], 3, 30)) for (const d of z.stimmen[0].grad) assert.ok(d === null || [-3, -1, 0, 2, 4].includes(d));
});

test('determinism with tones; another seed differs', () => {
  const a = tonLauf([BASS, MELODIE], 7, 16), b = tonLauf([BASS, MELODIE], 7, 16), c = tonLauf([BASS, MELODIE], 8, 16);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.at(-1).stimmen.map((s) => s.grad), c.at(-1).stimmen.map((s) => s.grad));
  assert.notEqual(zufall(7, 3, 'melodie:ton')(), zufall(7, 3, 'melodie')());
});

test('unruhe 0 with tonweite 3 keeps the raster and changes the tones', () => {
  const alle = tonLauf([MELODIE], 4, 12);
  const erste = alle[0].stimmen[0], letzte = alle.at(-1).stimmen[0];
  assert.equal(rasterText(letzte.jetzt), rasterText(erste.heim));
  assert.notDeepEqual(letzte.ton, erste.ton);
  const text = renderStrom(alle.at(-1), 10, null);
  assert.equal(text.match(/note\("\[([^\]]*)\]"\)/)[1].split(' ').length, 16);
});

test('without tonart or with tonweite 0 everything stays slice A', () => {
  const ohne = (() => { let z = neuerSchwarm(4, [MELODIE]); const r = [z]; for (let i = 0; i < 6; i++) { z = schritt(z, umg(GERADE)); r.push(z); } return r; })();
  for (const z of ohne) assert.deepEqual(z.stimmen[0].ton, ohne[0].stimmen[0].ton);
  const null0 = tonLauf([{ ...MELODIE, tonweite: 0 }], 4, 6);
  for (const z of null0) assert.deepEqual(z.stimmen[0].ton, null0[0].stimmen[0].ton);
  assert.equal(null0[0].stimmen[0].ton[0], 'f3');
});
