// Review fixes of the loop deck page (loop deck P fix round): auto-create guard (C1), menu clamping (I1), reconnect (I2), export row stand (I3),
// library buttons (I4) and the smaller findings. DOM stand-in and fake fetch; never touches a studio port.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { El, installiere } from './helpers/pages_mock.mjs';
import { APP_DATEIEN } from './helpers/app_source.mjs';
import { PLAYER_HTML, ruhe, zelle, player, standVon, posts, view, zk } from './helpers/player_fixture.mjs';

const HTML = `<body><div id="meldung"></div><table><tbody id="loopliste"></tbody></table>${PLAYER_HTML}</body>`;
const fixture = () => standVon(player(() => ({ zellen: [zelle(1), null, zelle(3), null, null, null, null, null] })));
const urls = (a) => posts(a).map((c) => c.url);
const dk = () => view();
async function start({ stand = fixture(), live = null, extra = {}, html = HTML, frage = () => true } = {}) {
  const a = installiere({ html, antworten: { 'GET /loopdeck/stand': () => ({ j: typeof stand === 'function' ? stand() : stand }), 'GET /proj/aktuell': { j: { slug: 'live', rev: 1 } }, ...extra } });
  const la = await import('../public/live_view.js');   // registers the live hooks of the player view
  const m = await import('../public/loopdeck/view.js');
  m.setzeLiveHaken({ frage: async (t) => frage(t) });   // the question is the dock dialog (a Promise); the test answers through the hook
  la.live.projekt = live;
  m.zuruecksetzen(); m.zeigeLoopPlayer(); await ruhe();
  return { a, m, la };
}
const projektOffen = { code: 409, j: { ok: false, grund: 'projekt_offen', text: 'a project is open' } };

// ---------- C1 ----------
// The player always exists with the live project: the page creates nothing by itself.
test('C1: without an open live project the view sends no write; it says so and offers OPEN LIVE SET', async () => {
  const { a } = await start({ stand: standVon(null) });
  assert.equal(posts(a).length, 0);
  assert.equal(dk().querySelector('.ld-zu').hidden, false);
  assert.match(dk().querySelector('.ld-zu .ld-hinweis').textContent, /live set/i);
  assert.equal(dk().querySelector('.ld-oeffnen').textContent, 'OPEN LIVE SET');
});

test('C1: with a live project nothing is created either: the player is there', async () => {
  const { a } = await start({ live: { live: true } });
  assert.equal(posts(a).length, 0);
  assert.equal(dk().querySelector('.ld-zu').hidden, true);
});

test('C1: a write answered with projekt_offen: No sends nothing more, the question names the closing', async () => {
  const frage = [];
  const { a } = await start({ extra: { 'POST /loopdeck/start': projektOffen }, frage: (t) => { frage.push(t); return false; } });
  zk(1, 1).click(); await ruhe();
  assert.deepEqual(urls(a), ['/loopdeck/start']);
  assert.equal(frage.length, 1); assert.match(frage[0], /closes the open project/i);
});

test('C1: every write goes through the one question: ladeInPlayer and the cell menu ask once and repeat on Yes', async () => {
  const frage = [];
  let l = 0, z = 0;
  const { a, m } = await start({ frage: (t) => { frage.push(t); return true; }, live: null,
    extra: { 'POST /loopdeck/laden': () => (++l === 1 ? projektOffen : { j: { ok: true, track: 1, zelle: 2 } }), 'POST /loopdeck/zelle': () => (++z === 1 ? projektOffen : { j: { ok: true } }), 'POST /live/oeffnen': { j: { ok: true } } } });
  assert.equal(await m.ladeInPlayer({ loop: 'x' }), true);
  assert.deepEqual(urls(a), ['/loopdeck/laden', '/live/oeffnen', '/loopdeck/laden']);
  zk(1, 1).dispatch('contextmenu'); await ruhe();
  dk().querySelector('[data-eintrag="leeren"]').click(); await ruhe();
  assert.deepEqual(urls(a).slice(3), ['/loopdeck/zelle', '/live/oeffnen', '/loopdeck/zelle']);
  assert.equal(frage.length, 2);
  const o = urls(a).length;   // a refusal that is not projekt_offen is not asked about
  const { a: b } = await start({ frage: () => { throw new Error('no question expected'); }, extra: { 'POST /loopdeck/start': { code: 409, j: { ok: false, grund: 'zelle_leer' } } } });
  zk(1, 1).click(); await ruhe();
  assert.deepEqual(urls(b), ['/loopdeck/start']); assert.ok(o > 0);
});

test('C1: app.js no longer binds [data-liveoeffnen] and its comment no longer claims the page opens the container by a click', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /data-liveoeffnen/);
  assert.doesNotMatch(app, /the only way the page opens the live container/);
});

