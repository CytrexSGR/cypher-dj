// S-FEIN F3, GRID choice of the LOWLINE face: a select `1/16 | 1/32` next to STEPS, the time fixed, a locked option with its reason, REC locks it,
// 1/32 step row, gate and lane points at i x 0.125, the housing shows 1/32. Runs the real page and housing on the DOM stand-in; fake fetch.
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

let M, G, baueRahmen, neuerSchreiber, maschineAnsicht, proj, stand, seite, haus, wurzelKnoten, lives, beatJetzt, aenderungen;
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

const fokusIds = [];
async function aufbau({ zelle = null, stand: st = {}, spurExtra = {} } = {}) {
  haus?.schliesse();
  proj = { spuren: [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk',
    graph: 'lowline-stimme' } }] };
  proj.spuren[0].mzellen[0] = zelle;
  stand = { gruppe_id: 'g1', typ: 'lowline', raster: 'takt', swing: 50, perform: false, lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    spuren: [{ spur_id: 's1', name: 'M1.1', zellen: [], werte: {}, ...spurExtra }], kanal: { 1: kanalStand(),
      master: kanalStand({ delay_fb: 0.4 }) }, ...st };
  seite = { gewaehlt: null, spur: 1 }; aenderungen = 0; lives = []; beatJetzt = 0;
  attrappe.anrufe.length = 0; fokusIds.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: 'lowline', projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => 1, seite,
    beiAenderung: () => { aenderungen++; haus.zeichne(); }, sende: schreiber.sende, melde: () => {}, beat: () => beatJetzt, bpm: () => 124, fokus: (id) => fokusIds.push(id),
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
      'POST /maschine/zelle': () => ({ j: { ok: true } }), 'POST /maschine/befehle': () => ({ j: { ok: true } }),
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

const gridWerte = () => alle('select.ll-grid option').map((o) => [o.getAttribute('value'), o.disabled === true, o.title ?? '']);
const waehleGrid = async (w) => { const f = eins('select.ll-grid'); f.value = String(w); f.dispatch('change'); await warte(); };
const fein = (extra = {}) => zelle16({ schritt: 0.125, noten: [note(0, 36, { laenge: 0.0625 }), note(0.5, 43, { laenge: 0.0625 }), note(1.5, 48, { laenge: 0.0625 })], ...extra });

test('GRID select sits between STEPS and SWING; a cell without `schritt` shows 1/16 and both options free', async () => {
  await aufbau({ zelle: zelle16() });
  assert.equal(alle('select.ll-grid').length, 1);
  assert.equal(eins('select.ll-grid').value, '0.25');
  assert.deepEqual(gridWerte().map(([v, g]) => [v, g]), [['0.25', false], ['0.125', false]]);
  assert.equal(eins('.ll-raster').hidden, true, 'the housing shows no 1/32 mark at 1/16');
});

test('GRID 1/32 writes ONE cell: `schritt` 0.125, 4 beats, notes and the six lanes where they were; 32 steps on 2 pages', async () => {
  await aufbau({ zelle: zelle16() });
  await waehleGrid(0.125);
  assert.equal(zellPosts().length, 1);
  const z = letzteZelle();
  assert.equal(z.schritt, 0.125); assert.equal(z.laenge_beats, 4);
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.5, 1.5]);
  for (const b of BASS_BAHNEN) assert.deepEqual(bahn(z, b.k).punkte.map((q) => q.beat), [0, 0.5, 1.5], `lane k${b.k}`);
  assert.equal(eins('select.ll-len').value, '32');
  assert.equal(eins('select.ll-grid').value, '0.125');
  assert.equal(alle('button.ll-seite').length, 4, 'four page keys: the cell has 32 steps, two pages are lit');
  assert.equal(eins('.ll-raster').hidden, false); assert.equal(eins('.ll-raster').textContent, '1/32');
});

test('GRID back to 1/16 drops `schritt`; a note on an odd 1/32 step locks the way back', async () => {
  await aufbau({ zelle: zelle16() });
  await waehleGrid(0.125); await waehleGrid(0.25);
  assert.equal(zellPosts().length, 2);
  const z = letzteZelle();
  assert.equal('schritt' in z, false); assert.equal(z.laenge_beats, 4);
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.5, 1.5]);
  await aufbau({ zelle: fein({ noten: [note(0.125, 36, { laenge: 0.0625 })], huellkurven: sechs([0.125]) }) });
  const [[, g16, titel]] = gridWerte();
  assert.equal(g16, true); assert.ok(titel.length > 5, titel);
  await waehleGrid(0.25);
  assert.equal(zellPosts().length, 0);
});

