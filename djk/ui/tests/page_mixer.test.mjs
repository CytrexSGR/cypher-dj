// Container core U4: the mixer row shows the four container strips A..D, each in the cell of its place. U2: the strips are built from the pult table (page_build.js),
// the page computes no plan; the strips keep their template and core lines.
import { liesApp } from './helpers/app_source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere } from './helpers/pages_mock.mjs';
import { ZIELE } from '../public/curves.js';
import { CONTAINER } from '../public/kanaele.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (n) => fs.readFileSync(path.join(PUBLIC, n), 'utf8');
const app = liesApp(), html = lies('index.html'), css = lies('style.css');

const vorlage = html.slice(html.indexOf('<template id="zug-vorlage">'), html.indexOf('</template>', html.indexOf('<template id="zug-vorlage">')));
const TEILE = [...vorlage.matchAll(/data-teil="([^"]+)"/g)].map((m) => m[1]);
/** the container strips of the built page: path, row and column of the grid cell */
installiere({ html });
const zuege = [...document.querySelectorAll('.zug[data-kanalzug]')].filter((z) => !z.classList.contains('bus') && z.attrs['data-mix-zeile'])   // the shown bank
  .map((z) => ({ pfad: z.attrs['data-kanalzug'], zeile: z.attrs['data-mix-zeile'], spalte: z.attrs['data-mix-spalte'], deck: z.attrs['data-deck'] }));

test('the strip template carries fader, trim, EQ, filter, PFL and the crossfader side', () => {
  for (const t of ['fader', 'trim', 'eq/hoch', 'eq/mitte', 'eq/tief', 'filter', 'pfl', 'xseite']) assert.ok(TEILE.includes(t), t);
});

test('the four container strips sit in the cells of places 1..4: A and C left of the middle, B and D right of it', () => {
  assert.deepEqual(zuege.map((z) => z.pfad).sort(), CONTAINER.slice(0, 4).map((c) => c.pfad).sort(), 'one strip per place of the first bank');
  zuege.sort((a, b) => CONTAINER.findIndex((c) => c.pfad === a.pfad) - CONTAINER.findIndex((c) => c.pfad === b.pfad));
  assert.deepEqual(zuege.map((z) => [z.zeile, z.spalte]), [['1', '2'], ['1', '4'], ['2', '2'], ['2', '4']]);
  assert.deepEqual(zuege.filter((z) => z.deck).map((z) => [z.deck, z.pfad]), [['1', 'deck/1'], ['2', 'deck/2']], 'the strips of the players keep their data-deck');
  for (const z of zuege) for (const t of TEILE) assert.ok(ZIELE.has(`${z.pfad}/${t}`), `${z.pfad}/${t} is a control target`);
  // the middle column has no cell in index.html: page_build.js writes it from the page model
  const zelle = (q) => { const e = document.querySelector(q); return [e.attrs['data-mix-zeile'], e.attrs['data-mix-spalte']]; };
  assert.deepEqual([zelle('#mischer .mitte'), zelle('#fxmitte')], [['1', '3'], ['2', '3']]);
  assert.doesNotMatch(html, /data-mix-(zeile|spalte)/);
});

test('the page computes no mixer plan: no plan function, no data-mix write, no loop deck output write, no L1/L2 strip', () => {
  assert.doesNotMatch(app, /mixerPlan|wendeMixerAn|zugKnoten|mixAussen|mixZeile|mixSpalte/);
  assert.doesNotMatch(app, /\/loopdeck\/plaetze/);
  assert.doesNotMatch(html, /data-boxzug/);
});

test('the DJ view lets the strips take cells of the page grid around a fixed middle column (master, beat FX), the crossfader below, the Studio view is untouched', () => {
  assert.match(css, /body:not\(\.studio\) #mischer, body:not\(\.studio\) #mischer-unten \{ display: contents; \}/);
  assert.match(css, /body:not\(\.studio\) #pult \{ grid-template-columns: minmax\(0, 1fr\) var\(--zug\) var\(--mitte\) var\(--zug\) minmax\(0, 1fr\);/);
  assert.doesNotMatch(css, /data-mix-aussen/, 'the outer strip columns are gone: the four strips always fit the five columns');
  // U2: one rule for every strip and the middle column, from the field of the page model (row 1 of the desk is the closed-set banner, --versatz the bank row)
  assert.match(css, /:is\(\.zug, \.mitte, \.fxmitte\):not\(\.bank-aus\) \{ grid-row: calc\(var\(--feld-zeile\) \* 2 \+ var\(--versatz, 0\)\) \/ span 2; grid-column: var\(--feld-spalte\); \}/);
  assert.match(css, /\.xfader \{ grid-area: calc\(6 \+ var\(--versatz, 0\)\) \/ 2 \/ calc\(7 \+ var\(--versatz, 0\)\) \/ -2;/);
  assert.match(html, /<div class="fxmitte" id="fxmitte"/);
  assert.doesNotMatch(css, /body\.studio #pult/, 'the SESSION view and its rule that hid the desk are gone');
  assert.doesNotMatch(css, /body\.studio #mischer-unten/);
});

test('the strip heads name the container letter and the type: the strip of place N is found by its container path', () => {
  const f = app.slice(app.indexOf('function zeigeZugKoepfe('), app.indexOf('// The one entry point'));
  assert.match(f, /\.zug\[data-kanalzug="\$\{pfadVonPlatz\(n\)\}"\] \.zugname/);
  assert.match(f, /zugKopf\(zustand\.plaetze, n\)/);
  assert.doesNotMatch(f, /innerHTML|cloneNode|createElement/);
});

test('DJ view: strips and master keep the library-open height; a collapsed library does not stretch the faders', () => {
  assert.match(css, /--zug-hoehe-max:\s*360px/);
  const regel = css.match(/body:not\(\.studio\) #pult \.zug, body:not\(\.studio\) #pult \.mitte \{([^}]*)\}/);
  assert.ok(regel, 'one rule caps strips and master');
  assert.match(regel[1], /align-self:\s*start/);
  assert.match(regel[1], /max-height:\s*var\(--zug-hoehe-max\)/);
});
