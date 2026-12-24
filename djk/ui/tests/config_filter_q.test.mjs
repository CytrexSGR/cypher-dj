// The filter Q of the channel strips reaches the page: read from the instance's kern.toml like the core does (default 0.707), null for a value the core refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { filterGuete } from '../areas/proj/config.ts';

test('filter_guete: the line of kern.toml, the core default without it, null outside the range', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-q-'));
  try {
    const file = path.join(dir, 'kern.toml');
    assert.equal(filterGuete(file), 0.707, 'no file');
    fs.writeFileSync(file, 'version = 1\n');
    assert.equal(filterGuete(file), 0.707, 'no line');
    fs.writeFileSync(file, 'version = 1\nfilter_guete = 2.5   # comment\n');
    assert.equal(filterGuete(file), 2.5);
    fs.writeFileSync(file, 'filter_guete = 8\n');
    assert.equal(filterGuete(file), null);
    fs.writeFileSync(file, '# filter_guete = 3\n');
    assert.equal(filterGuete(file), 0.707);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
