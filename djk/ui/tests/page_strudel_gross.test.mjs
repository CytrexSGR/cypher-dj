// Strudel large view, task 2: the enlarge button shows every stream as a column on the SAME rows. The page runs against the DOM stand-in:
// nothing leaves the process. The window key listener is captured by a stand-in of `window.addEventListener` (the stand-in's own is empty).
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { voll } from './helpers/places.mjs';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const T = (typ, gruppe) => (gruppe ? { typ, gruppe } : { typ });
const LEER = T('leer');
const warte = () => new Promise((r) => setTimeout(r, 30));
let lagePlaetze = null, ansicht, live, instanzen, gross, einer, uhrKopf;
const fensterTasten = [];
const intervalle = [];
let serverAntwort = { text: '', status: null, autonom: true };
let serverProStrom = {};   // wave 24: set by stehe() only: each stream's poll reads its own text, as the real server does; a later hole() drops it
let postAntwort = null;
let gruppeAntwort = null;

const zeilen = () => attrappe.body.querySelectorAll('#deck-c .instanz');
const zeile = (n) => zeilen().find((z) => z.dataset.strom === String(n));
const q = (w, s) => w.querySelectorAll(s)[0];
const deckC = () => q(attrappe.body, '#deck-c');
const knopf = () => q(attrappe.body, '#deck-c .deckkopf [data-strudel-gross]');
const nichtGet = (von = 0) => attrappe.anrufe.slice(von).filter((a) => a.methode !== 'GET');
const escape = (target = {}) => {
  for (const f of fensterTasten) f({ key: 'Escape', ctrlKey: false, metaKey: false, altKey: false, target, preventDefault() {}, stopPropagation() {} });
};

const strom = (n) => ({
  id: `s${n}`, nr: n + 10, name: `S${n}`, art: 'strom', strom: n, ausgang: { art: 'gruppe', id: 'g2' }, fader_db: 0, pan: 0, mute: false, solo: false, clips: [],
});
const projekt = (stroeme = []) => ({
  live: true, rev: 1, plaetze: [], spuren: stroeme.map(strom), returns: [], gruppen: [{ id: 'g2', name: 'STRUDEL', strudel: {} }],
});
const PLATZ_C = [LEER, LEER, T('strudel', 'g2'), LEER];
// a stream above 3 shows only once it held a pattern (strudel_modul zeigtStrom): stream 5 of the fixture gets one, then the page keeps it for the session
const zeige = async (plaetze, p = projekt([5])) => {
  lagePlaetze = plaetze; live.projekt = p; await ansicht.holeLage(); await warte();
  for (const s of p?.spuren ?? []) { const i = instanzen.get(s.strom); if (i && !String(i.server?.text ?? '').trim()) i.server = { ...i.server, text: 'note("c2")' }; }
  await ansicht.holeLage(); await warte();
};
const tippe = (n, text) => { const f = q(zeile(n), '.muster-feld'); f.value = text; f.dispatch('input'); return f; };
const hole = async (n, antwort) => { serverAntwort = antwort; serverProStrom = {}; await instanzen.get(n).hole(); };

before(async () => {
  installiere({
    html,
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] }, 'GET /strudel': () => ({ j: serverProStrom[Number(/strom=(\d+)/.exec(attrappe.anrufe.at(-1).url)?.[1])] ?? serverAntwort }),
      'POST /strudel/gruppe': (k) => gruppeAntwort?.(k) ?? { j: { ok: true, gruppe: 'g1', ab_beat: 16, takt: 5, stroeme: [] } },
      'POST /strudel': (k) => postAntwort?.(k) ?? { j: { ok: true } },
      'GET /lage': () => ({ j: { plaetze: voll(lagePlaetze), container: [{ art: 'leer' }, { art: 'leer' }, { art: 'leer' }, { art: 'leer' }] } }),
    },
  });
  const timer = globalThis.setInterval;
  globalThis.setInterval = (f, ms, ...r) => { intervalle.push({ f, ms }); return timer(f, ms, ...r); };   // recorded: the top bar must tick faster than the 250 ms follow-up
  globalThis.addEventListener = (art, f) => { if (art === 'keydown') fensterTasten.push(f); };
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  El.prototype.setPointerCapture ??= function setPointerCapture() {};
  El.prototype.hasPointerCapture ??= function hasPointerCapture() { return true; };
  El.prototype.releasePointerCapture ??= function releasePointerCapture() {};
  Object.defineProperty(El.prototype, 'clientHeight', { get() { return 100; }, configurable: true });
  await import('../public/app.js');
  ansicht = await import('../public/slots_view.js');
  live = (await import('../public/live_view.js')).live;
  instanzen = (await import('../public/instanzen.js')).instanzen;
  gross = await import('../public/strudel_gross.js');
  einer = await import('../public/gross_einer.js');
  uhrKopf = (await import('../public/loop_rec_view.js')).uhrKopf;
  await warte();
});

