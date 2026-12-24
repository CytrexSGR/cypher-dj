// Strudel view, behaviour layer controls (strudel_verhalten.js): pure part (stufeText, zustandText, naechsteRolle, basisFuer, drossel) and the DOM against the
// stand-in: a pushed state shows offset and state word, the controls post POST /verhalten, a refusal shows its text, the editor shows the base.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe, sendeStrom } from './helpers/pages_mock.mjs';
import { stufeText, zustandText, naechsteRolle, basisFuer, drossel, kopplungText } from '../public/strudel_verhalten_logic.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const warte = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const q = (w, s) => w.querySelectorAll(s)[0];
const T = (typ, gruppe) => (gruppe ? { typ, gruppe } : { typ });
const LEER = T('leer');
const LAGE = (stroeme, mehr = {}) => ({ an: true, kopplung: 0.5, ritt: null, seed: 1, takt: 3, naechste_in_takten: 1, stroeme, ...mehr });
const WICKEL = '(s("bd*4")).late(0.0625)';
let texte = { 5: WICKEL };
let lageAntwort = LAGE([]);
let post;
let zeilen;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /strudel': () => ({ j: { text: texte[1] ?? 's("hh*8")', status: { nr: 1 }, autonom: true } }),
      'GET /verhalten': () => ({ j: lageAntwort }),
      'POST /verhalten': (k) => post(k),
      'GET /lage': () => ({ j: { plaetze: [LEER, LEER, T('strudel', 'g2'), LEER], container: [LEER, LEER, LEER, LEER].map(() => ({ art: 'leer' })) } }),
    },
  });
  await import('../public/app.js');
  await import('../public/slots_view.js');
  await import('../public/strudel_module.js');
  await warte();
  zeilen = q(document.body, '#strudel-zeilen');
});
const block = (n) => q(zeilen, `.vh-zeile[data-verhalten-strom="${n}"]`);
const sendeLage = (l) => sendeStrom('verhalten', l);

test('stufeText: signed 16ths with the true minus sign', () => {
  assert.equal(stufeText(1), '+1');
  assert.equal(stufeText(-2), '\u22122');
  assert.equal(stufeText(0), '0');
  assert.equal(stufeText(undefined), '0');
});

test('naechsteRolle: aus, folgt, anker, frei, round again', () => {
  assert.equal(naechsteRolle('aus'), 'folgt');
  assert.equal(naechsteRolle('folgt'), 'anker');
  assert.equal(naechsteRolle('anker'), 'frei');
  assert.equal(naechsteRolle('frei'), 'aus');
  assert.equal(naechsteRolle('quatsch'), 'folgt');
});

test('zustandText: paused with the reason as title, locked, off, nothing while it runs', () => {
  assert.deepEqual(zustandText({ zustand: 'pausiert', grund: 'auto_aus' }), { text: 'paused', titel: 'AUTO off: the human holds this stream' });
  assert.match(zustandText({ zustand: 'pausiert', grund: 'nicht_umhuellbar' }).titel, /several statements/);
  assert.equal(zustandText({ zustand: 'pausiert', grund: 'kein_muster' }).titel, 'no pattern yet');
  assert.equal(zustandText({ zustand: 'gekoppelt' }).text, 'locked');
  assert.equal(zustandText({ zustand: 'aus' }).text, 'off');
  assert.equal(zustandText({ zustand: 'laeuft' }).text, '');
  assert.equal(zustandText(undefined).text, '');
});

test('basisFuer and kopplungText', () => {
  const l = LAGE([{ strom: 2, rolle: 'folgt', basis: 's("bd*4")' }, { strom: 3, rolle: 'aus', basis: 'x' }]);
  assert.equal(basisFuer(l, 2), 's("bd*4")');
  assert.equal(basisFuer(l, 3), null);
  assert.equal(basisFuer(l, 7), null);
  assert.equal(kopplungText(LAGE([], { kopplung: 0.5 })), '0.50');
  assert.equal(kopplungText(LAGE([], { ritt: { ziel: 1, takte_rest: 12 } })), '0.50 \u2192 1 in 12 bars');
  // a lock-in ride holds its target while the voices find the grid: no "1.00 → 1"
  assert.equal(kopplungText(LAGE([], { kopplung: 1, ritt: { ziel: 1, takte_rest: 8 } })), '1.00, settling 8 bars');
  assert.equal(kopplungText(LAGE([], { kopplung: 1, ritt: { ziel: 1, takte_rest: 1 } })), '1.00, settling 1 bar');
});

test('drossel: first value at once, a burst sends the last value once after the window', async () => {
  const got = []; let t = 0; const planer = [];
  const d = drossel(150, (w) => got.push(w), () => t, (f) => planer.push(f));
  d(1); d(2); d(3);
  assert.deepEqual(got, [1]);
  assert.equal(planer.length, 1, 'one timer for the burst');
  t = 150; planer[0]();
  assert.deepEqual(got, [1, 3], 'the last value is always sent');
  t = 400; d(4);
  assert.deepEqual(got, [1, 3, 4]);
});

