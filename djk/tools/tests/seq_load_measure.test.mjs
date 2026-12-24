// seq_load_measure.mjs without arguments refuses with a usage line and exit 2: proves that its imports (the console source among them) resolve.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));

test('seq_last_messen refuses a missing --port with its usage line', () => {
  const r = spawnSync(process.execPath, [path.join(HIER, '..', 'seq_load_measure.mjs')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage: seq_last_messen\.mjs --port/);
});
