// Channel behaviour, task T1: the pure model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { schrittTakt, rastere, wrap, vorzeichen, neuerStrom, umhuelle, istHuelle, versatzSchritte } from '../verhalten_model.ts';
import { zufall } from '../schwarm_model.ts';

const mk = (strom, rolle, phase = 0, eigensinn = 0.6) => ({ ...neuerStrom(strom), rolle, phase, eigensinn, ...rastere(phase, 0) });
const zustand = (seed, kopplung, stroeme) => ({ seed, takt: 0, kopplung, stroeme });
const alle = (z) => new Set(z.stroeme.map((s) => s.strom));
const ruhig = (z) => z.stroeme.every((s) => s.stufe === 0 && s.mikro === 0);

test('locks within 8 bars at kopplung 1 from starts within +-0.25 beat', () => {
  for (const a of [-0.25, -0.1, 0.12, 0.25]) for (const b of [-0.25, 0.05, 0.25]) for (const c of [-0.2, 0.2, 0.25]) {
    let z = zustand(3, 1, [mk(1, 'anker'), mk(5, 'folgt', a), mk(6, 'folgt', b), mk(7, 'folgt', c)]);
    for (let i = 0; i < 8; i++) z = schrittTakt(z, alle(z));
    assert.ok(ruhig(z), `not locked from ${a},${b},${c}: ${JSON.stringify(z.stroeme.map((s) => [s.stufe, s.mikro]))}`);
  }
});

test('locks within 20 bars at kopplung 1 from 50 seeded random starts', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const r = zufall(seed, 0, 'start');
    const n = 2 + Math.floor(r() * 3);
    const stroeme = [mk(1, 'anker')];
    for (let i = 0; i < n; i++) stroeme.push(mk(5 + i, 'folgt', r() - 0.5, r()));
    let z = zustand(seed, 1, stroeme);
    for (let i = 0; i < 20; i++) z = schrittTakt(z, alle(z));
    assert.ok(ruhig(z), `seed ${seed} not locked: ${JSON.stringify(z.stroeme.map((s) => s.phase))}`);
  }
});

const ritt = (seed) => {
  let z = zustand(seed, 0, [mk(1, 'anker'), mk(5, 'folgt', 0.3, 1), mk(6, 'folgt', -0.2, 1), mk(7, 'frei', 0.1, 1)]);
  const lauf = [z];
  for (let t = 0; t < 96; t++) {
    const k = t < 48 ? t / 48 : (96 - t) / 48;
    z = schrittTakt({ ...z, kopplung: k }, alle(z));
    lauf.push(z);
  }
  return lauf;
};

test('offsets are whole steps plus at most 1/8 step of microtiming, in 1/16 units', () => {
  for (const z of ritt(5)) for (const s of z.stroeme) {
    assert.ok(Number.isInteger(s.stufe) && Math.abs(s.stufe) <= 2);
    assert.ok(Math.abs(s.mikro) <= 0.125 + 1e-12);
    assert.ok(Number.isInteger(s.mikro * 16));
    assert.ok(Math.abs(s.phase) <= 0.5);
  }
});

test('hysteresis: no A, B, A on three consecutive bars', () => {
  for (let seed = 1; seed <= 100; seed++) {
    const l = ritt(seed);
    for (const [i, s] of l[0].stroeme.entries()) for (let t = 2; t < l.length; t++) {
      const [a, b, c] = [l[t - 2].stroeme[i].stufe, l[t - 1].stroeme[i].stufe, l[t].stroeme[i].stufe];
      assert.ok(!(a === c && a !== b), `seed ${seed} stream ${s.strom} bar ${t}: ${a},${b},${c}`);
    }
  }
});

test('kopplung 0 keeps the drift', () => {
  for (const seed of [1, 2, 3, 4]) {
    let z = zustand(seed, 0, [mk(1, 'anker'), mk(5, 'folgt', 0, 0.5)]);
    let summe = 0;
    for (let i = 0; i < 8; i++) { const n = schrittTakt(z, alle(z)); summe += wrap(n.stroeme[1].phase - z.stroeme[1].phase); z = n; }
    assert.ok(Math.abs(summe - 8 * 0.05 * vorzeichen(seed, 5)) < 0.15, `seed ${seed}: ${summe}`);
  }
});

test('deterministic per seed', () => {
  const lauf = (seed) => {
    let z = zustand(seed, 0.3, [mk(1, 'anker'), mk(5, 'folgt', 0.2, 1), mk(6, 'frei', -0.1, 1)]);
    for (let i = 0; i < 24; i++) z = schrittTakt(z, alle(z));
    return JSON.stringify(z);
  };
  assert.equal(lauf(9), lauf(9));
  assert.notEqual(lauf(9), lauf(10));
});

test('streams outside aktiv keep their state, the anchor stays at 0', () => {
  const z = zustand(2, 1, [mk(1, 'anker'), mk(5, 'folgt', 0.3), mk(6, 'folgt', 0.3)]);
  const n = schrittTakt(z, new Set([1, 5]));
  assert.deepEqual(n.stroeme[2], z.stroeme[2]);
  assert.deepEqual(n.stroeme[0], z.stroeme[0]);
  assert.equal(n.takt, 1);
  assert.equal(z.takt, 0);
});

test('umhuelle and istHuelle', () => {
  assert.equal(umhuelle(' s("hh*8") ', { stufe: 0, mikro: 0 }), 's("hh*8")');
  assert.equal(umhuelle('s("hh*8")', { stufe: 1, mikro: 0 }), '(s("hh*8")).late(0.0625)');
  assert.equal(umhuelle('s("hh*8")', { stufe: -2, mikro: 0.0625 }), '(s("hh*8")).early(0.12109375)');
  assert.equal(versatzSchritte({ stufe: -2, mikro: 0.0625 }), -1.9375);
  assert.ok(istHuelle('(s("hh*8")).late(0.0625)', 's("hh*8")'));
  assert.ok(istHuelle('(s("hh*8")).early(0.12109375)', ' s("hh*8") '));
  assert.ok(!istHuelle('(s("hh*8")).late(0)', 's("hh*8")'));
  assert.ok(!istHuelle('(s("bd*4")).late(0.0625)', 's("hh*8")'));
  assert.ok(!istHuelle('s("hh*8")', 's("hh*8")'));
});
