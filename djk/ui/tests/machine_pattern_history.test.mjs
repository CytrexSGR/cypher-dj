// The shared pattern history of the groove machines (UNDO / REDO): the model, the bound face history and the key handler. No DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BASS_BAHNEN, bassNeutral, gleicheBassBahnenAb } from '../project/machine_bass_punkte.ts';
import { BASS_NEUTRAL, VERLAUF_MAX, verlaufSchluessel, zelleNachVerlauf, neuerMusterVerlauf, bindeVerlauf, verlaufTaste, verlaufTasten } from '../public/maschine/pattern_history.js';

const leer = () => ({ laenge_beats: 4, noten: [] });
const z = (n, extra = {}) => ({ laenge_beats: 4, noten: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, beat: i })), ...extra });

test('the key names a cell by place, track and slot', () => {
  assert.equal(verlaufSchluessel(1, 3, 7), '-/1/3/7');
  assert.notEqual(verlaufSchluessel(1, 3, 7, 'g40'), verlaufSchluessel(1, 3, 7, 'g41'), 'another machine on the place: another history');
  assert.notEqual(verlaufSchluessel(1, 3, 7), verlaufSchluessel(2, 3, 7));
});

test('UNDO writes the cell as it was, REDO the one it replaced, a new edit empties REDO', () => {
  const v = neuerMusterVerlauf(), k = verlaufSchluessel(1, 1, 1);
  assert.equal(v.kannZurueck(k), false); assert.equal(v.zurueck(k, z(1), leer), null); assert.equal(v.vor(k, z(1), leer), null);
  v.merke(k, z(1)); v.merke(k, z(2));
  assert.equal(v.kannZurueck(k), true);
  assert.equal(v.zurueck(k, z(3), leer).noten.length, 2);
  assert.equal(v.zurueck(k, z(2), leer).noten.length, 1);
  assert.equal(v.kannZurueck(k), false); assert.equal(v.kannVor(k), true);
  assert.equal(v.vor(k, z(1), leer).noten.length, 2);
  v.merke(k, z(2));
  assert.equal(v.kannVor(k), false, 'a new edit empties REDO');
});

test('an empty cell before the edit comes back as an empty pattern', () => {
  const v = neuerMusterVerlauf(), k = 'a';
  v.merke(k, null);
  assert.deepEqual(v.zurueck(k, z(2), leer), leer());
});

test('at most 50 steps per cell, the oldest go first', () => {
  assert.equal(VERLAUF_MAX, 50);
  const v = neuerMusterVerlauf(), k = 'a';
  for (let i = 0; i < 60; i++) v.merke(k, z(i));
  let n = 0, letzte = null;
  while (v.kannZurueck(k)) { letzte = v.zurueck(k, z(0), leer); n++; }
  assert.equal(n, 50);
  assert.equal(letzte.noten.length, 10, 'the first ten were dropped');
});

test('each cell keeps its own history', () => {
  const v = neuerMusterVerlauf();
  v.merke('1/1/1', z(1)); v.merke('1/2/1', z(5));
  assert.equal(v.zurueck('1/2/1', z(0), leer).noten.length, 5);
  assert.equal(v.kannZurueck('1/2/1'), false);
  assert.equal(v.kannZurueck('1/1/1'), true);
  assert.equal(v.kannZurueck('2/1/1'), false, 'another place is another history');
});

test('einzeln: only the cell chosen last keeps a history (RAWLINE)', () => {
  const v = neuerMusterVerlauf({ einzeln: true });
  v.merke('a', z(1)); v.merke('b', z(2));
  v.waehle('b');
  assert.equal(v.kannZurueck('a'), false); assert.equal(v.kannZurueck('b'), true);
});

// Audit G2, second round: an edit the server makes (CLEAR, COPY, RANDOM, MIDI IN) carries no `nachher`; its answer names the cell it left.
const nt = (beat, ton) => ({ id: `n${beat}-${ton}`, beat, ton, laenge: 0.125, vel: 100 });
const mit = (...noten) => ({ laenge_beats: 4, noten });
const serverEdit = (v, k, vorher, zellen) => v.merkeServer(k, vorher)({ ok: true, j: { ok: true, zellen } });
const antwortZelle = (zelle) => [{ spur: 2, slot: 5, zelle }];