test('the button sits in the deck head; a click makes the view large on the same rows and a second click shows the tab row again', async () => {
  await zeige(PLATZ_C);
  assert.deepEqual(zeilen().map((z) => Number(z.dataset.strom)), [1, 2, 3, 5]);
  assert.ok(knopf(), 'the button exists in #deck-c .deckkopf');
  assert.equal(knopf().textContent, '⤢'); assert.equal(knopf().getAttribute('aria-pressed'), 'false');
  assert.equal(deckC().classList.contains('gross'), false);
  const tab = zeilen().filter((z) => !z.hidden).map((z) => z.dataset.strom);
  assert.equal(tab.length, 1, 'small: exactly the tab row shows');
  assert.ok(q(deckC(), '.sg-uhr').hidden && q(deckC(), '.sg-jetzt').hidden, 'the top bar texts are hidden in the small deck');
  knopf().click();
  assert.equal(deckC().classList.contains('gross'), true);
  assert.equal(knopf().getAttribute('aria-pressed'), 'true');
  assert.equal(zeilen().filter((z) => !z.hidden).length, 4, 'every row shows');
  assert.ok(q(deckC(), '.strom-reiter'), 'the tab bar exists (the class gross hides its tabs by CSS)');
  assert.equal(localStorage.getItem('djk-strudel-gross'), 'true');
  assert.equal(q(zeile(1), '.muster-senden').textContent, 'PLAY Ctrl⏎');
  knopf().click();
  assert.equal(deckC().classList.contains('gross'), false);
  assert.equal(knopf().getAttribute('aria-pressed'), 'false');
  assert.deepEqual(zeilen().filter((z) => !z.hidden).map((z) => z.dataset.strom), tab, 'the tab row again');
  assert.equal(localStorage.getItem('djk-strudel-gross'), 'false');
  assert.equal(q(zeile(1), '.muster-senden').textContent, 'PLAY ⏎');
});

test('open, type, close: the same nodes, the draft survives, and no request that writes is made', async () => {
  await zeige(PLATZ_C);
  const vorher = { zeilen: zeilen(), felder: zeilen().map((z) => q(z, '.muster-feld')), zuege: zeilen().map((z) => q(z, '.zug')) };
  const von = attrappe.anrufe.length;
  knopf().click();
  assert.deepEqual(zeilen(), vorher.zeilen);
  const f = q(zeile(2), '.muster-feld');
  f.value = 's("bat_synth*4")';   // typed directly: typing itself sends AUTO off, this test counts only open and close
  knopf().click();
  assert.equal(nichtGet(von).length, 0, 'open and close send nothing but reads');
  zeilen().forEach((z, k) => {
    assert.equal(z, vorher.zeilen[k]); assert.equal(q(z, '.muster-feld'), vorher.felder[k]); assert.equal(q(z, '.zug'), vorher.zuege[k]);
  });
  assert.equal(q(zeile(2), '.muster-feld').value, 's("bat_synth*4")');
});

test('the state word follows the instance: CHANGED, ERROR, PLAYING, SILENT', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  await hole(2, { text: 's("bd*4")', status: { nr: 1, ab_beat: null }, autonom: true });
  gross.zeigeGrossJetzt();
  assert.equal(q(zeile(2), '.sg-zustand').textContent, 'PLAYING');
  assert.equal(q(zeile(2), '.sg-zustand').dataset.zustand, 'PLAYING');
  tippe(2, 's("hh*8")');
  gross.zeigeGrossJetzt();
  assert.equal(q(zeile(2), '.sg-zustand').textContent, 'CHANGED');
  postAntwort = () => ({ code: 400, j: { text: 'Line 1: kaputt' } });
  await instanzen.get(2).sende();
  postAntwort = null;
  gross.zeigeGrossJetzt();
  assert.equal(q(zeile(2), '.sg-zustand').textContent, 'ERROR');
  assert.equal(q(zeile(2), '.muster-fehler').textContent, 'Line 1: kaputt');
  tippe(2, 's("hh*8")');   // typing clears the error flag: still different from the server: CHANGED
  gross.zeigeGrossJetzt();
  assert.equal(q(zeile(2), '.sg-zustand').textContent, 'CHANGED');
  await hole(2, { text: 'silence', status: { nr: 2, ab_beat: null }, autonom: true });
  q(zeile(2), '.muster-zurueck').click();
  gross.zeigeGrossJetzt();
  assert.equal(q(zeile(2), '.sg-zustand').textContent, 'SILENT');
  knopf().click();
});

