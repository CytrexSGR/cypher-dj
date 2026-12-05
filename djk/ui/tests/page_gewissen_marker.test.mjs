// Wave 28 U1: the counter per voice on the stream strips. The rules are pure (gewissen_marker.js); the page runs against the DOM stand-in, GET and POST
// /gewissen are stubs that record what the page sends.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { STUFE, markeVon, menuePunkte, abfrageMs, fehlerSatz, ROLLEN } from '../public/gewissen_marker.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const T = (typ, gruppe) => (gruppe ? { typ, gruppe } : { typ });
const LEER = T('leer');
const warte = () => new Promise((r) => setTimeout(r, 30));
const zeile = (strom, urteil, extra = {}) => ({ strom, rolle: 'bass', rolle_quelle: 'vermutet', gewicht: 1, material_seit_takt: 1, takte_alt: 31, nie_aus: true, quelle: 'muster', gewissen: 31, urteil, ...extra });

test('the mark: nothing while fresh, the bars of age when due, stronger when it is time to rest, strongest when overdue, a pause mark when left', () => {
  assert.equal(markeVon(undefined), null);
  assert.equal(markeVon(zeile(1, 'frisch')), null);
  const f = markeVon(zeile(1, 'faellig', { takte_alt: 31 })), r = markeVon(zeile(1, 'ruhen', { takte_alt: 50, gewissen: 50 })), u = markeVon(zeile(1, 'ueberfaellig', { takte_alt: 1 }));
  assert.deepEqual([f.text, r.text, u.text], ['31 bars', '50 bars', '1 bar']);
  assert.ok(f.stufe < r.stufe && r.stufe < u.stufe, 'three strengths');
  assert.match(f.titel, /Stream 1 \(bass\) has played the same material for 31 bars: counter 31 \(due\)/);
  const g = markeVon(zeile(2, 'gelassen', { takte_alt: 12 }));
  assert.match(g.text, /^‖ 12 bars$/); assert.match(g.titel, /leave it/); assert.equal(g.urteil, 'gelassen');
  assert.equal(markeVon(zeile(2, 'gelassen', { takte_alt: undefined })).text, '‖');
  assert.equal(STUFE.frisch, 0);
});

test('the menu carries the human words with the bodies the server takes; the role of the stream is ticked', () => {
  const m = menuePunkte(3, zeile(3, 'ruhen', { rolle: 'lead' }));
  assert.deepEqual(m.slice(0, 3).map((p) => p.body), [{ aktion: 'gelobt' }, { aktion: 'zu_viel', strom: 3 }, { aktion: 'lassen', strom: 3 }]);
  const rollen = m.filter((p) => p.body.aktion === 'rolle');
  assert.deepEqual(rollen.map((p) => p.body.rolle), ROLLEN.map(([r]) => r));
  assert.deepEqual(rollen.filter((p) => p.aktiv).map((p) => p.body.rolle), ['lead']);
  assert.equal(menuePunkte(3, undefined).filter((p) => p.aktiv).length, 0, 'no row: no role ticked');
});

test('the page asks every 2 bars of the clock, not faster than 2 s, not slower than 8 s; a stopped clock asks every 4 s', () => {
  assert.equal(abfrageMs(4, 128 / 60000), 3750);
  assert.equal(abfrageMs(4, 400 / 60000), 2000);
  assert.equal(abfrageMs(4, 20 / 60000), 8000);
  assert.equal(abfrageMs(4, 0), 4000);
  assert.equal(fehlerSatz({ text: 'x' }, 400), 'x');
  assert.match(fehlerSatz(null, 403), /403/);
});

// ---- the page
let lagePlaetze = null, ansicht, live, gew, uhrKopf;
let gewAntwort = { stand: [] };
let postAntwort = null;
const menues = [];
const zeilen = () => attrappe.body.querySelectorAll('#deck-c .instanz');
const zeileVon = (n) => zeilen().find((z) => z.dataset.strom === String(n));
const marke = (n) => zeileVon(n).querySelectorAll('.sg-gewissen')[0];
const strom = (n) => ({ id: `s${n}`, nr: n + 10, name: `S${n}`, art: 'strom', strom: n, gruppe: 'g2', fader_db: 0, pan: 0, mute: false, solo: false, clips: [] });
const projekt = (s) => ({ live: true, rev: 1, plaetze: [], spuren: s.map(strom), returns: [], gruppen: [{ id: 'g2', name: 'STRUDEL', strudel: {} }] });
const gets = () => attrappe.anrufe.filter((a) => a.url === '/gewissen' && a.methode === 'GET').length;
const frage = async (jetzt) => { gew.auffrischeGewissen(jetzt); await warte(); };

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /strudel': () => ({ j: { text: '', status: null, autonom: true } }),
      'GET /gewissen': () => ({ j: gewAntwort }),
      'POST /gewissen': (k) => postAntwort?.(k) ?? { j: { ok: true, aktion: k.aktion, stand: [] } },
      'GET /lage': () => ({ j: { plaetze: lagePlaetze, container: [{ art: 'leer' }, { art: 'leer' }, { art: 'leer' }, { art: 'leer' }] } }),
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
  gew = await import('../public/strudel_gewissen.js');
  uhrKopf = (await import('../public/loop_rec_view.js')).uhrKopf;
  lagePlaetze = [LEER, LEER, T('strudel', 'g2'), LEER];
  live.projekt = projekt([5]);
  await ansicht.holeLage();
  await warte();
  void menues;
});

