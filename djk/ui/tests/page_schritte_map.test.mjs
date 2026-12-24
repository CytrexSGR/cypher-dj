// Wave 28 U2: the step map panel of the large Strudel view. The rules are pure (schritte_map_logic.js); the page runs against the DOM stand-in,
// GET /schritte is a stub that counts the asks.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { karteFrageJetzt, takteMsVon, musterZeichen, karteModell } from '../public/schritte_map_logic.js';
import { voll } from './helpers/places.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(PUBLIC, 'strudel_gross.css'), 'utf8');
const T = (typ, gruppe) => (gruppe ? { typ, gruppe } : { typ });
const LEER = T('leer');
const warte = () => new Promise((r) => setTimeout(r, 30));

// The answer of the real server for a kick, a hat on every step and a bass under the kick (the shape of GET /schritte of wave 26).
const ANTWORT = {
  takt: 370, takte: 1, raster: 16,
  stroeme: [
    { strom: 1, stimmen: [{ name: 'bd', schritte: [1, 5, 9, 13], raster: 'x...x...x...x...', tief: true }, { name: 'hh', schritte: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], tief: false }], einsaetze: 20 },
    { strom: 2, stimmen: [{ name: 'surge-bass', schritte: [1], tief: true, ton: 'g1', hz: 49, abseits: ['6+1/3', '9+8/9', '15+2/9'] }], einsaetze: 4 },
  ],
  gesamt: { einsaetze_je_takt: 24, belegte_16tel: 16, je_schritt: [3, 1, 1, 1, 2, 1, 1, 1, 2, 1, 1, 1, 2, 1, 1, 1] },
  tief_auf_tief: [{ schritt: 1, wer: ['strom 1 bd', 'strom 2 c2 65 Hz'] }],
  ohne_loch: [{ strom: 1, name: 'hh', schritte: 16 }],
  hinweise: [],
};

test('the model: one row per voice with sixteen cells; the clash lands on the low voices of the streams named, a voice without a hole is marked', () => {
  const m = karteModell(ANTWORT);
  assert.deepEqual(m.reihen.map((r) => [r.strom, r.name, r.tief, r.loch, r.ton, r.einsaetze]),
    [[1, 'bd', true, false, null, 4], [1, 'hh', false, true, null, 16], [2, 'surge-bass', true, false, 'g1', 4]]);
  assert.ok(m.reihen.every((r) => r.zellen.length === 16));
  const klash = (r) => r.zellen.map((z, i) => (z.klash ? i + 1 : 0)).filter(Boolean);
  assert.deepEqual(m.reihen.map(klash), [[1], [], [1]], 'step 1: the kick and the bass; the hat is no low voice, its other kick steps do not clash');
  assert.deepEqual(m.reihen[0].zellen.filter((z) => z.an).length, 4);
  assert.equal(m.einsaetze, 24);
  assert.deepEqual(m.gesamt.slice(0, 5), [3, 1, 1, 1, 2]);
  assert.match(m.befund.join(' | '), /low hits together: step 1/);
  assert.match(m.befund.join(' | '), /no hole: stream 1 hh/);
});

test('the model: dense steps mark the cells of the voices above the low end only; an empty or odd answer draws nothing and does not throw', () => {
  const m = karteModell({ ...ANTWORT, tief_auf_tief: [], ohne_loch: [], oben_dicht: { einsaetze_je_takt: 30, stimmen: [], dichte_schritte: [2, 3] } });
  assert.deepEqual(m.reihen[1].zellen.map((z, i) => (z.dicht ? i + 1 : 0)).filter(Boolean), [2, 3]);
  assert.equal(m.reihen[0].zellen.some((z) => z.dicht), false, 'the kick is a low voice');
  assert.match(m.befund.join(' '), /dense: 30 hits per bar/);
  for (const leer of [null, undefined, {}, { stroeme: 'x', tief_auf_tief: 4 }]) {
    const e = karteModell(leer);
    assert.deepEqual([e.reihen.length, e.raster, e.einsaetze], [0, 16, 0]);
  }
});

test('when to ask: at the first look, then only when a pattern changed, and at most once per bar; never while a request is out', () => {
  const k = (o) => karteFrageJetzt({ zeichen: 'a', gefragt: null, letzteMs: -Infinity, jetzt: 1000, takteMs: 1875, unterwegs: false, ...o });
  assert.equal(k({}), true, 'the first look asks at once');
  assert.equal(k({ gefragt: 'a', letzteMs: 0 }), false, 'same patterns: no new ask, however many bars passed');
  assert.equal(k({ gefragt: 'b', letzteMs: 0, jetzt: 1000 }), false, 'changed, but the last ask is less than a bar ago');
  assert.equal(k({ gefragt: 'b', letzteMs: 0, jetzt: 1875 }), true, 'changed and a bar passed');
  assert.equal(k({ unterwegs: true }), false);
  assert.equal(k({ gefragt: null, letzteMs: 900 }), false, 'the first ask failed (nothing answered yet): not again within the bar');
  assert.equal(k({ gefragt: null, letzteMs: 900, jetzt: 900 + 1875 }), true, 'a failed first ask is repeated once the bar has passed');
  assert.equal(takteMsVon(4, 128 / 60000), 1875);
  assert.equal(takteMsVon(4, 0), 1875, 'a stopped clock counts a bar at 128 BPM');
  assert.equal(musterZeichen([[1, ' s("bd") '], [2, 'silence']], 4), musterZeichen([[1, 's("bd")'], [2, '']], 4), 'blanks and silence are no change');
  assert.notEqual(musterZeichen([[1, 's("bd")']], 4), musterZeichen([[1, 's("bd*2")']], 4));
  assert.notEqual(musterZeichen([[1, 'x']], 4), musterZeichen([[1, 'x']], 3), 'a new bar length is a change');
});

