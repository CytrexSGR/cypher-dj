// The floating parameter popover of a stage (production/insert_popover.js): it follows its chip on scroll and resize and stays inside the window,
// and its Escape belongs to the popover alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

installiere();
const { popoverLage, haltSchwebend } = await import('../public/production/insert_popover.js');

const FENSTER = { innerWidth: 1000, innerHeight: 700 };

test('popoverLage: below the anchor, moved back into the window at the right and the bottom, never negative', () => {
  assert.deepEqual(popoverLage({ left: 100, bottom: 50 }, { width: 300, height: 200 }, FENSTER), { left: 100, top: 52 });
  assert.deepEqual(popoverLage({ left: 900, bottom: 50 }, { width: 300, height: 200 }, FENSTER), { left: 696, top: 52 }, 'right edge');
  assert.deepEqual(popoverLage({ left: 100, bottom: 600 }, { width: 300, height: 200 }, FENSTER), { left: 100, top: 496 }, 'bottom edge');
  assert.deepEqual(popoverLage({ left: -40, bottom: -30 }, { width: 300, height: 200 }, FENSTER), { left: 0, top: 0 }, 'anchor scrolled out');
  assert.deepEqual(popoverLage(null, { width: 300, height: 200 }, FENSTER), { left: 16, top: 60 }, 'no anchor');
});

// a window that only keeps its listeners, an anchor whose rect the test moves, a popover of fixed size
function aufbau({ verbunden = true } = {}) {
  const hoerer = [];
  const fenster = { ...FENSTER,
    addEventListener: (n, f, c) => hoerer.push([n, f, !!c]),
    removeEventListener: (n, f, c) => { const i = hoerer.findIndex((h) => h[0] === n && h[1] === f && h[2] === !!c); if (i >= 0) hoerer.splice(i, 1); } };
  const rect = { left: 100, bottom: 50 };
  const anker = { isConnected: verbunden, getBoundingClientRect: () => ({ ...rect }), contains: (t) => t === anker };
  const el = { style: {}, getBoundingClientRect: () => ({ width: 300, height: 200 }), contains: (t) => t === el || t?.innen === true };
  let zu = 0;
  const abbau = haltSchwebend({ el, anker, zu: () => { zu++; }, fenster });
  const ausloesen = (n, e) => { for (const [name, f, capture] of [...hoerer]) if (name === n) f(e, capture); };
  return { el, rect, anker, fenster, hoerer, ausloesen, abbau, zuZaehler: () => zu };
}

test('the popover follows its chip when something scrolls and is clamped when the window shrinks', () => {
  const t = aufbau();
  assert.deepEqual([t.el.style.left, t.el.style.top], ['100px', '52px']);
  t.rect.left = 140; t.rect.bottom = 80;   // the page scrolled: the chip moved
  t.ausloesen('scroll', { target: {} });
  assert.deepEqual([t.el.style.left, t.el.style.top], ['140px', '82px']);
  t.fenster.innerWidth = 300; t.fenster.innerHeight = 250;   // the window got smaller
  t.ausloesen('resize', {});
  assert.deepEqual([t.el.style.left, t.el.style.top], ['0px', '46px']);
});

test('a scroll inside the popover itself does not move it', () => {
  const t = aufbau();
  t.rect.left = 500;
  t.ausloesen('scroll', { target: { innen: true } });
  assert.equal(t.el.style.left, '100px');
});

test('a chip the dock rebuilt (disconnected) keeps the last place, which is still clamped', () => {
  const t = aufbau({ verbunden: false });
  t.rect.left = 700; t.rect.bottom = 600;
  t.fenster.innerWidth = 350;
  t.ausloesen('resize', {});
  assert.deepEqual([t.el.style.left, t.el.style.top], ['46px', '52px'], 'the old anchor rect, not the new one');
});

test('Escape closes the popover and is swallowed: default prevented and not passed on', () => {
  const t = aufbau();
  const log = [];
  t.ausloesen('keydown', { type: 'keydown', key: 'Escape', preventDefault: () => log.push('prevent'), stopPropagation: () => log.push('stop') });
  assert.deepEqual(log, ['prevent', 'stop']);
  assert.equal(t.zuZaehler(), 1);
  t.ausloesen('keydown', { type: 'keydown', key: 'a', preventDefault: () => log.push('x'), stopPropagation: () => log.push('x') });
  assert.equal(t.zuZaehler(), 1, 'another key does nothing');
  assert.equal(log.length, 2);
});

test('a press outside closes, a press inside or on the anchor does not; the teardown removes every listener', () => {
  const t = aufbau();
  t.ausloesen('pointerdown', { type: 'pointerdown', target: { innen: true } });
  t.ausloesen('pointerdown', { type: 'pointerdown', target: t.anker });
  assert.equal(t.zuZaehler(), 0);
  t.ausloesen('pointerdown', { type: 'pointerdown', target: {} });
  assert.equal(t.zuZaehler(), 1);
  assert.equal(t.hoerer.length, 4);
  t.abbau();
  assert.equal(t.hoerer.length, 0);
});