test('a 32-step 1/16 cell has 1/32 locked with the reason (4 beats at most)', async () => {
  await aufbau({ zelle: zelle16({ laenge_beats: 8 }) });
  const [, [w, gesperrt, titel]] = gridWerte();
  assert.equal(w, '0.125'); assert.equal(gesperrt, true); assert.ok(titel.length > 5, titel);
  await waehleGrid(0.125);
  assert.equal(zellPosts().length, 0);
});

test('a foreign step (1/8) is one more locked option and is never written back', async () => {
  await aufbau({ zelle: zelle16({ schritt: 0.5, laenge_beats: 4 }) });
  assert.ok(gridWerte().some(([v, g]) => v === '0.5' && g === true));
  await waehleGrid(0.5);
  assert.equal(zellPosts().length, 0);
});

test('the empty slot at GRID 1/32 writes an empty 4-beat cell with `schritt`', async () => {
  await aufbau({ zelle: null });
  await waehleGrid(0.125);
  assert.equal(zellPosts().length, 1);
  const z = letzteZelle();
  assert.equal(z.schritt, 0.125); assert.equal(z.laenge_beats, 4); assert.deepEqual(z.noten, []);
});

test('1/32: a note on step 3 sits at beat 0.375, gate 50 percent is 0.0625 beat, the lane points follow; the cell keeps `schritt`', async () => {
  await aufbau({ zelle: null });
  await waehleGrid(0.125);
  await aufbau({ zelle: letzteZelleAlsProjekt() });
  zelleBei('ton', 3).click();
  alle('.ll-klavier button')[4].click(); await warte();
  const z = letzteZelle();
  assert.equal(z.schritt, 0.125); assert.equal(z.laenge_beats, 4);
  assert.equal(z.noten.length, 1);
  assert.equal(z.noten[0].beat, 0.375); naehe(z.noten[0].laenge, 0.0625, 'gate 50 of a 1/32 step');
  for (const b of BASS_BAHNEN) assert.deepEqual(bahn(z, b.k).punkte.map((q) => q.beat), [0.375]);
  eins('input.ll-gate').value = '100'; eins('input.ll-gate').dispatch('change'); await warte();
  naehe(letzteZelle().noten[0].laenge, 0.15625, 'legato reaches a quarter of a 1/32 step over the next start');
  eins('button.ll-acc').click(); await warte();
  naehe(bahn(letzteZelle(), 25).punkte[0].wert, 1);
});

test('1/32: STEPS 16 shortens to 2 beats and keeps `schritt`; the gridded cell has beat marks on the 1/32 grid', async () => {
  await aufbau({ zelle: fein() });
  const klassen = () => alle('[data-feld="ton"]')[0].querySelectorAll('button.ll-zelle').map((b) => (b.classList.contains('takt') ? 'T' : b.classList.contains('viertel') ? 'V' : '-')).join('');
  assert.ok(klassen().startsWith('T-------V-------V-------V-------') || klassen().startsWith('T-------V'), klassen());
  eins('select.ll-len').value = '16'; eins('select.ll-len').dispatch('change'); await warte();
  const z = letzteZelle();
  assert.equal(z.laenge_beats, 2); assert.equal(z.schritt, 0.125);
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.5, 1.5]);
});

test('REC locks the GRID select like STEPS: disabled while recording, free again after', async () => {
  await aufbau({ zelle: zelle16(), spurExtra: { aufnahme: { modus: 'overdub', offen: 0, schritte: 0 } } });
  assert.equal(eins('select.ll-grid').disabled, true);
  assert.equal(eins('select.ll-len').disabled, true);
  eins('select.ll-grid').value = '0.125'; eins('select.ll-grid').dispatch('change'); await warte();
  assert.equal(zellPosts().length, 0);
  await aufbau({ zelle: zelle16() });
  assert.equal(eins('select.ll-grid').disabled, false);
});

function letzteZelleAlsProjekt() { return structuredClone(letzteZelle()); }
