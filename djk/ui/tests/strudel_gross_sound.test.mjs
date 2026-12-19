// Strudel large view, task 5: the sound part of a column. Pure part: klangSpalte reads the live dock model (the same cards the dock draws).
// DOM part: against the stand-in, with the class gross a knob drag on a stream with a graph posts /regler on erz/<n>/bk/<m>. Nothing leaves the process.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

const kn = (n) => ({ param: `k${n}`, name: `P${n}`, vorgabe: 0.5 });
const stand = (extra = {}) => ({
  strome: [1, 2, 3, 5], regler: {}, geladen: {}, graphen: [{ name: 'lead-saw', art: 'instrument' }], front: {}, hostFront: {},
  hostNamen: {}, inhalt: {}, gewaehlt: 'deck/1', limiter: { gebaut: false, grund: '' }, ...extra,
});
let liveModell, liveKanaele, klangSpalte;   // page modules touch `window` on load: imported after the stand-in is installed
const modellVon = (s) => liveModell(s, liveKanaele(s.strome));

// ---- DOM ----
const T = (typ, gruppe) => (gruppe ? { typ, gruppe } : { typ });
const LEER = T('leer');
const warte = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const q = (w, s) => w.querySelectorAll(s)[0];
const PANEL = { format: 'cypherdj-panel/2', geraet: { art: 'bk', graph: 'lead-saw' }, title: 'lead-saw',
  sections: [{ id: 'a', title: 'A', cols: 3, controls: [1, 2, 3].map((n) => ({
    id: `k${n}`, type: 'knob', label: `P${n}`, bind: { param: `k${n}` }, default: 0.5 })) }] };
let lagePlaetze = null, ansicht, live, graphen, klang, modul;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /strudel': { j: { text: '', status: null, autonom: true } },
      'GET /graphen': { j: { graphen: [{ name: 'lead-saw', art: 'instrument', regler_namen: {} }], geladen: { 'erz/5': 'lead-saw' } } },
      'GET /graphen/panel': { j: { panel: PANEL, regler: {} } },
      'POST /regler': { j: { ok: true } },
      'GET /lage': () => ({ j: { plaetze: lagePlaetze, container: [{ art: 'leer' }, { art: 'leer' }, { art: 'leer' }, { art: 'leer' }] } }),
    },
  });
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  El.prototype.setPointerCapture ??= function setPointerCapture() {};
  El.prototype.hasPointerCapture ??= function hasPointerCapture() { return true; };
  El.prototype.releasePointerCapture ??= function releasePointerCapture() {};
  Object.defineProperty(El.prototype, 'clientHeight', { get() { return 100; }, configurable: true });
  await import('../public/app.js');
  ansicht = await import('../public/slots_view.js');
  live = (await import('../public/live_view.js')).live;
  graphen = await import('../public/graphs_view.js');
  klang = await import('../public/strudel_gross_sound.js');
  ({ klangSpalte } = klang);
  ({ liveModell, liveKanaele } = await import('../public/live_dock/model.js'));
  modul = await import('../public/strudel_module.js');
  await warte();
});

test('with the class gross a knob drag on erz/5 posts /regler on erz/5/bk/1; outside gross nothing is built or refreshed', async () => {
  lagePlaetze = [LEER, LEER, T('strudel', 'g2'), LEER];
  live.projekt = { live: true, rev: 1, plaetze: [], returns: [], gruppen: [{ id: 'g2', name: 'STRUDEL', strudel: {} }],
    spuren: [{ id: 's5', nr: 15, name: 'S5', art: 'strom', strom: 5, ausgang: { art: 'gruppe', id: 'g2' }, fader_db: 0, pan: 0, mute: false, solo: false, clips: [] }] };
  await ansicht.holeLage(); await warte();
  await graphen.holeGraphen(); await graphen.holePanel('lead-saw'); await warte();
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '5');
  const bereich = q(zeile, '.sg-klang');
  assert.ok(bereich, 'the row carries a .sg-klang');
  assert.ok(q(zeile, '.sound-stimme'), 'the small sound column is untouched');
  klang.auffrischeGrossKlang();
  assert.equal(bereich.querySelectorAll('.knopf').length, 0, 'not large: nothing built');
  deck.classList.add('gross');
  klang.auffrischeGrossKlang();
  const knoepfe = bereich.querySelectorAll('.knopf');
  assert.equal(knoepfe.length, 3);
  const von = attrappe.anrufe.length;
  knoepfe[0].dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 100 });
  knoepfe[0].dispatch('pointermove', { pointerId: 1, clientX: 0, clientY: 20, shiftKey: false });
  knoepfe[0].dispatch('pointerup', { pointerId: 1 });
  await warte(120);
  const posts = attrappe.anrufe.slice(von).filter((a) => a.methode === 'POST' && a.url === '/regler');
  assert.ok(posts.length >= 1, 'a POST /regler went out');
  assert.equal(posts.at(-1).koerper.pfad, 'erz/5/bk/1');
  assert.ok(posts.at(-1).koerper.nach > 0.5, 'dragged up');
  deck.classList.remove('gross');
});

