// TAKT-16 UNDO / REDO of the pattern (pattern_history.js) in the housing: the buttons next to UNDO PASS, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, the write paths
// (trigs and the overview as note diffs, LEN as a whole cell, COPY, CLEAR), REC, a track or slot change and a refused write. Runs the real faces on the DOM stand-in.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let baueTaktGehaeuse, neuerSchreiber, proj, stand, seite, face, wurzelKnoten, edit, antwort, projektUndo, neueId = 100;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const posts = (u) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === u);
const kanalStand = (extra = {}) => ({ fader_db: -6, pan: 0, mute: false, delay: -200, delay_frei: true, ...extra });
const trig = (i) => alle('button.tk-trig')[i];
const druecke = (b) => { b.dispatch('pointerdown', {}); b.dispatch('pointerup', {}); };
const frischeZelle = () => ({ id: 'z1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 8, noten: [
  { id: 'a', ton: 36, vel: 110, beat: 0, laenge: 0.25 }, { id: 'c', ton: 40, vel: 90, beat: 1, laenge: 0.25 }] });
const beats = (z) => z.noten.map((n) => n.beat).sort((a, b) => a - b);
const zelle = (sp = 4, slot = 1) => proj.spuren[sp - 1].mzellen[slot - 1];
const waehle = async (nr) => { seite.spur = nr; face.zeichne(); await warte(); };
const taste = (key, extra = {}, von = null) => (von ?? eins('button.tg-undo')).dispatch('keydown', { key, ctrlKey: true, ...extra });
const scharf = (nr, a = {}) => { stand.spuren[nr - 1].aufnahme = { modus: 'overdub', offen: 0, schritte: 0, ...a }; face.zeichne(); };

// like the server: the accepted cell lands in the project, a note diff applies to the cell the project holds
function serverNimmtAn(k) {
  if (antwort) return antwort(k);
  const noten = (k.zelle.noten ?? []).map((n) => ({ ...n, id: n.id ?? `n${neueId++}` }));   // the server gives new notes their ids
  proj.spuren[k.spur - 1].mzellen[k.slot - 1] = { ...k.zelle, noten, id: k.zelle.id ?? `neu${k.slot}` };
  return { j: { ok: true } };
}
function serverNotenDiff(k) {
  if (antwort) return antwort(k);
  const spur = proj.spuren[k.spur - 1], alt = spur.mzellen[k.slot - 1];
  if (!alt) return { code: 409, j: { ok: false, fehler: 'muster_leer', text: 'empty' } };
  const raus = new Set(k.weg ?? []);
  const noten = alt.noten.filter((n) => !raus.has(n.id)).concat((k.dazu ?? []).map((n) => ({ ...n, id: `n${neueId++}` })));
  spur.mzellen[k.slot - 1] = { ...alt, noten };
  return { j: { ok: true, rev: 1, zellen: [{ spur: k.spur, slot: k.slot, zelle: structuredClone(spur.mzellen[k.slot - 1]) }] } };
}

// like the server: CLEAR empties the pattern, COPY puts a copy of the source there; the answer names the changed cell
function serverMuster(k) {
  const m = proj.spuren[k.spur - 1].mzellen, slot = k.aktion === 'leeren' ? k.muster : k.nach;
  m[slot - 1] = k.aktion === 'leeren' ? null : structuredClone(m[k.muster - 1]);
  return { j: { ok: true, zellen: [{ spur: k.spur, slot, zelle: structuredClone(m[slot - 1]) }] } };
}

