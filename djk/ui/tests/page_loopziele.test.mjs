// The one load target: the TARGET line, the single LOAD button per row (load / replace / gapless swap), selection by click and Esc, the CLEAR button and the Delete key. DOM stand-in, fake fetch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { El, installiere } from './helpers/pages_mock.mjs';
import { PLAYER_HTML, ruhe, zelle, lauf0, leereZellen, player, standVon, view, zk } from './helpers/player_fixture.mjs';
import { zielLang } from '../public/loopdeck/model.js';

const HTML = `<body><div id="meldung"></div><div data-tabelle="loops" hidden><div id="ziel-zeile-loops"></div><table><tbody id="loopliste"></tbody></table></div>${PLAYER_HTML}</body>`;
// per track: the filled rows (1-based) and the playing row
const stand = (gefuellt = {}, spielt = {}) => standVon(player((n) => ({
  zellen: leereZellen().map((_, i) => ((gefuellt[n] ?? []).includes(i + 1) ? zelle(i + 1) : null)), lauf: { ...lauf0(), zelle: spielt[n] ?? null } })));
let tauschAntwort = { j: { ok: true } };   // a test can make the server refuse the swap
const ALLE = [1, 2, 3, 4, 5, 6, 7, 8];
const posts = (a) => a.anrufe.filter((c) => c.methode === 'POST');
const knoepfe = () => document.querySelectorAll('#loopliste button.laden');
const zeile = () => document.querySelector('#ziel-zeile-loops').textContent;
const wo = (track, zelle) => zielLang({ track, zelle });

async function start(s) {
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.elemente; }, configurable: true });
  const a = installiere({ html: HTML, antworten: { 'GET /loops': { j: [{ name: 'drums-a', beats: 8, quelle: 'q', erstellt: '2026-11-20' }] },
    'GET /loopdeck/stand': () => ({ j: s }), 'POST /loopdeck/laden': { j: { ok: true, track: 1, zelle: 1 } }, 'POST /loopdeck/tausch': tauschAntwort,
    'POST /loopdeck/zelle': { j: { ok: true } }, 'GET /proj/aktuell': { j: { slug: 'live', rev: 1 } } } });
  const la = await import('../public/live_view.js');
  const m = await import('../public/loopdeck/view.js');
  const k = await import('../public/loopdeck/target_knoepfe.js');
  const r = await import('../public/loop_rec_view.js');
  m.setzeLiveHaken({ frage: async () => true });
  la.live.projekt = { live: true };
  m.zuruecksetzen(); k.zielKnoepfeZuruecksetzen(); m.zeigeLoopPlayer(); await ruhe();
  await r.ladeLoops(); await ruhe();
  return { a, m, k };
}
const waehle = async (s, z) => { zk(s, z).querySelector('.nm').dispatch('click'); await ruhe(); };

test('one view for the loop player, its eight tracks are named L1 to L8', async () => {
  await start(stand());
  assert.equal(view().querySelector('.ld-deckname').textContent, 'LOOP PLAYER');
  assert.deepEqual(view().querySelectorAll('.ld-spur').map((s) => s.querySelector('.kurz').textContent), ALLE.map((n) => `L${n}`));
});

test('the target line is the only place that names the cell; the row has one LOAD button', async () => {
  await start(stand({ 1: [1, 2] }));
  assert.deepEqual(knoepfe().map((b) => b.textContent), ['LOAD']);
  assert.equal(zeile(), `Target: ${wo(1, 3)}: empty`);
});

test('no cell chosen: LOAD loads exactly into the first empty cell of the line', async () => {
  const { a } = await start(stand({ 1: [1, 2] }));
  knoepfe()[0].click(); await ruhe();
  assert.deepEqual(posts(a)[0].koerper, { track: 1, zelle: 3, quelle: { loop: 'drums-a' } });
  assert.equal(document.querySelector('#meldung').textContent, `Loaded into ${wo(1, 3)}`);
});

test('a clicked cell of another track is the one target, the line names it, the other lets go', async () => {
  const { a } = await start(stand());
  await waehle(1, 4);
  assert.equal(zeile(), `Target: ${wo(1, 4)}: empty`);
  await waehle(7, 2);
  assert.equal(zeile(), `Target: ${wo(7, 2)}: empty`);
  assert.ok(!zk(1, 4).classList.contains('gewaehlt'), 'one target only');
  assert.ok(zk(7, 2).classList.contains('gewaehlt'));
  knoepfe()[0].click(); await ruhe();
  assert.deepEqual(posts(a)[0].koerper, { track: 7, zelle: 2, quelle: { loop: 'drums-a' } });
});

test('an occupied cell: the line says LOAD replaces it, the click replaces that cell; clicking again lets go', async () => {
  const { a } = await start(stand({ 2: [1, 2, 3] }));
  await waehle(2, 3);
  assert.equal(zeile(), `Target: ${wo(2, 3)}: holds "cell 3", LOAD replaces it`);
  knoepfe()[0].click(); await ruhe();
  assert.deepEqual(posts(a)[0], { url: '/loopdeck/laden', methode: 'POST', koerper: { track: 2, zelle: 3, quelle: { loop: 'drums-a' } } });
  assert.equal(document.querySelector('#meldung').textContent, `Replaced ${wo(2, 3)}`);
  await waehle(2, 3); await waehle(2, 3);   // select, let go
  assert.equal(zeile(), `Target: ${wo(1, 1)}: empty`);
});

