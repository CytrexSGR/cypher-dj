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
// the events of `takte` cycles: the same bar over and over (a pattern of one bar), or per cycle the events of `proZyklus(c)`
const zyklen = (takte, proZyklus) => Array.from({ length: takte }, (_, c) => proZyklus(c).map((e) => ({ ...e, beat: e.beat + 4 * c }))).flat();
// what the REAL route answers (generator/src/pattern_ereignisse.mjs, measured with musterZuEreignissen): it finds the smallest period p below the asked cycles
// (every cycle equals the one p later) and CUTS the events to p bars, periode_takte is p; no period: all the cycles, periode_takte null
const route = (proZyklus, takte) => {
  const sig = Array.from({ length: takte }, (_, c) => JSON.stringify(proZyklus(c)));
  let p = null;
  for (let q = 1; q <= takte - 1 && p === null; q++) if (sig.every((t, c) => c + q >= takte || t === sig[c + q])) p = q;
  const alle = zyklen(takte, proZyklus);
  return { ereignisse: p !== null && p < takte ? alle.filter((e) => e.beat < 4 * p) : alle, periode_takte: p };
};
const WECHSEL = (c) => (c % 2 === 0 ? evs(4, 0.5, { s: 'bd' }, 1) : evs(2, 0.5, { s: 'sd' }, 2));   // <bd*4 sd*2>: two bars
let antwort = (takte) => route(() => BD_HH, takte);
let streifen, ansicht;
let text = 's("bd*4, hh*8")', hinweis;

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /strudel': () => ({ j: { text, status: { nr: 1 }, autonom: true } }),
      'POST /strudel/ereignisse': (k) => ({ j: { ok: true, ...antwort(k.takte), ...(hinweis ? { hinweis } : {}) } }),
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

test('route stand-in is the real thing: a pattern of one bar answers ONE bar of events, <a b> two, nothing repeating all eight', () => {
  assert.equal(route(() => BD_HH, 8).periode_takte, 1);
  assert.equal(route(() => BD_HH, 8).ereignisse.length, 12, 'cut to the loop, not eight bars of it');
  assert.equal(route(WECHSEL, 8).periode_takte, 2);
  assert.equal(route((c) => evs(c + 1, 0.1, { s: 'bd' }, 0.1), 8).periode_takte, null);
});

test('schleifeAus: the loop of the answer comes from periode_takte, not from counting events (a one bar pattern is one bar)', () => {
  const eins = route(() => BD_HH, streifen.ZYKLEN_FRAGE);
  assert.deepEqual(streifen.schleifeAus(eins), { gesamt: 1, wiederholt: true }, 'the events of 1 bar: the strip does not squeeze it into 1/8');
  assert.deepEqual(streifen.schleifeAus(route(WECHSEL, 8)), { gesamt: 2, wiederholt: true });
  assert.deepEqual(streifen.schleifeAus(route((c) => (c % 3 === 0 ? evs(4, 0.5, { s: 'bd' }, 1) : evs(1, 0.5, { s: 'sd' }, 1)), 8)), { gesamt: 3, wiederholt: true });
  assert.deepEqual(streifen.schleifeAus(route((c) => evs(c + 1, 0.1, { s: 'bd' }, 0.1), 8)), { gesamt: 8, wiederholt: false }, 'every bar differs: no repeat, all 8 bars');
  assert.deepEqual(streifen.schleifeAus({ ok: true, ereignisse: [] }), { gesamt: 8, wiederholt: false }, 'an answer without the field is no loop');
  assert.deepEqual(streifen.schleifeAus(undefined), { gesamt: 8, wiederholt: false });
});

test('takteFenster: the page of bars that holds the playhead; all shows the whole loop', () => {
  assert.deepEqual(streifen.takteFenster('all', 4, 2), { ab: 0, n: 4 });
  assert.deepEqual(streifen.takteFenster(1, 4, 2), { ab: 2, n: 1 });
  assert.deepEqual(streifen.takteFenster(2, 4, 3), { ab: 2, n: 2 });
  assert.deepEqual(streifen.takteFenster(4, 2, 1), { ab: 0, n: 2 }, 'never more bars than the loop has');
  assert.deepEqual(streifen.takteFenster(2, 3, 2), { ab: 2, n: 1 }, 'the last page of an odd loop is short');
  assert.deepEqual(streifen.takteFenster(1, 2, null), { ab: 0, n: 1 }, 'without a clock the first page');
});

