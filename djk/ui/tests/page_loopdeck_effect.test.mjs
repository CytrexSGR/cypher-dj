// Loop deck effect slot per lane: a menu (graph choice, "NO FX" removes) and an on/off key next to the FX keys 1 2 3 of the lane strip.
// Stubbed requests, DOM stand-in, no studio port. Routes: POST /loopdeck/effekt, GET /loopdeck/effekte.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

const HTML = '<body><div id="meldung"></div><section id="platz-loops"><div class="loopdeck" data-deck="1"></div></section><section id="platz-loops2"><div class="loopdeck" data-deck="2"></div></section></body>';
const ruhe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const lauf0 = () => ({ zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });
const spur = (nr, extra = {}) => ({ spur_id: `s${nr}`, nr, name: `L1.${nr}`, fader_db: 0, mute: false, filter: 0, zellen: [null, null, null, null, null, null, null, null], lauf: lauf0(),
  eq: { tief: 0, mitte: 0, hoch: 0 }, kill: { tief: false, mitte: false, hoch: false }, send: { hall: -200, delay: -200 }, fx: { 1: false, 2: false, 3: false }, effekt: null, ...extra });
const deck1 = (extra = {}) => ({ gruppe_id: 'g1', platz: 1, raster: '1', spuren: [1, 2, 3, 4].map((n) => spur(n, n === 1 ? extra : {})) });
const GRAPHEN = [{ name: 'fx-remix', kurz: 'REMIX', latenz: 0 }, { name: 'fx-crunch', kurz: 'CRUNCH', latenz: 46 }, { name: 'fx-edge', kurz: 'EDGE', latenz: 64 }];

async function start(extra = {}, antworten = {}) {
  const stand = { decks: { 1: deck1(extra), 2: null }, beat: 16, bpm: 120 };
  const a = installiere({ html: HTML, antworten: { 'GET /loopdeck/stand': () => ({ j: stand }), 'GET /loopdeck/effekte': { j: { graphen: GRAPHEN } },
    'POST /loopdeck/neu': { j: { ok: true } }, 'POST /loopdeck/spur': { j: { ok: true } }, ...antworten } });
  const m = await import('../public/loopdeck/view.js');
  m.zuruecksetzen();
  m.zeigeLoopdecks();
  await ruhe();
  return { a, m, stand };
}
const posts = (a) => a.anrufe.filter((c) => c.methode === 'POST');
const deck = () => document.querySelector('.loopdeck[data-deck="1"]');
const strip = (s = 1) => deck().querySelectorAll('.ld-spur')[s - 1].querySelector('.ld-strip');
const wahl = (s = 1) => strip(s).querySelector('.ld-effektwahl');
const taste = (s = 1) => strip(s).querySelector('.ld-effektan');
const werte = (s = 1) => wahl(s).querySelectorAll('option').map((o) => o.value);
const waehle = async (s, wert) => { wahl(s).value = wert; wahl(s).dispatch('change'); await ruhe(); };

test('every lane has an effect menu and an on/off key beside the keys 1 2 3; the list comes from GET /loopdeck/effekte once', async () => {
  const { a } = await start();
  for (let s = 1; s <= 4; s++) {
    assert.ok(wahl(s) && taste(s), `lane ${s}`);
    assert.deepEqual(werte(s), ['', 'fx-remix', 'fx-crunch', 'fx-edge']);
    assert.deepEqual(wahl(s).querySelectorAll('option').map((o) => o.textContent), ['NO FX', 'REMIX', 'CRUNCH', 'EDGE']);
    assert.equal(strip(s).querySelectorAll('.ld-fxtaste').length, 3);
  }
  assert.equal(a.anrufe.filter((c) => c.url === '/loopdeck/effekte').length, 1);
});

test('an empty slot shows NO FX and the on/off key is disabled and unlit', async () => {
  await start();
  assert.equal(wahl().value, '');
  assert.equal(taste().disabled, true);
  assert.equal(taste().getAttribute('aria-pressed'), 'false');
});

test('the slot of the stand is shown: graph in the menu, key lit when on, unlit when bypassed', async () => {
  await start({ effekt: { id: 'i1', graph: 'fx-crunch', an: true } });
  assert.equal(wahl().value, 'fx-crunch');
  assert.equal(taste().disabled, false);
  assert.equal(taste().getAttribute('aria-pressed'), 'true');
  assert.ok(taste().classList.contains('an'));
  assert.equal(wahl(2).value, '');
  await start({ effekt: { id: 'i1', graph: 'fx-crunch', an: false } });
  assert.equal(taste().getAttribute('aria-pressed'), 'false');
  assert.equal(taste().classList.contains('an'), false);
});

