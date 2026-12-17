// The sequence window of the compact frame is editable (maschine/sequenz_window.js on the DOM stand-in): a click on a step toggles it, a vertical drag sets the
// velocity (TAKT), the accent (RB-338) or the pitch (LOWLINE, RAWLINE), shift marks the accent and alt the slide, and UNDO / REDO (the keys and Ctrl+Z) take
// edits back. Every write goes the way of the large faces (POST /maschine/noten for notes only, POST /maschine/zelle otherwise). The ghost steps and the
// count-in of a take keep working, and a unit with a take is not edited where the large view does not edit it either.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';
import { neuerDeckServer } from './helpers/deck_server.mjs';

import { rolle } from '../public/maschine/sequenz_model.js';
import { schrittBeats } from '../public/maschine/schritt_grid.js';
let baueSequenzFenster, maschineAnsicht, trigsAusZelle, RB, LL, RW;
const note = (beat, ton, vel = 100, laenge = 0.25) => ({ id: `n${beat}-${ton}`, beat, ton, vel, laenge });
const zelle = (noten = []) => ({ id: 'z', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten });
const spurP = (nr, mzellen) => ({ id: `s${nr}`, nr, ausgang: { art: 'gruppe', id: 'g' }, mzellen });
const lauf = { muster: 1, ab_beat: 0, wartend: null, durchlauf: 0, aendert: false };
const warte = async () => { for (let i = 0; i < 12; i++) await new Promise((ok) => setImmediate(ok)); };

before(async () => {
  installiere({ html: '<body></body>' });
  ({ baueSequenzFenster } = await import('../public/maschine/sequenz_window.js'));
  ({ maschineAnsicht } = await import('../public/maschine/model.js'));
  ({ trigsAusZelle } = await import('../public/maschine/bar_model.js'));
  RB = await import('../public/maschine/rb_schritte.js');
  LL = await import('../public/maschine/lowline.js');
  RW = await import('../public/maschine/rawline.js');
});

// a place with one machine: `typ`, `zellen` = the cell of pattern 1 per track / unit
async function platz(typ, zellen, extra = {}, opt = {}) {
  const { el } = await import('../public/page_state.js');
  const k = { posts: [], serverZellen: new Map(), fokus: [], zeichnen: 0, seite: { gewaehlt: null, spur: 1 } };
  k.projekt = { spuren: zellen.map((z, i) => spurP(i + 1, [z])) };
  const antwort = opt.antwort ?? neuerDeckServer(k);
  k.stand = { gruppe_id: 'g', typ, raster: 'takt', lauf: { ...lauf }, kanal: {}, spuren: zellen.map((z, i) => ({ spur_id: `s${i}`, name: `T${i + 1}`, zellen: [z ? { id: 'z', laenge_beats: 4 } : null] })), ...extra };
  const wurzel = el('section', 'maschplatz');
  const fenster = baueSequenzFenster(wurzel, {
    sende: (pfad, daten) => { k.posts.push([pfad, daten]); return Promise.resolve(antwort(pfad, daten)); }, platz: 2, seite: k.seite,
    stand: () => k.stand, projekt: () => k.projekt, beat: () => null, beiAenderung() {}, sichtbar: () => true, fokus: (nr) => k.fokus.push(nr),
  });
  k.wurzel = wurzel; k.fenster = fenster;
  k.zeichne = () => fenster.zeichne(maschineAnsicht(k.stand, 2));
  k.zeichne();
  k.zeilen = () => wurzel.querySelectorAll('.sz-zeile');
  k.zellen = (r) => k.zeilen()[r].querySelectorAll('.sz');
  k.box = wurzel.querySelectorAll('.ma-rolle')[0] ?? null;
  return k;
}
const druck = (c, o = {}) => c.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 100, ...o });
const bewege = (c, y, o = {}) => c.dispatch('pointermove', { pointerId: 1, clientX: 0, clientY: y, buttons: 1, ...o });
const loese = (c, y = 100, o = {}) => c.dispatch('pointerup', { pointerId: 1, clientX: 0, clientY: y, ...o });
const klick = (c, o = {}) => { druck(c, o); loese(c, o.clientY ?? 100, o); };
const ziehe = (c, von, bis, o = {}) => { druck(c, { clientY: von, ...o }); bewege(c, (von + bis) / 2, o); bewege(c, bis, o); loese(c, bis, o); };
const taste = (wurzel, o) => wurzel.dispatch('keydown', { ...o });
// the y of a pitch in the (mocked, 120 px high) roll of the cell the server holds: the roll window follows the notes
const yFuer = (k, ton) => { const r = rolle(k.serverZellen.get('1:1'), { schritteAusZelle: LL.schritteAusZelle, zellenLaenge: LL.zellenLaenge, schrittBeats }); return (r.hi - ton + 0.5) * 120 / (r.hi - r.lo + 1); };
const an = (c) => c.classList.contains('an');

