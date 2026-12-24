// The Strudel head no longer has an export row of its own: the mixer strips and the master carry the → L 1 2 3 4 rows (data-kanal-export).
// REC stays: it records DRUMS (erz/1) into a new library loop and loads nothing into a loop deck.
import { liesApp } from './helpers/app_source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const rec = fs.readFileSync(path.join(PUBLIC, 'loop_rec_view.js'), 'utf8');
const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
const app = liesApp();

test('the Strudel header keeps the length chips and REC, and has no export row', () => {
  const strudel = html.slice(html.indexOf('id="deck-c"'), html.indexOf('class="instanzen"'));
  assert.match(strudel, /id="rec-knopf"/);
  assert.match(strudel, /class="reclaenge chip-gruppe"/);
  assert.doesNotMatch(strudel, /data-recziel|data-nachdeck|data-nachspur|class="nachbox"|recziel/);
  assert.doesNotMatch(css, /\.recziel/);
});

test('ganzeTakte, recZiel and the sum route are gone from the REC module', () => {
  assert.doesNotMatch(rec, /ganzeTakte|recZiel|zeigeZiel|ladeLoopInSpur|data-recziel|data-nachdeck|summe/);
  assert.doesNotMatch(rec, /wechsleExportDeck|beiExportAenderung|exportZiel|loopdeckAnzahl/);
});

test('REC sends { aktion: rec, beats, name } without summe or quelle and loads nothing afterwards', () => {
  assert.match(rec, /const koerper = \{ aktion: 'rec', beats, name \};/);
  assert.match(rec, /\$\('#rec-knopf'\)\.addEventListener\('click', starteRec\)/);
  assert.doesNotMatch(rec, /quelle:|summe/);
  const ende = rec.slice(rec.indexOf('export function recEnde'), rec.indexOf('// The length chips'));
  assert.doesNotMatch(ende, /ladeLoop|ladeInDeck/);
  assert.ok(app.length > 0);
});

test('the LOOPS tab still loads into a loop deck cell', () => {
  assert.match(rec, /baueZielKnoepfe\(\{ inhalt: \(\) => \(\{ loop: l\.name \}\)/);
});
