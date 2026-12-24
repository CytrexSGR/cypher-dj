// Loop deck set menu (loop deck P4): SAVE SET, LOAD SET, CLEAR DECK and the refusal texts, with the DOM stand-in and a fake fetch. Never touches a studio port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

import { PLAYER_HTML, ruhe, zelle, player, standVon, posts, view, spurKnoten } from './helpers/player_fixture.mjs';

const HTML = `<body><div id="meldung"></div>${PLAYER_HTML}</body>`;
const fixture = (extra) => standVon(player((n) => ({ zellen: [zelle(1), null, null, null, null, null, null, null], ...(extra?.(n) ?? {}) })));
const ALLE = [1, 2, 3, 4, 5, 6, 7, 8];
const SETS = [{ name: 'Warmup', raster: '1', zellen: 8, spuren: ALLE, geaendert: '2026-11-20T10:00:00Z' },
  { name: 'Peak time', raster: 'takt', zellen: 12, spuren: ALLE, geaendert: '2026-11-20T11:00:00Z' }];

async function start(extra = {}) {
  const a = installiere({ html: HTML, antworten: { 'GET /loopdeck/stand': () => ({ j: fixture() }), 'GET /loopsets': { j: { sets: SETS } }, ...extra } });
  const m = await import('../public/loopdeck/view.js');
  ansichtModul = m;
  m.zuruecksetzen(); m.zeigeLoopPlayer(); await ruhe();
  return { a, m };
}
const dk = () => view();
const menue = () => dk().querySelector('.ld-setmenu');
const oeffne = () => dk().querySelector('.ld-set').click();
const eintrag = (art) => menue().querySelector(`[data-eintrag="set-${art}"]`);
const tippe = (text) => { const f = menue().querySelector('input'); f.value = text; return f; };
const meldung = () => document.querySelector('#meldung').textContent;
let ansichtModul = null;   // the question is the dock dialog (a Promise); the test answers through the hook of the view
const bestaetige = (antwort) => { const frage = []; ansichtModul.setzeLiveHaken({ frage: async (t) => { frage.push(t); return antwort; } }); return frage; };

test('the SET button opens and closes the menu with its three entries', async () => {
  await start();
  assert.equal(menue().hidden, true);
  oeffne();
  assert.equal(menue().hidden, false);
  for (const e of ['speichern', 'laden', 'leeren']) assert.ok(eintrag(e), e);
  assert.equal(eintrag('speichern').textContent, 'SAVE SET');
  assert.equal(eintrag('laden').textContent, 'LOAD SET');
  assert.equal(eintrag('leeren').textContent, 'CLEAR PLAYER');
  oeffne();
  assert.equal(menue().hidden, true);
});

test('SAVE SET asks for the name in the menu (no window.prompt) and posts the name: the whole player', async () => {
  const { a } = await start({ 'POST /loopset/speichern': { j: { ok: true, name: 'Night 2' } } });
  globalThis.prompt = () => { throw new Error('window.prompt must not be used'); };
  oeffne();
  assert.equal(menue().querySelector('.ld-setname').hidden, true);
  eintrag('speichern').click();
  assert.equal(menue().querySelector('.ld-setname').hidden, false);
  tippe('  Night 2 ');
  eintrag('speichern-ok').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopset/speichern', methode: 'POST', koerper: { name: 'Night 2' } });
  assert.match(meldung(), /Set "Night 2" saved/);
  assert.equal(menue().hidden, true);
});

test('SAVE SET with Enter in the field', async () => {
  const { a } = await start({ 'POST /loopset/speichern': { j: { ok: true, name: 'B' } } });
  oeffne(); eintrag('speichern').click();
  tippe('B').dispatch('keydown', { key: 'Enter' }); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { name: 'B' });
});

test('an invalid name sends nothing and says why', async () => {
  const { a } = await start();
  oeffne(); eintrag('speichern').click();
  for (const t of ['', '   ', 'a/b', 'x'.repeat(65)]) { tippe(t).dispatch('keydown', { key: 'Enter' }); await ruhe(); }
  assert.equal(posts(a).length, 0);
  assert.match(menue().querySelector('.ld-setname .ld-hinweis').textContent, /1 to 64 letters/);
  assert.equal(menue().hidden, false);
});