test('TAKT: a click on a step puts a trig (note diff), the step lights at once; a click on a lit step takes it off', async () => {
  const k = await platz('takt16', [zelle([note(0, 36)]), zelle([])]);
  assert.equal(an(k.zellen(0)[4]), false);
  klick(k.zellen(0)[4]);
  assert.equal(an(k.zellen(0)[4]), true, 'drawn ahead');
  await warte();
  assert.equal(k.posts.length, 1);
  assert.equal(k.posts[0][0], '/maschine/noten');
  assert.deepEqual([k.posts[0][1].platz, k.posts[0][1].spur, k.posts[0][1].slot], [2, 1, 1]);
  assert.equal(k.posts[0][1].dazu[0].beat, 1);
  assert.equal(k.posts[0][1].dazu[0].ton, 36, 'the pitch of the first trig of the track');
  klick(k.zellen(0)[0]);
  await warte();
  assert.deepEqual(k.posts[1][1].weg, ['n0-36']);
  assert.equal(an(k.zellen(0)[0]), false);
});

test('TAKT: a track without a cell gets a whole cell on the first click (POST /maschine/zelle)', async () => {
  const k = await platz('takt16', [zelle([note(0, 36)]), null]);
  klick(k.zellen(1)[2]);
  await warte();
  assert.equal(k.posts[0][0], '/maschine/zelle');
  assert.equal(k.posts[0][1].spur, 2);
  assert.equal(trigsAusZelle(k.posts[0][1].zelle, 16)[2].vel, 100);
});

test('TAKT: dragging a trig up raises its velocity, down lowers it; one write at the end of the drag', async () => {
  const k = await platz('takt16', [zelle([note(0, 36, 40)]), zelle([])]);
  ziehe(k.zellen(0)[0], 100, 60);
  await warte();
  assert.equal(k.posts.length, 1, 'one write for the whole drag');
  assert.equal(k.posts[0][1].dazu[0].vel, 40 + Math.round(40 * 127 / 80));
  ziehe(k.zellen(0)[0], 100, 140);
  await warte();
  assert.ok(k.posts[1][1].dazu[0].vel < 127 && k.posts[1][1].dazu[0].vel > 1);
});

test('TAKT: a drag on an empty step creates the trig with that velocity; a movement of a few pixels is still a click', async () => {
  const k = await platz('takt16', [zelle([note(0, 36)]), zelle([])]);
  ziehe(k.zellen(1)[3], 100, 70);
  await warte();
  assert.equal(k.posts[0][1].dazu[0].beat, 0.75);
  assert.ok(k.posts[0][1].dazu[0].vel > 100);
  const k2 = await platz('takt16', [zelle([note(0, 36)]), zelle([])]);
  druck(k2.zellen(1)[3]); bewege(k2.zellen(1)[3], 102); loese(k2.zellen(1)[3], 102);
  await warte();
  assert.equal(k2.posts[0][1].dazu[0].vel, 100, 'a click: the default velocity');
});

