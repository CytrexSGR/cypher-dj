// Places plan, slice 1 task 3: the page deck code works over a list of N decks. The page is not run here (the browser check of the task covers
// the running page); like live_page.test.mjs this reads app.js, index.html and style.css, and runs the pure parts.
import { liesApp } from './helpers/app_source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DECKS } from '../public/curves.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const lies = (n) => fs.readFileSync(path.join(PUBLIC, n), 'utf8');
const app = liesApp(), html = lies('index.html'), css = lies('style.css');
const funktion = (name) => {   // body of a top-level function of app.js, up to the next top-level line that is not part of it
  const a = app.indexOf(`function ${name}(`);
  assert.ok(a >= 0, `function ${name}`);
  const b = app.indexOf('\n}\n', a);
  return app.slice(a, b + 3);
};

test('the page builds a section for every deck of DECKS (1 to 4) and a channel strip for decks 1 and 2 only', () => {
  assert.deepEqual(DECKS, [1, 2, 3, 4]);
  // U2: index.html holds none of them, page_build.js makes one section per player of the pult table and a strip per place (data-deck only on deck places)
  assert.doesNotMatch(html, /<section class="deck"/);
  assert.doesNotMatch(html, /class="zug" data-/);
  const bau = lies('page_build.js');
  assert.match(bau, /for \(const n of pultPlayerNumbers\)/);
  assert.match(bau, /pultPlaceKinds\[platz - 1\] === 'deck'\) z\.dataset\.deck/);
  assert.match(funktion('baueDecks'), /for \(const n of DECKS\)/);
  assert.match(funktion('baueDecks'), /\.deck\[data-deck="\$\{n\}"\]/);
  assert.match(funktion('baueDecks'), /for \(const c of CONTAINER\) baueZug\(\$\(`\.zug\[data-kanalzug="\$\{c\.pfad\}"\]`\), c\.pfad\)/, 'the strips are the container strips');
});

test('the built deck sections start hidden until a place shows them; the hidden rule beats the layout rules', () => {
  assert.match(lies('page_build.js'), /'data-platz-body': 'track', hidden: true/);   // ordneKnoten (slots_view.js) shows the ones a Track place holds
  assert.match(css, /\.deck\[hidden\], \.zug\[hidden\] \{ display: none !important; \}/);
  // decks 3 and 4 have no channel strip anywhere on the page (Andreas 2026-11-15); #mischer-unten keeps the middle column, the strips of the pad places are built into it
  assert.doesNotMatch(html, /class="zug" data-deck="[34]"/);
  assert.match(html, /id="mischer-unten"[\s\S]*?id="fxmitte"/);
});

test('nothing in app.js compares a deck number against 2, and DECK3 is not a special case any more', () => {
  assert.doesNotMatch(app, /\bDECK3\b/);
  assert.doesNotMatch(app, /\bf\.deck\s*<=\s*2\b/);
  assert.doesNotMatch(app, /\bdeck\s*(?:<=|<|===|!==)\s*2\b/);
  assert.doesNotMatch(app, /\[1, 2, DECK3\]|zeigeDeck\(1\); zeigeDeck\(2\)/);
});