test('the landing line: a PLAY the stream process took at bar 5 reads "lands at bar 5" until the bar is reached', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  uhrKopf.melde(14, 0, performance.now(), true);   // a frozen clock at beat 14 (rate 0)
  await hole(1, { text: 's("bd*4")', status: { nr: 1, ab_beat: 8 }, autonom: true });
  gross.zeigeGrossJetzt();
  assert.equal(q(zeile(1), '.sg-landung').textContent, '', 'no PLAY yet: no landing line, whatever the old status says');
  tippe(1, 's("bd*4, hh*8")');
  serverAntwort = { text: 's("bd*4, hh*8")', status: { nr: 2, ab_beat: 16 }, autonom: true }; serverProStrom = {};
  await instanzen.get(1).sende();
  gross.zeigeGrossJetzt();
  assert.match(q(zeile(1), '.sg-landung').textContent, /^lands at bar 5 · 2(\.0)? beats$/);
  assert.equal(q(zeile(1), '.muster-fehler').textContent, 'from the next bar', 'waiting: the sentence is still true');
  assert.match(q(deckC(), '.sg-uhr').textContent, /^bar 4 · beat 3 · phrase 1$/);
  assert.ok(!q(deckC(), '.sg-uhr').hidden);
  assert.match(q(deckC(), '.sg-jetzt').textContent, /^a PLAY now lands at bar 5 · in 2\.0 beats$/);
  uhrKopf.melde(17, 0, performance.now(), true);
  gross.zeigeGrossJetzt();
  assert.equal(q(zeile(1), '.sg-landung').textContent, 'landed at bar 5');
  assert.equal(q(zeile(1), '.muster-fehler').textContent, '', 'landed: the line under the editor is empty again');
  serverAntwort = { text: 's("bd*4, hh*8")', status: { nr: 2, ab_beat: 16 }, autonom: false }; serverProStrom = {};
  await instanzen.get(1).stoppe();
  assert.equal(q(zeile(1), '.muster-fehler').textContent, 'stopped from the next bar');
  gross.zeigeGrossJetzt();
  assert.equal(q(zeile(1), '.muster-fehler').textContent, 'stopped from the next bar', 'a sentence that is no PLAY sentence stays after an earlier PLAY landed');
  instanzen.get(1).schmutzig = false;   // the shared instance goes on clean into the next test
  knopf().click();
});

test('Escape closes on the window, but not from a text field, not in PRODUCTION; a re-typed place drops the view and the stored choice', async () => {
  await zeige(PLATZ_C);
  assert.ok(fensterTasten.length > 0, 'the page listens for keys on the window');
  knopf().click();
  escape(q(zeile(1), '.muster-feld'));
  assert.equal(deckC().classList.contains('gross'), true, 'the focus is in a textarea: Escape only blurs there');
  attrappe.body.classList.add('produktion');
  escape();
  assert.equal(localStorage.getItem('djk-strudel-gross'), 'true', 'in PRODUCTION the key closes nothing');
  gross.ordneStrudelGross(['leer', 'leer', 'strudel', 'leer']);
  assert.equal(deckC().classList.contains('gross'), false, 'judged false in PRODUCTION when the layout is applied');
  assert.equal(localStorage.getItem('djk-strudel-gross'), 'true', 'PRODUCTION does not drop the stored choice');
  attrappe.body.classList.remove('produktion');
  gross.ordneStrudelGross(['leer', 'leer', 'strudel', 'leer']);
  assert.equal(deckC().classList.contains('gross'), true, 'judged again when the layout is applied');
  escape();
  assert.equal(deckC().classList.contains('gross'), false, 'Escape on the window closes');
  assert.equal(localStorage.getItem('djk-strudel-gross'), 'false');
  knopf().click();
  assert.equal(deckC().classList.contains('gross'), true);
  gross.ordneStrudelGross(['leer', 'leer', 'leer', 'leer']);
  assert.equal(deckC().classList.contains('gross'), false, 'no strudel place: not large');
  assert.equal(localStorage.getItem('djk-strudel-gross'), 'false', 'and the stored choice is gone');
  gross.ordneStrudelGross(['leer', 'leer', 'strudel', 'leer']);
});