// ---------- I1 ----------
async function menueBei(ankerTop, ankerLeft, menueHoehe, tiefe = 765, hoehe = 320) {
  const { m } = await start();
  const wurzel = dk(), menue = wurzel.querySelector('.ld-zellmenue'), anker = zk(1, 1);
  wurzel.getBoundingClientRect = () => ({ left: 0, top: 0, width: tiefe, height: hoehe, right: tiefe, bottom: hoehe });
  anker.getBoundingClientRect = () => ({ left: ankerLeft, top: ankerTop, width: 60, height: 20, right: ankerLeft + 60, bottom: ankerTop + 20 });
  menue.getBoundingClientRect = () => ({ left: 0, top: 0, width: 190, height: menueHoehe, right: 190, bottom: menueHoehe });
  anker.dispatch('contextmenu'); await ruhe();
  return { menue, m };
}
test('I1: the menu of row 1 opens below the cell, the menu of row 8 opens upwards; both lie inside the view', async () => {
  const eins = await menueBei(60, 10, 190);
  assert.equal(parseInt(eins.menue.style.top, 10), 80);
  const acht = await menueBei(280, 10, 190);
  const top = parseInt(acht.menue.style.top, 10);
  assert.ok(top >= 0 && top + 190 <= 320, `top ${top}`);
  assert.equal(top, 90);
});
test('I1: left is limited to the view width; a menu taller than the view gets max-height and scrolls', async () => {
  const r = await menueBei(100, 700, 190);
  assert.ok(parseInt(r.menue.style.left, 10) + 190 <= 765, `left ${r.menue.style.left}`);
  const hoch = await menueBei(100, 10, 400);
  assert.ok(parseInt(hoch.menue.style.maxHeight, 10) <= 320 && parseInt(hoch.menue.style.maxHeight, 10) > 0, `max-height ${hoch.menue.style.maxHeight}`);
  assert.ok(parseInt(hoch.menue.style.top, 10) >= 0);
  assert.match(fs.readFileSync(new URL('../public/loopdeck/loopdeck.css', import.meta.url), 'utf8'), /\.ld-zellmenue \{[^}]*overflow-y: auto/);
});

// ---------- I2 / I3 ----------
test('I2: the stand event of the stream (reconnect) reads the player stand again', async () => {
  const { a, m } = await start({ live: { live: true } });
  const vorher = a.anrufe.filter((c) => c.url === '/loopdeck/stand').length;
  m.playerEreignis('stand', { regler: {}, decks: {}, geladen: {} }); await ruhe();
  assert.equal(a.anrufe.filter((c) => c.url === '/loopdeck/stand').length, vorher + 1);
});

test('I3: the export button reads the stand once when the player view does not show', async () => {
  const sz = await import('../public/page_state.js');
  const a = installiere({ html: '<body><div id="meldung"></div><section class="deck" data-deck="1"></section></body>',
    antworten: { 'GET /loopdeck/stand': () => ({ j: fixture() }), 'POST /loopdeck/laden': { j: { ok: true, track: 1, zelle: 2 } } } });
  const m = await import('../public/loopdeck/view.js'), la = await import('../public/live_view.js');
  m.zuruecksetzen(); sz.zustand.decks[1] = { status: 3, beats_bis_ende: null };
  la.zeigeExport(1); la.zeigeExport(1); await ruhe(); la.zeigeExport(1); await ruhe();
  assert.equal(a.anrufe.filter((c) => c.url === '/loopdeck/stand').length, 1);
});

// ---------- I4 ----------
test('I4: the LOAD button of the LOOPS tab loads into the target the line names, whether or not the player view shows', async () => {
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.elemente; }, configurable: true });   // the stand-in has no table cells
  const a = installiere({ html: '<body><div id="meldung"></div><div id="ziel-zeile-loops"></div><table><tbody id="loopliste"></tbody></table></body>',
    antworten: { 'GET /loops': { j: [{ name: 'drums-a', beats: 8, quelle: 'q', erstellt: '2026-11-20' }] }, 'POST /loopdeck/laden': { j: { ok: true, track: 1, zelle: 2 } }, 'GET /loopdeck/stand': { j: fixture() } } });
  const r = await import('../public/loop_rec_view.js');
  const m = await import('../public/loopdeck/view.js');
  m.zuruecksetzen();
  await r.ladeLoops(); await ruhe();
  m.sorgeFuerStand(); await ruhe();
  const knoepfe = document.querySelectorAll('#loopliste button.laden');
  assert.deepEqual(knoepfe.map((b) => b.textContent), ['LOAD'], 'one load button per row');
  assert.ok(!knoepfe[0].disabled, 'not tied to a player view');
  assert.equal(document.querySelector('#ziel-zeile-loops').textContent, 'Target: loop player, track 1, row 2: empty');
  knoepfe[0].click(); await ruhe();
  assert.deepEqual(posts(a)[0], { url: '/loopdeck/laden', methode: 'POST', koerper: { track: 1, zelle: 2, quelle: { loop: 'drums-a' } } });
});
