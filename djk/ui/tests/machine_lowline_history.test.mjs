// LOWLINE UNDO / REDO of the pattern (pattern_history.js): the buttons in the head, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, every hand write path of the housing
// (step edit, direction, length, COPY, CLEAR), REC, a slot change and a refused write. Runs the real page and the real housing on the DOM stand-in.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { BASS_BAHNEN } from '../project/machine_bass_punkte.ts';
import { passSchritte as tsPass, reihenfolge as tsReihe } from '../project/machine_direction.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HIER, '..', 'public');
const PANEL = JSON.parse(readFileSync(path.join(HIER, '..', '..', 'instruments', 'modular_dsp', 'paneele', 'lowline-stimme.json'), 'utf8'));
const VORGABEN = readFileSync(path.join(HIER, '..', '..', 'instruments', 'modular_dsp', 'lowline_vorgaben.py'), 'utf8');
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const naehe = (a, b, text) => assert.ok(Math.abs(a - b) < 1e-6, `${text ?? ''} ${a} vs ${b}`);

let antwort = null, edit = 1, M, G, baueRahmen, neuerSchreiber, maschineAnsicht, proj, stand, seite, haus, wurzelKnoten, lives, beatJetzt, aenderungen;
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const zellPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
const befehlPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/befehle');
const letzteZelle = () => zellPosts().at(-1).koerper.zelle;
const bahn = (z, k) => z.huellkurven?.find((h) => h.ziel === `geraet.k${k}`);
const kanalStand = (extra = {}) => ({ fader_db: -6, pan: 0, mute: false, delay: -200, delay_frei: true, ...extra });
const note = (beat, ton, extra = {}) => ({ id: `n${beat}`, beat, laenge: 0.125, ton, vel: 100, ...extra });
const punkte = (beats, wert) => beats.map((beat) => ({ beat, wert, form: 'sprung' }));
const sechs = (beats, werte = {}) => BASS_BAHNEN.map((b) => ({ ziel: `geraet.k${b.k}`,
  punkte: punkte(beats, werte[b.alias] ?? (b.neutral - b.lo) / (b.hi - b.lo)) }));
const zelle16 = (extra = {}) => ({ id: 'c1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten: [note(0, 36), note(0.5, 43,
  { laenge: 0.3125 }), note(1.5, 48)],
  huellkurven: sechs([0, 0.5, 1.5], {}), ...extra });
const schritt = (nr) => alle('[data-feld="ton"]')[0]?.querySelectorAll('button.ll-zelle').find((b) => b.dataset.schritt === String(nr));
const zelleBei = (feld, nr) => alle(`[data-feld="${feld}"]`)[0].querySelectorAll('button.ll-zelle').find((b) => b.dataset.schritt === String(nr));

async function aufbau({ zelle = null, stand: st = {}, spurExtra = {} } = {}) {
  haus?.schliesse(); antwort = null; edit = 1;
  proj = { spuren: [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk',
    graph: 'lowline-stimme' } }] };
  proj.spuren[0].mzellen[0] = zelle;
  stand = { gruppe_id: 'g1', typ: 'lowline', raster: 'takt', swing: 50, perform: false, lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    spuren: [{ spur_id: 's1', name: 'M1.1', zellen: [], werte: {}, ...spurExtra }], kanal: { 1: kanalStand(),
      master: kanalStand({ delay_fb: 0.4 }) }, ...st };
  seite = { gewaehlt: null, spur: 1 }; aenderungen = 0; lives = []; beatJetzt = 0;
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: 'lowline', projekt: () => proj, stand: () => stand, editMuster: () => edit, spur: () => 1, seite,
    beiAenderung: () => { aenderungen++; haus.zeichne(); }, sende: schreiber.sende, melde: () => {}, beat: () => beatJetzt, bpm: () => 124, fokus: () => {},
    live: (key, wert, spur) => lives.push([key, wert, spur]) };
  haus = G.baueLowlineGehaeuse(wurzelKnoten, ctx);
  haus.zeichne();
  await warte();   // the panel arrives
  haus.zeichne();
}