test('another large view opening closes the Strudel one', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  assert.equal(deckC().classList.contains('gross'), true);
  einer.meldeGross('seq');
  assert.equal(deckC().classList.contains('gross'), false);
  assert.equal(gross.strudelGrossOffen(), false);
  knopf().click();
  assert.equal(deckC().classList.contains('gross'), true);
  knopf().click();
});

// ---- PLAY ALL CHANGED (strudel common bar, task 7) ----
const alle = () => q(attrappe.body, '#deck-c .deckkopf [data-sg-alle]');
const gruppeText = () => q(deckC(), '.sg-gruppe').textContent;
const gruppenPosts = (von) => attrappe.anrufe.slice(von).filter((a) => a.methode === 'POST' && a.url === '/strudel/gruppe');
const einzelPosts = (von) => attrappe.anrufe.slice(von).filter((a) => a.methode === 'POST' && a.url === '/strudel');
const stehe = async (...ns) => {
  const staende = {};
  for (const n of ns) { staende[n] = { text: `s("old${n}")`, status: { nr: 1, ab_beat: 0 }, autonom: true }; await hole(n, staende[n]); }
  serverProStrom = staende;
};
const ruhe = async () => { gross.zeigeGrossJetzt(); await warte(); };

test('PLAY ALL CHANGED: hidden small, disabled when clean, one POST with the CHANGED streams, top bar and columns follow the answer', async () => {
  await zeige(PLATZ_C);
  assert.ok(alle(), 'the button exists in the deck head');
  assert.equal(alle().textContent, 'PLAY ALL CHANGED');
  assert.ok(alle().hidden, 'hidden in the small deck');
  knopf().click();
  uhrKopf.melde(14, 0, performance.now(), true);
  await stehe(1, 2, 3, 5);
  gross.zeigeGrossJetzt();
  assert.ok(!alle().hidden, 'shown in the large view');
  assert.ok(alle().disabled, 'nothing CHANGED: disabled');
  tippe(1, 's("bd*4")'); tippe(3, 's("sine*2")');
  gross.zeigeGrossJetzt();
  assert.ok(!alle().disabled);
  const von = attrappe.anrufe.length;
  gruppeAntwort = () => {
    // the 1 s poll fetches the new status.nr BEFORE the group answer comes back (the server answers only at the landing)
    serverAntwort = { text: 's("bd*4")', status: { nr: 2, ab_beat: 16 }, autonom: true }; serverProStrom = {};
    instanzen.get(1).hole(); instanzen.get(3).hole();
    return { j: { ok: true, gruppe: 'g1', ab_beat: 16, takt: 5, stroeme: [{ strom: 1, nr: 2, ab_beat: 16 }, { strom: 3, nr: 2, ab_beat: 16 }] } };
  };
  alle().click();
  assert.ok(alle().disabled, 'disabled until the answer');
  await warte(); await warte();
  const g = gruppenPosts(von);
  assert.equal(g.length, 1, 'ONE group request');
  assert.equal(einzelPosts(von).length, 0, 'no single PLAY');
  assert.deepEqual(g[0].koerper.muster, [{ strom: 1, text: 's("bd*4")' }, { strom: 3, text: 's("sine*2")' }]);
  await ruhe();
  assert.equal(gruppeText(), 'group lands at bar 5 · 2.0 beats');
  for (const n of [1, 3]) assert.notEqual(q(zeile(n), '.sg-zustand').textContent, 'CHANGED', `column ${n} is clean`);
  assert.equal(q(zeile(3), '.muster-fehler').textContent, 'group lands at bar 5');
  for (const n of [1, 3]) assert.match(q(zeile(n), '.sg-landung').textContent, /^lands at bar 5 · 2(\.0)? beats$/, `column ${n}: the landing line survives a poll that was faster than the answer`);
  uhrKopf.melde(17, 0, performance.now(), true);
  await ruhe();
  assert.equal(gruppeText(), 'group landed at bar 5');
  uhrKopf.melde(22, 0, performance.now(), true);
  await ruhe();
  assert.equal(gruppeText(), '');
  gruppeAntwort = null;
  knopf().click();
  assert.ok(alle().hidden, 'hidden again in the small deck');
});

