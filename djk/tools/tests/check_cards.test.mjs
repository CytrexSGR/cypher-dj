// check_cards: every pattern card of the djk-craft skill evaluates the way a jam track does, and the checker catches what
// the jam would refuse or cut (a seam, a note outside the key, a sound the standard kits lack).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.resolve(HIER, '..', 'craft', 'check_cards.mjs');
// The skill sits under docs/veroeffentlichung/public/ in the work repo and at skills/ in the public export.
const WURZEL = path.resolve(HIER, '..', '..', '..');
const SKILL = [path.join(WURZEL, 'docs', 'veroeffentlichung', 'public', 'skills', 'djk-craft'), path.join(WURZEL, 'skills', 'djk-craft')]
  .find((p) => fs.existsSync(p));

const lauf = (ziel) => spawnSync(process.execPath, [TOOL, ziel], { encoding: 'utf8', timeout: 120000 });

test('every card of djk-craft plays as written', () => {
  const r = lauf(SKILL);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const m = /(\d+) blocks, (\d+) ok, 0 failed/.exec(r.stdout);
  assert.ok(m && Number(m[1]) >= 100, `expected at least 100 pattern blocks: ${r.stdout}`);
});

test('the checker fails a seam, a note outside the key and an unknown kit sound', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-check-'));
  const f = path.join(d, 'bad.md');
  fs.writeFileSync(f, [
    '```strudel', '// key: F:minor', 'n("{0 -7 7}%16").scale("F2:minor")', '```',
    '```strudel', '// key: F:minor', 'note("f2 g2 a2")', '```',
    '```strudel', '// kit', 's("bd*4, perc*8")', '```',
    '```strudel', '// key: F:minor', 'n("0 2 4").scale("F2:minor")', '```',
  ].join('\n'));
  const r = lauf(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /period 3 bars/);
  assert.match(r.stdout, /note\(s\) outside F:minor/);
  assert.match(r.stdout, /not a standard kit sound: perc/);
  assert.match(r.stdout, /4 blocks, 1 ok, 3 failed/);
  fs.rmSync(d, { recursive: true });
});

test('the checker fails a card whose add is skipped: a plain string added to a control pattern', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-check-'));
  const f = path.join(d, 'skipped.md');
  fs.writeFileSync(f, ['```strudel', '// key: C:minor', '// bars: 2', 'n("0 2").add("<0 3>").scale("C2:minor")', '```'].join('\n'));
  const r = lauf(f);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /hint: Strudel: .*arithmetic on control pattern/);
  fs.rmSync(d, { recursive: true });
});