test('a graph that is not in the list (since removed) still shows in the menu of its lane', async () => {
  await start({ effekt: { id: 'i1', graph: 'fx-gone-away', an: true } });
  assert.deepEqual(werte(), ['', 'fx-remix', 'fx-crunch', 'fx-edge', 'fx-gone-away']);
  assert.equal(wahl().value, 'fx-gone-away');
  assert.equal(wahl(2).querySelectorAll('option').length, 4);
});

test('choosing a graph posts {deck, spur, graph} and shows the server slot (key enabled and lit)', async () => {
  const { a } = await start({}, { 'POST /loopdeck/effekt': { j: { ok: true, effekt: { id: 'i9', graph: 'fx-remix', an: true } } } });
  await waehle(1, 'fx-remix');
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/effekt', methode: 'POST', koerper: { deck: 1, spur: 1, graph: 'fx-remix' } });
  assert.equal(wahl().value, 'fx-remix');
  assert.equal(taste().disabled, false);
  assert.equal(taste().getAttribute('aria-pressed'), 'true');
});

test('choosing NO FX posts graph "" and clears the slot', async () => {
  const { a } = await start({ effekt: { id: 'i1', graph: 'fx-crunch', an: true } }, { 'POST /loopdeck/effekt': { j: { ok: true, effekt: null } } });
  await waehle(1, '');
  assert.deepEqual(posts(a).at(-1).koerper, { deck: 1, spur: 1, graph: '' });
  assert.equal(wahl().value, '');
  assert.equal(taste().disabled, true);
  assert.equal(taste().getAttribute('aria-pressed'), 'false');
});

test('the lane number goes into the request (lane 3)', async () => {
  const { a } = await start({}, { 'POST /loopdeck/effekt': { j: { ok: true, effekt: { id: 'i9', graph: 'fx-edge', an: true } } } });
  await waehle(3, 'fx-edge');
  assert.deepEqual(posts(a).at(-1).koerper, { deck: 1, spur: 3, graph: 'fx-edge' });
  assert.equal(wahl(1).value, '');
});

test('a refused graph change puts the menu back to the old graph and tells why', async () => {
  const { a } = await start({ effekt: { id: 'i1', graph: 'fx-crunch', an: true } },
    { 'POST /loopdeck/effekt': { status: 400, j: { ok: false, grund: 'graph_unbekannt' } } });
  await waehle(1, 'fx-edge');
  assert.equal(posts(a).at(-1).koerper.graph, 'fx-edge');
  assert.equal(wahl().value, 'fx-crunch');
  assert.match(document.querySelector('#meldung').textContent, /cannot be used on a loop deck track/);
});

test('the on/off key posts {deck, spur, an} and flips at once', async () => {
  const { a } = await start({ effekt: { id: 'i1', graph: 'fx-crunch', an: true } },
    { 'POST /loopdeck/effekt': { j: { ok: true, effekt: { id: 'i1', graph: 'fx-crunch', an: false } } } });
  taste().click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/effekt', methode: 'POST', koerper: { deck: 1, spur: 1, an: false } });
  assert.equal(taste().getAttribute('aria-pressed'), 'false');
});

test('a refused on/off puts the key back', async () => {
  const { a } = await start({ effekt: { id: 'i1', graph: 'fx-crunch', an: true } },
    { 'POST /loopdeck/effekt': { status: 400, j: { ok: false, text: 'no effect on this track' } } });
  taste().click(); await ruhe();
  assert.equal(posts(a).at(-1).koerper.an, false);
  assert.equal(taste().getAttribute('aria-pressed'), 'true');
});

test('a disabled key posts nothing', async () => {
  const { a } = await start();
  taste().click(); await ruhe();
  assert.equal(posts(a).filter((c) => c.url === '/loopdeck/effekt').length, 0);
});

test('without a list (route fails) the menu still offers NO FX and the graph the lane has', async () => {
  await start({ effekt: { id: 'i1', graph: 'fx-crunch', an: true } }, { 'GET /loopdeck/effekte': { status: 500, j: {} } });
  assert.deepEqual(werte(), ['', 'fx-crunch']);
  assert.equal(wahl().value, 'fx-crunch');
});