before(async () => {
  installiere({
    html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'),
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /lage': () => ({ j: { plaetze: [{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'leer' }],
        container: [{ art: 'modul' }, { art: 'player' }, { art: 'leer' }, { art: 'modul' }] } }),
      'GET /maschine/stand': () => ({ j: { 2: { gruppe_id: 'g1', typ: 'lowline', raster: 'takt', swing: 0, perform: false, laenge_steps: 16, fill: 0,
        lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 }, spuren: [{ spur_id: 's1', name: 'M2.1', zellen: [] }] } } }),
      'GET /graphen/panel': () => ({ j: { panel: PANEL, regler: Object.fromEntries([25, 26, 27, 28, 29, 30, 31].map((k) => [String(k),
        { rastet: 1 }])), regler_namen: {} } }),
      'POST /maschine/zelle': (k) => (antwort ? antwort(k) : { j: { ok: true } }), 'POST /maschine/muster': () => ({ j: { ok: true } }), 'POST /maschine/befehle': () => ({ j: { ok: true } }),
        'POST /maschine/start': () => ({ j: { ok: true } }),
      'POST /maschine/stopp': () => ({ j: { ok: true } }), 'POST /maschine/kanal': () => ({ j: { ok: true } }),
        'POST /maschine/live': () => ({ j: { ok: true } }),
      'POST /maschine/aufnahme': () => ({ j: { ok: true } }), 'POST /maschine/aufnahme_zurueck': () => ({ j: { ok: true } }),
      'POST /maschine/note': () => ({ j: { ok: true } }), 'POST /maschine/neu': () => ({ j: { ok: true } }), 'POST /plaetze': () => ({ j: { ok: true } }),
      'GET /maschine/boxen': { j: { boxen: [] } },
    },
  });
  const dokTasten = new Set();
  document.addEventListener = (art, f) => { if (art === 'keydown') dokTasten.add(f); };
  document.removeEventListener = (art, f) => { if (art === 'keydown') dokTasten.delete(f); };
  const El = attrappe.body.constructor;
  if (!('cells' in El.prototype)) Object.defineProperty(El.prototype, 'cells', { get() { return this.children.filter((c) => typeof c !== 'string'); } });
  await import('../public/app.js');
  M = await import('../public/maschine/lowline.js');
  G = await import('../public/maschine/lowline_gehaeuse.js');
  ({ baueRahmen } = await import('../public/maschine/frame.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
  ({ maschineAnsicht } = await import('../public/maschine/model.js'));
  const live = (await import('../public/live_view.js')).live;
  live.projekt = { gruppen: [{ id: 'g1', name: 'Bass', maschine: { typ: 'lowline', raster: 'takt' } }] };
  (await import('../public/page_state.js')).zustand.regler = {};
  await (await import('../public/slots_view.js')).holeLage();
  await warte();
});

// ---------- the tests ----------
const taste = (key, extra = {}, von = null) => (von ?? eins('button.ll-undo')).dispatch('keydown', { key, ctrlKey: true, ...extra });
const tonZahl = (z) => z.noten.length;
const setzeNote = async (nr, k = 7) => { zelleBei('ton', nr).click(); alle('.ll-klavier button')[k].click(); await warte(); };

test('UNDO and REDO sit in the head next to UNDO PASS and are disabled while there is nothing to take back', async () => {
  await aufbau({ zelle: zelle16() });
  const kopf = eins('.ll-kopf2') ?? eins('.ll-kopf');
  assert.ok(eins('button.ll-undo') && eins('button.ll-redo'));
  assert.equal(eins('button.ll-undo').textContent, 'UNDO'); assert.equal(eins('button.ll-redo').textContent, 'REDO');
  assert.equal(eins('button.ll-undo').disabled, true); assert.equal(eins('button.ll-redo').disabled, true);
  const reihe = eins('button.ll-undo-pass').parent.children;
  assert.ok(reihe.indexOf(eins('button.ll-undo')) === reihe.indexOf(eins('button.ll-undo-pass')) + 1, 'right behind UNDO PASS');
  assert.ok(kopf);
});

test('a step edit is one undo step: UNDO writes the whole cell as it was, REDO the edited one, a new edit empties REDO', async () => {
  await aufbau({ zelle: zelle16() });
  const vorher = tonZahl(zelle16());
  await setzeNote(5);
  assert.equal(zellPosts().length, 1); assert.equal(tonZahl(letzteZelle()), vorher + 1);
  assert.equal(eins('button.ll-undo').disabled, false); assert.equal(eins('button.ll-redo').disabled, true);
  eins('button.ll-undo').click(); await warte();
  assert.equal(zellPosts().length, 2);
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), zelle16().noten.map((n) => n.beat), 'the cell as it was');
  assert.equal(eins('button.ll-undo').disabled, true); assert.equal(eins('button.ll-redo').disabled, false);
  eins('button.ll-redo').click(); await warte();
  assert.equal(tonZahl(letzteZelle()), vorher + 1, 'REDO brings the edit back');
  eins('button.ll-undo').click(); await warte();
  await setzeNote(9);
  assert.equal(eins('button.ll-redo').disabled, true, 'a new edit empties REDO');
});