test('TAKT: shift-click toggles the accent velocity of a trig', async () => {
  const k = await platz('takt16', [zelle([note(0, 36, 100)]), zelle([])]);
  klick(k.zellen(0)[0], { shiftKey: true });
  await warte();
  assert.equal(k.posts[0][1].dazu[0].vel, 127);
});

test('TAKT: a press on the track label is still MUTE, a press on a row sets the focus (nothing is written)', async () => {
  const k = await platz('takt16', [zelle([note(0, 36)]), zelle([])]);
  const kopf = k.zeilen()[0].querySelectorAll('.sz-kopf')[0];
  kopf.click();
  await warte();
  assert.equal(k.posts[0][0], '/maschine/kanal');
  assert.equal(k.posts.length, 1);
  druck(k.zellen(1)[0]); loese(k.zellen(1)[0]);
  assert.ok(k.fokus.includes(2));
});

test('RB-338: a click toggles a note of the unit, shift the accent, a drag up the accent, alt the slide', async () => {
  const k = await platz('rb338', [zelle([note(0, 41), note(0.25, 43)]), zelle([])]);
  klick(k.zellen(0)[4]);
  await warte();
  assert.equal(k.posts[0][0], '/maschine/noten');
  assert.equal(k.posts[0][1].spur, 1);
  assert.equal(k.posts[0][1].dazu[0].beat, 1);
  assert.equal(k.posts[0][1].dazu[0].ton, 43, 'the key of the nearest note before (step 1)');
  klick(k.zellen(0)[0], { shiftKey: true });
  await warte();
  assert.deepEqual(k.posts[1][1].dazu.map((n) => n.vel), [127]);
  ziehe(k.zellen(1)[2], 100, 70);
  await warte();
  assert.equal(k.posts[2][1].spur, 2);
  assert.equal(k.posts[2][1].dazu[0].vel, 127, 'a drag up on an empty step: a note with accent');
  klick(k.zellen(0)[0], { altKey: true });
  await warte();
  const z = RB.schritteAusZelle(k.serverZellen.get('1:1'), 16);
  assert.equal(z[0].slide, true);
});

test('LOWLINE: a click in the roll puts a note at the pitch under the pointer, a click on the note takes it off, a drag moves it in pitch', async () => {
  const k = await platz('lowline', [zelle([note(0, 40)])]);
  assert.ok(k.box);
  k.box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 160, height: 120, right: 160, bottom: 120 });   // 16 steps of 10 px, pitches 34..45 of 10 px
  klick(k.box, { clientX: 35, clientY: 25 });   // step 3, row 2 = pitch 43
  await warte();
  assert.equal(k.posts[0][0], '/maschine/zelle', 'a note on a LOWLINE writes its lanes: a whole cell');
  const s = LL.schritteAusZelle(k.posts[0][1].zelle, 16);
  assert.equal(s[3].an, true);
  assert.equal(s[3].ton, 43);
  k.zeichne();
  ziehe(k.box, 55, 35, { clientX: 5 });   // the note of step 0 (pitch 40, row 5), two rows up
  await warte();
  assert.equal(k.posts[1][0], '/maschine/noten', 'moving a note changes notes only');
  assert.equal(k.posts[1][1].dazu[0].ton, 42);
  assert.deepEqual(k.posts[1][1].weg, ['n0-40']);
  assert.equal(LL.schritteAusZelle(k.serverZellen.get('1:1'), 16)[0].ton, 42);
  k.zeichne();
  klick(k.box, { clientX: 5, clientY: yFuer(k, 45) });   // a click on another pitch in the column of the note: the note moves there
  await warte();
  assert.equal(LL.schritteAusZelle(k.serverZellen.get('1:1'), 16)[0].ton, 45, 'moved, not taken off');
  k.zeichne();
  klick(k.box, { clientX: 5, clientY: yFuer(k, 45) });   // on its own pitch: off
  await warte();
  assert.equal(LL.schritteAusZelle(k.serverZellen.get('1:1'), 16)[0].an, false);
});

