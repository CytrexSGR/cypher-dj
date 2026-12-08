// The command line and the environment of a stems child by device (2026-12-08): the CPU path sees no GPU; both paths keep the AK26 threads (2) unless
// CYPHERDJ_STEMS_CPU_THREADS asks for more on the CPU path (the effect of more threads on the core is not measured).
import test from 'node:test';
import assert from 'node:assert/strict';
import { stemsKommando, STEMS_THREADS } from '../areas/proj/stems_run.ts';
import { stemsZeitlimitMs, STEMS_CPU_S_JE_MINUTE } from '../areas/proj/stems.ts';

const A = { quelle: '/q.f32', f0: 0, f1: 48000, aus: '/o' };
const O = { python: 'py', cwd: '/w' };

test('geraet auto and gpu: --geraet is passed, the AK26 threads and the one GPU stay', () => {
  for (const geraet of ['auto', 'gpu']) {
    const k = stemsKommando(O, { ...A, geraet }, '');
    assert.equal(k.args[k.args.indexOf('--geraet') + 1], geraet);
    assert.equal(k.args[k.args.indexOf('--threads') + 1], String(STEMS_THREADS));
    assert.equal(k.env.CUDA_VISIBLE_DEVICES, '0');
    assert.equal(k.env.OMP_NUM_THREADS, String(STEMS_THREADS));
  }
});

test('geraet cpu: no GPU is visible, the AK26 threads stay (2 threads, OMP too), still nice and ionice and the stems mask', () => {
  const k = stemsKommando(O, { ...A, geraet: 'cpu' }, '4-7,12-15', {});
  assert.equal(k.cmd, 'taskset');
  assert.deepEqual(k.args.slice(0, 2), ['-c', '4-7,12-15']);
  assert.equal(k.args[k.args.indexOf('--geraet') + 1], 'cpu');
  assert.equal(STEMS_THREADS, 2);
  assert.equal(k.args[k.args.indexOf('--threads') + 1], String(STEMS_THREADS), 'the CPU path no longer takes the cores of its mask by default');
  assert.equal(k.env.CUDA_VISIBLE_DEVICES, '');
  assert.equal(k.env.OMP_NUM_THREADS, String(STEMS_THREADS));
  assert.ok(k.args.includes('nice') && k.args.includes('ionice'));
});

test('CYPHERDJ_STEMS_CPU_THREADS is the explicit switch for more CPU threads: a number, or max (--threads 0); nonsense is ignored', () => {
  const mit = (v) => stemsKommando(O, { ...A, geraet: 'cpu' }, '', { CYPHERDJ_STEMS_CPU_THREADS: v, OMP_NUM_THREADS: '99' });
  const t = (k) => k.args[k.args.indexOf('--threads') + 1];
  assert.equal(t(mit('6')), '6'); assert.equal(mit('6').env.OMP_NUM_THREADS, '6');
  assert.equal(t(mit('max')), '0'); assert.equal(mit('max').env.OMP_NUM_THREADS, undefined);
  for (const v of ['', 'abc', '-3', '0', '1.5']) {
    assert.equal(t(mit(v)), String(STEMS_THREADS), v);
    assert.equal(mit(v).env.OMP_NUM_THREADS, String(STEMS_THREADS), v);
  }
  const gpu = stemsKommando(O, { ...A, geraet: 'gpu' }, '', { CYPHERDJ_STEMS_CPU_THREADS: '8' });
  assert.equal(t(gpu), String(STEMS_THREADS), 'the switch is the CPU path only');
  const auto = stemsKommando(O, { ...A, geraet: 'auto' }, '', { CYPHERDJ_STEMS_CPU_THREADS: '8' });
  assert.equal(t(auto), String(STEMS_THREADS), 'auto keeps the AK26 threads whatever the child picks');
});

test('without a geraet the command is the auto one', () => {
  const k = stemsKommando(O, A, '');
  assert.equal(k.args[k.args.indexOf('--geraet') + 1], 'auto');
});

test('the CPU figure is the 2-thread one (measured 32 s per minute on a laptop), not the 8-thread one', () => {
  assert.equal(STEMS_CPU_S_JE_MINUTE, 32);
});

test('the time limit: GPU as before, CPU three times the measured seconds per minute plus loading, never below 10 minutes', () => {
  const n = 48000 * 60 * 4;                                                    // a four-minute range
  assert.equal(stemsZeitlimitMs(n), stemsZeitlimitMs(n, 'gpu'));
  assert.equal(stemsZeitlimitMs(48000, 'cpu'), 10 * 60_000);
  assert.ok(stemsZeitlimitMs(n, 'cpu') >= 4 * STEMS_CPU_S_JE_MINUTE * 3 * 1000, 'at least three times the measured duration');
  assert.ok(stemsZeitlimitMs(600 * 48000, 'cpu') < 24 * 3600_000);
});