test('UNDO of a CLEAR does not write over notes recorded after it', () => {
  const v = neuerMusterVerlauf(), k = verlaufSchluessel(1, 2, 5, 'g1');
  serverEdit(v, k, mit(nt(0, 36)), antwortZelle(mit()));
  assert.equal(v.zurueck(k, mit(nt(2, 50)), leer), null);
});

test('UNDO and REDO of a server edit nobody wrote over work from the cell of its answer', () => {
  const v = neuerMusterVerlauf(), k = verlaufSchluessel(1, 2, 5, 'g1');
  serverEdit(v, k, mit(nt(0, 36)), antwortZelle(mit(nt(1, 40), nt(2, 41))));
  assert.deepEqual(v.zurueck(k, mit(nt(2, 41), nt(1, 40)), leer), mit(nt(0, 36)), 'the order of the notes does not count');
  assert.deepEqual(v.vor(k, mit(nt(0, 36)), leer), mit(nt(2, 41), nt(1, 40)), 'the cell UNDO replaced');
});

test('a server edit that left the cell as it was (not in the answer) can be taken back', () => {
  const v = neuerMusterVerlauf(), k = verlaufSchluessel(1, 2, 5, 'g1');
  serverEdit(v, k, mit(nt(0, 36)), []);
  assert.deepEqual(v.zurueck(k, mit(nt(0, 36)), leer), mit(nt(0, 36)));
});

test('a server edit without an answer yet: UNDO over other notes writes nothing and keeps the step for later', () => {
  const v = neuerMusterVerlauf(), k = verlaufSchluessel(1, 2, 5, 'g1');
  const antwort = v.merkeServer(k, mit(nt(0, 36)));
  assert.equal(v.zurueck(k, mit(nt(2, 50)), leer), null);
  assert.equal(v.kannZurueck(k), true, 'the step waits for the answer');
  antwort({ ok: true, j: { zellen: antwortZelle(mit(nt(2, 50))) } });
  assert.deepEqual(v.zurueck(k, mit(nt(2, 50)), leer), mit(nt(0, 36)));
});

test('a refused server edit takes its step back out', () => {
  const v = neuerMusterVerlauf(), k = verlaufSchluessel(1, 2, 5, 'g1');
  v.merkeServer(k, mit(nt(0, 36)))({ ok: false, j: {} });
  assert.equal(v.kannZurueck(k), false);
});

test('UNDO of a hand edit does not bring back a note someone else deleted meanwhile', () => {
  const v = neuerMusterVerlauf();
  v.merke('a', mit(nt(0, 36)), mit(nt(0, 36), nt(1, 43)));
  assert.equal(v.zurueck('a', mit(nt(1, 43)), leer), null, 'the agent took note 36 out');
  assert.equal(v.kannZurueck('a'), false);
});

test('the knobs of the cell stay as the hand left them', () => {
  const v = neuerMusterVerlauf(), k = 'a';
  v.merke(k, z(1, { regler: { 3: 0.2 } }));
  assert.deepEqual(v.zurueck(k, z(2, { regler: { 3: 0.9 } }), leer).regler, { 3: 0.9 });
  assert.deepEqual(v.vor(k, z(1, { regler: { 3: 0.4 } }), leer).regler, { 3: 0.4 });
  assert.equal('regler' in zelleNachVerlauf(z(1, { regler: { 1: 1 } }), z(2), leer), false, 'no knobs now, none after');
});

// Audit G2: UNDO writes the whole cell, so it must not run when a recording or an agent has added notes since the hand edit.
const ton = (beat, hoehe) => ({ id: `n${beat}-${hoehe}`, beat, ton: hoehe, laenge: 0.125, vel: 100 });
const zelleMit = (...noten) => ({ laenge_beats: 4, noten });