test('RAWLINE: shift-click on a note marks the accent, alt-click the slide', async () => {
  const k = await platz('rawline', [zelle([note(0, 40)])]);
  k.box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 160, height: 120, right: 160, bottom: 120 });
  klick(k.box, { clientX: 5, clientY: 55, shiftKey: true });
  await warte();
  assert.ok(RW.schritteAusZelle(k.posts[0][1].zelle, 16)[0].acc > 0);
  klick(k.box, { clientX: 5, clientY: 55, altKey: true });
  await warte();
  assert.ok(RW.schritteAusZelle(k.posts[1][1].zelle, 16)[0].slide > 0);
});

test('UNDO: Ctrl+Z on the place and the UNDO key take the last edit back, Ctrl+Shift+Z / Ctrl+Y and REDO write it again', async () => {
  const k = await platz('takt16', [zelle([note(0, 36)]), zelle([])]);
  const [undo, redo] = ['.ma-seq-undo', '.ma-seq-redo'].map((s) => k.wurzel.querySelectorAll(s)[0]);
  assert.ok(undo && redo);
  assert.equal(undo.disabled, true);
  klick(k.zellen(0)[4]); await warte();
  assert.equal(undo.disabled, false);
  assert.equal(redo.disabled, true);
  k.posts.length = 0;
  taste(k.wurzel, { key: 'z', ctrlKey: true }); await warte();
  assert.equal(k.posts.length, 1);
  assert.equal(k.posts[0][1].weg.length, 1, 'the trig is taken out again');
  assert.equal(an(k.zellen(0)[4]), false);
  assert.equal(redo.disabled, false);
  taste(k.wurzel, { key: 'z', ctrlKey: true, shiftKey: true }); await warte();
  assert.equal(an(k.zellen(0)[4]), true);
  undo.click(); await warte();
  assert.equal(an(k.zellen(0)[4]), false);
  redo.click(); await warte();
  assert.equal(an(k.zellen(0)[4]), true);
  taste(k.wurzel, { key: 'z', ctrlKey: true }); await warte();
  taste(k.wurzel, { key: 'y', ctrlKey: true }); await warte();
  assert.equal(an(k.zellen(0)[4]), true);
});

test('UNDO stands down in a text field and without history (the key goes on)', async () => {
  const k = await platz('takt16', [zelle([note(0, 36)]), zelle([])]);
  let gestoppt = false;
  taste(k.wurzel, { key: 'z', ctrlKey: true, stopPropagation() { gestoppt = true; } });
  assert.equal(gestoppt, false);
  assert.equal(k.posts.length, 0);
});

test('the ghost steps and the count-in of a take stay; a unit with a take is not edited (as in the large view), TAKT is', async () => {
  const k = await platz('rb338', [zelle([note(0, 41)]), zelle([])]);
  k.stand.spuren[0].aufnahme = { modus: 'overdub', offen: 1, schritte: 0, pass: 1, einzaehl: 2, geister: [{ schritt: 3, ton: 41 }] };
  k.zeichne();
  assert.equal(k.zellen(0)[3].classList.contains('geist'), true);
  assert.equal(k.wurzel.querySelectorAll('.al-einzaehl')[0].hidden, false);
  assert.match(k.wurzel.querySelectorAll('.al-einzaehl')[0].textContent, /COUNT-IN 2/);
  klick(k.zellen(0)[5]);
  await warte();
  assert.equal(k.posts.length, 0, 'the unit with a take: no hand edit');
  klick(k.zellen(1)[5]);
  await warte();
  assert.equal(k.posts.length, 1, 'the other unit has no take');
  const t = await platz('takt16', [zelle([note(0, 36)]), zelle([])]);
  t.stand.spuren[0].aufnahme = { modus: 'overdub', offen: 1, schritte: 0, pass: 1, einzaehl: null, geister: [{ schritt: 3, ton: 36 }] };
  t.zeichne();
  assert.equal(t.zellen(0)[3].classList.contains('geist'), true);
  klick(t.zellen(0)[6]);
  await warte();
  assert.equal(t.posts.length, 1);
});

