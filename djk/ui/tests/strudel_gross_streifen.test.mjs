// Strudel large view, task 11: the event strip. Pure part: streifenModell, kopfStelle. DOM part: against the stand-in, in the large view one request
// per change of the server's pattern text (a second redraw with the same text sends none), nothing while the view is off, the hint for `hinweis`.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const warte = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const q = (w, s) => w.querySelectorAll(s)[0];
const T = (typ, gruppe) => (gruppe ? { typ, gruppe } : { typ });
const LEER = T('leer');
const evs = (n, laenge, werte, schritt) => Array.from({ length: n }, (_, k) => ({ beat: k * schritt, laenge, ton: null, werte }));
const BD_HH = [...evs(4, 0.5, { s: 'bd' }, 1), ...evs(8, 0.25, { s: 'hh' }, 0.5)];
let streifen, ansicht;
let text = 's("bd*4, hh*8")', hinweis;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /strudel': () => ({ j: { text, status: { nr: 1 }, autonom: true } }),
      'POST /strudel/ereignisse': () => ({ j: { ok: true, ereignisse: BD_HH, ...(hinweis ? { hinweis } : {}) } }),
      'GET /lage': () => ({ j: { plaetze: [LEER, LEER, T('strudel', 'g2'), LEER], container: [LEER, LEER, LEER, LEER].map(() => ({ art: 'leer' })) } }),
    },
  });
  await import('../public/app.js');
  ansicht = await import('../public/slots_view.js');
  streifen = await import('../public/strudel_gross_streifen.js');
  await import('../public/strudel_module.js');
  await warte();
});

test('streifenModell: bd x4 and hh x8 give two rows and twelve boxes, as fractions of the bar', () => {
  const m = streifen.streifenModell(BD_HH, 4, 1);
  assert.deepEqual(m.map((r) => r.name), ['bd', 'hh']);
  assert.equal(m.reduce((a, r) => a + r.boxen.length, 0), 12);
  assert.deepEqual(m[0].boxen.map((b) => b.x), [0, 0.25, 0.5, 0.75]);
  assert.equal(m[0].boxen[0].breite, 0.125);
  assert.equal(m[1].boxen.at(-1).x, 0.875);
});

test('streifenModell: pitch rows high to low after the sound rows, boxes stay inside the bar, late events are dropped', () => {
  const m = streifen.streifenModell([
    { beat: 0, laenge: 1, ton: 48, werte: {} }, { beat: 1, laenge: 1, ton: 60, werte: {} }, { beat: 3.5, laenge: 4, ton: 48, werte: {} },
    { beat: 4, laenge: 1, ton: 48, werte: {} }, { beat: 0, laenge: 1, ton: null, werte: { s: 'cp' } }], 4, 1);
  assert.deepEqual(m.map((r) => r.name), ['cp', 'C4', 'C3']);
  assert.equal(m[2].boxen.length, 2, 'the event at beat 4 is outside one bar');
  assert.ok(m[2].boxen.every((b) => b.x + b.breite <= 1));
  assert.deepEqual(streifen.streifenModell(undefined, 4, 1), []);
});

test('zyklusModell: bars are fractions of the 4-beat cycle, whatever the meter (bd*4 stays at 0, 1/4, 1/2, 3/4)', () => {
  const m = streifen.zyklusModell(evs(4, 0.5, { s: 'bd' }, 1));
  assert.deepEqual(m[0].boxen.map((b) => b.x), [0, 0.25, 0.5, 0.75]);
  assert.equal(m[0].boxen.length, 4, 'no event is dropped');
});

test('kopfStelle: fraction of the bar since the landing, null before it or without a clock', () => {
  assert.equal(streifen.kopfStelle(9, 8, 4, 1), 0.25);
  assert.equal(streifen.kopfStelle(13, 8, 4, 1), 0.25);
  assert.equal(streifen.kopfStelle(7, 8, 4, 1), null);
  assert.equal(streifen.kopfStelle(null, 8, 4, 1), null);
  assert.equal(streifen.kopfStelle(9, NaN, 4, 1), null);
});

test('passeZeilen: the strip has one fixed height (64 px), rows share it, at least 2 px per row, the lowest rows are cut with a count', () => {
  const reihen = (n) => Array.from({ length: n }, (_, k) => ({ name: `r${k}`, boxen: [{ x: 0, breite: 0.1 }] }));
  assert.equal(streifen.STREIFEN_HOEHE, 64);
  assert.deepEqual(streifen.passeZeilen(reihen(2)).mehr, 0);
  assert.equal(streifen.passeZeilen(reihen(2)).zeilen.length, 2);
  assert.equal(streifen.passeZeilen(reihen(32)).zeilen.length, 32, '32 rows of 2 px still fit');
  assert.equal(streifen.passeZeilen(reihen(32)).mehr, 0);
  const viele = streifen.passeZeilen(reihen(40));
  assert.equal(viele.zeilen.length, 32);
  assert.equal(viele.mehr, 8);
  assert.equal(viele.zeilen.at(-1).name, 'r31', 'the lowest rows are the ones cut');
  assert.deepEqual(streifen.passeZeilen([]), { zeilen: [], mehr: 0 });
});

test('large view: one request per text change, none while small, the hint shows for ohne_harmonie', async () => {
  await ansicht.holeLage(); await warte(300);
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1');
  assert.ok(q(zeile, '.sg-streifen'), 'the row carries a strip');
  const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/strudel/ereignisse');
  streifen.auffrischeStreifen(); await warte(30);
  assert.equal(posts().length, 0, 'not large: nothing asked');
  deck.classList.add('gross');
  streifen.auffrischeStreifen(); await warte(60);
  streifen.auffrischeStreifen(); await warte(60);
  streifen.auffrischeStreifen(); await warte(60);
  const eigene = posts().filter((a) => a.koerper?.text === text);
  const spalten = attrappe.body.querySelectorAll('#deck-c .instanz').length;
  assert.equal(eigene.length, spalten, 'one request per column for this text, however often the strips follow');
  assert.equal(q(zeile, '.sg-streifen').hidden, false);
  assert.equal(q(zeile, '.sg-streifen').dataset.hoehe, '64', 'one height in every column');
  const bild = q(zeile, '.sg-bild');
  assert.equal(bild.dataset.zeilen, '2');
  assert.equal(bild.dataset.boxen, '12');
  assert.equal(q(zeile, '.sg-streifen-hinweis').textContent, '');
  const { instanzen } = await import('../public/instanzen.js');
  const alt = posts().length;
  hinweis = 'ohne_harmonie'; text = 'note("c3").harm()';
  await instanzen.get(1).hole(); await warte(10);
  for (let k = 0; k < 3; k++) { streifen.auffrischeStreifen(); await warte(60); }
  assert.equal(posts().length - alt, 1, 'only column 1 changed its text: one request');
  assert.match(q(zeile, '.sg-streifen-hinweis').textContent, /without harmony/);
  deck.classList.remove('gross');
});

test('large view: a silent stream keeps the same (empty) strip, it is never hidden', async () => {
  const { instanzen } = await import('../public/instanzen.js');
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1');
  text = 'silence'; hinweis = undefined;
  await instanzen.get(1).hole(); await warte(10);
  deck.classList.add('gross');
  streifen.auffrischeStreifen(); await warte(30);
  const s = q(zeile, '.sg-streifen');
  assert.equal(s.hidden, false);
  assert.equal(s.dataset.hoehe, '64');
  assert.equal(q(zeile, '.sg-bild').dataset.zeilen, '0');
  deck.classList.remove('gross');
});