test('notes someone else added after a hand edit: UNDO and REDO refuse and the stale history goes', () => {
  const v = neuerMusterVerlauf(), vorher = zelleMit(ton(0, 36)), nachher = zelleMit(ton(0, 36), ton(1, 43));
  v.merke('a', vorher, nachher);
  const eingespielt = zelleMit(...nachher.noten, ton(2, 50));
  assert.equal(v.zurueck('a', eingespielt, leer), null);
  assert.equal(v.kannZurueck('a'), false);
  v.merke('a', vorher, nachher);
  assert.equal(v.zurueck('a', nachher, leer).noten.length, 1);
  assert.equal(v.vor('a', zelleMit(...vorher.noten, ton(2, 50)), leer), null);
  assert.equal(v.kannVor('a'), false);
});

test('without foreign notes UNDO / REDO run: ids and order do not count, a server edit stays undoable', () => {
  const v = neuerMusterVerlauf(), vorher = zelleMit(ton(0, 36)), nachher = zelleMit(ton(0, 36), ton(1, 43));
  v.merke('a', vorher, nachher);
  v.merkeServer('a', nachher)({ ok: true, j: { ok: true, zellen: [] } });   // an edit of the server that left this cell alone
  assert.equal(v.zurueck('a', nachher, leer).noten.length, 2);
  const vomServer = zelleMit({ ...ton(1, 43), id: 'n9' }, ton(0, 36));
  assert.equal(v.zurueck('a', vomServer, leer).noten.length, 1);
  assert.equal(v.vor('a', vorher, leer).noten.length, 2);
  assert.equal(v.zurueck('a', nachher, leer).noten.length, 1);
});

test('bindeVerlauf hands the written cell to the history', () => {
  let zelle = zelleMit(ton(0, 36));
  const geschrieben = [];
  const h = bindeVerlauf(neuerMusterVerlauf(), { schluessel: () => 'a', zelle: () => zelle, neueZelle: leer, schreibe: (n) => { geschrieben.push(n); zelle = n; } });
  h.schreibe(zelleMit(ton(0, 36), ton(1, 43)));
  zelle = zelleMit(...zelle.noten, ton(2, 50));
  h.zurueck();
  assert.equal(geschrieben.length, 1, 'UNDO writes nothing over the foreign note');
});

test('verwirf takes the entry of a refused write back out', () => {
  const v = neuerMusterVerlauf(), k = 'a';
  v.merke(k, z(1)); const e = v.merke(k, z(2));
  v.verwirf(k, e);
  assert.equal(v.zurueck(k, z(3), leer).noten.length, 1);
  assert.equal(v.kannZurueck(k), false);
  v.verwirf(k, e);   // twice is harmless
});

test('leere forgets one cell, the others stay', () => {
  const v = neuerMusterVerlauf(); v.merke('a', z(1)); v.merke('b', z(1));
  v.leere('a');
  assert.equal(v.kannZurueck('a'), false); assert.equal(v.kannZurueck('b'), true);
});

test('bound history: schreibe keeps the cell, UNDO / REDO write whole cells through the face path', () => {
  const v = neuerMusterVerlauf(); let jetzt = z(1), schluessel = 'a'; const geschrieben = [];
  const h = bindeVerlauf(v, { schluessel: () => schluessel, zelle: () => jetzt, neueZelle: leer, schreibe: (zl) => { geschrieben.push(zl); jetzt = zl; return 'ok'; } });
  h.schreibe(z(2));
  assert.equal(h.kannZurueck(), true);
  h.zurueck(); assert.equal(jetzt.noten.length, 1);
  assert.equal(h.kannVor(), true);
  h.vor(); assert.equal(jetzt.noten.length, 2);
  schluessel = 'b';
  assert.equal(h.kannZurueck(), false, 'a slot change shows the history of the other cell');
  assert.equal(h.zurueck(), undefined); assert.equal(geschrieben.length, 3, 'and writes nothing into it');
});

test('bound history: merke gives the way back for a refused server edit', () => {
  const v = neuerMusterVerlauf();
  const h = bindeVerlauf(v, { schluessel: () => 'a', zelle: () => z(1), neueZelle: leer, schreibe: () => {} });
  const zurueck = h.merke();
  assert.equal(h.kannZurueck(), true);
  zurueck();
  assert.equal(h.kannZurueck(), false);
});