test('a refused write leaves the window as the project has it and the UNDO key without a step', async () => {
  const k = await platz('takt16', [zelle([note(0, 36)]), zelle([])], {}, { antwort: () => ({ ok: false, j: { text: 'refused' } }) });
  klick(k.zellen(0)[4]);
  await warte();
  assert.equal(k.posts.length, 1);
  assert.equal(an(k.zellen(0)[4]), false, 'the drawn-ahead step is gone');
  assert.equal(k.wurzel.querySelectorAll('.ma-seq-undo')[0].disabled, true);
});

test('the place can hold the focus (tabindex -1) and a press on a step puts it there, so Ctrl+Z reaches the place', async () => {
  const k = await platz('takt16', [zelle([note(0, 36)]), zelle([])]);
  assert.equal(k.wurzel.getAttribute('tabindex'), '-1');
  const { attrappe } = await import('./helpers/pages_mock.mjs');
  attrappe.aktiv = null;
  klick(k.zellen(0)[4]);
  assert.equal(attrappe.aktiv, k.wurzel, 'the place has the focus after a click on a cell');
  assert.deepEqual(attrappe.fokusAufrufe.at(-1).opt, { preventScroll: true }, 'the focus must not scroll the page');
});

test('a drag whose element went away still ends with the pointer-up on the document (no stale preview)', async () => {
  const { bindeZeiger } = await import('../public/maschine/deck_zeiger.js');
  const mk = () => { const l = {}; return { l, addEventListener: (a, f) => { (l[a] ??= []).push(f); }, removeEventListener: (a, f) => { l[a] = (l[a] ?? []).filter((x) => x !== f); },
    fire(a, e) { for (const f of [...(l[a] ?? [])]) f(e); } }; };
  const doc = mk(), ziel = mk();
  ziel.ownerDocument = doc;
  const log = [];
  bindeZeiger(ziel, { start: () => ({}), klick: () => log.push('klick'), zug: () => log.push('zug'), ende: () => log.push('ende'), abbruch: () => log.push('abbruch') });
  ziel.fire('pointerdown', { button: 0, pointerId: 1, clientY: 100 });
  ziel.fire('pointermove', { clientY: 120 });
  doc.fire('pointerup', { clientY: 130 });   // the element is gone: only the document hears the lift
  assert.deepEqual(log, ['zug', 'ende']);
  doc.fire('pointerup', { clientY: 130 });
  ziel.fire('pointerup', { clientY: 130 });
  assert.deepEqual(log, ['zug', 'ende'], 'the gesture ends once');
  assert.equal((doc.l.pointerup ?? []).length, 0, 'the document listeners are removed with the gesture');
});

test('a drag ends when the grid is rebuilt under it: the preview is dropped at once and the lift writes nothing', async () => {
  const k = await platz('takt16', [{ ...zelle([note(0, 36)]), laenge_beats: 8 }, zelle([])]);
  const alt = k.zellen(0)[4];
  assert.equal(k.zellen(0).length, 32, 'two bars in the window');
  druck(alt); bewege(alt, 80); bewege(alt, 60);
  assert.equal(an(alt), true, 'the drag shows the new trig (preview)');
  k.seite.bereich = 1; k.zeichne();   // a structure change (here: the window turns to one bar) rebuilds the grid, the pressed cell goes away
  assert.equal(k.zellen(0).length, 16, 'the grid was rebuilt');
  assert.equal(an(k.zellen(0)[4]), false, 'the preview is gone with the gesture');
  bewege(alt, 40); loese(alt, 40);   // the old cell still hears its events in the stand-in; the gesture is over
  await warte();
  assert.equal(k.posts.length, 0, 'nothing is written');
  assert.equal(an(k.zellen(0)[4]), false);
  klick(k.zellen(0)[4]);   // the next gesture on the new grid works as usual
  await warte();
  assert.equal(k.posts.length, 1);
});
