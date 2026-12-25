// Loop deck pop-up: an overlay above the DJ view that shows one loop deck large (columns, scene column, clip editor, devices). DOM stand-in,
// fake fetch, fake event stream; never touches a studio port. `removeEventListener` is a no-op on the stand-in, so the leak checks use a counting document.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { PLAYER_HTML, ruhe, zelle, lauf0, player, standVon, view } from './helpers/player_fixture.mjs';

const HTML = `<body><div id="meldung"></div>${PLAYER_HTML}</body>`;
const zellen = () => [zelle(1), null, zelle(3), null, null, null, null, null];
const ldStand = () => standVon(player(() => ({ zellen: zellen() }), { raster: 'takt' }));
const sSpalte = (nr) => ({ spur_id: `s${nr}`, kurz: `L${nr}`, name: `Loop ${nr}`, art: 'audio', track: nr, zellen: zellen(), lauf: lauf0() });
const sStand = () => ({ raster: 'takt', szenen: Array.from({ length: 8 }, () => ({})), beat: 17.5, bpm: 128,
  container: [{ buchstabe: 'L', typ: 'loops', name: 'Loop player', spalten: [1, 2, 3, 4, 5, 6, 7, 8].map(sSpalte) }] });

const posts = (url) => attrappe.anrufe.filter((c) => c.url === url && c.methode === 'POST');
const sicht = () => document.body.querySelectorAll('.ldg-overlay');
const deckKnoten = () => view();

// A document that counts what is added and removed, and calls the keydown listeners itself.
function zaehlDokument() {
  const liste = new Set();
  return { liste, addEventListener: (art, f) => { if (art === 'keydown') liste.add(f); }, removeEventListener: (art, f) => { if (art === 'keydown') liste.delete(f); },
    taste: (key, ziel = document.body) => { for (const f of [...liste]) f({ key, target: ziel, preventDefault() {}, stopPropagation() {} }); } };
}

async function start(extra = {}) {
  const a = installiere({ html: HTML, antworten: {
    'GET /loopdeck/stand': () => ({ j: ldStand() }), 'GET /session/stand': () => ({ j: sStand() }),
    'POST /session/start': { j: { ok: true } }, 'POST /session/stopp': { j: { ok: true } }, 'POST /loopdeck/szene': { j: { ok: true } },
    'POST /loopdeck/raster': { j: { ok: true } }, 'POST /loopdeck/stopp': { j: { ok: true } }, ...extra } });
  const place = await import('../public/loopdeck/view.js');
  const gm = await import('../public/loopdeck/gross.js');
  place.zuruecksetzen();
  place.zeigeLoopPlayer();
  await ruhe();
  const dok = zaehlDokument();
  const gross = gm.bindeLoopdeckGross({ dokument: dok, aendere: async () => true, spurAendern() {}, projekt: () => null, holeJson: async () => ({ status: 0, j: null }), beatVon: () => null });
  place.setzeGrossHaken((anker) => gross.oeffne(anker));
  return { a, place, gross, dok };
}
const knopf = () => deckKnoten().querySelector('.ld-gross');

test('the player head has a ⤢ button with the title; a click opens the pop-up', async () => {
  await start();
  const b = knopf();
  assert.equal(b.textContent, '⤢');
  assert.equal(b.title, 'Open the loop player large: cells, strips and the clip editor');
  assert.equal(sicht().length, 0);
  b.click(); await ruhe();
  assert.equal(sicht().length, 1);
  assert.equal(document.body.querySelector('.ldg-panel').getAttribute('aria-label'), 'Loop player');
});

test('a double click on the player name opens it too', async () => {
  await start();
  deckKnoten().querySelector('.ld-deckname').dispatch('dblclick'); await ruhe();
  assert.equal(sicht().length, 1);
});

test('Esc closes, focus returns to the button; the x button closes the same way', async () => {
  const { dok } = await start();
  const b = knopf();
  b.click(); await ruhe();
  dok.taste('Escape');
  assert.equal(sicht().length, 0);
  assert.equal(attrappe.aktiv, b, 'focus is back on the button');
  assert.equal(attrappe.fokusAufrufe.at(-1).opt?.preventScroll, true);
  b.click(); await ruhe();
  document.body.querySelector('.ldg-zu').click();
  assert.equal(sicht().length, 0);
  assert.equal(attrappe.aktiv, b);
});

test('content: head, eight voll columns of eight cells with a now-playing strip, eight scene buttons, CLIP and DEVICES tabs', async () => {
  await start();
  knopf().click(); await ruhe();
  const w = document.body.querySelector('.ldg-overlay');
  assert.equal(w.querySelector('.ldg-kopf .bu').textContent, 'L');
  assert.equal(w.querySelector('.ldg-kopf .art').textContent, 'LOOPS');
  assert.equal(w.querySelector('.ldg-kopf .gn').textContent, 'Loop player');
  assert.deepEqual(w.querySelectorAll('.ldg-kopf .ld-r').map((b) => b.textContent), ['1/4', '1/2', '1', 'BAR', '4']);
  assert.ok(w.querySelector('.ld-r[data-raster="takt"]').classList.contains('an'), 'the grid comes from the player view');
  assert.equal(w.querySelector('[data-stopp-alle]').textContent, 'STOP ALL');
  const spalten = w.querySelectorAll('.spalte[data-variante="voll"]');
  assert.equal(spalten.length, 8);
  for (const s of spalten) { assert.equal(s.querySelectorAll('.zelle').length, 8); assert.equal(s.querySelectorAll('.jetzt').length, 1); }
  assert.equal(w.querySelectorAll('.ldg-szenen .ld-szene').length, 8);
  assert.deepEqual(w.querySelectorAll('.dtab').map((b) => b.textContent), ['CLIP', 'DEVICES']);
  assert.ok(w.querySelector('#session-unten'), 'the bottom area keeps the id the dock and editor styles use');
});