test('the keys: Ctrl+Z, Cmd+Z undo; Ctrl+Shift+Z, Ctrl+Y redo; the rest nothing', () => {
  assert.equal(verlaufTaste({ ctrlKey: true, key: 'z' }), 'zurueck');
  assert.equal(verlaufTaste({ metaKey: true, key: 'z' }), 'zurueck');
  assert.equal(verlaufTaste({ ctrlKey: true, key: 'Z', shiftKey: true }), 'vor');
  assert.equal(verlaufTaste({ ctrlKey: true, key: 'y' }), 'vor');
  assert.equal(verlaufTaste({ ctrlKey: true, key: 'y', shiftKey: true }), null);
  assert.equal(verlaufTaste({ key: 'z' }), null);
  assert.equal(verlaufTaste({ ctrlKey: true, altKey: true, key: 'z' }), null);
  assert.equal(verlaufTaste({ ctrlKey: true, key: 'x' }), null);
});

function wurzelMit(opt) {
  let f; const wurzel = { addEventListener: (art, fn) => { if (art === 'keydown') f = fn; } };
  verlaufTasten(wurzel, opt);
  return (e) => { const r = { gestoppt: false, verhindert: false }; f({ ...e, preventDefault() { r.verhindert = true; }, stopPropagation() { r.gestoppt = true; } }); return r; };
}

test('the key handler acts once, stops the key, stays out of text fields, stands down when told or when there is nothing to do', () => {
  const log = []; let bereit = true, aus = false;
  const druck = wurzelMit({ bereit: () => bereit, aus: () => aus, zurueck: () => log.push('z'), vor: () => log.push('v') });
  let r = druck({ ctrlKey: true, key: 'z', target: { tagName: 'DIV' } });
  assert.deepEqual(log, ['z']); assert.ok(r.gestoppt && r.verhindert, 'the page undo does not fire as well');
  druck({ ctrlKey: true, key: 'y', target: { tagName: 'BUTTON' } }); assert.deepEqual(log, ['z', 'v']);
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) { r = druck({ ctrlKey: true, key: 'z', target: { tagName } }); assert.equal(r.gestoppt, false, tagName); }
  r = druck({ ctrlKey: true, key: 'z', target: { tagName: 'DIV', isContentEditable: true } }); assert.equal(r.gestoppt, false);
  bereit = false; r = druck({ ctrlKey: true, key: 'z', target: { tagName: 'DIV' } }); assert.equal(r.gestoppt, false, 'REC lit or nothing to undo: the key goes on');
  bereit = true; aus = true; r = druck({ ctrlKey: true, key: 'z', target: { tagName: 'DIV' } }); assert.equal(r.gestoppt, false, 'the project undo owns it');
  assert.deepEqual(log, ['z', 'v']);
});

// The page UNDO takes back the hand's edit only: what somebody else added to the same cell without touching the notes stays.
const nn = (beat, ton = 36, vel = 100) => ({ beat, ton, laenge: 0.25, vel });
const punkt = (beat, wert) => ({ beat, wert, form: 'sprung' });

test('UNDO keeps a lane, an envelope and a length that somebody else added since the edit', () => {
  const v = neuerMusterVerlauf(), k = 'a';
  const alt = { laenge_beats: 4, noten: [nn(0)] }, neu = { laenge_beats: 4, noten: [nn(0), nn(1)] };
  v.merke(k, alt, neu);
  const huell = [{ ziel: 'geraet.k3', punkte: [{ beat: 0, wert: 0.2, form: 'linear' }, { beat: 1, wert: 0.9, form: 'linear' }] }];
  const z = v.zurueck(k, { ...neu, laenge_beats: 8, huellkurven: huell }, leer);
  assert.deepEqual(z.noten, alt.noten);
  assert.equal(z.laenge_beats, 8);
  assert.deepEqual(z.huellkurven, huell);
  const wieder = v.vor(k, z, leer);
  assert.deepEqual(wieder.noten, neu.noten);
  assert.deepEqual(wieder.huellkurven, huell);
});

