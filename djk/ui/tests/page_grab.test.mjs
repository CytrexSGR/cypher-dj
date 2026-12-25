// The GRAB menu of the page (public/grab.js): what a press on a length sends and what the page says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

let refuse = false;
const a = installiere({ html: '<body><div id="meldung"></div><button id="k"></button></body>', antworten: {
  'POST /grab': () => (refuse ? { status: 409, j: { fehler: 'platz_belegt', text: 'no groove box with room and no free place' } }
    : { j: { ok: true, text: 'Grab C 1200: 2 bars in 8 slices on box F, track 1. It runs in time: open fader F to hear it.' } }) } });
const { openGrabMenu, closeGrabMenu } = await import('../public/grab.js');
const ready = () => new Promise((ok) => setTimeout(ok, 5));
const posts = () => a.anrufe.filter((x) => x.url === '/grab').map((x) => x.koerper);
const menu = () => document.body?.querySelector('.grab-menue') ?? null;
const message = () => document.querySelector('#meldung').textContent;
const bars = (n) => document.querySelector(`.grab-menue [data-grab-bars="${n}"]`);

test('one press on a length starts the grab with the chosen slices; the answer of the server stands on the page', async () => {
  const k = document.querySelector('#k');
  openGrabMenu(k, 3);
  assert.deepEqual([1, 2, 4].map((n) => bars(n).textContent), ['1 bar', '2 bars', '4 bars']);
  document.querySelector('.grab-menue [data-grab-slices="8"]').click();
  assert.match(bars(1).title, /from the next bar line/);
  assert.match(bars(4).title, /from the next 4 bar block/);
  bars(2).click();
  assert.equal(menu(), null, 'the menu closes');
  assert.match(message(), /from the next 2 bar block/, 'a 2 bar take does not start on the next bar line');
  await ready();
  assert.deepEqual(posts(), [{ place: 3, bars: 2, slices: 8 }]);
  assert.match(message(), /box F, track 1/);
});

test('a second press on the key closes the menu; the slices stay chosen; a refusal is said, not repeated', async () => {
  const k = document.querySelector('#k');
  openGrabMenu(k, 9);
  assert.ok(menu());
  openGrabMenu(k, 9);
  assert.equal(menu(), null);
  openGrabMenu(k, 9);
  refuse = true;
  bars(1).click();
  await ready();
  assert.deepEqual(posts().at(-1), { place: 9, bars: 1, slices: 8 });
  assert.equal(posts().length, 2);
  assert.match(message(), /^GRAB L: no groove box with room/);
  closeGrabMenu();
});