test('a Surge host on erz/2 without a graph: the host knobs, art surge', () => {
  const s = stand({ hostFront: { 'erz/2': { name: 'Surge XT', knoepfe: [kn(1), kn(2)] } } });
  const k = klangSpalte(modellVon(s), 'erz/2', {});
  assert.equal(k.art, 'surge');
  assert.equal(k.name, 'Surge XT');
  assert.deepEqual(k.knoepfe.map((x) => x.id), ['host:k1', 'host:k2']);
  assert.deepEqual(k.knoepfe.map((x) => x.name), ['P1', 'P2']);
});

test('a graph on erz/5: its front knobs as bk:, art graph', () => {
  const s = stand({ geladen: { 'erz/5': 'lead-saw' }, front: { 'lead-saw': [kn(1), kn(2), kn(3)] } });
  const k = klangSpalte(modellVon(s), 'erz/5', { graph: 'lead-saw' });
  assert.equal(k.art, 'graph');
  assert.equal(k.name, 'lead-saw');
  assert.deepEqual(k.knoepfe.map((x) => x.id), ['bk:k1', 'bk:k2', 'bk:k3']);
});

test('erz/1 plays the sample kit: art kit, no knobs; a host art names the host; an empty channel is leer', () => {
  const s = stand();
  const m = modellVon(s);
  assert.deepEqual(klangSpalte(m, 'erz/1', { kit: true }), { art: 'kit', name: 'sample kit', knoepfe: [] });
  assert.equal(klangSpalte(m, 'erz/2', { hostArt: 'vst3:rb338' }).art, 'rb338');
  assert.equal(klangSpalte(m, 'erz/3', { hostArt: 'vst3:baukasten' }).art, 'baukasten');
  assert.equal(klangSpalte(m, 'erz/5', {}).art, 'leer');
  assert.equal(klangSpalte(m, 'erz/9', {}).art, 'leer', 'no card at all');
});

test('kitStrom: the target the server names decides, the stream number only where it names none', () => {
  const { kitStrom } = klang;
  assert.equal(kitStrom(1, null), true, 'no target named: stream 1 is the sample kit as before');
  assert.equal(kitStrom(2, null), false);
  assert.equal(kitStrom(2, 'kit:battery'), true, 'a stream without host instruments plays a kit too');
  assert.equal(kitStrom(3, 'kit:battery+extra'), true);
  assert.equal(kitStrom(1, 'midi:1:1'), false, 'a host instrument on stream 1 is shown as the host');
  assert.equal(kitStrom(2, 'midi:2:1'), false);
  assert.equal(kitStrom(2, 'bk:juno-pad'), false);
  assert.equal(kitStrom(1, 'bk:juno-pad'), false);
  assert.equal(kitStrom(2, undefined), false);
  assert.equal(kitStrom(2, ''), false);
});

test('a kit column hides OPEN and says sample kit; the same column with a host target shows OPEN again', () => {
  const s = klang.baueGrossKlang(2);
  const offen = q(s, '[data-synth-oeffnen]');
  klang.baue(s, { art: 'kit', name: 'sample kit', knoepfe: [] }, 'erz/2');
  assert.equal(q(s, '.sg-klang-name').textContent, 'sample kit');
  assert.equal(offen.style.display, 'none', 'no instrument window for a kit');
  klang.baue(s, { art: 'surge', name: 'Surge XT', knoepfe: [] }, 'erz/2');
  assert.notEqual(offen.style.display, 'none');
});

test('a card with ten knobs shows eight', () => {
  const s = stand({ geladen: { 'erz/5': 'lead-saw' }, front: { 'lead-saw': Array.from({ length: 10 }, (_, i) => kn(i + 1)) } });
  assert.equal(klangSpalte(modellVon(s), 'erz/5', { graph: 'lead-saw' }).knoepfe.length, 8);
});


test('knob names go into the DOM as text and attributes, never as markup', () => {
  const roh = 'a"><b class="x">bold</b>&amp;';
  const s = klang.baueGrossKlang(5);
  klang.baue(s, { art: 'graph', name: roh, knoepfe: [{ id: 'bk:k1', name: roh, vorgabe: 0.5 }] }, 'erz/5');
  const el = q(s, '.knopf');
  assert.equal(el.getAttribute('aria-label'), roh);
  assert.equal(el.getAttribute('title'), `${roh} · drag up/down, wheel, shift = fine`);
  assert.equal(q(s, '.sound-knopf').querySelectorAll('span')[0].textContent, roh);
  assert.equal(s.querySelectorAll('b').length, 0, 'no element came out of the name');
  assert.equal(q(s, '.sg-klang-name').textContent, roh);
});
