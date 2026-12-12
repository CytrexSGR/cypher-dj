// COLOR type per channel on the page: each channel's COLOR knob names its own type or the global one, the target selector decides what the type
// buttons write (global color/art, or <channel>/color/art), and the lit type again returns a channel to following the global type.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';

const knopf = (k) => `<div class="zug"><div class="knopfzeile"><div class="knopf regler" data-teil="filter" data-pfad="${k}/filter"></div><div class="beschrift"><label>FILTER</label></div></div></div>`;
const HTML = `<body><div id="meldung"></div><div id="colorfx"><select id="colorziel"></select><button data-colorfolgen hidden></button>
  ${[0, 1, 2, 3, 4, 5].map((n) => `<button data-colorart="${n}"></button>`).join('')}</div>
  ${knopf('deck/1')}${knopf('pad/2')}</body>`;
const etikett = (k) => document.querySelector(`.knopf[data-pfad="${k}/filter"]`).parentElement.querySelector('label').textContent;
const ruhe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };

async function start() {
  const a = installiere({ html: HTML, antworten: { 'POST /regler': { j: { ok: true } } } });
  window.djkGesendet = [];
  const { zustand } = await import('../public/page_state.js');
  const m = await import('../public/color_view.js');
  zustand.regler = { 'color/art': 0, 'color/param': 0.5 };
  return { a, zustand, m };
}
const posts = (a) => a.anrufe.filter((c) => c.methode === 'POST' && /regler/.test(c.url ?? c.pfad ?? ''));

test('each COLOR knob names the channel\'s own type, else the global one', async () => {
  const { zustand, m } = await start();
  m.zeigeColor();
  assert.equal(etikett('deck/1'), 'FILTER');
  zustand.regler = { 'color/art': 2, 'pad/2/color/art': 4, 'deck/1/color/art': -1 };
  m.zeigeColor();
  assert.equal(etikett('deck/1'), 'DUB ECHO', 'deck/1 follows the global type (-1)');
  assert.equal(etikett('pad/2'), 'NOISE', 'pad/2 has its own type');
});

test('with a channel selected the type buttons write <channel>/color/art, the lit one again writes -1; with ALL they write the global row', async () => {
  const { a, zustand, m } = await start();
  m.bindeColor();
  const knopfArt = (n) => document.querySelector(`[data-colorart="${n}"]`);
  document.querySelector('#colorziel').value = 'pad/2';
  zustand.regler = { 'color/art': 0 };
  m.zeigeColor();
  knopfArt(2).click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { pfad: 'pad/2/color/art', nach: 2, ab: 'jetzt' });
  zustand.regler = { 'color/art': 0, 'pad/2/color/art': 2 };
  m.zeigeColor();
  assert.ok(knopfArt(2).classList.contains('an'), 'the own type of the selected channel is lit');
  assert.ok(!document.querySelector('[data-colorfolgen]').hidden, 'FOLLOW is offered for a channel');
  knopfArt(2).click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { pfad: 'pad/2/color/art', nach: -1, ab: 'jetzt' });
  document.querySelector('#colorziel').value = '';
  m.zeigeColor();
  knopfArt(3).click(); await ruhe();
  assert.deepEqual(posts(a).at(-1).koerper, { pfad: 'color/art', nach: 3, ab: 'jetzt' });
});