test('PLAY ALL CHANGED: a missed stream keeps its draft and the top bar names it', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  uhrKopf.melde(14, 0, performance.now(), true);
  await stehe(1, 2, 3, 5);
  tippe(1, 's("bd*4")'); tippe(3, 's("sine*2")');
  gruppeAntwort = () => ({ j: {
    ok: true, gruppe: 'g2', ab_beat: 16, takt: 5, stroeme: [{ strom: 1, nr: 3, ab_beat: 16 }, { strom: 3, verpasst: 'verpasst' }],
  } });
  alle().click();
  await warte(); await warte();
  await ruhe();
  assert.equal(gruppeText(), 'group lands at bar 5 · 2.0 beats · MELODY missed bar 5: still CHANGED');
  assert.notEqual(q(zeile(1), '.sg-zustand').textContent, 'CHANGED');
  assert.equal(q(zeile(3), '.sg-zustand').textContent, 'CHANGED');
  assert.equal(q(zeile(3), '.muster-feld').value, 's("sine*2")', 'the draft stays');
  gruppeAntwort = null;
  tippe(1, 's("x")'); instanzen.get(1).schmutzig = false; q(zeile(1), '.muster-feld').value = 's("old1")';
  knopf().click();
});

test('PLAY ALL CHANGED: a refusal naming a stream shows on that column only; one without shows in the top bar', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  uhrKopf.melde(14, 0, performance.now(), true);
  await stehe(1, 2, 3, 5);
  tippe(1, 's("bd*4")'); tippe(3, 's("(((")');
  gruppeAntwort = () => ({ code: 400, j: { fehler: 'gruppe', strom: 3, text: 'Line 1: broken' } });
  alle().click();
  await warte(); await warte();
  await ruhe();
  assert.equal(q(zeile(3), '.sg-zustand').textContent, 'ERROR');
  assert.equal(q(zeile(3), '.muster-fehler').textContent, 'Line 1: broken');
  assert.equal(q(zeile(1), '.sg-zustand').textContent, 'CHANGED', 'the other column is untouched');
  assert.equal(gruppeText(), '');
  gruppeAntwort = () => ({ code: 409, j: { fehler: 'keine_uhr', text: 'no clock from the core yet: no bar can be picked' } });
  tippe(3, 's("sine*2")');
  alle().click();
  await warte(); await warte();
  await ruhe();
  assert.equal(gruppeText(), 'no clock from the core yet: no bar can be picked');
  assert.equal(q(zeile(1), '.sg-zustand').textContent, 'CHANGED');
  gruppeAntwort = null;
  q(zeile(1), '.muster-zurueck').click(); q(zeile(3), '.muster-zurueck').click();
  knopf().click();
});

test('the top bar has its own fast tick: the bar it names is the bar a click lands on at that moment, not one from 250 ms ago', async () => {
  await zeige(PLATZ_C);
  if (knopf().getAttribute('aria-pressed') !== 'true') knopf().click();
  assert.equal(gross.strudelGrossOffen(), true);
  const schnell = intervalle.filter((i) => i.ms <= 60);
  assert.ok(schnell.length >= 1, `an interval of at most 60 ms exists (found ${intervalle.map((i) => i.ms).join(', ')})`);
  uhrKopf.melde(15.5, 0, performance.now(), true);   // frozen, 0.5 beat before the bar line
  gross.zeigeGrossJetzt();
  assert.match(q(deckC(), '.sg-jetzt').textContent, /^a PLAY now lands at bar 5 · in 0\.5 beats$/);
  uhrKopf.melde(2, 0, performance.now(), true);      // (a jump of more than half a beat is taken at once)
  uhrKopf.melde(15.8, 0, performance.now(), true);   // inside the last quarter beat: the stream process takes the next bar line
  for (const i of schnell) i.f();
  assert.match(q(deckC(), '.sg-jetzt').textContent, /^a PLAY now lands at bar 6 · in 4\.2 beats$/, 'the fast tick alone moved the top bar');
  knopf().click();
});

// ---- wave 23 M2: the Strudel warnings (`hinweise`) of a write show in a quiet line; the next write without them takes it away ----
const hinweis = (n) => q(zeile(n), '.muster-hinweis');
const ARITH = 'Strudel: [warn]: Can\'t do arithmetic on control pattern.';
const ARITH_KURZ = 'Can\'t do arithmetic on control pattern.';   // the line drops the log prefix, the title keeps it

