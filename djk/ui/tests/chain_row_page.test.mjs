// The chip row of the effect chains in a real page (headless Chrome against the project stub): add two effects, switch one off in one click, reorder by
// mouse, keyboard and finger, replace and remove from the chip menu, and no card changes its place or size in any state. The core's side is played by
// SSE events; what the page sends is recorded in the page. Without google-chrome skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { starteSeite, bis, sei, warte } from '../check/page_mock.mjs';
import { orderEncode, orderDecode } from '../public/chain_names.js';
import { pultChainStrips, pultChainSlots } from '../public/pult.js';

const CHROME = fs.existsSync('/usr/bin/google-chrome');
const effekt = (name, extra = {}) => ({ name, art: 'effekt', regler_namen: {}, latenz: 0, ...extra });
const GRAPHEN = { graphen: [effekt('fx-echo'), effekt('fx-filterbox', { regler_namen: { 1: 'Cutoff' } }), effekt('fx-federhall', { regler_namen: { 1: 'Spring' } }), effekt('fx-drive', { latenz: 69 })], uebersprungen: [], geladen: {} };
const ANTWORTEN = { '/graphen': GRAPHEN, '/graph/plaetze': { plaetze: pultChainStrips.map((id) => ({ id, latenz_max: id === 'master' ? 0 : 128 })) } };

const karte = (id) => `#live-dock [data-strang="${id}"]`;
const zelle = (id, pos) => `${karte(id)} [data-w="chain-cell"][data-pos="${pos}"]`;
const teil = (id, pos, w) => `${zelle(id, pos)} [data-w="${w}"]`;
const zustandJs = (id) => `[...document.querySelectorAll(${JSON.stringify(`${karte(id)} [data-w="chain-cell"]`)})].map((c) => c.dataset.state)`;
const namenJs = (id) => `[...document.querySelectorAll(${JSON.stringify(`${karte(id)} [data-w="chain-name"]`)})].map((c) => (c.closest('.fx-chip').hidden ? '' : c.textContent))`;
const rechteckeJs = `[...document.querySelectorAll('#live-dock [data-w="karte-live"]')].map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.strang, Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })`;

async function seite(t) {
  const s = await starteSeite({ breite: 1920, hoehe: 1080, antworten: ANTWORTEN });
  t.after(() => s.stoppe());
  await s.b.oeffne(s.url);
  await bis(s, `document.readyState === 'complete' && !!document.querySelector('[data-bereich="effekte"]')`);
  await s.w(`(() => { window.__gesendet = []; const f = window.fetch; window.fetch = (u, o) => { const w = String(u); if (o?.method === 'POST' && /^\\/(regler|graph|graph\\/chain|controller\\/fokus)$/.test(w)) {
    window.__gesendet.push({ w, d: JSON.parse(o.body) }); return Promise.resolve(new Response(JSON.stringify({ ok: true, quittung: { status: 3 } }), { status: 200, headers: { 'content-type': 'application/json' } })); } return f(u, o); }; })()`);
  await s.b.klick('[data-bereich="effekte"]');
  await bis(s, `document.querySelectorAll('#live-dock [data-w="chain-cell"]').length > 0`);
  return s;
}
const sse = (s, a, f) => s.post('/attrappe/sse', { a, f });
const gesendet = (s, weg) => s.w(`window.__gesendet.filter((x) => x.w === ${JSON.stringify(weg)}).map((x) => x.d)`);
const vergiss = (s) => s.w(`(window.__gesendet = [], true)`);
const lade = (s, geladen) => sse(s, 'graphen', { geladen });
const reihe = (s, pfad, wert) => sse(s, '/e/regler', { pfad, wert });

