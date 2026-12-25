// RB-338 unit UNDO / REDO of the pattern (pattern_history.js): the buttons next to UNDO PASS, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, step edits (note diffs), CLEAR, COPY, REC, a
// slot or unit change and a refused write. Runs the real unit on the DOM stand-in with the real write chain; fake routes answer.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { ctlMarkeStil, ctlMarkeSpur } from '../public/ctl_track_marker.js';

const fokusIds = [];
let baueRbFace, neuerSchreiber, tonName, proj, stand, edit, beat, face, meldungen, liveAufrufe, antwort, wurzelKnoten;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
const notenPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/noten');
// the cell the server stored after its i-th accepted note diff (a step edit of an existing cell is a diff, not a whole cell)
let ergebnisse = [], neueId = 9;
const nach = (i) => ergebnisse[i];
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const face_ = () => eins('.rb-face');
const schritt = (i) => alle('button.rb-schritt')[i];
const grund = () => ([36, 38, 40, 43, 45, 47].map((ton, i) => ({ id: `n${i}`, ton, vel: 100, beat: i / 4, laenge: 0.125, chance: 1 })));
const frischeZelle = () => ({ id: 'z1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten: grund() });
const ton = (z, beatWert) => z.noten.find((n) => Math.abs(n.beat - beatWert) < 1e-9);

async function aufbau({ zelle = frischeZelle(), muster = 1, werte = null } = {}) {
  face?.schliesse();
  proj = { spuren: [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, geraet: { art: 'intern', name: 'rb338', parameter: { cutoff: 0.3 } },
    mzellen: [zelle, ...Array(15).fill(null)] }] };
  stand = { gruppe_id: 'g1', typ: 'rb338', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 } };
  if (werte) stand.spuren = [{ spur_id: 's1', name: 'M1.1', zellen: [], werte }];
  edit = muster; beat = 0; meldungen = []; liveAufrufe = []; antwort = null; ergebnisse = []; neueId = 9;
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: (t, f) => meldungen.push([t, f]), nachher: async () => {} });
  wurzelKnoten = attrappe.body.constructor === Object ? null : new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: 'rb338', projekt: () => proj, stand: () => stand, editMuster: () => edit, sende: schreiber.sende, melde: () => {},
    beat: () => beat,
    live: (k, v, sp) => liveAufrufe.push([k, v, sp]) };
  face = baueRbFace(wurzelKnoten, ctx);
  face.zeichne();
}
// like the server: the accepted cell lands in the project (as a new object, an id for a new cell), then the face draws
function serverNimmtAn(koerper) {
  if (antwort) return antwort(koerper);
  const z = { ...koerper.zelle, id: koerper.zelle.id ?? `neu${koerper.slot}` };
  proj.spuren[(koerper.spur ?? 1) - 1].mzellen[koerper.slot - 1] = z;
  return { j: { ok: true } };
}

// the server applies a note diff to the cell of the track: weg ids leave (a missing id is ignored), dazu notes get fresh ids; the answer carries the project
function serverNotenDiff(k) {
  if (antwort) return antwort(k);
  const spur = proj.spuren[(k.spur ?? 1) - 1], alt = spur.mzellen[k.slot - 1];
  if (!alt) return { code: 409, j: { ok: false, fehler: 'muster_leer', text: 'that pattern slot is empty; write a pattern there first' } };
  const raus = new Set(k.weg ?? []);
  const noten = alt.noten.filter((n) => !raus.has(n.id)).concat((k.dazu ?? []).map((n) => ({ ...n, id: `n${neueId++}` })));
  spur.mzellen[k.slot - 1] = { ...alt, noten };
  ergebnisse.push(structuredClone(spur.mzellen[k.slot - 1]));
  return { j: { ok: true, rev: 1, zellen: [{ spur: k.spur ?? 1, slot: k.slot, zelle: structuredClone(spur.mzellen[k.slot - 1]) }] } };   // slim answer
}