test('W23 M2 a single write shows the first warning and "+n" for the rest, quiet and in one line; the next write without any clears it', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  await stehe(1, 2, 3, 5);
  assert.equal(hinweis(1).hidden, true, 'nothing written yet: no line');
  tippe(1, 'n("0 2").add("<0 3>")');
  postAntwort = () => ({ j: { ok: true, hinweise: [ARITH, 'Strudel: second', 'Strudel: third'] } });
  await instanzen.get(1).sende();
  assert.equal(hinweis(1).textContent, `${ARITH_KURZ} +2`);
  assert.equal(hinweis(1).hidden, false);
  assert.ok(!/fehler/.test(hinweis(1).className), 'not an error: the pattern plays');
  assert.equal(hinweis(1).getAttribute('title'), [ARITH, 'Strudel: second', 'Strudel: third'].join('\n'), 'the whole list is in the title');
  assert.equal(q(zeile(1), '.muster-fehler').textContent, 'from the next bar', 'the sentence of the write is its own line');
  assert.equal(hinweis(3).hidden, true, 'another column is untouched');
  postAntwort = () => ({ j: { ok: true, hinweise: [ARITH] } });
  await instanzen.get(1).sende();
  assert.equal(hinweis(1).textContent, ARITH_KURZ, 'one warning: no +n');
  postAntwort = () => ({ j: { ok: true, hinweise: [] } });
  await instanzen.get(1).sende();
  assert.equal(hinweis(1).hidden, true); assert.equal(hinweis(1).textContent, '');
  postAntwort = () => ({ j: { ok: true, hinweise: [ARITH] } });
  await instanzen.get(1).sende();
  postAntwort = () => ({ j: { ok: true } });   // an old server answer without the field: no warnings either
  await instanzen.get(1).sende();
  assert.equal(hinweis(1).hidden, true);
  postAntwort = null;
  knopf().click();
});

test('W23 M2 PLAY ALL CHANGED shows the warnings per stream the group landed', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  uhrKopf.melde(14, 0, performance.now(), true);
  await stehe(1, 2, 3, 5);
  tippe(1, 'n("0 2").add("<0 3>")'); tippe(3, 's("sine*2")');
  gruppeAntwort = () => ({ j: { ok: true, gruppe: 'g3', ab_beat: 16, takt: 5, stroeme: [
    { strom: 1, nr: 2, ab_beat: 16, hinweise: [ARITH, 'Strudel: second'] }, { strom: 3, nr: 2, ab_beat: 16, hinweise: [] }] } });
  alle().click();
  await warte(); await warte();
  assert.equal(hinweis(1).textContent, `${ARITH_KURZ} +1`);
  assert.equal(hinweis(3).hidden, true, 'a clean stream of the group shows none');
  tippe(1, 'note("c2")'); tippe(3, 's("sine*3")');
  gruppeAntwort = () => ({ j: { ok: true, gruppe: 'g4', ab_beat: 24, takt: 7, stroeme: [
    { strom: 1, nr: 3, ab_beat: 24, hinweise: [] }, { strom: 3, verpasst: 'verpasst' }] } });
  alle().click();
  await warte(); await warte();
  assert.equal(hinweis(1).hidden, true, 'the next group write without warnings clears the line');
  gruppeAntwort = null;
  q(zeile(1), '.muster-zurueck').click(); q(zeile(3), '.muster-zurueck').click();
  knopf().click();
});

test('W23 M2 the small deck shows the warning in the place of the state line (the markup and the rules)', () => {
  const lies = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');
  assert.match(lies('instanzen.js'), /<span class="muster-hinweis" hidden><\/span><span class="muster-stand">/, 'the warning sits right in front of the state line');
  assert.match(lies('style.css'), /\.muster-hinweis:not\(\[hidden\]\) \+ \.muster-stand \{ display: none; \}/, 'small: it takes the place of the state line');
  const gr = lies('strudel_gross.css');
  assert.match(gr, /\.muster-hinweis:not\(\[hidden\]\) \+ \.muster-stand \{ display: block; \}/, 'large: the state line stays where it is');
  assert.match(gr, /\.musterzeile > \.muster-hinweis \{[^}]*grid-row: 5/, 'large: at the end of the action row, under the sentence (2026-12-19)');
});

// ---- wave 24 U1/U2: the hint is visible next to the write sentence and belongs to the pattern of the last write ----
const satz = (n) => q(zeile(n), '.muster-fehler');
const neuerHinweis = async (n) => {
  postAntwort = () => ({ j: { ok: true, hinweise: [ARITH] } });
  await instanzen.get(n).sende();
  postAntwort = null;
  assert.equal(hinweis(n).hidden, false, 'the hint shows after the write');
};