test('a push shows the offset and the state word on the stream block; a role off row stays quiet', async () => {
  assert.ok(block(2), 'stream 2 has a behaviour block');
  assert.ok(block(1), 'stream 1 has one too');
  sendeLage(LAGE([
    { strom: 2, rolle: 'folgt', eigensinn: 0.6, an: true, stufe: -2, mikro: 0, zustand: 'laeuft', basis: 's("bd*4")' },
    { strom: 3, rolle: 'folgt', eigensinn: 0.6, an: true, stufe: 0, mikro: 0, zustand: 'pausiert', grund: 'auto_aus', basis: 'x' },
  ]));
  await warte();
  const b = block(2);
  assert.equal(q(b, '.vh-stufe').textContent, '\u22122');
  assert.equal(q(b, '.vh-stufe').hidden, false);
  assert.equal(q(b, '.vh-rolle').value, 'folgt');
  assert.equal(q(block(1), '.vh-stufe').hidden, true);
  assert.equal(q(block(1), '.vh-rolle').value, 'aus');
  const s = q(zeilen, '.vh-streifen');
  assert.equal(q(s, '.vh-kopplung-wert').textContent, '0.50');
  assert.equal(q(s, '.vh-haupt').getAttribute('aria-pressed'), 'true');
});

test('a paused stream shows "paused" with its reason', async () => {
  const b = block(3);
  assert.equal(q(b, '.vh-zustand').textContent, 'paused');
  assert.equal(q(b, '.vh-zustand').getAttribute('title'), 'AUTO off: the human holds this stream');
  assert.equal(q(b, '.vh-stufe').hidden, true);
});

test('a role change posts setze with strom and rolle, and the answer body is shown', async () => {
  post = (k) => ({ j: LAGE([{ strom: 2, rolle: k.rolle, eigensinn: 0.6, an: true, stufe: 0, mikro: 0, zustand: 'anker', basis: 's("bd*4")' }]) });
  attrappe.anrufe.length = 0;
  const sel = q(block(2), '.vh-rolle');
  sel.value = 'anker'; sel.dispatch('change');
  await warte();
  const a = attrappe.anrufe.find((x) => x.methode === 'POST' && x.url === '/verhalten');
  assert.deepEqual(a.koerper, { aktion: 'setze', strom: 2, rolle: 'anker' });
  assert.equal(q(block(2), '.vh-rolle').value, 'anker');
});

test('the stream switch posts an', async () => {
  post = () => ({ j: LAGE([]) });
  attrappe.anrufe.length = 0;
  q(block(2), '.vh-an').click();
  await warte();
  assert.deepEqual(attrappe.anrufe.find((x) => x.methode === 'POST').koerper, { aktion: 'setze', strom: 2, an: false });
});

test('the main switch posts stopp when on and setze an when off', async () => {
  post = () => ({ j: LAGE([], { an: false }) });
  sendeLage(LAGE([], { an: true }));
  await warte();
  attrappe.anrufe.length = 0;
  q(zeilen, '.vh-haupt').click();
  await warte();
  assert.deepEqual(attrappe.anrufe.find((x) => x.methode === 'POST').koerper, { aktion: 'stopp' });
  assert.equal(q(zeilen, '.vh-haupt').getAttribute('aria-pressed'), 'false');
  attrappe.anrufe.length = 0;
  q(zeilen, '.vh-haupt').click();
  await warte();
  assert.deepEqual(attrappe.anrufe.find((x) => x.methode === 'POST').koerper, { aktion: 'setze', an: true });
});

test('the ride button posts ritt with target and bars; the slider posts kopplung', async () => {
  post = () => ({ j: LAGE([]) });
  const s = q(zeilen, '.vh-streifen');
  q(s, '.vh-ritt-ziel').value = '0'; q(s, '.vh-ritt-takte').value = '8';
  attrappe.anrufe.length = 0;
  q(s, '.vh-ritt-los').click();
  await warte();
  assert.deepEqual(attrappe.anrufe.find((x) => x.methode === 'POST').koerper, { aktion: 'ritt', ziel: 0, takte: 8 });
  attrappe.anrufe.length = 0;
  const r = q(s, '.vh-kopplung'); r.value = '0.25'; r.dispatch('input');
  await warte();
  assert.deepEqual(attrappe.anrufe.find((x) => x.methode === 'POST').koerper, { aktion: 'setze', kopplung: 0.25 });
});

test('a refusal shows its text in the block', async () => {
  post = () => ({ code: 409, j: { fehler: 'strom_im_schwarm', text: 'stop the swarm (tool schwarm, aktion stopp) or pick another stream', strom: 2 } });
  const sel = q(block(2), '.vh-rolle');
  sel.value = 'folgt'; sel.dispatch('change');
  await warte();
  const f = q(block(2), '.vh-fehler');
  assert.equal(f.hidden, false);
  assert.match(f.textContent, /stop the swarm/);
});

test('with a role the editor shows the base, not the wrapper the server holds', async () => {
  const feld = q(zeilen, '.instanz[data-strom="1"] .muster-feld');
  texte[1] = '(s("hh*8")).late(0.0625)';
  sendeLage(LAGE([{ strom: 1, rolle: 'folgt', eigensinn: 0.6, an: true, stufe: 1, mikro: 0, zustand: 'laeuft', basis: 's("hh*8")' }]));
  await warte();
  assert.equal(feld.value, 's("hh*8")');
});