test('the history keeps up to 50 edits', async () => {
  await aufbau({ zelle: null });
  for (let i = 0; i < 6; i++) await setzeNote(i);
  let n = 0;
  while (!eins('button.ll-undo').disabled && n < 20) { eins('button.ll-undo').click(); await warte(); n++; }
  assert.ok(n >= 6, `all six edits can be taken back, got ${n}`);
  assert.equal(tonZahl(letzteZelle()), 0, 'back at the empty cell');
});

test('direction and length are hand edits of the cell and can be taken back', async () => {
  await aufbau({ zelle: zelle16() });
  const richtung = eins('select.ll-richtung'); richtung.value = 'bwd'; richtung.dispatch('change'); await warte();
  assert.equal(eins('button.ll-undo').disabled, false, 'the direction is one step');
  eins('button.ll-undo').click(); await warte();
  assert.equal(eins('button.ll-undo').disabled, true);
  const len = eins('select.ll-len'); len.value = '8'; len.dispatch('change'); await warte();
  assert.equal(eins('button.ll-undo').disabled, false, 'the length is one step');
  const nach = zellPosts().length;
  eins('button.ll-undo').click(); await warte();
  assert.equal(zellPosts().length, nach + 1);
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), zelle16().noten.map((n) => n.beat));
  assert.equal(letzteZelle().laenge_beats, 4, 'the length as it was');
});

test('Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y work on the housing, Cmd+Z too', async () => {
  await aufbau({ zelle: zelle16() });
  await setzeNote(5);
  const n0 = zellPosts().length;
  let stopp = 0;
  taste('z', { stopPropagation() { stopp++; } }, eins('button.ll-acc')); await warte();
  assert.equal(zellPosts().length, n0 + 1, 'Ctrl+Z undoes'); assert.ok(stopp >= 1, 'the key does not reach a page shortcut');
  taste('Z', { shiftKey: true }); await warte();
  assert.equal(tonZahl(letzteZelle()), tonZahl(zelle16()) + 1, 'Ctrl+Shift+Z redoes');
  taste('z'); await warte();
  taste('y'); await warte();
  assert.equal(tonZahl(letzteZelle()), tonZahl(zelle16()) + 1, 'Ctrl+Y redoes');
  eins('button.ll-undo').dispatch('keydown', { key: 'z', metaKey: true }); await warte();
  assert.equal(tonZahl(letzteZelle()), tonZahl(zelle16()), 'Cmd+Z undoes');
});

test('the keys never fire in a field, and not with an empty history', async () => {
  await aufbau({ zelle: zelle16() });
  await setzeNote(5);
  const n0 = zellPosts().length;
  taste('z', {}, eins('select.ll-len')); await warte();
  assert.equal(zellPosts().length, n0, 'not in an input field');
  eins('button.ll-undo').click(); await warte();
  const n1 = zellPosts().length;
  let stopp = 0;
  taste('z', { stopPropagation() { stopp++; } }); await warte();
  assert.equal(zellPosts().length, n1, 'nothing left to undo'); assert.equal(stopp, 0, 'the key goes on to the page');
});

test('the project undo owns Ctrl+Z when the page says so (the workbench)', async () => {
  await aufbau({ zelle: zelle16() });
  haus.schliesse();
  const ctx = { platz: 1, typ: 'lowline', projektUndo: true, projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => 1, seite,
    beiAenderung: () => haus.zeichne(), sende: neuerSchreiber({ melde: () => {}, nachher: async () => {} }).sende, melde: () => {}, beat: () => 0, bpm: () => 124, fokus: () => {},
    live: () => {} };
  wurzelKnoten = new attrappe.body.constructor('div');
  haus = G.baueLowlineGehaeuse(wurzelKnoten, ctx); haus.zeichne(); await warte(); haus.zeichne();
  attrappe.anrufe.length = 0;
  await setzeNote(5);
  const n0 = zellPosts().length;
  let stopp = 0;
  taste('z', { stopPropagation() { stopp++; } }); await warte();
  assert.equal(zellPosts().length, n0); assert.equal(stopp, 0);
  assert.equal(eins('button.ll-undo').disabled, false, 'the buttons stay');
});

test('REC lit: the buttons are off and the keys do nothing', async () => {
  await aufbau({ zelle: zelle16() });
  await setzeNote(5);
  stand.spuren[0].aufnahme = { modus: 'overdub', offen: 0, schritte: 0 }; haus.zeichne();
  assert.equal(eins('button.ll-undo').disabled, true); assert.equal(eins('button.ll-redo').disabled, true);
  const n0 = zellPosts().length;
  taste('z'); await warte();
  assert.equal(zellPosts().length, n0);
  delete stand.spuren[0].aufnahme; haus.zeichne();
  assert.equal(eins('button.ll-undo').disabled, false, 'back again after REC');
});