test('a deck state message updates the section of the deck, shown or hidden (places plan task 16: the deck 3 bar is gone)', () => {
  const z = app.slice(app.indexOf("case '/zustand/deck':"), app.indexOf("case '/e/fx':"));
  assert.match(z, /if \(deckAnsicht\[f\.deck\]\) zeigeDeck\(f\.deck\);/);
  assert.match(z, /\/e\/hotcue': if \(deckAnsicht\[f\.deck\]\) holeHotcues/);
  assert.match(z, /\/e\/raster': if \(deckAnsicht\[f\.deck\]\) holeRaster/);
  const g = app.slice(app.indexOf("case '/e/geladen':"), app.indexOf("case '/q':"));
  assert.match(g, /if \(deckAnsicht\[f\.deck\]\) zeigeDeck\(f\.deck\);/);
  assert.match(app, /DECKS\.forEach\(zeigeDeck\); pruefeLiveSpaeter\(0\)/, 'a (re)connect redraws every deck');
});

test('the deck 3 bar is gone: no bar code, no STREIFEN_DECKS, and the deck section carries SYNC', () => {
  assert.doesNotMatch(app, /STREIFEN_DECKS|baueStreifen|zeigeStreifen|streifenPost/);
  assert.doesNotMatch(html, /id="deck-3"|deckstreifen|data-deck3/);
  assert.doesNotMatch(css, /#deck-3/);
  assert.match(html, /<button class="taste sync tb tb-gross tb-sync" data-sync /);
  assert.match(app, /\$\('\[data-sync\]', d\)\.addEventListener\('click', \(\) => deckPost\('\/deck\/start', \{ deck: n, ab: 'takt' \}/);
});

test('the export button state is computed per deck, for every button of that deck (bar and section)', () => {
  const f = funktion('zeigeExport');
  assert.match(f, /\$\$\(`\[data-exportloop="\$\{n\}"\]`\)/);
  assert.match(app, /for \(const n of DECKS\) zeigeExport\(n\);/);
  assert.doesNotMatch(f, /loopsPlatzDa|liveOffen/, 'the export no longer depends on a Loops place or on an open live container (loop deck P5)');
});

test('the draw loop skips hidden deck sections; the library offers LOAD for all four decks', () => {
  assert.match(app, /if \(a\.sektion\.hidden\) continue;/);
  assert.match(app, /sektion: d, lauf: new Laufansicht/);
  assert.match(app, /const LADE_DECKS = \[\.\.\.pultPlayerNumbers\];/);   // pultPlayerNumbers is [1, 2, 3, 4]: one_source_page_tables.test.mjs pins the value
});

test('an empty deck names how to open the library (newcomer test 2026-11-20: the hint led nowhere)', () => {
  assert.match(html, /data-meta>Pick a track in the library \(⤢ or G opens it\) and press LOAD</);
});

// ---------- ROLL hold keys and SLIP toggle (rollslip task 4) ----------
const ruhe = async () => { for (let i = 0; i < 10; i++) await new Promise((ok) => setImmediate(ok)); };
const DECK_HTML = '<body><div id="meldung"></div><section class="deck" data-deck="1"><span data-status></span><button class="taste play"></button>'
  + '<div data-muell></div><div data-sync></div><div data-pads></div><div data-loops></div><div data-roll></div><div data-ueber></div><div data-lauf></div>'
  + '<div data-gridwert></div><div data-gridfix></div><div data-gridset></div></section></body>';
async function rollSeite(antworten = {}) {
  const { installiere } = await import('./helpers/pages_mock.mjs');
  const a = installiere({ html: DECK_HTML, antworten: { 'POST /deck/roll': { j: { ok: true } }, 'POST /deck/slip': (k) => ({ j: { ok: true, an: k.an } }),
    'GET /deck/slip': { j: { an: false } }, ...antworten } });
  const sz = await import('../public/page_state.js'), g = await import('../public/deck_griffe.js');
  sz.deckAnsicht[1] = {};
  g.bindeDeckBedienung(1, document.querySelector('.deck[data-deck="1"]'));
  const d = document.querySelector('.deck[data-deck="1"]');
  const roll = () => a.anrufe.filter((c) => c.methode === 'POST' && c.url === '/deck/roll').map((c) => c.koerper);
  const feuer = (el, art) => { for (const f of el.listeners[art] ?? []) f({ pointerId: 1, preventDefault() {} }); };
  return { a, d, g, sz, roll, feuer, tasten: () => [...d.querySelectorAll('[data-roll] button')] };
}

test('the deck template carries a ROLL row beside LOOP and the page builds the keys 1/4, 1/2, 1, 2 and SLIP in it', async () => {
  assert.match(html, /<div class="loopreihe" data-loops><\/div>\s*<div class="rollreihe" data-roll><\/div>/);
  const { tasten } = await rollSeite();
  assert.deepEqual(tasten().map((b) => b.dataset.rolll ?? b.dataset.slip), ['0.25', '0.5', '1', '2', '']);
  assert.deepEqual(tasten().map((b) => b.textContent), ['¼', '½', '1', '2', 'SLIP']);
});

test('a ROLL key is a hold key: pointerdown posts the length at the quarter beat, pointerup posts the release once', async () => {
  const { tasten, roll, feuer } = await rollSeite();
  const viertel = tasten()[0];
  feuer(viertel, 'pointerdown'); await ruhe();
  assert.deepEqual(roll(), [{ deck: 1, laenge: 0.25, raster: 0.25 }]);
  assert.ok(viertel.classList.contains('an'), 'the held key is lit');
  feuer(viertel, 'pointerup'); feuer(viertel, 'pointerleave'); await ruhe();
  assert.deepEqual(roll(), [{ deck: 1, laenge: 0.25, raster: 0.25 }, { deck: 1, laenge: 0 }], 'one release, the leave after the up sends nothing');
  assert.ok(!viertel.classList.contains('an'));
});

test('pointercancel and leaving the key release the roll too; a key that was never pressed sends nothing', async () => {
  const { tasten, roll, feuer } = await rollSeite();
  const [, halb, eins, zwei] = tasten();
  feuer(halb, 'pointerleave'); feuer(halb, 'pointerup'); await ruhe();
  assert.deepEqual(roll(), [], 'no press, no release');
  feuer(halb, 'pointerdown'); feuer(halb, 'pointercancel'); await ruhe();
  feuer(eins, 'pointerdown'); feuer(eins, 'pointerleave'); await ruhe();
  feuer(zwei, 'pointerdown'); feuer(zwei, 'pointerup'); await ruhe();
  assert.deepEqual(roll().map((x) => x.laenge), [0.5, 0, 1, 0, 2, 0]);
});

test('a second key pressed while one is held takes over: only its release ends the roll', async () => {
  const { tasten, roll, feuer } = await rollSeite();
  const [viertel, halb] = tasten();
  const an = () => tasten().filter((b) => b.classList.contains('an')).map((b) => b.dataset.rolll);
  feuer(viertel, 'pointerdown'); feuer(halb, 'pointerdown'); await ruhe();
  assert.deepEqual(an(), ['0.5'], 'taking over darkens the first key: the page shows the one roll the core knows');
  feuer(viertel, 'pointerup'); await ruhe();
  assert.deepEqual(roll().map((x) => x.laenge), [0.25, 0.5], 'the release of the first key is not the end of the second roll');
  assert.deepEqual(an(), ['0.5'], 'the release of the first key leaves the second one lit');
  feuer(halb, 'pointerup'); await ruhe();
  assert.deepEqual(roll().map((x) => x.laenge), [0.25, 0.5, 0]);
  assert.deepEqual(an(), []);
});

test('SLIP toggles through POST /deck/slip, follows the answer of the server and reads the state back for a loaded deck', async () => {
  const { a, tasten, d } = await rollSeite();
  const slip = tasten().at(-1);
  slip.click(); await ruhe();
  assert.deepEqual(a.anrufe.filter((c) => c.url === '/deck/slip' && c.methode === 'POST').map((c) => c.koerper), [{ deck: 1, an: true }]);
  assert.ok(slip.classList.contains('an'));
  slip.click(); await ruhe();
  assert.deepEqual(a.anrufe.filter((c) => c.url === '/deck/slip' && c.methode === 'POST').map((c) => c.koerper).at(-1), { deck: 1, an: false });
  assert.ok(!slip.classList.contains('an'));
  a.antworten['GET /deck/slip'] = { j: { an: true } };
  const g = await import('../public/deck_griffe.js');
  await g.holeSlip(1);
  assert.ok(slip.classList.contains('an'), 'a reloaded page shows the slip the server remembers');
  assert.ok(d);
});

test('a refused roll or slip leaves the keys dark and says why', async () => {
  const refused = { 'POST /deck/roll': { code: 409, j: { fehler: 'kein_kernstand' } }, 'POST /deck/slip': { code: 400, j: { fehler: 'an' } } };
  const { tasten, feuer, a } = await rollSeite(refused);
  feuer(tasten()[2], 'pointerdown'); await ruhe();
  assert.ok(!tasten()[2].classList.contains('an'), 'a refused press does not light the key');
  feuer(tasten()[2], 'pointerup'); await ruhe();
  assert.deepEqual(a.anrufe.filter((c) => c.url === '/deck/roll').map((c) => c.koerper.laenge), [1], 'no release for a press that did not happen');
  tasten().at(-1).click(); await ruhe();
  assert.ok(!tasten().at(-1).classList.contains('an'));
});

test('status 4 shows ROLL on the deck, lights the roll row and is not a running LOOP', async () => {
  const { sz } = await rollSeite();
  const { zeigeDeck } = await import('../public/deck_view.js');
  const g = await import('../public/deck_griffe.js');
  assert.match(lies('deck_view.js'), /const STATUS_TEXT = \['LOADED', 'LOADED', 'PLAYING', 'LOOP', 'ROLL', 'FALLBACK'\];/);
  sz.zustand.decks[1] = { status: 4, beats_bis_ende: null };
  zeigeDeck(1);
  const d = document.querySelector('.deck[data-deck="1"]');
  assert.equal(d.querySelector('[data-status]').textContent, 'ROLL');
  assert.ok(d.querySelector('[data-status]').classList.contains('roll'));
  assert.equal(g.loopAktiv(sz.zustand.decks[1]), false, 'the roll is not the LOOP key state');
  assert.equal(g.loopAktiv({ status: 3, beats_bis_ende: null }), true);
  assert.equal(g.loopAktiv({ status: 1, beats_bis_ende: null }), true, 'an armed loop on a stopped deck is still a loop');
  sz.zustand.decks[1] = { status: 2, beats_bis_ende: 40 };
  zeigeDeck(1);
  assert.ok(!d.querySelector('[data-status]').classList.contains('roll'));
});

test('the bar counter counts the started last bar: position and total never contradict each other', async () => {
  const { sz } = await rollSeite();
  const { zeigeDeck } = await import('../public/deck_view.js');
  sz.zustand.bestand = [{ material_id: 'm1', basis_bpm: 128, fassung: 'r1', titel: 'T', quelle_bpm: 128, dauer_s: 180, beats: 383, erste_eins_quell_beat: 0 }];
  sz.deckAnsicht[1].id = 'm1|128|r1';   // its wave is loaded: this page has no canvas to draw one on
  const d = document.querySelector('.deck[data-deck="1"]');
  for (const k of ['titel', 'meta', 'bar', 'von', 'rest']) { const e = document.createElement('span'); e.setAttribute(`data-${k}`, ''); d.append(e); }
  const at = (quell_beat) => {
    sz.zustand.decks[1] = { status: 2, material_id: 'm1', basis_bpm: 128, fassung: 'r1', quell_beat, beats_bis_ende: 383 - quell_beat };
    zeigeDeck(1);
    return [d.querySelector('[data-bar]').textContent, d.querySelector('[data-von]').textContent];
  };
  assert.deepEqual(at(382), ['96.3', '/ 96']);
  assert.deepEqual(at(384.5), ['96.3', '/ 96'], 'past the end the counter stays on the last beat');
});

// ---------- crate selection line (rollslip task 20) ----------
test('the deck template carries a hidden crate line in the deck header, before the status', () => {
  assert.match(html, /<span class="kistezeile" data-kiste hidden><\/span>\s*<span class="status" data-status>/);
  assert.match(css, /\.kistezeile \{/);
});

test('a /e/kiste_wahl event from the server goes to zeigeKiste, and the text is "Crate <i+1>/<n>: <title>"', async () => {
  const strom = lies('stream.js');
  assert.match(strom, /case '\/e\/kiste_wahl': zeigeKiste\(f\); break;/);
  const { kisteText } = await import('../public/messages.js');
  assert.equal(kisteText({ index: 2, n: 12, titel: 'Night Shift' }), 'Crate 3/12: Night Shift');
  assert.equal(kisteText({ index: 0, n: 1, titel: null, material_id: 'abc123' }), 'Crate 1/1: abc123', 'the material id stands in for a missing title');
  assert.equal(kisteText({ index: 0, n: 0, titel: null }), 'Crate empty', 'no entry: no position');
});