async function aufbau() {
  face?.schliesse(); antwort = null; edit = 1;
  const n = 16;
  proj = { spuren: Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null) })) };
  proj.spuren.at(3).mzellen[0] = frischeZelle();
  stand = { gruppe_id: 'g1', typ: 'takt16', raster: 'takt', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    spuren: Array.from({ length: n }, (_, i) => ({ spur_id: `s${i + 1}`, name: `M1.${i + 1}`, zellen: [], werte: {} })),
    kanal: { ...Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), kanalStand()])), master: kanalStand({ delay_fb: 0.4 }) } };
  seite = { gewaehlt: null, spur: 4 };
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: 'takt16', projekt: () => proj, stand: () => stand, editMuster: () => edit, spur: () => seite.spur, seite, ...(projektUndo ? { projektUndo: true } : {}),
    beiAenderung: () => face.zeichne(), sende: schreiber.sende, melde: () => {}, beat: () => 0, bpm: () => 124, fokus: () => {} };
  face = baueTaktGehaeuse(wurzelKnoten, ctx);
  face.zeichne(); await warte(); face.zeichne();
}

before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/kanal': () => ({ j: { ok: true } }), 'POST /maschine/live': () => ({ j: { ok: true } }),
    'POST /maschine/aufnahme': () => ({ j: { ok: true } }), 'POST /maschine/aufnahme_zurueck': () => ({ j: { ok: true } }), 'POST /maschine/note': () => ({ j: { ok: true } }),
    'POST /maschine/zelle': (k) => serverNimmtAn(k), 'POST /maschine/noten': (k) => serverNotenDiff(k), 'POST /maschine/muster': (k) => serverMuster(k),
    'POST /maschine/start': () => ({ j: { ok: true } }) } });
  ({ baueTaktGehaeuse } = await import('../public/maschine/bar_gehaeuse.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});

test('UNDO and REDO sit in the head right behind UNDO PASS and are disabled while there is nothing to take back', async () => {
  await aufbau();
  const u = eins('button.tg-undo'), r = eins('button.tg-redo'), p = eins('button.tg-undo-pass');
  assert.ok(u && r); assert.equal(u.textContent, 'UNDO'); assert.equal(r.textContent, 'REDO');
  assert.equal(u.disabled, true); assert.equal(r.disabled, true);
  const reihe = p.parent.children;
  assert.equal(reihe.indexOf(u), reihe.indexOf(p) + 1); assert.equal(reihe.indexOf(r), reihe.indexOf(p) + 2);
});

test('a trig edit is one undo step: UNDO brings the cell back as it was, REDO the edit, a new edit empties REDO', async () => {
  await aufbau();
  druecke(trig(2));
  await warte();
  assert.deepEqual(beats(zelle()), [0, 0.5, 1], 'step 2 (beat 0.5) is set');
  assert.equal(eins('button.tg-undo').disabled, false); assert.equal(eins('button.tg-redo').disabled, true);
  eins('button.tg-undo').click(); await warte();
  assert.deepEqual(beats(zelle()), [0, 1], 'the cell as it was');
  assert.equal(eins('button.tg-undo').disabled, true); assert.equal(eins('button.tg-redo').disabled, false);
  eins('button.tg-redo').click(); await warte();
  assert.deepEqual(beats(zelle()), [0, 0.5, 1]);
  eins('button.tg-undo').click(); await warte();
  druecke(trig(3)); await warte();
  assert.equal(eins('button.tg-redo').disabled, true, 'a new edit empties REDO');
});

test('LEN is a hand edit of the whole cell and can be taken back', async () => {
  await aufbau();
  const len = eins('select.tk-len'); len.value = '4'; len.dispatch('change'); await warte();
  assert.equal(zelle().laenge_beats, 1);
  assert.equal(eins('button.tg-undo').disabled, false);
  eins('button.tg-undo').click(); await warte();
  assert.equal(zelle().laenge_beats, 8, 'the length as it was');
  assert.deepEqual(posts('/maschine/zelle').at(-1).koerper.zelle.noten.map((n) => n.beat), [0, 1], 'the whole cell goes out');
});

test('Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y and Cmd+Z work on the housing and stop the key', async () => {
  await aufbau();
  druecke(trig(2)); await warte();
  let stopp = 0;
  taste('z', { stopPropagation() { stopp++; } }, trig(0)); await warte();
  assert.deepEqual(beats(zelle()), [0, 1]); assert.ok(stopp >= 1, 'a page shortcut does not see the key');
  taste('Z', { shiftKey: true }); await warte();
  assert.deepEqual(beats(zelle()), [0, 0.5, 1], 'Ctrl+Shift+Z redoes');
  taste('z'); await warte(); taste('y'); await warte();
  assert.deepEqual(beats(zelle()), [0, 0.5, 1], 'Ctrl+Y redoes');
  eins('button.tg-undo').dispatch('keydown', { key: 'z', metaKey: true }); await warte();
  assert.deepEqual(beats(zelle()), [0, 1], 'Cmd+Z undoes');
});

test('the keys never fire in a field and let go when there is nothing to take back', async () => {
  await aufbau();
  druecke(trig(2)); await warte();
  taste('z', {}, eins('select.tk-len')); await warte();
  assert.deepEqual(beats(zelle()), [0, 0.5, 1], 'not in an input field');
  eins('button.tg-undo').click(); await warte();
  let stopp = 0;
  taste('z', { stopPropagation() { stopp++; } }); await warte();
  assert.equal(stopp, 0, 'an empty history: the key goes on to the page');
});

test('the project undo owns Ctrl+Z when the page says so (the workbench)', async () => {
  projektUndo = true;
  try {
    await aufbau();
    druecke(trig(2)); await warte();
    let stopp = 0;
    taste('z', { stopPropagation() { stopp++; } }); await warte();
    assert.equal(stopp, 0); assert.deepEqual(beats(zelle()), [0, 0.5, 1]);
    assert.equal(eins('button.tg-undo').disabled, false, 'the buttons stay');
  } finally { projektUndo = false; }
});

test('REC lit: UNDO and REDO are off and the keys do nothing; UNDO PASS stays its own', async () => {
  await aufbau();
  druecke(trig(2)); await warte();
  scharf(4);
  assert.equal(eins('button.tg-undo').disabled, true);
  taste('z'); await warte();
  assert.deepEqual(beats(zelle()), [0, 0.5, 1]);
  scharf(4, { schritte: 1 });
  assert.equal(eins('button.tg-undo-pass').disabled, false);
  eins('button.tg-undo-pass').click(); await warte();
  assert.equal(posts('/maschine/aufnahme_zurueck').length, 1);
  delete stand.spuren.at(3).aufnahme; face.zeichne();
  assert.equal(eins('button.tg-undo').disabled, false);
});

test('the history belongs to track and slot: a change never writes the cell into the wrong pattern', async () => {
  await aufbau();
  druecke(trig(2)); await warte();
  await waehle(5);
  assert.equal(eins('button.tg-undo').disabled, true, 'track 5 has no history');
  const n0 = posts('/maschine/zelle').length + posts('/maschine/noten').length;
  taste('z'); await warte();
  assert.equal(posts('/maschine/zelle').length + posts('/maschine/noten').length, n0, 'and nothing is written');
  await waehle(4);
  edit = 2; face.zeichne();
  assert.equal(eins('button.tg-undo').disabled, true, 'slot 2 has none either');
  edit = 1; face.zeichne();
  assert.equal(eins('button.tg-undo').disabled, false, 'track 4 slot 1 still has its step');
  eins('button.tg-undo').click(); await warte();
  assert.deepEqual(beats(zelle(4, 1)), [0, 1]); assert.equal(zelle(5, 1), null); assert.equal(zelle(4, 2), null);
});

test('an overview edit of another track is kept for that track', async () => {
  await aufbau();
  proj.spuren[1].mzellen[0] = { ...frischeZelle(), id: 'z2' };
  const sz = eins('.tu-uebersicht').querySelectorAll('button.sz').find((b) => b.dataset.zeile === '1' && b.dataset.schritt === '2');
  sz.click(); await warte();
  assert.deepEqual(beats(zelle(2)), [0, 0.5, 1]);
  assert.equal(eins('button.tg-undo').disabled, true, 'track 4 is selected and has no step');
  await waehle(2);
  assert.equal(eins('button.tg-undo').disabled, false);
  eins('button.tg-undo').click(); await warte();
  assert.deepEqual(beats(zelle(2)), [0, 1]);
});

test('CLEAR and COPY of a pattern of the track keep the cell before them', async () => {
  await aufbau();
  eins('button.tg-leeren').click(); alle('button.tg-muster')[0].click(); await warte();
  assert.deepEqual(posts('/maschine/muster').at(-1).koerper, { platz: 1, aktion: 'leeren', muster: 1, spur: 4, nach_spur: 4 });
  assert.equal(eins('button.tg-undo').disabled, false);
  eins('button.tg-undo').click(); await warte();
  assert.deepEqual(beats(zelle()), [0, 1], 'the pattern is back'); assert.equal(zelle() !== null, true);
  // COPY 1 -> 2: the target (empty, so no step there) ... and a filled target keeps its cell
  proj.spuren.at(3).mzellen[1] = { ...frischeZelle(), id: 'z2', noten: [{ id: 'q', ton: 50, vel: 100, beat: 0, laenge: 0.25 }] };
  eins('button.tg-kopie').click(); alle('button.tg-muster')[0].click(); alle('button.tg-muster')[1].click(); await warte();
  assert.equal(posts('/maschine/muster').at(-1).koerper.aktion, 'kopieren');
  edit = 2; face.zeichne();
  assert.equal(eins('button.tg-undo').disabled, false, 'the target keeps a step');
  eins('button.tg-undo').click(); await warte();
  assert.deepEqual(zelle(4, 2).noten.map((n) => n.ton), [50], 'the target as it was before the copy');
});

// Audit G2: what a recording or an agent wrote after a CLEAR stays.
test('UNDO of a CLEAR writes nothing over a note recorded afterwards', async () => {
  await aufbau();
  eins('button.tg-leeren').click(); alle('button.tg-muster')[0].click(); await warte();
  proj.spuren.at(3).mzellen[0] = { ...frischeZelle(), noten: [{ id: 'r', ton: 50, vel: 100, beat: 2, laenge: 0.25 }] };
  face.zeichne(); attrappe.anrufe.length = 0;
  eins('button.tg-undo').click(); await warte();
  assert.equal(posts('/maschine/zelle').length + posts('/maschine/noten').length, 0);
  assert.deepEqual(zelle().noten.map((n) => n.ton), [50]);
});

test('UNDO of a trig edit and of an overview edit writes nothing over a note recorded afterwards', async () => {
  await aufbau();
  druecke(trig(2)); await warte();
  zelle().noten.push({ id: 'r', ton: 50, vel: 100, beat: 2, laenge: 0.25 });
  proj.spuren.at(3).mzellen[0] = structuredClone(zelle()); face.zeichne(); attrappe.anrufe.length = 0;
  eins('button.tg-undo').click(); await warte();
  assert.equal(posts('/maschine/zelle').length + posts('/maschine/noten').length, 0);
  proj.spuren[1].mzellen[0] = { ...frischeZelle(), id: 'z2' };
  eins('.tu-uebersicht').querySelectorAll('button.sz').find((b) => b.dataset.zeile === '1' && b.dataset.schritt === '2').click(); await warte();
  proj.spuren[1].mzellen[0] = { ...zelle(2), noten: [...zelle(2).noten, { id: 's', ton: 51, vel: 100, beat: 3, laenge: 0.25 }] };
  await waehle(2); attrappe.anrufe.length = 0;
  eins('button.tg-undo').click(); await warte();
  assert.equal(posts('/maschine/zelle').length + posts('/maschine/noten').length, 0);
});

test('a refused whole-cell write leaves no undo step behind', async () => {
  await aufbau();
  antwort = () => ({ code: 409, j: { ok: false, fehler: 'x', text: 'refused' } });
  const len = eins('select.tk-len'); len.value = '4'; len.dispatch('change'); await warte();
  assert.equal(eins('button.tg-undo').disabled, true);
});
