// A knob label breaks only at spaces and is never clipped (panel.css .fp-name).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/panel.css', import.meta.url), 'utf8');
const regel = css.split('\n').find((z) => z.startsWith('.fp-name {'));

test('label rule does not break inside a word and does not clip', () => {
  assert.ok(regel, '.fp-name rule exists');
  assert.doesNotMatch(regel, /overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(regel, /overflow:\s*hidden/);
  assert.match(regel, /overflow-wrap:\s*normal/);
  assert.match(regel, /white-space:\s*normal/);
});

test('grid cell is wide enough for the longest single-word label', () => {
  const m = css.match(/minmax\((\d+)px, 88px\)/);
  assert.ok(m && Number(m[1]) >= 76);
});