test('W24 U1 the large view never hides the hint under the write sentence: both share the end of the action row, one line each', () => {
  const gr = fs.readFileSync(path.join(PUBLIC, 'strudel_gross.css'), 'utf8');
  assert.doesNotMatch(gr, /muster-fehler:not\(:empty\)\)\s*>\s*\.muster-hinweis/, 'no :has rule hides the hint while the sentence stands');
  const rows = (sel) => Number(new RegExp(`${sel}[^{]*\\{[^}]*grid-row: (\\d)`).exec(gr)?.[1]);
  // 2026-12-19 (Andreas: the boxes holding PLAY, STOP, REVERT and SAVE are too big, give that room to the pattern fields): the sentence and the hint
  // moved from rows 3 and 4 into column 6 of the button row, the sentence on top, the hint at the bottom; the row holds two lines so they never overlap.
  assert.match(gr, /\.musterzeile > \.muster-fehler, #deck-c\.deckflaeche\.gross \.musterzeile > \.muster-hinweis \{[^}]*grid-row: 5; grid-column: 6;/, 'sentence and hint sit in column 6 of the button row');
  assert.match(gr, /\.musterzeile > \.muster-fehler \{ align-self: start; \}/, 'the sentence on top');
  assert.match(gr, /\.musterzeile > \.muster-hinweis \{ align-self: end; \}/, 'the hint at the bottom');
  assert.equal(rows('\\.musterzeile > :is\\(button, input, select\\):not\\(\\.muster-auto\\)'), 5, 'the buttons sit in row 5');
  // wave 28 U2: the help block and the strip sit BELOW the button row. Two fully placed items in row 5 (help block spanning all columns) pushed the
  // button row into implicit columns, which took the width of the editor: the textarea was 86 px wide in a column of 367 px at 1280 px.
  assert.match(gr, /grid-template-rows: auto minmax\(0, 1fr\) 0 0 minmax\(2\.6em, auto\) auto auto;/, 'seven rows: head, field, two empty rows, buttons with sentence and hint (two lines), help, strip');
  assert.equal(rows('\\.instanz-editor > \\.sg-hilfe'), 6, 'the help block has its own row under the buttons');
  assert.equal(rows('\\.instanz-editor > \\.sg-streifen'), 7, 'the strip is the last row');
});

test('W24 U2 a refused write clears the hint of the write before', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  await stehe(1, 2, 3, 5);
  tippe(1, 'n("0 2").add("<0 3>")');
  await neuerHinweis(1);
  tippe(1, 's("(((")');
  postAntwort = () => ({ code: 400, j: { fehler: 'Line 1: broken' } });
  await instanzen.get(1).sende();
  postAntwort = null;
  assert.equal(hinweis(1).hidden, true); assert.equal(hinweis(1).textContent, ''); assert.equal(hinweis(1).getAttribute('title'), null);
  assert.equal(satz(1).textContent, 'Line 1: broken');
  // a refusal that names the column in a group write
  tippe(1, 'n("0 2").add("<0 3>")'); await neuerHinweis(1);
  tippe(1, 's("(((")');
  gruppeAntwort = () => ({ code: 400, j: { fehler: 'gruppe', strom: 1, text: 'Line 1: broken' } });
  alle().click();
  await warte(); await warte();
  assert.equal(hinweis(1).hidden, true, 'the group refusal that names the column clears it too');
  gruppeAntwort = null;
  q(zeile(1), '.muster-zurueck').click();
  knopf().click();
});

test('W24 U2 an unreachable server is no refusal: the hint of the pattern that plays stays', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  await stehe(1, 2, 3, 5);
  tippe(1, 'n("0 2").add("<0 3>")'); await neuerHinweis(1);
  tippe(1, 's("bd")');
  postAntwort = () => { throw new Error('down'); };
  await instanzen.get(1).sende();
  postAntwort = null;
  assert.equal(hinweis(1).hidden, false);
  q(zeile(1), '.muster-zurueck').click();
  knopf().click();
});

