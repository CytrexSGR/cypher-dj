// Wave 22 C2: the refusal auto_aus says what to do (who can switch AUTO on and where) and does not name the person.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { autoAusText } from '../auto_off_text.ts';

const DJK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const quellen = (dir) => fs.readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile() && e.name.endsWith('.ts') && !/node_modules|tests/.test(e.parentPath))
  .map((e) => path.join(e.parentPath, e.name));

test('autoAusText names the stream, the human, the AUTO button and the fact that no tool switches it', () => {
  const t = autoAusText(2);
  assert.match(t, /^AUTO is off for stream 2:/);
  assert.match(t, /only the human can switch it on/);
  assert.match(t, /AUTO button of that stream/);
  assert.match(t, /no tool/);
  assert.match(t, /jam/);
  assert.doesNotMatch(t, /Andreas/);
  assert.match(autoAusText(), /^AUTO is off:/);
  assert.match(autoAusText([2, 3]), /^AUTO is off for streams 2, 3:/);
});

test('no auto_aus refusal text of the page server or the hand names the person in its text', () => {
  const treffer = [];
  for (const f of [...quellen(path.join(DJK, 'ui')), ...quellen(path.join(DJK, 'hand'))]) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((z, i) => {
      if (/auto_aus/.test(z) && /text: [`'"][^`'"]*Andreas/.test(z)) treffer.push(`${path.relative(DJK, f)}:${i + 1}`);
    });
  }
  assert.deepEqual(treffer, []);
});
