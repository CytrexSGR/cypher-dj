// Strudel place -> loop deck: the row "LOOP 1 1 2 3 4  LOOP 2 1 2 3 4" records the Strudel sum (erz/1+2+3) and loads it into a loop deck track.
import { liesApp } from './helpers/app_source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const rec = fs.readFileSync(path.join(PUBLIC, 'loop_rec_view.js'), 'utf8');
const ansicht = fs.readFileSync(path.join(PUBLIC, 'loopdeck', 'view.js'), 'utf8');
const app = liesApp();

test('the Strudel header has LOOP -> with one target button and four track buttons in the REC row', () => {
  const strudel = html.slice(html.indexOf('id="deck-c"'), html.indexOf('class="instanzen"'));
  assert.match(strudel, /<label class="nachbox"[^>]*>LOOP →<\/label>/);
  assert.equal([...strudel.matchAll(/data-nachdeck/g)].length, 1);
  assert.deepEqual([...strudel.matchAll(/data-recziel="(\d:\d)"/g)].map((m) => m[1]), ['1:1', '1:2', '1:3', '1:4']);
  assert.ok(strudel.indexOf('id="rec-knopf"') < strudel.indexOf('data-recziel'), 'the row comes after REC');
});

test('P6: the Strudel row uses the row class of the SEQ row, has no second arrow and no key rule of its own', () => {
  const strudel = html.slice(html.indexOf('id="deck-c"'), html.indexOf('class="instanzen"'));
  assert.match(strudel, /<div class="recziel nachzeile"/);
  assert.doesNotMatch(strudel, /reczieltext/, 'the lone arrow in front of LOOP -> is gone');
  assert.match(strudel, /<label class="nachbox" title="Record the Strudel sum/);
  assert.match(fs.readFileSync(path.join(PUBLIC, 'seq_export.js'), 'utf8'), /el\('div', 'sq-nach nachzeile'\)/);
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  assert.match(css, /\.cuewahl button, \.nachzeile button \{/);
  assert.doesNotMatch(css, /\.recziel button/);
});

test('the deck part of each data-recziel follows the export target', () => {
  assert.match(rec, /beiExportAenderung\(/);
  assert.match(rec, /wechsleExportDeck/);
  assert.match(rec, /exportZiel\(\)\.deck/);
});

test('whole bars: ganzeTakte rounds the beats up to bars, only the loop deck route uses it', () => {
  // the page module needs a DOM: take the function from its source
  const m = rec.match(/export const ganzeTakte = (\(beats, n\) => [^;\n]+);/);
  assert.ok(m, 'ganzeTakte is exported');
  const ganzeTakte = new Function(`return ${m[1]}`)();
  assert.equal(ganzeTakte(1, 4), 4);
  assert.equal(ganzeTakte(8, 4), 8);
  assert.equal(ganzeTakte(4, 3), 6);
  assert.match(rec, /const beats = summe \? ganzeTakte\(recBeats, proTaktJetzt\(\)\) : recBeats/);
});

test('a click records the sum for the chosen length and the finished loop goes into the track', () => {
  assert.match(rec, /starteRec\(true, \{ deck, spur \}\)/);
  assert.match(rec, /\{ aktion: 'rec', beats, name, summe: 1 \}/);
  assert.match(rec, /if \(ziel && ok === true\) ladeLoopInSpur\(ziel\.deck, ziel\.spur, name\)/);
  assert.match(rec, /\$\('#rec-knopf'\)\.addEventListener\('click', \(\) => starteRec\(false, null\)\)/);   // plain REC stays erz/1
  assert.match(ansicht, /'\/loopdeck\/laden', \{ deck: nr, spur, quelle: \{ loop: name \} \}/);   // no cell: the server takes the first empty one
  assert.ok(app.length > 0);
});
