// The lock between a load and the eviction of the track store (djk/vorbereitung/storage_cap.py): the page holds it shared while it copies a track
// into the working stock, the eviction takes it exclusively. Artificial stores and a runtime folder of its own.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-store-lock-'));
process.env.XDG_RUNTIME_DIR = tmp;
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const { inArbeitsbestand } = await import('../working_inventory.ts');
const { storeLock, storeLockPath } = await import('../../conductor/src/store_lock.ts');
const { baueBestand } = await import('./support/inventory.mjs');

const B = path.join(tmp, 'bestand');
const MID = 'f0000000000000a1';
baueBestand(B, [{ material_id: MID, titel: 'Alpha' }]);
const exclusive = () => spawnSync('flock', ['-n', '-x', storeLockPath(MID), 'true']).status === 0;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Holds the lock like an eviction does; answers the release. */
async function evicting() {
  const child = spawn('flock', ['-x', storeLockPath(MID), 'sh', '-c', 'echo held; exec cat'], { stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise((ok) => child.stdout.once('data', ok));
  return () => new Promise((ok) => { child.once('exit', ok); child.stdin.end(); });
}

test('the lock is shared between loads and shuts an exclusive taker out until released', async () => {
  const a = await storeLock(MID), b = await storeLock(MID);
  assert.equal(exclusive(), false);
  a();
  assert.equal(exclusive(), false);
  b();
  assert.equal(exclusive(), true);
});

test('a copy waits while the eviction holds the track, and runs when it lets go', async () => {
  const release = await evicting();
  let done = false;
  const copy = inArbeitsbestand(B, path.join(tmp, 'ab'), MID, 128, 1).then((r) => { done = true; return r; });
  await sleep(400);
  assert.equal(done, false, 'the copy did not take the lock');
  await release();
  assert.equal((await copy).kopiert, true);
  assert.equal(exclusive(), true, 'the lock is free after the copy');
});
