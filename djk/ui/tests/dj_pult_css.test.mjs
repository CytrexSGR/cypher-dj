// UI polish task 5: pins of the DJ desk rules that only Chrome shows (the DOM stand-in has no layout). The measured numbers are in the task report.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
const loopCss = fs.readFileSync(path.join(PUBLIC, 'loopdeck', 'loopdeck.css'), 'utf8');

test('the big browser leaves the desk only the place heads, the mini decks and the crossfader', () => {
  const zeile = css.split('\n').find((l) => l.startsWith('body.lib-gross:not(.studio) #pult :is('));
  assert.ok(zeile, 'the rule exists');
  assert.ok(zeile.endsWith('{ display: none; }'));
  for (const s of ['.zug', '.mitte', '.fxmitte', '[data-platz]:not(.mini)']) assert.ok(zeile.includes(s), s);
  assert.ok(!zeile.includes('.xfader') && !zeile.includes('.platzkopf'), 'crossfader and heads stay');
});

test('small keys get a transparent hit area: K 20 x 20, the wider keys grow in height; static keys become the anchor with zero specificity', () => {
  assert.match(css, /#pult \.kill\.schalter::before \{ content: ''; position: absolute; inset: -3px; \}/);
  assert.match(css, /\.pfl\.schalter[^{]*::before[^{]*\{ content: ''; position: absolute; inset: -3px -1px; \}/);
  assert.match(css, /:where\(#pult \.kill\.schalter[^)]*\) \{ position: relative; \}/);
});

test('the FX keys of a strip and A THRU B have a full-width row of their own', () => {
  assert.match(css, /#pult \.zug \.fxzuweisung \{ grid-row: 7; grid-column: 1 \/ -1;/);
  assert.match(css, /#pult \.zug \.xzuweisung \{ grid-row: 8; grid-column: 1 \/ -1; \}/);
});

test('STRIP in the flat player makes the band higher by the strip row, so the clip cells keep theirs (with and without a riser open)', () => {
  const build = fs.readFileSync(path.join(PUBLIC, 'page_build.css'), 'utf8');
  assert.match(build, /@media \(max-height: 1150px\) \{ body:not\(\.studio\) #pult\.band-flach:has\(\.loopdeck\.mit-strip\) \{ --band-strip: 50px; \} \}/, 'only on a low screen');
  const rules = build.split('\n').filter((l) => l.includes('#pult.band-flach') && l.includes('--band-hoehe:'));
  assert.ok(rules.length >= 4 && rules.every((l) => l.includes('var(--band-strip, 0px)')), 'every band height counts the strip');
});

test('the loop deck head keeps each key on one line and wraps as a whole', () => {
  assert.match(loopCss, /\.ld-deckname, \.ld-r, \.ld-stopall, \.ld-clear, \.ld-set, \.ld-oeffnen \{ white-space: nowrap; \}/);
  assert.match(loopCss, /\.ld-kopfzeile \{ flex-wrap: wrap;/);
});
