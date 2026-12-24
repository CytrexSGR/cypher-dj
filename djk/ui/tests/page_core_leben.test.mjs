// Another core life with the page open, run through the real public/app.js on the DOM stand-in: the REC button ends (generation 0 again sends
// no /e/neustart), and after a start without continuation the handles of faders and knobs stand where the numbers stand, at the default.
// A handle that is held stays in the hand.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installiere, attrappe, sendeStrom } from './helpers/pages_mock.mjs';
import { art, GRIFF, vorgabe } from '../public/curves.js';

const HIER = new URL('..', import.meta.url);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const hello = (sample) => sendeStrom('/k/willkommen', { generation: 0, sample });
const handle = (pfad) => window.djkRegler.get(pfad);
const atDefault = (pfad) => GRIFF[art(pfad)].stellung(vorgabe(pfad));
const SET = { 'deck/1/fader': -30, 'deck/1/eq/tief': -20, 'deck/1/filter': 0.6, 'master/pegel': -18, xfader: 0.8 };
const report = () => sendeStrom('stand', { regler: SET, decks: {}, geladen: {} });

before(async () => {
  installiere({ html: fs.readFileSync(new URL('public/index.html', HIER), 'utf8'), speicher: {},
    antworten: { 'GET /bestand': { j: [] }, 'GET /loops': { j: [] } } });
  await import('../public/app.js');
  await pause(40);
});

test('REC ends on a hello that proves another core life, not on a keep-alive hello', async () => {
  const rec = await import('../public/loop_rec_view.js');
  const button = attrappe.body.querySelector('#rec-knopf');
  hello(900000);
  button.click();
  await pause(20);
  assert.equal(rec.recLaeuft, true);
  hello(901000);
  assert.equal(rec.recLaeuft, true, 'keep-alive: the recording runs on');
  hello(100);
  assert.equal(rec.recLaeuft, false);
  assert.equal(button.textContent, 'REC');
  assert.equal(button.classList.contains('wartend'), false);
});

test('after a start without continuation the handles stand at the default, like the numbers', () => {
  hello(900000);
  report();
  for (const p of Object.keys(SET)) assert.notEqual(handle(p).x, atDefault(p), `${p} is away from its default before the restart`);
  hello(950000);
  for (const p of Object.keys(SET)) assert.notEqual(handle(p).x, atDefault(p), `${p}: a keep-alive hello moves nothing`);
  hello(100);
  for (const p of Object.keys(SET)) assert.equal(handle(p).x, atDefault(p), p);
  const cap = handle('deck/1/fader').el.querySelector('.kappe');
  assert.equal(cap.style.bottom, `${atDefault('deck/1/fader') * 100}%`, 'the cap is drawn there too');
});

test('a held handle stays in the hand; let go without a move it goes to the default', () => {
  const pfad = 'deck/1/fader';
  hello(900000);
  report();
  const r = handle(pfad), el = r.el, held = r.x;
  Object.assign(el, { setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {} });
  el.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  hello(100);
  assert.equal(r.x, held);
  el.dispatch('pointerup', { pointerId: 1 });
  assert.equal(r.x, atDefault(pfad));
});

test('a held handle that is moved on the new core keeps the hand position when let go', async () => {
  const pfad = 'deck/1/fader';
  hello(900000);
  report();
  const r = handle(pfad), el = r.el;
  el.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
  hello(100);
  el.dispatch('pointermove', { pointerId: 1, clientX: 0, clientY: -2 });
  const moved = r.x;
  el.dispatch('pointerup', { pointerId: 1 });
  assert.equal(r.x, moved);
  await pause(20);
});