test('fensterModell, laufTakt, kopfImFenster: the page moved to the start, the playhead from the master clock bar line', () => {
  const m = streifen.fensterModell(route(WECHSEL, 8).ereignisse, 1, 1);
  assert.deepEqual(m.map((r) => r.name), ['sd']);
  assert.deepEqual(m[0].boxen.map((b) => b.x), [0, 0.5], 'bar 2 of <bd*4 sd*2>: two snares, at the start and the middle of the page');
  assert.equal(streifen.fensterModell(route(WECHSEL, 8).ereignisse, 0, 2).length, 2, 'both bars: bd and sd rows');
  assert.equal(streifen.laufTakt(9, 8, 4, 2), 0);
  assert.equal(streifen.laufTakt(13, 8, 4, 2), 1);
  assert.equal(streifen.laufTakt(7, 8, 4, 2), null, 'before the landing');
  assert.equal(streifen.laufTakt(null, 8, 4, 2), null);
  assert.equal(streifen.kopfImFenster(13, 8, 4, 2, 0, 2), 0.625, 'bar 2 of 2, a quarter in: (1 + 0.25) / 2');
  assert.equal(streifen.kopfImFenster(13, 8, 4, 2, 1, 1), 0.25);
  assert.equal(streifen.kopfImFenster(13, 8, 4, 2, 0, 1), null, 'the playhead is on the other page');
  assert.equal(streifen.kopfImFenster(9, 8, 4, 1, 0, 1), 0.25, 'a loop of one bar reads as before (kopfStelle)');
});

test('laufTakt, kopfImFenster without a known loop: the first 8 bars of the stream are followed, after them no playhead', () => {
  assert.equal(streifen.laufTakt(4 * 5 + 1, 8, 4, 8, false), 5, 'absolute bar 5 of the 8');
  assert.equal(streifen.laufTakt(4 * 9, 8, 4, 8, false), null, 'bar 9: the events are used up');
  assert.equal(streifen.laufTakt(4 * 9, 8, 4, 8, true), 1, 'a known loop wraps');
  assert.equal(streifen.kopfImFenster(4 * 5 + 2, 8, 4, 8, 4, 2, false), 0.75, 'bar 5 of the page 4 to 5 (2 bars), half in: (1 + 0.5) / 2');
  assert.equal(streifen.kopfImFenster(4 * 5 + 2, 8, 4, 8, 0, 1, false), null, 'on another page');
  assert.equal(streifen.kopfImFenster(9, 8, 4, 8, 0, 8, false), 0.28125, 'all 8 bars: bar 2, a quarter in: (2 + 0.25) / 8');
});

test('large view: a loop of two bars shows the chips "bars 1 2 4 all" and follows them; a plain bar hides them', async () => {
  const { instanzen } = await import('../public/instanzen.js');
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1');
  const chips = () => q(attrappe.body, '#deck-c .deckkopf .ma-bereich');
  hinweis = undefined; text = 's("bd*4, hh*8")'; antwort = (takte) => route(() => BD_HH, takte);
  await instanzen.get(1).hole(); await warte(10);
  deck.classList.add('gross');
  for (let k = 0; k < 4; k++) { streifen.auffrischeStreifen(); await warte(60); }
  assert.ok(chips(), 'the shared chips are built into the head of the large view');
  assert.equal(chips().hidden, true, 'every pattern is one bar: nothing to choose');
  assert.equal(q(zeile, '.sg-streifen').dataset.gesamt, '1');
  text = '<bd*4 sd*2>'; antwort = (takte) => route(WECHSEL, takte);
  await instanzen.get(1).hole(); await warte(10);
  for (let k = 0; k < 4; k++) { streifen.auffrischeStreifen(); await warte(60); }
  const s = q(zeile, '.sg-streifen');
  assert.equal(chips().hidden, false, 'a pattern of two bars: the chips show');
  assert.deepEqual(chips().querySelectorAll('.chip').map((b) => b.textContent), ['1', '2', '4', 'all']);
  assert.equal(chips().querySelectorAll('.chip.an')[0].textContent, 'all', 'the default is the whole loop');
  assert.equal(s.dataset.gesamt, '2');
  assert.equal(s.dataset.takte, '2');
  assert.equal(q(zeile, '.sg-bild').dataset.zeilen, '2', 'bd and sd rows over both bars');
  assert.equal(q(zeile, '.sg-bild').querySelectorAll('.sg-takt').length, 1, 'one bar line in the middle of two bars');
  assert.equal(q(zeile, '.sg-bild').querySelectorAll('.sg-gitter').length, 6, 'the other beat lines');
  const fragen = () => attrappe.anrufe.filter((a) => a.url === '/strudel/ereignisse').length, vorher = fragen();
  chips().querySelectorAll('.chip').find((b) => b.textContent === '1').click(); await warte(10);
  assert.equal(s.dataset.takte, '1', 'the chip 1: one bar at a time');
  assert.equal(q(zeile, '.sg-bild').dataset.zeilen, '1', 'bar 1 alone holds only the bd row (no playhead clock: the first page)');
  assert.equal(fragen(), vorher, 'the chip asks nothing new');
  chips().querySelectorAll('.chip').find((b) => b.textContent === 'all').click(); await warte(10);
  deck.classList.remove('gross');
});

