// project/pool.ts: bounded parallel jobs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mitGrenze } from '../project/pool.ts';

const warte = (ms) => new Promise((r) => setTimeout(r, ms));

test('mitGrenze keeps the order of the results and never exceeds the limit', async () => {
  let laeuft = 0, hoechst = 0;
  const jobs = Array.from({ length: 9 }, (_, i) => async () => {
    laeuft++; hoechst = Math.max(hoechst, laeuft);
    await warte(5 + (i % 3) * 7);
    laeuft--;
    return i * 10;
  });
  assert.deepEqual(await mitGrenze(jobs, 3), [0, 10, 20, 30, 40, 50, 60, 70, 80]);
  assert.equal(hoechst, 3);
});

test('mitGrenze with limit 1 runs one after the other; an empty list and a limit below 1 work', async () => {
  let laeuft = 0, hoechst = 0;
  const job = (i) => async () => { laeuft++; hoechst = Math.max(hoechst, laeuft); await warte(2); laeuft--; return i; };
  assert.deepEqual(await mitGrenze([job(1), job(2), job(3)], 1), [1, 2, 3]);
  assert.equal(hoechst, 1);
  assert.deepEqual(await mitGrenze([], 3), []);
  assert.deepEqual(await mitGrenze([job(7)], 0), [7]);
});

test('mitGrenze: the first failure stops new starts, calls beiFehler once, waits for the running jobs and throws the first error', async () => {
  const gestartet = [], beendet = [];
  let aufrufe = 0;
  const job = (i, ms, fehler) => async () => {
    gestartet.push(i); await warte(ms);
    if (fehler) throw new Error(`job ${i}`);
    beendet.push(i);
  };
  const jobs = [job(0, 30, false), job(1, 5, true), job(2, 40, false), job(3, 5, false), job(4, 5, false)];
  await assert.rejects(() => mitGrenze(jobs, 3, () => { aufrufe++; }), /job 1/);
  assert.equal(aufrufe, 1);
  assert.deepEqual(gestartet.sort(), [0, 1, 2], 'jobs 3 and 4 never started');
  assert.deepEqual(beendet.sort(), [0, 2], 'the running jobs were awaited before the throw');
});