test('saving over an existing set asks first; No sends nothing, Yes overwrites', async () => {
  const { a } = await start({ 'POST /loopset/speichern': { j: { ok: true, name: 'Warmup' } } });
  oeffne(); eintrag('speichern').click(); tippe('Warmup');
  let frage = bestaetige(false);
  eintrag('speichern-ok').click(); await ruhe();
  assert.equal(frage.length, 1); assert.match(frage[0], /Warmup/);
  assert.equal(posts(a).length, 0);
  frage = bestaetige(true);
  eintrag('speichern-ok').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { name: 'Warmup' });
  bestaetige(true);
});

test('LOAD SET lists GET /loopsets and a click posts the name, then reads the stand', async () => {
  const { a } = await start({ 'POST /loopset/laden': { j: { ok: true, name: 'Peak time' } } });
  oeffne(); eintrag('laden').click(); await ruhe();
  assert.ok(a.anrufe.some((c) => c.url === '/loopsets' && c.methode === 'GET'));
  const wahl = menue().querySelectorAll('.ld-setwahl');
  assert.deepEqual(wahl.map((b) => b.dataset.set), ['Warmup', 'Peak time']);
  assert.match(wahl[1].textContent, /12 cells/);
  const stand0 = a.anrufe.filter((c) => c.url === '/loopdeck/stand').length;
  wahl[1].click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopset/laden', methode: 'POST', koerper: { name: 'Peak time' } });
  assert.equal(a.anrufe.filter((c) => c.url === '/loopdeck/stand').length, stand0 + 1);
  assert.match(meldung(), /Set "Peak time" loaded/);
  assert.equal(menue().hidden, true);
});

test('tracks that keep their mixer (they sound) are named in one short line', async () => {
  await start({ 'POST /loopset/laden': { j: { ok: true, mixer_kept: [2, 5] } } });
  oeffne(); eintrag('laden').click(); await ruhe();
  menue().querySelectorAll('.ld-setwahl')[0].click(); await ruhe();
  assert.equal(meldung(), 'Set "Warmup" loaded into the loop player. Tracks 2, 5 kept the mixer (playing)');
});

test('LOAD SET with no sets says so', async () => {
  await start({ 'GET /loopsets': { j: { sets: [] } } });
  oeffne(); eintrag('laden').click(); await ruhe();
  assert.equal(menue().querySelectorAll('.ld-setwahl').length, 0);
  assert.match(menue().querySelector('.ld-setliste').textContent, /No sets saved yet/);
});

test('a refused LOAD SET shows the reason and leaves the menu open', async () => {
  const { a } = await start({ 'POST /loopset/laden': { code: 409, j: { ok: false, grund: 'audio_budget', text: 'The distinct audio would exceed 512 MiB.' } } });
  oeffne(); eintrag('laden').click(); await ruhe();
  menue().querySelectorAll('.ld-setwahl')[0].click(); await ruhe();
  assert.equal(posts(a).length, 1);
  assert.match(meldung(), /512 MiB/);
  assert.equal(menue().hidden, false);
});

test('LOAD SET asks first when it would empty tracks that hold cells; No posts nothing, Yes loads', async () => {
  const { a } = await start({ 'GET /loopsets': { j: { sets: [{ name: 'Four', raster: '1', zellen: 4, spuren: ALLE.slice(0, ALLE.length / 2) }] } },
    'POST /loopset/laden': { j: { ok: true } } });
  const laden = async () => { oeffne(); eintrag('laden').click(); await ruhe(); menue().querySelectorAll('.ld-setwahl')[0].click(); await ruhe(); };
  let frage = bestaetige(false);
  await laden();
  assert.deepEqual(frage, ['The set "Four" holds nothing for tracks 5, 6, 7, 8: loading it empties them. Load it?']);
  assert.equal(posts(a).length, 0);
  oeffne();   // close the menu that stayed open
  frage = bestaetige(true);
  await laden();
  assert.equal(frage.length, 1);
  assert.deepEqual(posts(a).at(-1), { url: '/loopset/laden', methode: 'POST', koerper: { name: 'Four' } });
});