before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/zelle': (k) => serverNimmtAn(k), 'POST /maschine/noten': (k) => serverNotenDiff(k),
    'POST /maschine/start': () => ({ j: { ok: true } }), 'POST /maschine/muster': (k) => serverMuster(k), 'POST /maschine/aufnahme': () => ({ j: { ok: true } }),
    'POST /maschine/note': () => ({ j: { ok: true, aufgenommen: true } }), 'POST /maschine/aufnahme_zurueck': () => ({ j: { ok: true } }) } });
  ({ baueRbFace, tonName } = await import('../public/maschine/rb338.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});
const nullLauf = () => ({ muster: null, ab_beat: 0, wartend: null, durchlauf: null, aendert: false });
const zelleMit = (nr, tonErste) => ({ id: `z${nr}`, name: `P${nr}`, farbe: nr, art: 'midi', laenge_beats: 4,
  noten: grund().map((n, i) => ({ ...n, id: `c${nr}n${i}`, ton: i === 0 ? tonErste : n.ton })) });
const summe = (z) => ({ id: z.id, name: z.name, farbe: z.farbe, laenge_beats: 4 });
// units with cells in the given slots (slot -> first note pitch); `laeufe` = the run state of each unit
async function aufbauEinheiten(zellen, laeufe) {
  face?.schliesse();
  proj = { spuren: zellen.map((slots, i) => ({ id: `s${i + 1}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'g1' },
    geraet: { art: 'intern', name: 'rb338', parameter: {} },
    mzellen: Array.from({ length: 16 }, (_, k) => (slots[k + 1] !== undefined ? zelleMit(k + 1, slots[k + 1]) : null)) })) };
  stand = { gruppe_id: 'g1', typ: 'rb338', lauf: nullLauf(),
    spuren: proj.spuren.map((sp, i) => ({ spur_id: sp.id, name: `M1.${i + 1}`, zellen: sp.mzellen.map((z) => (z ? summe(z) : null)),
    lauf: laeufe[i] ?? nullLauf() })) };
  edit = 1; beat = 0; meldungen = []; liveAufrufe = []; antwort = null; ergebnisse = []; neueId = 9;
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: (t, f) => meldungen.push([t, f]), nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  face = baueRbFace(wurzelKnoten, { platz: 1, typ: 'rb338', projekt: () => proj, stand: () => stand, editMuster: () => edit, sende: schreiber.sende,
    melde: () => {}, beat: () => beat, fokus: (id) => fokusIds.push(id) });
  face.zeichne();
}
const einheit = (nr) => alle('.rb-einheit')[nr - 1];
const bankTaste = (nr, k) => einheit(nr).querySelectorAll('button.rb-muster')[k - 1];
const stufe = (nr, i) => einheit(nr).querySelectorAll('button.rb-schritt')[i];
const stufenName = (nr, i) => stufe(nr, i).querySelectorAll('.rb-name')[0].textContent;
const spielt = (muster, extra = {}) => ({ muster, ab_beat: 8, wartend: null, durchlauf: 0, aendert: false, ...extra });
// ---------- plan 2 task 4: REC on the unit, the keyboard as an instrument ----------
const recPosts = (pfad) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === pfad);
const noten = () => recPosts('/maschine/note').map((a) => a.koerper);
const knopfRec = (nr) => einheit(nr).querySelectorAll('button.rb-rec')[0];
const feld = (nr, k) => einheit(nr).querySelectorAll(k)[0];
const klaviertaste = (nr, t) => einheit(nr).querySelectorAll(`button.rb-taste[data-taste="${t}"]`)[0];
const scharf = (nr, a = {}) => { stand.spuren[nr - 1].aufnahme = { modus: 'overdub', offen: 0, schritte: 0, ...a }; face.zeichne(); };
const CODES = { ',': 'Comma' };
const codeVon = (key) => CODES[key] ?? (/^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : key);
const taste = (nr, key, art = 'keydown', extra = {}) => einheit(nr).dispatch(art, { key, code: codeVon(key), ...extra });
async function recAufbau() { await aufbauEinheiten([{}, { 3: 36 }], [nullLauf(), spielt(3)]); fokusIds.length = 0; }

// ---------- the tests ----------
// like the server: CLEAR empties the pattern, COPY puts a copy of the source there; the answer names the changed cell
function serverMuster(k) {
  const m = proj.spuren[k.spur - 1].mzellen, slot = k.aktion === 'leeren' ? k.muster : k.nach;
  m[slot - 1] = k.aktion === 'leeren' ? null : structuredClone(m[k.muster - 1]);
  return { j: { ok: true, zellen: [{ spur: k.spur, slot, zelle: structuredClone(m[slot - 1]) }] } };
}
const zelleVon = (nr, slot) => proj.spuren[nr - 1].mzellen[slot - 1];
const tonListe = (z) => z.noten.map((n) => n.ton).sort((a, b) => a - b);
const U = (nr) => feld(nr, 'button.rb-undo'), R = (nr) => feld(nr, 'button.rb-redo');
const strg = (nr, key, extra = {}, von = null) => (von ?? U(nr)).dispatch('keydown', { key, code: codeVon(key), ctrlKey: true, ...extra });
const GRUND = [36, 38, 40, 43, 45, 47];
// step 4 of unit 2 (slot 3) becomes the note D (38): a note diff
const schreibeSchritt = async () => { stufe(2, 4).click(); einheit(2).querySelectorAll('button.rb-taste')[2].click(); await warte(); };

test('UNDO and REDO sit in the unit right behind UNDO PASS and are disabled while there is nothing to take back', async () => {
  await recAufbau();
  for (const nr of [1, 2]) {
    const p = feld(nr, 'button.rb-undo-pass'), reihe = p.parent.children;
    assert.equal(U(nr).textContent, 'UNDO'); assert.equal(R(nr).textContent, 'REDO');
    assert.equal(reihe.indexOf(U(nr)), reihe.indexOf(p) + 1); assert.equal(reihe.indexOf(R(nr)), reihe.indexOf(p) + 2);
    assert.equal(U(nr).disabled, true); assert.equal(R(nr).disabled, true);
  }
});

test('a step edit is one undo step: UNDO brings the note back, REDO the edit, a new edit empties REDO; the other unit stays untouched', async () => {
  await recAufbau();
  await schreibeSchritt();
  assert.equal(notenPosts().length, 1, 'a note diff');
  const geaendert = tonListe(zelleVon(2, 3));
  assert.notDeepEqual(geaendert, tonListe(zelleMit(3, 36)));
  assert.equal(U(2).disabled, false); assert.equal(R(2).disabled, true); assert.equal(U(1).disabled, true, 'unit 1 has its own history');
  U(2).click(); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 3)), tonListe(zelleMit(3, 36)), 'the cell as it was');
  assert.equal(U(2).disabled, true); assert.equal(R(2).disabled, false);
  R(2).click(); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 3)), geaendert);
  U(2).click(); await warte();
  stufe(2, 6).click(); einheit(2).querySelectorAll('button.rb-taste')[4].click(); await warte();
  assert.equal(R(2).disabled, true, 'a new edit empties REDO');
});

test('LEN is a hand edit of the whole cell and can be taken back', async () => {
  await recAufbau();
  const len = feld(2, 'select.rb-len'); len.value = '8'; len.dispatch('change'); await warte();
  assert.equal(zelleVon(2, 3).laenge_beats, 2);
  assert.equal(U(2).disabled, false);
  U(2).click(); await warte();
  assert.equal(zelleVon(2, 3).laenge_beats, 4);
  assert.equal(zelleVon(2, 3).noten.length, 6, 'the notes behind the new end are back');
});

test('Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y and Cmd+Z work on the unit and stop the key; computer keys stay computer keys', async () => {
  await recAufbau();
  await schreibeSchritt();
  const geaendert = tonListe(zelleVon(2, 3));
  let stopp = 0;
  strg(2, 'z', { stopPropagation() { stopp++; } }, stufe(2, 0)); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 3)), tonListe(zelleMit(3, 36))); assert.ok(stopp >= 1);
  strg(2, 'Z', { shiftKey: true }); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 3)), geaendert, 'Ctrl+Shift+Z redoes');
  strg(2, 'z'); await warte(); strg(2, 'y'); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 3)), geaendert, 'Ctrl+Y redoes');
  U(2).dispatch('keydown', { key: 'z', code: 'KeyZ', metaKey: true }); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 3)), tonListe(zelleMit(3, 36)), 'Cmd+Z undoes');
  assert.equal(noten().length, 0, 'no note was played by the chord');
});

test('the keys never fire in a field and let go when there is nothing to take back', async () => {
  await recAufbau();
  await schreibeSchritt();
  const n0 = notenPosts().length;
  strg(2, 'z', {}, feld(2, 'select.rb-len')); await warte();
  assert.equal(notenPosts().length, n0, 'not in an input field');
  U(2).click(); await warte();
  const n1 = notenPosts().length + recPosts('/maschine/zelle').length;
  let stopp = 0;
  strg(2, 'z', { stopPropagation() { stopp++; } }); await warte();
  assert.equal(notenPosts().length + recPosts('/maschine/zelle').length, n1); assert.equal(stopp, 0, 'an empty history: the key goes on to the page');
  strg(1, 'z', {}, U(1)); await warte();
  assert.equal(notenPosts().length + recPosts('/maschine/zelle').length, n1, 'unit 1 has nothing');
});

test('REC lit: UNDO and REDO are off and the keys do nothing; UNDO PASS stays its own', async () => {
  await recAufbau();
  await schreibeSchritt();
  scharf(2);
  assert.equal(U(2).disabled, true);
  const n0 = notenPosts().length + recPosts('/maschine/zelle').length;
  strg(2, 'z'); await warte();
  assert.equal(notenPosts().length + recPosts('/maschine/zelle').length, n0);
  scharf(2, { schritte: 1 });
  assert.equal(feld(2, 'button.rb-undo-pass').disabled, false);
  feld(2, 'button.rb-undo-pass').click(); await warte();
  assert.equal(recPosts('/maschine/aufnahme_zurueck').length, 1);
  delete stand.spuren[1].aufnahme; face.zeichne();
  assert.equal(U(2).disabled, false);
});

test('the history belongs to unit and slot: a pattern change never writes the cell into the wrong pattern', async () => {
  await aufbauEinheiten([{}, { 3: 36, 5: 40 }], [nullLauf(), spielt(3)]);
  await schreibeSchritt();
  bankTaste(2, 5).dispatch('click', { shiftKey: true }); await warte();   // pins slot 5
  assert.equal(U(2).disabled, true, 'slot 5 has no history');
  const n0 = notenPosts().length + recPosts('/maschine/zelle').length;
  strg(2, 'z'); await warte();
  assert.equal(notenPosts().length + recPosts('/maschine/zelle').length, n0, 'and nothing is written');
  bankTaste(2, 3).dispatch('click', { shiftKey: true }); await warte();
  assert.equal(U(2).disabled, false, 'slot 3 still has its step');
  U(2).click(); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 5)), tonListe(zelleMit(5, 40)), 'slot 5 untouched');
  assert.deepEqual(tonListe(zelleVon(2, 3)), tonListe(zelleMit(3, 36)));
});

test('CLEAR and COPY of a pattern of the unit keep the cell before them', async () => {
  await aufbauEinheiten([{}, { 3: 36, 5: 40 }], [nullLauf(), spielt(3)]);
  feld(2, 'button.rb-leeren').click(); bankTaste(2, 3).click(); await warte();
  assert.equal(zelleVon(2, 3), null, 'cleared');
  assert.equal(U(2).disabled, false);
  U(2).click(); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 3)), tonListe(zelleMit(3, 36)), 'the pattern is back');
  feld(2, 'button.rb-kopie').click(); bankTaste(2, 3).click(); bankTaste(2, 5).click(); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 5)), tonListe(zelleMit(3, 36)), 'copied');
  bankTaste(2, 5).dispatch('click', { shiftKey: true }); await warte();
  assert.equal(U(2).disabled, false, 'the target keeps a step');
  U(2).click(); await warte();
  assert.deepEqual(tonListe(zelleVon(2, 5)), tonListe(zelleMit(5, 40)), 'the target as it was before the copy');
});

// Audit G2: what a recording or an agent wrote after a step edit or a CLEAR stays.
const eingespielt = (nr, slot) => {
  const z = zelleVon(nr, slot);
  proj.spuren[nr - 1].mzellen[slot - 1] = { ...zelleMit(slot, 36), noten: [...(z?.noten ?? []), { id: 'r', ton: 52, vel: 100, beat: 3, laenge: 0.125 }] };
  face.zeichne(); attrappe.anrufe.length = 0;
};
const geschrieben = () => notenPosts().length + recPosts('/maschine/zelle').length;

test('UNDO of a step edit writes nothing over a note recorded afterwards', async () => {
  await recAufbau();
  await schreibeSchritt();
  eingespielt(2, 3);
  U(2).click(); await warte();
  assert.equal(geschrieben(), 0);
});

test('UNDO of a CLEAR writes nothing over a note recorded afterwards', async () => {
  await aufbauEinheiten([{}, { 3: 36 }], [nullLauf(), spielt(3)]);
  feld(2, 'button.rb-leeren').click(); bankTaste(2, 3).click(); await warte();
  eingespielt(2, 3);
  U(2).click(); await warte();
  assert.equal(geschrieben(), 0);
  assert.deepEqual(tonListe(zelleVon(2, 3)), [52]);
});

test('a refused whole-cell write leaves no undo step behind', async () => {
  await recAufbau();
  antwort = () => ({ code: 409, j: { ok: false, fehler: 'x', text: 'refused' } });
  const len = feld(2, 'select.rb-len'); len.value = '8'; len.dispatch('change'); await warte();
  assert.equal(U(2).disabled, true);
});