// ---- the page
let lagePlaetze = null, ansicht, live, karte, gross;
let schritteAntwort = ANTWORT;
let stehtOffen = false;
const deckC = () => attrappe.body.querySelectorAll('#deck-c')[0];
const panel = () => attrappe.body.querySelectorAll('#sg-karte')[0];
const knopf = () => attrappe.body.querySelectorAll('[data-sg-karte]')[0];
const grossKnopf = () => attrappe.body.querySelectorAll('#deck-c .deckkopf [data-strudel-gross]')[0];
const asks = () => attrappe.anrufe.filter((a) => a.url === '/schritte' && a.methode === 'GET').length;
const strom = (n) => ({ id: `s${n}`, nr: n + 10, name: `S${n}`, art: 'strom', strom: n, ausgang: { art: 'gruppe', id: 'g2' }, fader_db: 0, pan: 0, mute: false, solo: false, clips: [] });
const projekt = () => ({ live: true, rev: 1, plaetze: [], spuren: [strom(5)], returns: [], gruppen: [{ id: 'g2', name: 'STRUDEL', strudel: {} }] });

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /strudel': () => ({ j: { text: 's("bd")', status: null, autonom: true } }),
      'GET /schritte': () => ({ j: schritteAntwort }), 'GET /gewissen': () => ({ j: { stand: [] } }),
      'GET /lage': () => ({ j: { plaetze: voll(lagePlaetze), container: [{ art: 'leer' }, { art: 'leer' }, { art: 'leer' }, { art: 'leer' }] } }),
    },
  });
  globalThis.addEventListener = () => {};
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  El.prototype.setPointerCapture ??= function setPointerCapture() {};
  El.prototype.hasPointerCapture ??= function hasPointerCapture() { return true; };
  Object.defineProperty(El.prototype, 'clientHeight', { get() { return 100; }, configurable: true });
  await import('../public/app.js');
  ansicht = await import('../public/slots_view.js');
  live = (await import('../public/live_view.js')).live;
  karte = await import('../public/schritte_map.js');
  gross = await import('../public/strudel_gross.js');
  lagePlaetze = [LEER, LEER, T('strudel', 'g2'), LEER];
  live.projekt = projekt();
  await ansicht.holeLage();
  await warte();
});

test('the panel and its button exist, hidden while the view is small; the small deck never asks the server', async () => {
  assert.ok(panel(), 'the panel is in the deck'); assert.ok(knopf(), 'the button is in the deck head');
  assert.equal(knopf().parent.className, 'deckkopf');
  karte.auffrischeSchrittekarte(1000); await warte();
  assert.equal(panel().hidden, true); assert.equal(knopf().hidden, true);
  assert.equal(asks(), 0, 'no ask while the view is small');
});

test('large view: the panel shows the rows of the answer, the clash and the hole marked, the onsets at the edge; one ask per look', async () => {
  grossKnopf().click(); await warte();
  assert.equal(gross.strudelGrossOffen(), true); stehtOffen = true;
  karte.auffrischeSchrittekarte(2000); await warte();
  assert.equal(panel().hidden, false); assert.equal(knopf().hidden, false);
  assert.equal(knopf().getAttribute('aria-pressed'), 'true');
  const reihen = panel().querySelectorAll('.sk-reihe').filter((r) => !/sk-summe/.test(r.className));
  assert.equal(reihen.length, 3, 'one row per voice');
  assert.equal(reihen[0].querySelectorAll('.sk-zelle').length, 16);
  assert.equal(reihen[0].querySelectorAll('.sk-zelle').filter((c) => c.getAttribute('data-an') !== null).length, 4);
  assert.equal(reihen[0].querySelectorAll('.sk-zelle').filter((c) => c.getAttribute('data-klash') !== null).length, 1, 'the kick clashes on step 1');
  assert.equal(reihen[0].querySelectorAll('.sk-zelle').filter((c) => /sk-beat/.test(c.className)).length, 4, 'a line at every beat');
  assert.match(reihen[0].querySelectorAll('.sk-tief')[0].textContent, /LOW/);
  assert.equal(reihen[1].getAttribute('data-loch') !== null, true, 'the hat has no hole');
  assert.match(reihen[1].querySelectorAll('.sk-loch')[0].textContent, /NO HOLE/);
  assert.match(reihen[2].querySelectorAll('.sk-name')[0].textContent, /surge-bass g1/, 'the lowest note stands by the name');
  assert.deepEqual(reihen.map((r) => r.querySelectorAll('.sk-zahl')[0].textContent), ['4', '16', '4']);
  assert.match(panel().querySelectorAll('.sk-takt')[0].textContent, /as of bar 370/);
  assert.match(panel().querySelectorAll('.sk-befund')[0].textContent, /low hits together: step 1/);
  assert.equal(asks(), 1);
});