test('LOAD SET does not ask when no filled track would stay empty', async () => {
  const { a } = await start({ 'GET /loopsets': { j: { sets: [{ name: 'Full', raster: '1', zellen: 8, spuren: ALLE }] } }, 'POST /loopset/laden': { j: { ok: true } } });
  const frage = bestaetige(false);
  oeffne(); eintrag('laden').click(); await ruhe(); menue().querySelectorAll('.ld-setwahl')[0].click(); await ruhe();
  assert.equal(frage.length, 0);
  assert.equal(posts(a).length, 1);
  bestaetige(true);
});

test('each set has one key and loads by its name into the whole player', async () => {
  const { a } = await start({ 'GET /loopsets': { j: { sets: [{ name: 'Old', raster: '1', zellen: 3, spuren: ALLE }, { name: 'Full', raster: '1', zellen: 9, spuren: ALLE }] } },
    'POST /loopset/laden': { j: { ok: true } } });
  oeffne(); eintrag('laden').click(); await ruhe();
  const wahl = menue().querySelectorAll('.ld-setwahl');
  assert.deepEqual(wahl.map((b) => [b.dataset.set, b.dataset.haelfte]), [['Old', undefined], ['Full', undefined]]);
  wahl[1].click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { name: 'Full' });
});

test('CLEAR PLAYER confirms, then posts leeren without an address; No posts nothing', async () => {
  const { a } = await start({ 'POST /loopdeck/leeren': { j: { ok: true } } });
  oeffne();
  let frage = bestaetige(false);
  eintrag('leeren').click(); await ruhe();
  assert.equal(frage.length, 1);
  assert.equal(posts(a).length, 0);
  frage = bestaetige(true);
  eintrag('leeren').click(); await ruhe();
  assert.deepEqual(posts(a).at(-1), { url: '/loopdeck/leeren', methode: 'POST', koerper: {} });
  assert.match(meldung(), /Loop player cleared/);
  bestaetige(true);
});

test('zelle_laedt is worded by the page; scene and stop answers with skipped tracks are no error', async () => {
  const { a } = await start({
    'POST /loopdeck/start': { code: 409, j: { ok: false, grund: 'zelle_laedt' } },
    'POST /loopdeck/szene': { j: { ok: true, gestartet: [1], abgelehnt: [{ spur: 2, grund: 'zelle_laedt' }] } },
    'POST /loopdeck/stopp': { j: { ok: true, gestartet: [], abgelehnt: [{ spur: 3, grund: 'zelle_leer' }] } },
  });
  spurKnoten(1).querySelectorAll('.zelle')[0].click(); await ruhe();
  assert.match(meldung(), /That cell is still loading\./);
  assert.equal(document.querySelector('#meldung').className, 'fehler');
  document.querySelector('#meldung').textContent = ''; document.querySelector('#meldung').className = '';
  dk().querySelector('.ld-szene').click(); await ruhe();
  dk().querySelector('.ld-stopall').click(); await ruhe();
  assert.equal(meldung(), '');
  assert.equal(posts(a).length, 3);
});

test('a cell whose stand entry has frames: null is marked as loading, not as broken', async () => {
  await start({ 'GET /loopdeck/stand': () => ({ j: fixture((n) => (n === 1 ? { zellen: [zelle(1, { frames: null }), null, null, null, null, null, null, null] } : {})) }) });
  const c = dk().querySelectorAll('.ld-spur')[0].querySelectorAll('.zelle');
  assert.ok(c[0].classList.contains('laedt'));
  assert.match(c[0].title, /still loading/);
  assert.equal(c[0].classList.contains('voll'), true);
  assert.equal(dk().querySelectorAll('.ld-spur')[1].querySelectorAll('.zelle')[0].classList.contains('laedt'), false);
});