test('Esc lets go of the target; without one Esc is left alone', async () => {
  const { m } = await start(stand({ 1: [1] }));
  const esc = () => { let gestoppt = false; m.escTaste({ key: 'Escape', target: { tagName: 'BODY' }, stopPropagation() { gestoppt = true; } }); return gestoppt; };
  assert.equal(esc(), false);
  await waehle(1, 1);
  assert.match(zeile(), /holds "cell 1"/);
  assert.equal(esc(), true);
  assert.equal(zeile(), `Target: ${wo(1, 2)}: empty`);
  assert.equal(m.zielWahl(), null);
});

test('the chosen cell plays: the line says it swaps without a gap and LOAD takes the gapless path', async () => {
  const { a } = await start(stand({ 2: [1, 2, 3] }, { 2: 3 }));
  await waehle(2, 3);
  assert.equal(zeile(), `Target: ${wo(2, 3)}: playing, LOAD swaps in without a gap`);
  knoepfe()[0].click(); await ruhe();
  assert.deepEqual(posts(a)[0], { url: '/loopdeck/tausch', methode: 'POST', koerper: { track: 2, quelle: { loop: 'drums-a' } } });
  assert.equal(document.querySelector('#meldung').textContent, `Swapped into ${wo(2, 3)}`);
});

test('the server finds nothing playing (a stop that was just set): LOAD replaces instead, no refusal on the page', async () => {
  tauschAntwort = { code: 409, j: { ok: false, grund: 'spur_still' } };
  try {
    const { a } = await start(stand({ 2: [1, 2, 3] }, { 2: 3 }));
    await waehle(2, 3);
    knoepfe()[0].click(); await ruhe();
    assert.deepEqual(posts(a).map((c) => c.url), ['/loopdeck/tausch', '/loopdeck/laden']);
    assert.deepEqual(posts(a)[1].koerper, { track: 2, zelle: 3, quelle: { loop: 'drums-a' } });
    assert.equal(document.querySelector('#meldung').textContent, `Replaced ${wo(2, 3)}`);
  } finally { tauschAntwort = { j: { ok: true } }; }
});

test('the line follows the run state: the cell stops playing, the line says replaces again', async () => {
  const { m } = await start(stand({ 1: [1, 2] }, { 1: 2 }));
  await waehle(1, 2);
  assert.match(zeile(), /playing, LOAD swaps in without a gap$/);
  m.playerEreignis('loopdeck', { track: 1, lauf: { zelle: 0, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: 2 } });
  assert.match(zeile(), /holds "cell 2", LOAD replaces it$/);
});

test('player full and nothing chosen: the line says so and LOAD is off; choosing a cell turns it on', async () => {
  await start(stand(Object.fromEntries(ALLE.map((n) => [n, ALLE]))));
  assert.equal(zeile(), 'The loop player is full: click a cell to replace it');
  assert.equal(knoepfe()[0].disabled, true);
  await waehle(8, 8);
  assert.match(zeile(), /holds "cell 8"/);
  assert.equal(knoepfe()[0].disabled, false);
});

test('Enter loads the selected row, a double click on a row loads it, the arrow keys move the row', async () => {
  const { a } = await start(stand());
  const r = await import('../public/loop_rec_view.js');
  const taste = (key) => r.loopListeTaste({ key, target: { tagName: 'BODY' } });
  document.querySelector('[data-tabelle="loops"]').hidden = false;
  assert.equal(taste('Enter'), false, 'no row selected: nothing to load');
  assert.equal(taste('ArrowDown'), true);
  assert.ok(document.querySelector('#loopliste tr').classList.contains('gewaehlt'));
  assert.equal(taste('Enter'), true); await ruhe();
  assert.deepEqual(posts(a)[0].koerper, { track: 1, zelle: 1, quelle: { loop: 'drums-a' } });
  a.anrufe.length = 0;
  document.querySelector('#loopliste tr').dispatch('dblclick', { target: { closest: () => null } }); await ruhe();
  assert.equal(posts(a)[0].url, '/loopdeck/laden');
});

test('CLEAR and the Delete key take the loop out of the selected cell; not while a field has the focus', async () => {
  const { a, m } = await start(stand({ 1: [1, 2] }));
  const clear = view().querySelector('.ld-clear');
  assert.equal(clear.disabled, true, 'nothing selected');
  await waehle(1, 3);
  assert.equal(clear.disabled, true, 'an empty cell has nothing to clear');
  await waehle(1, 2);
  assert.equal(clear.disabled, false);
  assert.equal(m.loescheTaste({ key: 'Delete', target: { tagName: 'INPUT' }, preventDefault() {} }), false, 'typing in a field');
  assert.equal(posts(a).length, 0);
  clear.click(); await ruhe();
  assert.deepEqual(posts(a)[0], { url: '/loopdeck/zelle', methode: 'POST', koerper: { track: 1, zelle: 2, leeren: true } });
  a.anrufe.length = 0;
  await waehle(1, 2);   // the fake stand still holds the loop, so the selection was dropped (an empty target that got filled)
  assert.equal(m.loescheTaste({ key: 'Backspace', target: { tagName: 'BODY' }, preventDefault() {} }), true);
  await ruhe();
  assert.deepEqual(posts(a)[0].koerper, { track: 1, zelle: 2, leeren: true });
});