test('every strip and the master has a row of four cells; + adds through the picker, the dot switches, the row is otherwise untouched', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await seite(t);
  const karten = await s.w(`[...document.querySelectorAll('#live-dock [data-w="karte-live"]')].filter((k) => k.querySelector('[data-w="chain-cell"]')).map((k) => [k.dataset.strang, k.querySelectorAll('[data-w="chain-cell"]').length])`);
  assert.deepEqual(karten, pultChainStrips.map((id) => [id, pultChainSlots]));
  assert.deepEqual(await s.w(zustandJs('deck/1')), ['empty', 'empty', 'empty', 'empty']);
  await warte(400);
  const vorher = await s.w(rechteckeJs);

  // + opens the effect picker with its search field focused: type and Enter
  await s.b.klick(teil('deck/1', 1, 'chain-add'));
  await sei(s, `document.activeElement?.classList.contains('iw-suche') && document.activeElement.placeholder`, 'Search effects', 'the picker asks for an effect');
  await s.b.sende('Input.insertText', { text: 'echo' });
  await s.b.taste('Enter', 'Enter');
  await bis(s, `window.__gesendet.some((x) => x.w === '/graph')`);
  assert.deepEqual(await gesendet(s, '/graph'), [{ kanal: 'deck/1', name: 'fx-echo' }]);
  assert.deepEqual(await gesendet(s, '/regler'), [], 'no start values before the load: the page server writes them once the graph is in place');
  await lade(s, { 'deck/1': 'fx-echo' });
  await sei(s, namenJs('deck/1'), ['1echo', '', '', ''], 'the first chip');

  await s.b.klick(teil('deck/1', 2, 'chain-add'));
  await bis(s, `!!document.querySelector('.iw-suche')`);
  await s.b.sende('Input.insertText', { text: 'filter' });
  await s.b.taste('Enter', 'Enter');
  await bis(s, `window.__gesendet.filter((x) => x.w === '/graph').length === 2`);
  assert.deepEqual((await gesendet(s, '/graph'))[1], { kanal: 'deck/1.2', name: 'fx-filterbox' });
  await lade(s, { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox' });
  await sei(s, namenJs('deck/1'), ['1echo', '2filterbox', '', ''], 'two effects in series');

  // the dot switches off with one click, and on again
  await vergiss(s);
  await s.b.klick(teil('deck/1', 2, 'chain-power'));
  await bis(s, `window.__gesendet.length > 0`);
  assert.deepEqual(await gesendet(s, '/regler'), [{ pfad: 'deck/1.2/on', nach: 0, ab: 'jetzt' }]);
  await sei(s, zustandJs('deck/1'), ['on', 'off', 'empty', 'empty'], 'off at once');
  assert.equal(await s.w(`document.querySelector(${JSON.stringify(teil('deck/1', 2, 'chain-power'))}).getAttribute('aria-pressed')`), 'false');
  await s.b.klick(teil('deck/1', 2, 'chain-power'));
  await sei(s, zustandJs('deck/1'), ['on', 'on', 'empty', 'empty'], 'and on');
  assert.deepEqual(await s.w(rechteckeJs), vorher, 'no card moved or changed its size');
  assert.equal(await s.w(`[...document.querySelectorAll('#live-dock .fx-row')].some((r) => r.innerText.includes('%'))`), false, 'no per cent in the visible row');
  const fehler = s.b.konsole.filter((k) => k.typ === 'exception' || /is not defined|Cannot read/.test(k.text ?? ''));
  assert.deepEqual(fehler, []);
});

test('sleeping, ringing out, switched off by the protection: each shows in place, nothing moves', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await seite(t);
  await warte(400);
  const vorher = await s.w(rechteckeJs);
  await lade(s, { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox', 'deck/1.3': 'fx-federhall', 'deck/1.4': 'fx-drive' });
  await sei(s, zustandJs('deck/1'), ['on', 'on', 'on', 'on']);
  const rep = (slot, extra) => sse(s, '/zustand/chain', { strip: 'deck/1', order: 0, slot, on: 1, mix: 1, asleep: 0, leaving: 0, cost: 2, ...extra });
  await rep(2, { asleep: 1 });
  await sei(s, `${zustandJs('deck/1')}[1]`, 'asleep');
  assert.ok(await s.w(`Number(getComputedStyle(document.querySelector(${JSON.stringify(`${zelle('deck/1', 2)} .fx-chip`)})).opacity) < 0.8`), 'a sleeping slot is dimmed');
  await reihe(s, 'deck/1.3/on', 0);
  await sse(s, '/e/chain_overload', { strip: 'deck/1', slot: 3, cost: 41, load: 96 });
  await sei(s, `${zustandJs('deck/1')}[2]`, 'protected');
  await sei(s, `document.querySelector(${JSON.stringify(`${zelle('deck/1', 3)} .fx-note`)}).textContent`, 'too heavy: off', 'the reason as text');
  assert.match(await s.w(`document.querySelector(${JSON.stringify(teil('deck/1', 3, 'chain-name'))}).title`), /overload protection: it took 41 %/);
  // the graph of slot 4 is taken out: its cell keeps its name while the tail rings out, the others stay where they are
  await lade(s, { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox', 'deck/1.3': 'fx-federhall' });
  await rep(4, { leaving: 1 });
  await sei(s, `${zustandJs('deck/1')}[3]`, 'leaving');
  assert.equal(await s.w(`document.querySelector(${JSON.stringify(teil('deck/1', 4, 'chain-name'))}).textContent`), '4drive');
  assert.deepEqual(await s.w(rechteckeJs), vorher, 'four effects, asleep, off, tail: every card as before');
  // a long name is cut inside its cell (seen on the real page: the chip reached into its neighbour)
  await lade(s, { 'deck/1': 'fx-a-very-long-effect-name-indeed', 'deck/1.2': 'fx-filterbox', 'deck/1.3': 'fx-federhall' });
  await sei(s, `${namenJs('deck/1')}[0]`, '1a-very-long-effect-name-indeed');
  assert.equal(await s.w(`[...document.querySelectorAll('#live-dock .fx-chip:not([hidden])')].every((c) => c.getBoundingClientRect().right <= c.parentElement.getBoundingClientRect().right + 0.5)`), true, 'no chip reaches past its cell');
  // the fading chip takes the next effect: a click on it opens the picker
  await s.b.klick(teil('deck/1', 4, 'chain-name'));
  await sei(s, `document.querySelector('.iw-suche')?.placeholder`, 'Search effects');
  await s.b.taste('Escape', 'Escape');
  await rep(4, { leaving: 0 });
  await sei(s, `${zustandJs('deck/1')}[3]`, 'empty');
  assert.deepEqual(await s.w(rechteckeJs), vorher);
});

test('the order changes by dragging a chip and by Alt+arrow, the focus follows; the menu replaces and removes', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await seite(t);
  await lade(s, { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox' });
  await sei(s, namenJs('deck/1'), ['1echo', '2filterbox', '', '']);
  const b = await s.b.mitte(teil('deck/1', 2, 'chain-name')), a = await s.b.mitte(teil('deck/1', 1, 'chain-name'));
  await vergiss(s);
  await s.b.ziehe(teil('deck/1', 2, 'chain-name'), a.x - b.x, 0);
  await bis(s, `window.__gesendet.some((x) => x.w === '/graph/chain')`);
  assert.deepEqual(await gesendet(s, '/graph/chain'), [{ channel: 'deck/1', order: [2, 1, 3, 4] }]);
  await sei(s, namenJs('deck/1'), ['1filterbox', '2echo', '', ''], 'the new order shows at once');
  assert.equal(await s.w(`!!document.querySelector('[id^="live:fx"], [data-fenster-id^="live:fx"]')`), false, 'a drag opens no window');
  await reihe(s, 'deck/1/order', orderEncode([2, 1, 3, 4]));

  // keyboard: Alt+Right moves the focused chip one cell, the focus goes with it
  await vergiss(s);
  await s.w(`document.querySelector(${JSON.stringify(teil('deck/1', 1, 'chain-name'))}).focus()`);
  await s.b.taste('ArrowRight', 'ArrowRight', 1);
  await bis(s, `window.__gesendet.length > 0`);
  assert.deepEqual(await gesendet(s, '/graph/chain'), [{ channel: 'deck/1', order: orderDecode(0) }]);   // back in slot order
  await sei(s, `document.activeElement?.closest('[data-w="chain-cell"]')?.dataset.pos + ' ' + document.activeElement?.textContent`, '2 2filterbox');

  // right click: REPLACE and REMOVE
  await s.w(`document.querySelector(${JSON.stringify(teil('deck/1', 1, 'chain-name'))}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 800 }))`);
  await sei(s, `[...document.querySelectorAll('.p-menue .menue-punkt')].map((x) => x.textContent)`, ['Replace…', 'Remove']);
  await vergiss(s);
  await s.w(`[...document.querySelectorAll('.p-menue .menue-punkt')].find((x) => x.textContent === 'Remove').click()`);
  await bis(s, `window.__gesendet.length > 0`);
  assert.deepEqual(await gesendet(s, '/graph/chain'), [{ channel: 'deck/1', slot: 1, remove: true }]);
  await s.w(`document.querySelector(${JSON.stringify(teil('deck/1', 2, 'chain-name'))}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 800 }))`);
  await sei(s, `[...document.querySelectorAll('.p-menue .menue-punkt')].map((x) => x.textContent)`, ['Replace…', 'Remove'], 'the menu of the second chip');
  await vergiss(s);
  await s.w(`[...document.querySelectorAll('.p-menue .menue-punkt')].find((x) => x.textContent === 'Replace…').click()`);
  await bis(s, `!!document.querySelector('.iw-suche')`);
  await s.b.sende('Input.insertText', { text: 'federhall' });
  await s.b.taste('Enter', 'Enter');
  await bis(s, `window.__gesendet.some((x) => x.w === '/graph')`);
  assert.deepEqual(await gesendet(s, '/graph'), [{ kanal: 'deck/1.2', name: 'fx-federhall' }]);
});

test('a click on a chip opens its device with the picker of its slot; the mix knob writes the mix row', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await seite(t);
  await lade(s, { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox' });
  await sei(s, namenJs('deck/1'), ['1echo', '2filterbox', '', '']);
  await s.b.klick(teil('deck/1', 2, 'chain-name'));
  await sei(s, `document.querySelector('[data-w="fenster"][data-fenster-id="live:fx:deck/1.2"] [data-w="fenster-unter"]')?.textContent`, 'A · FX 2');
  await sei(s, `document.querySelector('[data-fenster-id="live:fx:deck/1.2"] select[data-graphwahl="deck/1.2"]')?.value`, 'fx-filterbox', 'the slot has its own picker');
  await s.w(`document.querySelector('[data-fenster-id="live:fx:deck/1.2"] [data-w="fenster-zu"]').click()`);
  await vergiss(s);
  await s.b.ziehe(`${zelle('deck/1', 1)} [data-w="chain-mix"]`, 0, 60);
  await bis(s, `window.__gesendet.some((x) => x.w === '/regler')`);
  await warte(150);
  const mix = (await gesendet(s, '/regler')).at(-1);
  assert.equal(mix.pfad, 'deck/1/mix');
  assert.ok(mix.nach < 0.9 && mix.nach >= 0, `dragged down: ${mix.nach}`);
});

test('an open device window follows the effect of its slot, also while one of its controls has the focus', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await seite(t);
  const fenster = '[data-fenster-id="live:fx:deck/1"]';
  const namen = `[...document.querySelectorAll('${fenster} .kl-name')].map((e) => e.textContent)`;
  await lade(s, { 'deck/1': 'fx-filterbox' });
  await sei(s, namenJs('deck/1'), ['1filterbox', '', '', '']);
  await s.b.klick(teil('deck/1', 1, 'chain-name'));
  await sei(s, namen, ['Cutoff']);
  await s.w(`(document.querySelector('${fenster} .kl-knopf').focus(), window.__knopf = document.activeElement, true)`);
  assert.equal(await s.w(`document.querySelector('${fenster} .bkliste').contains(window.__knopf)`), true, 'a control of the window has the focus');

  await lade(s, { 'deck/1': 'fx-filterbox', 'deck/2': 'fx-echo' });   // a change elsewhere: the control under the hand stays
  await warte(200);
  assert.equal(await s.w(`document.activeElement === window.__knopf`), true, 'the same effect: not rebuilt under the hand');

  await lade(s, { 'deck/1': 'fx-federhall', 'deck/2': 'fx-echo' });   // the agent puts another effect into the slot
  await sei(s, namen, ['Spring'], 'the knobs of the new effect, not the old ones under its title');
});

test('the agent changes the chain under the hand: a drag moves the effect that was grabbed, an open menu does not remove another one', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await seite(t);
  await lade(s, { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox' });
  await sei(s, namenJs('deck/1'), ['1echo', '2filterbox', '', '']);
  const nach = await s.b.mitte(teil('deck/1', 3, 'chain-add')), von = await s.b.mitte(teil('deck/1', 2, 'chain-name'));
  await vergiss(s);
  await s.b.maus('mouseMoved', von.x, von.y, { buttons: 0 });
  await s.b.maus('mousePressed', von.x, von.y);   // filterbox, slot 2
  await reihe(s, 'deck/1/order', orderEncode([2, 1, 3, 4]));   // the agent swaps the two meanwhile
  await sei(s, namenJs('deck/1'), ['1filterbox', '2echo', '', '']);
  for (const x of [von.x + 10, (von.x + nach.x) / 2, nach.x]) await s.b.maus('mouseMoved', x, von.y);   // first within the chip, as a hand does
  await s.b.maus('mouseReleased', nach.x, von.y);
  await bis(s, `window.__gesendet.some((x) => x.w === '/graph/chain')`);
  assert.deepEqual(await gesendet(s, '/graph/chain'), [{ channel: 'deck/1', order: [1, 3, 2, 4] }], 'slot 2 goes to the third place, the agent keeps the rest');

  await lade(s, { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox' });
  await reihe(s, 'deck/1/order', 0);
  await sei(s, namenJs('deck/1'), ['1echo', '2filterbox', '', '']);
  await s.w(`document.querySelector(${JSON.stringify(teil('deck/1', 1, 'chain-name'))}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 800 }))`);
  await sei(s, `[...document.querySelectorAll('.p-menue .menue-punkt')].map((x) => x.textContent)`, ['Replace…', 'Remove']);
  await lade(s, { 'deck/1': 'fx-federhall', 'deck/1.2': 'fx-filterbox' });   // the agent replaced the effect the menu belongs to
  await sei(s, `${namenJs('deck/1')}[0]`, '1federhall');
  await vergiss(s);
  await s.w(`[...document.querySelectorAll('.p-menue .menue-punkt')].find((x) => x.textContent === 'Remove').click()`);
  await warte(300);
  assert.deepEqual(await gesendet(s, '/graph/chain'), [], 'the new effect stays');
});

test('Escape in the device window closes the window only, the drawer with the chips stays', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await seite(t);
  await lade(s, { 'deck/1': 'fx-echo' });
  await sei(s, `${namenJs('deck/1')}[0]`, '1echo');
  assert.equal(await s.w(`document.body.classList.contains('lib-zu')`), false, 'the drawer is open');
  await s.b.klick(teil('deck/1', 1, 'chain-name'));
  await sei(s, `!!document.querySelector('[data-fenster-id="live:fx:deck/1"]')`, true);
  await s.b.taste('Escape', 'Escape');
  await sei(s, `!!document.querySelector('[data-fenster-id="live:fx:deck/1"]')`, false, 'the window is closed');
  assert.equal(await s.w(`document.body.classList.contains('lib-zu')`), false, 'and the drawer is still open');
  await s.b.taste('Escape', 'Escape');
  await sei(s, `document.body.classList.contains('lib-zu')`, true, 'without a window Escape closes the drawer as before');
});

test('with a finger: a drag reorders, holding a chip opens its menu without opening the device', { skip: !CHROME && 'no google-chrome' }, async (t) => {
  const s = await seite(t);
  await lade(s, { 'deck/1': 'fx-echo', 'deck/1.2': 'fx-filterbox' });
  await sei(s, namenJs('deck/1'), ['1echo', '2filterbox', '', '']);
  await s.b.sende('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const touch = (type, p) => s.b.sende('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
  const a = await s.b.mitte(teil('deck/1', 1, 'chain-name')), b = await s.b.mitte(teil('deck/1', 2, 'chain-name'));
  await vergiss(s);
  await touch('touchStart', a);
  for (let i = 1; i <= 8; i += 1) await touch('touchMove', { x: a.x + ((b.x - a.x) * i) / 8, y: a.y });
  await touch('touchEnd');
  await bis(s, `window.__gesendet.some((x) => x.w === '/graph/chain')`);
  assert.deepEqual(await gesendet(s, '/graph/chain'), [{ channel: 'deck/1', order: [2, 1, 3, 4] }]);
  await reihe(s, 'deck/1/order', orderEncode([2, 1, 3, 4]));
  await warte(200);
  const c = await s.b.mitte(teil('deck/1', 1, 'chain-name'));
  await touch('touchStart', c);
  await warte(800);
  await touch('touchEnd');
  await sei(s, `[...document.querySelectorAll('.p-menue .menue-punkt')].map((x) => x.textContent)`, ['Replace…', 'Remove']);
  await warte(200);
  assert.equal(await s.w(`!!document.querySelector('[data-fenster-id^="live:fx"]')`), false, 'holding opens no window');
});
