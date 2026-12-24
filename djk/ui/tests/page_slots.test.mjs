// DJ view places (container core U3): the page grid cells, the type switch and the places read from lage.plaetze. The page is not run here (seite_plaetze_senden
// runs it); like page_decks.test.mjs this reads the page sources and index.html and style.css.
import { liesApp } from './helpers/app_source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zugKopf, typenVon } from '../public/slots.js';
import { pultPlaceNumbers } from '../public/pult.js';
import { installiere } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (n) => fs.readFileSync(path.join(PUBLIC, n), 'utf8');
const app = liesApp(), html = lies('index.html'), css = lies('style.css');
const funktion = (name) => { const a = app.indexOf(`function ${name}(`); assert.ok(a >= 0, name); return app.slice(a, app.indexOf('\n}\n', a) + 3); };

test('one head per place with its type switch: the buttons in the order of PLATZ_TYPEN, no node of a loop deck place', () => {
  // U2: the heads are built from the pult table (page_build.js), none are in index.html
  assert.doesNotMatch(html, /data-platz-kopf|data-platz-typ/);
  installiere({ html });
  for (const n of pultPlaceNumbers) {
    const kopf = document.querySelector(`.platzkopf[data-platz-kopf="${n}"]`);
    assert.ok(kopf, `head ${n}`);
    assert.deepEqual([...kopf.querySelectorAll('[data-platz-typ]')].map((b) => b.attrs['data-platz-typ']), typenVon(n), `the keys of head ${n}`);
  }
  assert.equal(document.querySelectorAll('[data-platz-typ]').length, pultPlaceNumbers.reduce((s, n) => s + typenVon(n).length, 0));
  assert.equal(document.querySelectorAll('[data-platz-typ="remix"], [data-platz-typ="loops2"]').length, 0, 'Remix is an effect with its own window, a second loop deck is a second loops entry');
  assert.match(html, /data-remix-oeffnen/);
  assert.match(html, /<section id="platz-remix"[^>]*>[\s\S]*?class="remix-ziele"[\s\S]*?class="remix-feld"/);
  assert.doesNotMatch(html, /id="platz-loops2?"/, 'the two loop deck places are gone');
  assert.equal(document.querySelectorAll('#loop-player .loopdeck[data-player="1"]').length, 1, 'the one loop player sits in the player band');
});

test('the CSS gives the four cells by data-platz, beats the id rules, and leaves the Studio view alone', () => {
  // U2: the places sit in the side columns of the page model (platz_mini.js ordneSpalten), no cell per data-platz in the CSS any more
  assert.doesNotMatch(css, /\[data-platz="\d"\] \{ grid-area/);
  assert.match(css, /body:not\(\.studio\) \.platz-aus, \.bank-aus \{ display: none !important; \}/);
  assert.doesNotMatch(css, /body\.studio \.platzkopf/);
  assert.doesNotMatch(css, /body\.live-offen #pult/);
  assert.doesNotMatch(css, /body\.studio #pult/, 'no view hides the desk any more (the SESSION view with the id studio is gone)');
});

test('applying lage.plaetze only changes attributes of the existing nodes (no rebuild)', () => {
  for (const name of ['wendePlaetzeAn', 'ordneKnoten']) assert.doesNotMatch(funktion(name), /innerHTML|cloneNode|createElement|replaceChildren|\.remove\(\)/, name);
  assert.match(funktion('wendePlaetzeAn'), /ordneKnoten\(\);/);
  assert.match(app, /^bindePlaetze\(\);$/m);
  assert.match(funktion('bindePlaetze'), /wendePlaetzeAn\(\);[\s\S]*holeLage\(\);/);
});

test('a Track place N plays deck N: the node of place N is the section of deck N and nothing offers a deck choice', () => {
  assert.match(app, /track: \(n\) => \$\(`\.deck\[data-deck="\$\{playerVon\(n\)\}"\]`\),/);
  assert.doesNotMatch(html, /data-platz-deck|deckwahl/);
  assert.match(funktion('kopfText'), /zustand\.decks\[n\]/);
});

test('a switch asks the silence rule first, a refusal keeps the head and saves nothing', () => {
  const f = funktion('wechsle');
  assert.match(f, /still\(zustand\.plaetze, platz, zustand\.regler\)/);
  assert.ok(f.indexOf('still(') < f.indexOf("fetch('/plaetze'"), 'the page asks first');
  assert.match(f, /if \(!r\.ok\) \{ melde\(.*zeigePlaetze\(\); return; \}/);
  assert.ok(f.indexOf('if (!r.ok)') < f.indexOf('await holeLage()'), 'the head follows /lage, not the answer');
  assert.match(funktion('zeigePlaetze'), /close it to switch/);
});

test('the places follow the state: the heads refresh on every row, deck and live change', () => {
  for (const name of ['zeigeWert', 'zeigeDeck', 'zeichneLive']) assert.match(funktion(name), /zeigePlaetzeSpaeter\(\);/, name);
});

test('the Remix plate: node, shown by the Remix window and not by a place, and the panel through the knob rows of fx/3 (FX3)', () => {
  assert.match(funktion('wendePlaetzeAn'), /if \(remixFenster\) \{ const r = \$\('#platz-remix'\); r\.hidden = false;/);
  assert.doesNotMatch(funktion('wechsle'), /typSperre/, 'Remix is not a place type, so no place switch is locked by it');
  assert.match(funktion('remixPanelBauen'), /baueFrontplatte\(feld, \{ panel: info\.panel, regler: info\.regler, adapter: remixAdapter, breit: true \}\)/);
  assert.match(app, /const fx3Adapter = kanalAdapter\(FX3_PLATZ\)/);
  assert.match(css, /#platz-remix \.remix-feld \{[^}]*overflow: hidden/);   // nothing scrolls: the plate is scaled into the place
  assert.match(funktion('remixEinpassen'), /platte\.style\.zoom = String\(Math\.max\(0\.3, z\)\)/);
  assert.doesNotMatch(css, /body\.studio #platz-remix/);   // no view hides the desk any more
});

test('the head names the strip: container letter and type', () => {
  const p = [{ typ: 'seq', gruppe: 'g1' }, { typ: 'track' }, { typ: 'strudel', gruppe: 'g2' }, { typ: 'leer' }];
  assert.deepEqual([1, 2, 3, 4].map((n) => zugKopf(p, n)), ['A seq', 'B track', 'C strudel', 'D empty']);
  assert.match(funktion('zeigeZugKoepfe'), /zugKopf\(zustand\.plaetze, n\)/);
});

test('the page keeps no layout: no storage key, no place channel, no crossfader write', () => {
  assert.doesNotMatch(app, /djk-plaetze|platz\/kanal|platzKanal|plaetze_alt/);
  const block = funktion('wendePlaetzeAn') + funktion('wechsle') + funktion('holeLage');
  assert.doesNotMatch(block, /localStorage|\/regler|xseite|deckPost|proj\/aendern/);
});