test('every stream row has a mark in its head, hidden at first', () => {
  assert.deepEqual(zeilen().map((z) => Number(z.dataset.strom)), [1, 2, 3, 5]);
  for (const n of [1, 2, 3, 5]) {
    assert.ok(marke(n), `row ${n} has the mark`);
    assert.equal(marke(n).hidden, true);
  }
  assert.equal(marke(1).parent.className, 'instanzkopf', 'in the head of the row, next to the name');
});

test('the marks follow GET /gewissen: only streams with a row of the answer and a judgement other than fresh show one', async () => {
  gewAntwort = { stand: [zeile(1, 'faellig', { takte_alt: 26 }), zeile(2, 'ueberfaellig', { takte_alt: 80, gewissen: 80 }), zeile(3, 'frisch', { takte_alt: 2, gewissen: 2 })] };
  await frage(Date.now() + 1e6);
  assert.equal(marke(1).hidden, false); assert.equal(marke(1).textContent, '26 bars'); assert.equal(marke(1).dataset.urteil, 'faellig');
  assert.equal(marke(2).hidden, false); assert.equal(marke(2).dataset.urteil, 'ueberfaellig'); assert.equal(marke(2).dataset.stufe, '3');
  assert.equal(marke(3).hidden, true, 'fresh: nothing');
  assert.equal(marke(5).hidden, true, 'no row: nothing');
  gewAntwort = { stand: [zeile(1, 'gelassen', { takte_alt: 26 })] };
  await frage(Date.now() + 2e6);
  assert.match(marke(1).textContent, /^‖/); assert.equal(marke(1).dataset.urteil, 'gelassen');
  assert.equal(marke(2).hidden, true, 'the stream left the answer: the mark goes');
});

test('asks only when 2 bars have passed since the last ask', async () => {
  uhrKopf.rate = 128 / 60000;
  await frage(Date.now() + 3e6);
  const n = gets();
  await frage(Date.now() + 3e6 + 1000);
  assert.equal(gets(), n, '1 s later: no new ask (2 bars are 3.75 s)');
  await frage(Date.now() + 3e6 + 4000);
  assert.equal(gets(), n + 1, '4 s later: asks');
  uhrKopf.rate = 0;
});

test('a click on the mark opens the menu; each entry is a POST /gewissen with the right body, and the mark is asked again at once', async () => {
  gewAntwort = { stand: [zeile(2, 'ruhen', { takte_alt: 50, gewissen: 50, rolle: 'lead' })] };
  await frage(Date.now() + 4e6);
  marke(2).dispatch('click', { clientX: 10, clientY: 10 });
  const menue = attrappe.body.querySelectorAll('ul.p-menue')[0];
  assert.ok(menue, 'the menu is open');
  const knoepfe = menue.querySelectorAll('button');
  const text = (s) => knoepfe.find((b) => b.textContent.includes(s));
  assert.ok(text('Praised') && text('Too much') && text('Leave it'));
  assert.match(text('Role: Lead').textContent, /^✓ /, 'the current role is ticked');
  const von = attrappe.anrufe.length;
  text('Too much').click();
  await warte();
  const posts = attrappe.anrufe.slice(von).filter((a) => a.methode === 'POST');
  assert.deepEqual(posts.map((p) => [p.url, p.koerper]), [['/gewissen', { aktion: 'zu_viel', strom: 2 }]]);
  assert.ok(attrappe.anrufe.slice(von).some((a) => a.url === '/gewissen' && a.methode === 'GET'), 'the mark is refreshed after the click');
  assert.equal(attrappe.body.querySelectorAll('ul.p-menue').length, 0, 'the menu is closed after a click');
});

test('praised, leave it and a role send their bodies; a refusal is shown to the human with the sentence of the server', async () => {
  gewAntwort = { stand: [zeile(1, 'faellig')] };
  await frage(Date.now() + 5e6);
  const sende = async (s) => {
    marke(1).dispatch('click', { clientX: 10, clientY: 10 });
    const b = attrappe.body.querySelectorAll('ul.p-menue')[0].querySelectorAll('button').find((x) => x.textContent.includes(s));
    const von = attrappe.anrufe.length;
    b.click(); await warte();
    return attrappe.anrufe.slice(von).filter((a) => a.methode === 'POST').map((p) => p.koerper);
  };
  assert.deepEqual(await sende('Praised'), [{ aktion: 'gelobt' }]);
  assert.deepEqual(await sende('Leave it'), [{ aktion: 'lassen', strom: 1 }]);
  assert.deepEqual(await sende('Role: Texture'), [{ aktion: 'rolle', strom: 1, rolle: 'textur' }]);
  postAntwort = () => ({ code: 400, j: { fehler: 'aktion', text: 'aktion: one of rolle, gelobt, zu_viel, faktor' } });
  await sende('Leave it');
  postAntwort = null;
  const m = attrappe.body.querySelectorAll('#meldung')[0];
  assert.match(m.textContent, /Counter: aktion: one of/); assert.equal(m.className, 'fehler');
});