test('a player with the standard group name LOOPS is named once in the head', async () => {
  await start({ 'GET /session/stand': () => { const s = sStand(); s.container[0].name = 'LOOPS'; return { j: s }; } });
  knopf().click(); await ruhe();
  const w = document.body.querySelector('.ldg-overlay');
  assert.equal(w.querySelector('.ldg-kopf .art').hidden, true, 'no "L LOOPS LOOPS"');
  assert.equal(w.querySelector('.ldg-kopf .gn').textContent, 'LOOP PLAYER');
});

test('the HALL and DLY names under a track of the large view are the doors to the return pictures, as in the small view', async () => {
  await start();
  knopf().click(); await ruhe();
  const namen = document.body.querySelector('.ldg-overlay').querySelector('.spalte').querySelectorAll('.zug-name');
  assert.deepEqual(namen.filter((n) => n.dataset.wetArt).map((n) => [n.textContent, n.dataset.wetArt, n.dataset.wetOwner, n.classList.contains('wet-open')]),
    [['HALL', 'hall', 'loopdeck', true], ['DLY', 'delay', 'loopdeck', true]]);
});

test('starting a cell posts what SESSION posted; a column STOP too', async () => {
  await start();
  knopf().click(); await ruhe();
  const w = document.body.querySelector('.ldg-overlay');
  w.querySelectorAll('.spalte')[1].querySelector('.zelle[data-zelle="3"] .go').click(); await ruhe();
  assert.deepEqual(posts('/session/start').at(-1).koerper, { spur_id: 's2', zelle: 3 });
  w.querySelectorAll('.spalte')[7].querySelector('.stopp').click(); await ruhe();
  assert.deepEqual(posts('/session/stopp').at(-1).koerper, { spur_id: 's8' });
});

test('a scene button posts /loopdeck/szene with the row', async () => {
  await start();
  knopf().click(); await ruhe();
  document.body.querySelectorAll('.ldg-szenen .ld-szene')[4].click(); await ruhe();
  assert.deepEqual(posts('/loopdeck/szene').at(-1).koerper, { zeile: 5 });
});

test('the head grid select and STOP ALL post for the player', async () => {
  await start();
  knopf().click(); await ruhe();
  document.body.querySelector('.ldg-kopf .ld-r[data-raster="1"]').click(); await ruhe();
  assert.deepEqual(posts('/loopdeck/raster').at(-1).koerper, { raster: '1' });
  document.body.querySelector('.ldg-kopf [data-stopp-alle]').click(); await ruhe();
  assert.deepEqual(posts('/loopdeck/stopp').at(-1).koerper, {});
});

test('selecting a filled cell shows it in the CLIP editor', async () => {
  await start();
  knopf().click(); await ruhe();
  const w = document.body.querySelector('.ldg-overlay');
  assert.equal(w.querySelectorAll('.pr-titel').length, 0);
  w.querySelectorAll('.spalte')[2].querySelectorAll('.zelle')[0].dispatch('click'); await ruhe();
  assert.equal(w.querySelector('.pr-titel').textContent, 'L3 · cell 1');
});

test('open and close twice leaves no listener and no node behind', async () => {
  const { dok } = await start();
  const vor = dok.liste.size;
  for (let i = 0; i < 2; i++) {
    knopf().click(); await ruhe();
    assert.equal(dok.liste.size, vor + 1, 'one key listener while open');
    assert.equal(sicht().length, 1);
    dok.taste('Escape'); await ruhe();
    assert.equal(dok.liste.size, vor, 'closed: the listener is gone');
    assert.equal(sicht().length, 0);
  }
  assert.equal(document.body.querySelectorAll('.ldg-panel').length, 0);
});

test('a second open keeps the one pop-up', async () => {
  const { gross } = await start();
  knopf().click(); await ruhe();
  const erste = document.body.querySelector('.ldg-panel');
  gross.oeffne(knopf()); await ruhe();
  assert.equal(sicht().length, 1);
  assert.equal(document.body.querySelector('.ldg-panel'), erste);
});

test('a session event updates the open column in place', async () => {
  const { gross } = await start();
  knopf().click(); await ruhe();
  const w = document.body.querySelector('.ldg-overlay');
  const vor = w.querySelectorAll('.spalte')[0];
  gross.ereignis('session', { spur_id: 's1', lauf: { ...lauf0(), zelle: 1, ab_beat: 16 } }); await ruhe();
  assert.equal(w.querySelectorAll('.spalte')[0], vor, 'same node');
  assert.ok(w.querySelectorAll('.spalte')[0].querySelectorAll('.zelle')[0].classList.contains('spielt'));
});

test('the player view keeps working while the pop-up is open', async () => {
  const { a } = await start();
  knopf().click(); await ruhe();
  const vor = posts('/loopdeck/szene').length;
  deckKnoten().querySelectorAll('.ld-szene')[1].click(); await ruhe();
  assert.equal(posts('/loopdeck/szene').length, vor + 1);
  assert.deepEqual(posts('/loopdeck/szene').at(-1).koerper, { zeile: 2 });
  assert.equal(sicht().length, 1, 'the pop-up is still there');
  assert.ok(a);
});