test('large view: a pattern of one bar through the real answer (cut to the loop) shows ONE bar, no chips, no "No repeat" hint', async () => {
  const { instanzen } = await import('../public/instanzen.js');
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1');
  const chips = () => q(attrappe.body, '#deck-c .deckkopf .ma-bereich');
  hinweis = undefined; text = 's("bd*4")'; antwort = (takte) => route(() => evs(4, 0.5, { s: 'bd' }, 1), takte);
  await instanzen.get(1).hole(); await warte(10);
  deck.classList.add('gross');
  for (let k = 0; k < 4; k++) { streifen.auffrischeStreifen(); await warte(60); }
  const s = q(zeile, '.sg-streifen');
  assert.equal(s.dataset.gesamt, '1');
  assert.equal(s.dataset.takte, '1');
  assert.equal(q(zeile, '.sg-bild').dataset.boxen, '4');
  assert.equal(q(zeile, '.sg-streifen-hinweis').textContent, '', 'a loop of one bar is no "no repeat"');
  assert.equal(chips().hidden, true);
  assert.equal(q(zeile, '.sg-bild').querySelectorAll('.sg-gitter').length, 3, 'one bar: three beat lines');
  deck.classList.remove('gross');
});

test('large view: a pattern that does not repeat in 8 bars shows all 8, the chips and the hint, the pages follow the first bars', async () => {
  const { instanzen } = await import('../public/instanzen.js');
  const { uhrKopf } = await import('../public/loop_rec_view.js');
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1');
  const chips = () => q(attrappe.body, '#deck-c .deckkopf .ma-bereich');
  hinweis = undefined; text = '<a b c d e f g h>'; antwort = (takte) => route((c) => evs(c + 1, 0.1, { s: 'bd' }, 0.1), takte);
  await instanzen.get(1).hole(); await warte(10);
  deck.classList.add('gross');
  for (let k = 0; k < 4; k++) { streifen.auffrischeStreifen(); await warte(60); }
  const s = q(zeile, '.sg-streifen');
  assert.equal(s.dataset.gesamt, '8');
  assert.equal(s.dataset.takte, '8', 'all: the eight bars');
  assert.equal(chips().hidden, false);
  assert.match(q(zeile, '.sg-streifen-hinweis').textContent, /No repeat within 8 bars/);
  chips().querySelectorAll('.chip').find((b) => b.textContent === '1').click(); await warte(10);
  assert.equal(s.dataset.takte, '1');
  assert.equal(s.dataset.ab, '0', 'no clock: the first page');
  chips().querySelectorAll('.chip').find((b) => b.textContent === 'all').click(); await warte(10);
  deck.classList.remove('gross');
});

test('large view: a pattern too dense for 8 bars falls back to its first bar and says so', async () => {
  const { instanzen } = await import('../public/instanzen.js');
  const deck = q(attrappe.body, '#deck-c');
  const zeile = attrappe.body.querySelectorAll('#deck-c .instanz').find((z) => z.dataset.strom === '1');
  const vor = antwort;
  text = 's("dicht*64")'; antwort = (takte) => (takte > 1 ? null : { ereignisse: evs(4, 0.5, { s: 'bd' }, 1), periode_takte: null });
  attrappe.antworten['POST /strudel/ereignisse'] = (k) => (antwort(k.takte) === null ? { code: 400, j: { fehler: 'muster_zu_gross', text: 'the pattern has more than 1000 events' } } : { j: { ok: true, ...antwort(k.takte) } });
  await instanzen.get(1).hole(); await warte(10);
  deck.classList.add('gross');
  for (let k = 0; k < 5; k++) { streifen.auffrischeStreifen(); await warte(60); }
  assert.equal(q(zeile, '.sg-streifen').dataset.gesamt, '1');
  assert.match(q(zeile, '.sg-streifen-hinweis').textContent, /one bar/);
  deck.classList.remove('gross'); antwort = vor;
});
