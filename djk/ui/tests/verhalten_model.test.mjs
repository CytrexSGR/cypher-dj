// Channel behaviour, task T1: the pure model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { schrittTakt, rastere, wrap, vorzeichen, neuerStrom, umhuelle, istHuelle, versatzSchritte, couplingOfKnob, lockCoupling, rideKnob } from '../verhalten_model.ts';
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

const FOLGER = [2, 3, 5, 6, 7, 9, 10];
/**
 * `anzahl` followers of one eigensinn on one anchor, set on a locked groove, the knob held at `u`: 32 bars to settle, 64 bars counted, 200 seeds.
 * Both numbers are shares of the LOOPS, not means over voice-bars (a few lively loops hide many dead ones in a mean):
 * `springt` = some voice moves to another 16th step, `raster` = every voice stays on step 0 through all counted bars.
 */
function schleifen(u, eigensinn, anzahl) {
  let springt = 0, raster = 0;
  for (let seed = 1; seed <= 200; seed++) {
    let z = zustand(seed, u, [mk(1, 'anker'), ...FOLGER.slice(0, anzahl).map((s) => mk(s, 'folgt', 0, eigensinn))]);
    for (let i = 0; i < 32; i++) z = schrittTakt(z, alle(z));
    let sprung = false, neben = false;
    for (let i = 0; i < 64; i++) {
      const neu = schrittTakt(z, alle(z));
      for (let j = 1; j < neu.stroeme.length; j++) {
        if (neu.stroeme[j].stufe !== 0) neben = true;
        if (neu.stroeme[j].stufe !== z.stroeme[j].stufe) sprung = true;
      }
      z = neu;
    }
    if (sprung) springt++;
    if (!neben) raster++;
  }
  return { springt: springt / 200, raster: raster / 200 };
}
const EIGENSINN = [0.3, 0.6, 1], ANZAHL = [1, 2, 4, 7];

test('knob 0.5: in most loops a voice still jumps, at every eigensinn with 1 to 7 followers', () => {
  for (const e of EIGENSINN) for (const n of ANZAHL) {
    const { springt } = schleifen(0.5, e, n);
    assert.ok(springt > 0.5, `eigensinn ${e}, ${n} followers: a voice jumps in only ${springt} of the loops`);
  }
});

// Two followers are left out: in the half of the loops where their seeds let them drift opposite ways they hold each other and lock earlier.
test('knob 0.6: the typical loop is not on the grid yet, at every eigensinn with 1, 4 and 7 followers', () => {
  for (const e of EIGENSINN) for (const n of [1, 4, 7]) {
    const { raster } = schleifen(0.6, e, n);
    assert.ok(raster < 0.5, `eigensinn ${e}, ${n} followers: ${raster} of the loops sit on the grid`);
  }
});

test('knob 0.9 and 1 lock the typical loop: at least 9 in 10 loops stay on the grid, every one of them at 1', () => {
  for (const e of [0, ...EIGENSINN]) for (const n of ANZAHL) {
    const fest = schleifen(0.9, e, n);
    assert.ok(fest.raster >= 0.9, `eigensinn ${e}, ${n} followers: only ${fest.raster} of the loops on the grid at 0.9`);
    assert.deepEqual(schleifen(1, e, n), { springt: 0, raster: 1 }, `eigensinn ${e}, ${n} followers at 1`);
  }
});

/**
 * A ride of `takte` bars to 1, sent in the bar that starts `takte` bars before the drop: the page server computes a step in the bar before its
 * boundary, so step 1 sounds two bars later and the drop is ride step `takte - 1`. Returns the share of 200 loops, scattered over the beat and then
 * 16 bars at `von`, in which some voice is still off the grid at the drop.
 */
function nebenAmDrop(takte, von, eigensinn, anzahl) {
  let neben = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const r = zufall(seed, 7, 'start');
    let z = zustand(seed, von, [mk(1, 'anker'), ...FOLGER.slice(0, anzahl).map((s) => mk(s, 'folgt', r() - 0.5, eigensinn))]);
    for (let i = 0; i < 16; i++) z = schrittTakt(z, alle(z));
    for (let done = 1; done < takte; done++) z = schrittTakt({ ...z, kopplung: rideKnob(von, 1, takte, done) }, alle(z));
    if (z.stroeme.some((s) => s.stufe !== 0)) neben++;
  }
  return neben / 200;
}

test('a lock-in ride of 16 bars (the page default) or 32 has at most 1 in 10 loops off the grid at the drop', () => {
  for (const takte of [16, 32]) for (const von of [0, 0.4]) for (const e of EIGENSINN) for (const n of ANZAHL) {
    const neben = nebenAmDrop(takte, von, e, n);
    assert.ok(neben <= 0.1, `ride ${takte} from ${von}, eigensinn ${e}, ${n} followers: ${neben} of the loops off the grid at the drop`);
  }
});

test('ride shape: a ride into the lock (target 0.9 or more) arrives after half its bars and holds, every other ride is linear', () => {
  const lauf = (von, ziel, takte) => Array.from({ length: takte }, (_, i) => Math.round(rideKnob(von, ziel, takte, i + 1) * 1000) / 1000);
  assert.deepEqual(lauf(0, 1, 8), [0.25, 0.5, 0.75, 1, 1, 1, 1, 1]);
  assert.deepEqual(lauf(0.3, 0.9, 4), [0.6, 0.9, 0.9, 0.9]);
  assert.deepEqual(lauf(0, 1, 5), [0.333, 0.667, 1, 1, 1]);
  assert.deepEqual(lauf(0, 1, 1), [1]);
  assert.deepEqual(lauf(1, 0, 4), [0.75, 0.5, 0.25, 0]);
  assert.deepEqual(lauf(0, 0.8, 4), [0.2, 0.4, 0.6, 0.8]);
  assert.deepEqual(lauf(1, 0.9, 2), [0.95, 0.9], 'turning down is linear whatever the target');
});

test('knob to coupling, every eigensinn:0 stays 0, 1 stays 1, strictly rising, no jump, 0.9 of the travel reaches the lock coupling', () => {
  let davor = null;
  for (let q = 0; q <= 100; q++) {
    const e = q / 100;
    assert.equal(couplingOfKnob(0, e), 0);
    assert.equal(couplingOfKnob(1, e), 1);
    const lock = lockCoupling(e);
    assert.ok(lock > 0.05 && lock < 0.95, `the travel degenerates at eigensinn ${e}: lock ${lock}`);
    assert.ok(davor === null || (lock > davor && lock - davor < 0.02), `lock does not rise smoothly at eigensinn ${e}`);
    davor = lock;
    assert.ok(Math.abs(couplingOfKnob(0.9, e) - lock) < 1e-12);
    assert.ok(Math.abs(couplingOfKnob(0.45, e) - lock / 2) < 1e-12);
    let vorher = 0;
    for (let i = 1; i <= 1000; i++) {
      const k = couplingOfKnob(i / 1000, e);
      assert.ok(k > vorher, `not rising at ${i / 1000}, eigensinn ${e}`);
      assert.ok(k - vorher < 0.01, `jump of ${k - vorher} at ${i / 1000}, eigensinn ${e}`);   // slope of the last tenth at most (1 - lock) / 0.1
      vorher = k;
    }
  }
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