test('UNDO still takes back what the edit itself changed', () => {
  const v = neuerMusterVerlauf(), k = 'a';
  v.merke(k, { laenge_beats: 4, noten: [] }, { laenge_beats: 8, noten: [] });
  assert.equal(v.zurueck(k, { laenge_beats: 8, noten: [] }, leer).laenge_beats, 4);
});

test('UNDO with the step lanes the server keeps in line with the notes of a bass track: an added note takes its points, a removed one gets them back', () => {
  const zelle = (noten, huellkurven) => ({ laenge_beats: 4, noten, ...(huellkurven ? { huellkurven } : {}) });
  const server = (z, neue, weg) => { const c = structuredClone(z); gleicheBassBahnenAb(c, neue, weg); return c; };
  // added note
  const alt = server(zelle([nn(0)]), [0], []);
  const v = neuerMusterVerlauf(), k = 'a';
  const neu = { ...alt, noten: [nn(0), nn(1)] };
  v.merke(k, alt, neu);
  const jetzt = server(neu, [1], []);
  assert.notDeepEqual(jetzt.huellkurven, alt.huellkurven, 'the server added points');
  assert.deepEqual(v.zurueck(k, jetzt, leer).huellkurven, alt.huellkurven);
  // removed note with an accent: the server drops its points, UNDO brings them back
  const mit = server(zelle([nn(0), nn(1)]), [0, 1], []);
  mit.huellkurven[0].punkte = [punkt(0, 0.5), punkt(1, 1)];
  const w = neuerMusterVerlauf();
  const ohne = { ...mit, noten: [nn(0)] };
  w.merke(k, mit, ohne);
  assert.deepEqual(w.zurueck(k, server(ohne, [], [1]), leer).huellkurven, mit.huellkurven);
  // the only note: the server drops every lane
  const eine = server(zelle([nn(0)]), [0], []);
  const u = neuerMusterVerlauf();
  u.merke(k, eine, { ...eine, noten: [] });
  assert.deepEqual(u.zurueck(k, server({ ...eine, noten: [] }, [], [0]), leer).huellkurven, eine.huellkurven);
});

test('UNDO on a bass cell without step lanes leaves none of the neutral lanes the server made; a lane somebody wrote stays', () => {
  assert.deepEqual(BASS_NEUTRAL, Object.fromEntries(BASS_BAHNEN.map((b) => [`geraet.k${b.k}`, bassNeutral(b)])));
  const server = (z, neue, weg) => { const c = structuredClone(z); gleicheBassBahnenAb(c, neue, weg); return c; };
  const alt = { laenge_beats: 4, noten: [nn(0), nn(2)] }, mehr = { ...alt, noten: [nn(0), nn(2), nn(3)] }, weniger = { ...alt, noten: [nn(0)] };
  for (const [neu, dazu, weg] of [[mehr, [3], []], [weniger, [], [2]]]) {
    const v = neuerMusterVerlauf(), k = 'a';
    v.merke(k, alt, neu);
    const jetzt = server(neu, dazu, weg);
    assert.equal(jetzt.huellkurven.length, 6, 'the server made every lane');
    const z = v.zurueck(k, jetzt, leer);
    assert.deepEqual([z.noten, z.huellkurven], [alt.noten, undefined]);
    assert.deepEqual(v.vor(k, z, leer).huellkurven, jetzt.huellkurven, 'REDO writes the cell as it was');
  }
  const v = neuerMusterVerlauf(), k = 'a';
  v.merke(k, alt, mehr);
  const jetzt = server(mehr, [3], []);
  jetzt.huellkurven.find((h) => h.ziel === 'geraet.k26').punkte[0].wert = 1;   // an agent's slide on the first note
  assert.deepEqual(v.zurueck(k, jetzt, leer).huellkurven, [{ ziel: 'geraet.k26', punkte: [punkt(0, 1), punkt(2, 0)] }]);
});
