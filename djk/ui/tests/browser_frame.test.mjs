// Browser component frame (browser plan 2, task 3): open/closed state per view, remembered in localStorage and never fatal without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_SCHLUESSEL, liesOffen, merkeOffen, tasteB, drawerBreite, schalte, ansichtVon } from '../public/browser/frame.js';

const speicher = (start = {}) => { const m = new Map(Object.entries(start)); return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
const kaputt = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };

test('keys differ per view', () => {
  assert.equal(BROWSER_SCHLUESSEL('produktion'), 'djk-browser-offen-produktion');
  assert.notEqual(BROWSER_SCHLUESSEL('dj'), BROWSER_SCHLUESSEL('tracker'));
});

test('liesOffen: defaults are open in PRODUCTION and closed elsewhere; a throwing storage gives the default', () => {
  assert.equal(liesOffen(speicher(), 'produktion'), true);
  for (const a of ['dj', 'werkbank', 'tracker']) assert.equal(liesOffen(speicher(), a), false);
  assert.equal(liesOffen(kaputt, 'produktion'), true);
  assert.equal(liesOffen(kaputt, 'dj'), false);
  assert.equal(liesOffen(undefined, 'produktion'), true);
});

test('merkeOffen round trip per view; no throw without storage', () => {
  const s = speicher();
  merkeOffen(s, 'dj', true);
  assert.equal(liesOffen(s, 'dj'), true);
  assert.equal(liesOffen(s, 'tracker'), false);
  merkeOffen(s, 'produktion', false);
  assert.equal(liesOffen(s, 'produktion'), false);
  merkeOffen(kaputt, 'dj', true);
  merkeOffen(undefined, 'dj', true);
});

// ---- task 5: the drawer, the key B, the width ----
const ziel = (tag, extra = {}) => ({ closest: (sel) => (sel.split(',').map((s) => s.trim()).includes(tag) || (extra.contenteditable && sel.includes('contenteditable')) ? {} : null) });

test('tasteB: a plain b or B outside text fields only', () => {
  assert.equal(tasteB({ key: 'b', target: ziel('div') }), true);
  assert.equal(tasteB({ key: 'B', target: ziel('div') }), true);
  assert.equal(tasteB({ key: 'b', ctrlKey: true, target: ziel('div') }), false);
  assert.equal(tasteB({ key: 'b', metaKey: true, target: ziel('div') }), false);
  assert.equal(tasteB({ key: 'b', altKey: true, target: ziel('div') }), false);
  assert.equal(tasteB({ key: 'B', target: ziel('input') }), false);
  assert.equal(tasteB({ key: 'B', target: ziel('textarea') }), false);
  assert.equal(tasteB({ key: 'B', target: ziel('x', { contenteditable: true }) }), false);
  assert.equal(tasteB({ key: 'c', target: ziel('div') }), false);
});

test('drawerBreite: 360 by default, narrower to stay left of what must stay free, never under 280', () => {
  assert.equal(drawerBreite({ fenster: 1366, sperrLinks: [420, 900] }), 360);
  assert.equal(drawerBreite({ fenster: 1366, sperrLinks: [300] }), 292);
  assert.equal(drawerBreite({ fenster: 1366, sperrLinks: [200] }), 280);
  assert.equal(drawerBreite({ fenster: 1366, sperrLinks: [] }), 360);
  assert.equal(drawerBreite({ fenster: 1366, sperrLinks: [500], max: 320 }), 320);
});

test('schalte sets the class and remembers; a throwing storage does not stop it', () => {
  const klassen = new Set();
  globalThis.document = { body: { classList: { toggle: (k, an) => { if (an) klassen.add(k); else klassen.delete(k); } } } };
  const s = speicher();
  schalte('dj', true, kaputt);
  assert.ok(klassen.has('browser-offen'));
  schalte('dj', false, s);
  assert.ok(!klassen.has('browser-offen'));
  assert.equal(liesOffen(s, 'dj'), false);
  schalte('produktion', false, s);
  assert.ok(klassen.has('browser-zu'));
  schalte('produktion', true, s);
  assert.ok(!klassen.has('browser-zu'));
  delete globalThis.document;
});

test('ansichtVon: GRAPH is its own view for the drawer (closed by default), not DJ', () => {
  const body = (...k) => ({ classList: { contains: (x) => k.includes(x) } });
  assert.equal(ansichtVon(body('graph')), 'graph');
  assert.equal(ansichtVon(body()), 'dj');
  assert.equal(ansichtVon(body('tracker')), 'tracker');
  assert.equal(liesOffen(null, 'graph'), false);
});

test('B taken by the page before (the draw mode of PRODUCTION) does not fold the browser too; the button names the key only where it folds', async () => {
  const { installiere, attrappe } = await import('./helpers/pages_mock.mjs');
  installiere({ html: '<body><button id="browser-knopf"></button><div id="browser" hidden></div></body>' });
  const tasten = [];
  document.addEventListener = (art, f) => { if (art === 'keydown') tasten.push(f); };
  const such = document.querySelector;
  document.querySelector = (sel) => (sel === '.b-dialog-huelle' ? null : such(sel));   // the stand-in makes up what is missing: no modal is open
  const { bindeBrowser } = await import('../public/browser/browser.js');
  attrappe.body.classList.add('produktion');
  const antwort = async () => ({});
  bindeBrowser({ hole: () => ({ holeGet: antwort, holeJson: antwort, melde() {} }) });
  const b = (defaultPrevented) => { for (const f of tasten) f({ key: 'b', target: { closest: () => null }, defaultPrevented, preventDefault() {} }); };
  b(true);
  assert.equal(attrappe.body.classList.contains('browser-zu'), false, 'the draw mode took the key');
  b(false);
  assert.equal(attrappe.body.classList.contains('browser-zu'), true, 'a free B still folds');
  assert.equal(document.querySelector('#browser-knopf').title, 'Show or hide the browser');
});