test('the history belongs to the pattern slot: a bank change never writes the cell into the wrong pattern', async () => {
  await aufbau({ zelle: zelle16() });
  await setzeNote(5);
  alle('button.ll-muster')[1].click(); await warte();
  assert.equal(eins('button.ll-undo').disabled, true, 'slot 2 has no history');
  const n0 = zellPosts().length;
  taste('z'); await warte();
  assert.equal(zellPosts().length, n0, 'and writes nothing');
  alle('button.ll-muster')[0].click(); await warte();
  assert.equal(eins('button.ll-undo').disabled, false, 'slot 1 still has it');
  eins('button.ll-undo').click(); await warte();
  assert.equal(zellPosts().at(-1).koerper.slot, 1);
});

test('CLEAR of the edited pattern can be taken back with UNDO', async () => {
  await aufbau({ zelle: zelle16() });
  eins('button.ll-leeren').click(); alle('button.ll-muster')[0].click(); await warte();
  assert.equal(attrappe.anrufe.filter((a) => a.url === '/maschine/muster').at(-1).koerper.aktion, 'leeren');
  assert.equal(eins('button.ll-undo').disabled, false);
  eins('button.ll-undo').click(); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), zelle16().noten.map((n) => n.beat), 'the pattern is back');
});

test('COPY keeps the target pattern before it is overwritten; CLEAR of an empty pattern is no step', async () => {
  await aufbau({ zelle: zelle16() });
  proj.spuren[0].mzellen[1] = { ...zelle16(), id: 'c2', noten: [note(0, 50)] };
  eins('button.ll-kopie').click(); alle('button.ll-muster')[0].click(); alle('button.ll-muster')[1].click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/maschine/muster').at(-1).koerper, { platz: 1, aktion: 'kopieren', muster: 1, nach: 2, spur: 1, nach_spur: 1 });
  edit = 2; alle('button.ll-muster')[1].click(); await warte();
  assert.equal(eins('button.ll-undo').disabled, false, 'the target slot has its undo step');
  eins('button.ll-undo').click(); await warte();
  assert.equal(zellPosts().at(-1).koerper.slot, 2); assert.deepEqual(letzteZelle().noten.map((n) => n.ton), [50]);
  alle('button.ll-muster')[2].click(); await warte();
  eins('button.ll-leeren').click(); alle('button.ll-muster')[2].click(); await warte();
  assert.equal(eins('button.ll-undo').disabled, true, 'an empty pattern is cleared into nothing');
});

// Audit G2: after a CLEAR the server answers with the cleared cell; what a recording or an agent writes into it afterwards stays.
test('UNDO of a CLEAR takes it back from the cell of the answer, and writes nothing over a note recorded afterwards', async () => {
  const alt = attrappe.antworten['POST /maschine/muster'];
  attrappe.antworten['POST /maschine/muster'] = () => {
    proj.spuren[0].mzellen[0] = { ...zelle16(), noten: [] };
    return { j: { ok: true, zellen: [{ spur: 1, slot: 1, zelle: structuredClone(proj.spuren[0].mzellen[0]) }] } };
  };
  try {
    for (const eingespielt of [[], [note(2, 52)]]) {
      await aufbau({ zelle: zelle16() });
      eins('button.ll-leeren').click(); alle('button.ll-muster')[0].click(); await warte();
      proj.spuren[0].mzellen[0] = { ...proj.spuren[0].mzellen[0], noten: eingespielt };
      haus.zeichne();
      eins('button.ll-undo').click(); await warte();
      assert.equal(zellPosts().length, eingespielt.length ? 0 : 1, `recorded ${eingespielt.length} note(s)`);
    }
  } finally { attrappe.antworten['POST /maschine/muster'] = alt; }
});

test('a refused write leaves no undo step behind', async () => {
  await aufbau({ zelle: zelle16() });
  antwort = () => ({ code: 409, j: { ok: false, fehler: 'x', text: 'refused' } });
  await setzeNote(5);
  assert.equal(eins('button.ll-undo').disabled, true);
});

test('a take recorded by REC stays with UNDO PASS: it is no pattern history step', async () => {
  await aufbau({ zelle: zelle16() });
  stand.spuren[0].aufnahme = { modus: 'overdub', offen: 0, schritte: 2 }; haus.zeichne();
  assert.equal(eins('button.ll-undo-pass').disabled, false);
  eins('button.ll-undo-pass').click(); await warte();
  assert.equal(attrappe.anrufe.filter((a) => a.url === '/maschine/aufnahme_zurueck').length, 1);
  assert.equal(zellPosts().length, 0);
  delete stand.spuren[0].aufnahme; haus.zeichne();
  assert.equal(eins('button.ll-undo').disabled, true);
});
