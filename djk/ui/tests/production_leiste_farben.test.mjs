// PRODUCTION keys on the key master: the cascade facts a render would show, pinned as source rules (no browser in this test).
// 2026-12-16: `.p-lane.hat` (0,2,0) beat `.tb.an` (0,2,0) by order and made a lit A key teal on teal; FREEZE lost its own colour to the area colour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/production/production.css', import.meta.url), 'utf8');
const js = readFileSync(new URL('../public/production/harmonie_line_operation.js', import.meta.url), 'utf8');
const regel = (waehler) => css.split('\n').filter((z) => z.trimStart().startsWith(waehler));

test('the A key with automation colours its text only while it is not lit', () => {
  const z = regel('.p-lane.hat');
  assert.equal(z.length, 1);
  assert.match(z[0], /^\.p-lane\.hat:not\(\.an\)\s*\{/);
});

test('FREEZE keeps its own colour against the area colour of the head rows', () => {
  const z = regel('.p-kopf .p-freeze');
  assert.equal(z.length, 1);
  assert.match(z[0], /--farbe:\s*var\(--d3\)/);
  assert.doesNotMatch(regel('.p-freeze {').join('\n'), /--farbe/);
});

test('no hard-coded REC red or lit-key text colour is left in PRODUCTION css', () => {
  assert.doesNotMatch(css, /#e5484d/);
  const lit = css.split('\n').filter((z) => /\.(an|ueber)\b|aria-expanded/.test(z.split('{')[0]));
  assert.ok(lit.length > 5);
  assert.doesNotMatch(lit.join('\n'), /#0e0f12/);
});

test('the CHORDS key lights through the key master class', () => {
  assert.match(js, /classList\.toggle\('an',\s*an\)/);
});