test('the take-over button names no person, and a read-back of the field text is no foreign change', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  await stehe(1, 2, 3, 5);
  const take = () => q(zeile(1), '.muster-uebernehmen');
  tippe(1, 's("cp*2")');
  postAntwort = () => ({ code: 400, j: { fehler: 'Line 1: time limit of 2 s exceeded' } });
  await instanzen.get(1).sende();
  postAntwort = null;
  // the server holds the text of the field after all (a second PLAY landed): no button, and the refusal of the first try is gone
  serverProStrom[1] = { text: 's("cp*2")', status: { nr: 11, ab_beat: 8 }, autonom: false, von: 'andreas' };
  await instanzen.get(1).hole();
  assert.equal(take().hidden, true, 'own text read back');
  assert.equal(satz(1).textContent, '', 'the stale refusal is cleared');
  tippe(1, 's("cp*4")');
  serverProStrom[1] = { text: 's("oh")', status: { nr: 12, ab_beat: 12 }, autonom: false, von: 'andreas' };   // a second window
  await instanzen.get(1).hole();
  assert.equal(take().textContent, 'changed elsewhere · take over');
  serverProStrom[1] = { text: 's("rim")', status: { nr: 13, ab_beat: 16 }, autonom: true, von: 'cypher' };
  await instanzen.get(1).hole();
  assert.equal(take().textContent, 'Cypher changed it · take over');
  q(zeile(1), '.muster-zurueck').click();
  knopf().click();
});

test('W24 U2 a foreign write clears the hint, the own write read back does not', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  await stehe(1, 2, 3, 5);
  const T1 = 'n("0 2").add("<0 3>")';
  tippe(1, T1);
  postAntwort = () => ({ j: { ok: true, hinweise: [ARITH] } });
  serverProStrom[1] = { text: T1, status: { nr: 2, ab_beat: 16 }, autonom: true, von: 'andreas' };   // the page reads its own write back
  await instanzen.get(1).sende();
  postAntwort = null;
  assert.equal(hinweis(1).hidden, false, 'the read-back of the own text keeps the hint');
  serverProStrom[1] = { text: `${T1}\n`, status: { nr: 2, ab_beat: 16 }, autonom: true, von: 'andreas' };
  await instanzen.get(1).hole();
  assert.equal(hinweis(1).hidden, false, 'the same text again: nothing changed');
  serverProStrom[1] = { text: 's("hh*8")', status: { nr: 3, ab_beat: 24 }, autonom: true, von: 'cypher' };
  await instanzen.get(1).hole();
  assert.equal(hinweis(1).hidden, true, 'another writer set a new pattern: the hint went with the old one');
  assert.equal(hinweis(1).textContent, '');
  // the same while the page has an unsent draft (the take-over button shows instead of the field changing)
  tippe(1, 's("sine")'); await neuerHinweis(1);
  serverProStrom[1] = { text: 's("sine")', status: { nr: 4, ab_beat: 32 }, autonom: true, von: 'andreas' };
  await instanzen.get(1).hole();
  tippe(1, 's("sine*2")');
  assert.equal(hinweis(1).hidden, false);
  serverProStrom[1] = { text: 's("hh*2")', status: { nr: 5, ab_beat: 40 }, autonom: false, von: 'cypher' };
  await instanzen.get(1).hole();
  assert.equal(hinweis(1).hidden, true, 'a draft does not keep the hint of the foreign pattern');
  q(zeile(1), '.muster-zurueck').click();
  knopf().click();
});

test('W24 U2 REVERT, take over and Ctrl+. clear the hint; the state answer carries none, so a reloaded page shows none', async () => {
  await zeige(PLATZ_C);
  knopf().click();
  await stehe(1, 2, 3, 5);
  tippe(1, 's("a")'); await neuerHinweis(1);
  tippe(1, 's("b")');
  q(zeile(1), '.muster-zurueck').click();
  assert.equal(hinweis(1).hidden, true, 'REVERT');
  tippe(1, 's("c")'); await neuerHinweis(1);
  tippe(1, 's("d")');
  q(zeile(1), '.muster-feld').dispatch('keydown', { key: '.', ctrlKey: true, metaKey: false });
  assert.equal(hinweis(1).hidden, true, 'Ctrl+.');
  tippe(1, 's("e")'); await neuerHinweis(1);
  tippe(1, 's("f")');
  serverProStrom[1] = { text: 's("foreign")', status: { nr: 7, ab_beat: 0 }, autonom: false, von: 'cypher' };
  await instanzen.get(1).hole();
  assert.equal(q(zeile(1), '.muster-uebernehmen').hidden, false);
  q(zeile(1), '.muster-uebernehmen').click();
  assert.equal(hinweis(1).hidden, true, 'take over');
  assert.equal(Object.hasOwn(serverAntwort, 'hinweise'), false, 'the state answer of GET /strudel has no hinweise field (the server keeps none)');
  q(zeile(1), '.muster-zurueck').click();
  knopf().click();
});