test('the same patterns ask no more, however often the follow-up runs; a changed pattern asks again, but not before a bar has passed', async () => {
  const vorher = asks();
  for (let i = 0; i < 5; i += 1) karte.auffrischeSchrittekarte(3000 + i * 500);
  await warte();
  assert.equal(asks(), vorher, 'nothing changed');
  const { instanzen } = await import('../public/instanzen.js');
  instanzen.get(1).server = { ...(instanzen.get(1).server ?? {}), text: 's("bd*2")' };
  karte.auffrischeSchrittekarte(2000 + 1000); await warte();   // less than a bar (1875 ms at 128 BPM) after the last ask at 2000
  assert.equal(asks(), vorher, 'changed less than a bar after the last ask: not yet');
  karte.auffrischeSchrittekarte(4000); await warte();
  assert.equal(asks(), vorher + 1, 'changed and a bar passed: asks');
  karte.auffrischeSchrittekarte(9000); await warte();
  assert.equal(asks(), vorher + 1, 'and then stays quiet');
});

test('an answer without a playing stream draws one plain sentence; the button hides the panel and the choice is kept', async () => {
  const { instanzen } = await import('../public/instanzen.js');
  schritteAntwort = { takt: 371, takte: 1, raster: 16, stroeme: [], gesamt: { einsaetze_je_takt: 0, belegte_16tel: 0, je_schritt: [] }, tief_auf_tief: [], ohne_loch: [], hinweise: [] };
  instanzen.get(1).server = { ...instanzen.get(1).server, text: '' };
  karte.auffrischeSchrittekarte(20000); await warte();
  assert.match(panel().querySelectorAll('.sk-leer')[0].textContent, /No stream plays/);
  knopf().click(); await warte();
  assert.equal(panel().hidden, true, 'the button hides the panel');
  assert.equal(knopf().getAttribute('aria-pressed'), 'false');
  const n = asks();
  karte.auffrischeSchrittekarte(40000); await warte();
  assert.equal(asks(), n, 'a hidden panel asks nothing');
  knopf().click(); await warte();
  assert.equal(panel().hidden, false);
});

test('the panel does not take the room of the code columns: its own grid row, capped in height, and the editor grid keeps its explicit columns', () => {
  assert.match(css, /#deck-c\.deckflaeche\.gross \{[^}]*grid-template-rows: auto minmax\(0, 1fr\) auto;/, 'head, columns, panel');
  assert.match(css, /#deck-c\.deckflaeche\.gross > \.sg-karte \{[^}]*grid-row: 3;[^}]*max-height: clamp\(96px, 26vh, 240px\)/, 'the panel sits in row 3 and is capped');
  assert.match(css, /\.sk-reihen \{[^}]*overflow-y: auto/, 'a long list scrolls inside the cap');
  assert.ok(stehtOffen);
});

test('wave 29 P2: a server that stays down is said once; after an answer came back the next failure speaks again', async () => {
  const { instanzen } = await import('../public/instanzen.js');
  const meldung = () => attrappe.body.querySelectorAll('#meldung')[0];
  let zaehler = 0, ausfall = true;
  const alt = schritteAntwort;
  attrappe.antworten['GET /schritte'] = () => (ausfall ? { code: 503, j: {} } : { j: alt });
  const naechste = async (t) => { zaehler += 1; instanzen.get(1).server = { ...instanzen.get(1).server, text: `s("bd*${zaehler}")` }; karte.auffrischeSchrittekarte(t); await warte(); };
  const gesagt = () => { const t = meldung().textContent; meldung().textContent = ''; return t; };
  let t = 100000;
  meldung().textContent = '';
  await naechste(t += 5000);
  assert.equal(gesagt(), 'Step map: no answer from the page server', 'the first failure speaks');
  assert.equal(meldung().className, 'fehler');
  for (let i = 0; i < 3; i += 1) { await naechste(t += 5000); assert.equal(gesagt(), '', `failure ${i + 2} of the same outage stays quiet`); }
  ausfall = false;
  await naechste(t += 5000);
  assert.equal(gesagt(), '', 'an answer is no message');
  ausfall = true;
  await naechste(t += 5000);
  assert.equal(gesagt(), 'Step map: no answer from the page server', 'after an answer the next failure may speak again');
  await naechste(t += 5000);
  assert.equal(gesagt(), '', 'and then it is quiet again');
  attrappe.antworten['GET /schritte'] = () => ({ j: schritteAntwort });
});
