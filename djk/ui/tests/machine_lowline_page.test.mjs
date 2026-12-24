// LOWLINE housing: the type choice, the head line, the sound field k1..k21 (from the panel), the step row (16 steps a page, four pages) and its writes, the
// locks on the knobs and the running light. Runs the real page and the real housing on the DOM stand-in; fake fetch, no studio port.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { BASS_BAHNEN } from '../project/machine_bass_punkte.ts';
import { passSchritte as tsPass, reihenfolge as tsReihe } from '../project/machine_direction.ts';
import { voll } from './helpers/places.mjs';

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
      'GET /lage': () => ({ j: { plaetze: voll([{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'leer' }]),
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

// ---------- model constants ----------
test('the step lanes, the swing factor and the pass lengths agree with the server tables', async () => {
  assert.deepEqual(M.LL_BAHNEN, BASS_BAHNEN.map((b) => ({ ...b })), 'the six lanes are the table of machine_bass_punkte.ts');
  assert.equal(Number(/^SWING_D9 = ([\d.]+)/m.exec(VORGABEN)[1]), M.SWING_D9);
  const modell = await import('../public/maschine/model.js');
  assert.equal(modell.TYP_WORT.lowline, 'LOWLINE');
  for (const r of ['fwd', 'bwd', 'pp', 'pp2']) for (const n of [2, 3, 8, 16]) {
    assert.equal(M.passSchritte(n, r), tsPass(n, r), `${r} ${n}`);
    assert.deepEqual(M.reihenfolge(n, r), tsReihe(n, r), `${r} ${n}`);
  }
  assert.deepEqual(M.RICHTUNGEN, ['fwd', 'bwd', 'rnd', 'pp', 'pp2']);
  assert.equal(M.BED_REIHE.length, 7);
  assert.deepEqual(M.CHANCE_REIHE, [90, 75, 50, 25, 10]);
});

test('swing is shown as 0..50 and written as 50 + 0.6 x value', () => {
  assert.equal(M.swingSchreib(0), 50);
  assert.equal(M.swingSchreib(50), 80);
  assert.equal(M.swingSchreib(10), 56);
  assert.equal(M.swingAnzeige(80), 50);
  assert.equal(M.swingAnzeige(56), 10);
  assert.equal(M.swingAnzeige(50), 0);
  assert.equal(M.swingAnzeige(undefined), 0);
  assert.equal(M.swingAnzeige(0), 0, 'a stand without a swing reads 0');
  for (const v of [0, 7, 25, 33, 50]) assert.equal(M.swingAnzeige(M.swingSchreib(v)), v, `round trip ${v}`);
});

test('mod division and mod shape are ten stages i/9: a position snaps to the nearest stage, a stage has its beats', () => {
  assert.equal(M.DIV_BEATS.length, 10);
  assert.deepEqual(M.DIV_BEATS, [0.5, 1, 2, 4, 8, 16, 32, 64, 128, 256]);
  assert.equal(M.stufeVon(0.333333, 10), 3);
  assert.equal(M.stufeVon(0.4, 10), 4);
  assert.equal(M.stufeVon(1.2, 10), 9);
  assert.equal(M.stufeVon(-1, 10), 0);
  naehe(M.stufenPos(4, 10), 4 / 9);
  naehe(M.stufenPos(9, 10), 1);
});

// ---------- the pure step model ----------
test('a cell reads as steps: note, gate, the six lanes, probability and condition; a step without a note is empty', () => {
  const z = zelle16({
    noten: [note(0, 36), note(0.5, 43, { laenge: 0.3125, chance: 50, bed: '3/8' }), note(1.5, 48, { laenge: 0.0375 })],
    huellkurven: sechs([0, 0.5, 1.5], {}).map((b) => (b.ziel === 'geraet.k25' ? { ...b, punkte: [{ beat: 0, wert: 0, form: 'sprung' }, { beat: 0.5,
      wert: 1, form: 'sprung' },
      { beat: 1.5, wert: 0, form: 'sprung' }] } : b.ziel === 'geraet.k29' ? { ...b, punkte: punkte([0, 0.5, 1.5], 0.75) } : b)),
  });
  const s = M.schritteAusZelle(z, 16);
  assert.equal(s.length, 16);
  assert.equal(s.filter((x) => x.an).length, 3);
  assert.equal(s[0].an, true); assert.equal(s[0].ton, 36); assert.equal(s[0].gate, 50);
  assert.equal(s[2].an, true); assert.equal(s[2].gate, 100, 'a note over the next start is legato, 100 percent');
  assert.equal(s[2].acc, 1); assert.equal(s[0].acc, 0);
  assert.equal(s[2].chance, 50); assert.equal(s[2].bed, '3/8');
  assert.equal(s[0].chance, null); assert.equal(s[0].bed, null);
  assert.equal(s[6].gate, 15, 'gate is laenge / 0.25');
  assert.equal(s[0].mod, 32, 'mod lane 0.75 is +32');
  assert.equal(s[0].penv, 0); assert.equal(s[0].penvd, 5); assert.equal(s[0].tune, 0);
  assert.equal(s[1].an, false);
  assert.equal(M.schritteAusZelle(null, 8).length, 8);
});

test('writing steps puts a sprung point in each of the six lanes on every note start (neutral where nothing is set) and nothing where no note starts', () => {
  const s = M.schritteAusZelle(null, 16);
  const mit = M.setzeSchritt(M.setzeSchritt(s, 2, { an: true }), 5, { an: true, acc: 1, slide: 1, penv: 3, penvd: 7, mod: 32, tune: -25, gate: 100 });
  const z = M.zelleAusSchritten(mit, null, { name: 'P1', farbe: 0 });
  assert.equal(z.laenge_beats, 4);
  assert.deepEqual(z.noten.map((n) => n.beat), [0.5, 1.25]);
  assert.deepEqual(z.huellkurven.map((h) => h.ziel).sort(), BASS_BAHNEN.map((b) => `geraet.k${b.k}`).sort());
  for (const b of BASS_BAHNEN) {
    const h = bahn(z, b.k);
    assert.deepEqual(h.punkte.map((q) => q.beat), [0.5, 1.25]);
    assert.ok(h.punkte.every((q) => q.form === 'sprung'));
    naehe(h.punkte[0].wert, (b.neutral - b.lo) / (b.hi - b.lo), `${b.alias} neutral on the new note`);
  }
  const wert = (alias) => bahn(z, BASS_BAHNEN.find((b) => b.alias === alias).k).punkte[1].wert;
  naehe(wert('acc'), 1); naehe(wert('slide'), 1); naehe(wert('penv'), 3 / 9); naehe(wert('penvd'), 6 / 8); naehe(wert('mod'), 96 / 128);
    naehe(wert('tune'), 25 / 100);
  assert.equal(z.noten[1].laenge, 0.3125, 'gate 100 reaches over the next start');
  assert.equal(M.zelleAusSchritten(M.setzeSchritt(mit, 5, { gate: 40 }), z).noten[1].laenge, 0.1);
  const weg = M.zelleAusSchritten(M.setzeSchritt(mit, 5, { an: false }), z);
  assert.deepEqual(weg.noten.map((n) => n.beat), [0.5]);
  assert.ok(bahn(weg, 25).punkte.every((q) => q.beat === 0.5), 'a deleted step takes its points');
  assert.equal(M.zelleAusSchritten(M.setzeSchritt(M.schritteAusZelle(weg, 16), 2, { an: false }), weg).huellkurven, undefined, 'no note, no lane');
});

test('a step edit keeps what the grid cannot show: a chord note, an off-grid note, other lanes, the cell fields', () => {
  const z = zelle16({ swing: 60, tempo_faktor: 2, regler: { k1: 0.2 }, noten: [note(0, 36), note(0, 40), note(0.3, 41), note(0.5, 43)],
    huellkurven: [...sechs([0, 0.3, 0.5]), { ziel: 'geraet.k7', punkte: punkte([0, 0.5], 0.5) }] });
  const s = M.schritteAusZelle(z, 16);
  const neu = M.zelleAusSchritten(M.setzeSchritt(s, 2, { ton: 45 }), z);
  assert.deepEqual(neu.noten.map((n) => [n.beat, n.ton]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), [[0, 36], [0, 40], [0.3, 41], [0.5, 45]]);
  assert.equal(neu.swing, 60); assert.equal(neu.tempo_faktor, 2); assert.deepEqual(neu.regler, { k1: 0.2 });
  assert.deepEqual(bahn(neu, 7), { ziel: 'geraet.k7', punkte: punkte([0, 0.5], 0.5) }, 'a lane of another knob is not touched');
  assert.equal(M.verborgenes(z, s), true);
  assert.equal(M.verborgenes(zelle16(), M.schritteAusZelle(zelle16(), 16)), false);
  assert.deepEqual(neu.noten.find((n) => n.beat === 0.5).id, 'n0.5', 'the note keeps its id');
});

test('the running light follows the order of the pass: bwd reversed, pp and pp2 over the longer pass, rnd none', () => {
  const lauf = { muster: 1, ab_beat: 8, wartend: null };
  const z = (richtung, extra = {}) => ({ laenge_beats: 4, ...(richtung ? { richtung } : {}), ...extra });
  assert.equal(M.laeuferSchritt(lauf, z(), 8), 0);
  assert.equal(M.laeuferSchritt(lauf, z(), 8.5), 2);
  assert.equal(M.laeuferSchritt(lauf, z('bwd'), 8), 15);
  assert.equal(M.laeuferSchritt(lauf, z('bwd'), 8.5), 13);
  assert.equal(M.laeuferSchritt(lauf, z('pp'), 8 + 3.9), 15);
  assert.equal(M.laeuferSchritt(lauf, z('pp'), 8 + 4), 14, 'pp: the end step sounds once, the pass is 30 steps (7.5 beats)');
  assert.equal(M.laeuferSchritt(lauf, z('pp'), 8 + 7.25), 1);
  assert.equal(M.laeuferSchritt(lauf, z('pp'), 8 + 7.5), 0, 'and starts again');
  assert.equal(M.laeuferSchritt(lauf, z('pp2'), 8 + 3.9), 15);
  assert.equal(M.laeuferSchritt(lauf, z('pp2'), 8 + 4), 15, 'pp2: the end step sounds twice, the pass is 32 steps (8 beats)');
  assert.equal(M.laeuferSchritt(lauf, z('pp2'), 8 + 7.9), 0);
  assert.equal(M.laeuferSchritt(lauf, z('rnd'), 8.5), null, 'the draw of a random pass is not known to the page');
  assert.equal(M.laeuferSchritt(lauf, z('', { tempo_faktor: 2 }), 8 + 1), 8, 'tempo_faktor 2: the cell lasts two beats');
  assert.equal(M.laeuferSchritt(lauf, z(), 7), null, 'before the start');
  assert.equal(M.laeuferSchritt({ muster: null }, z(), 9), null);
  assert.equal(M.laeuferSchritt(lauf, null, 9), null);
});

// ---------- the page: type choice, pop-up, frame ----------
test('the type choice lists LOWLINE and a click creates a lowline machine', async () => {
  const platzen = await import('../public/maschine/platz.js');
  assert.ok(platzen, 'platz.js loads');
  const kopfe = attrappe.body.querySelectorAll('.platzkopf');
  const kopf1 = kopfe.find((x) => x.dataset.platzKopf === '1');
  kopf1.querySelectorAll('[data-platz-typ="maschine"]')[0].click();
  const menue = attrappe.body.querySelectorAll('.ma-wahl')[0];
  assert.ok(menue, 'the menu is open');
  const texte = menue.querySelectorAll('button').map((b) => b.textContent);
  assert.ok(texte.includes('LOWLINE'), texte.join(','));
  attrappe.anrufe.length = 0;
  menue.querySelectorAll('[data-ma-typ="lowline"]')[0].click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.methode === 'POST').map((a) => [a.url, a.koerper]), [['/maschine/neu', { platz: 1, typ: 'lowline' }]]);
});

test('the workbench module list of machine types holds lowline', async () => {
  const w = await import('../public/werkbank/machine.js');
  assert.ok(w.MASCHINEN_TYPEN.includes('lowline'));
});

test('the frame keeps its track keys away from a lowline machine (one track, no row)', async () => {
  wurzelKnoten = new attrappe.body.constructor('div');
  const r = baueRahmen(wurzelKnoten, 1, { kompakt: false, sende: async () => ({ ok: true }), seite: { gewaehlt: null, spur: 1 }, beiAenderung: () => {} });
  r.zeichne(maschineAnsicht({ gruppe_id: 'g1', typ: 'lowline', spuren: [{ spur_id: 's1', name: 'M1.1' }] }, 1), {});
  assert.equal(eins('.ma-spuren').hidden, true);
});

test('the pop-up of a lowline machine holds the housing', async () => {
  const gross = attrappe.body.querySelectorAll('section.maschplatz[data-maschine="2"] button.ma-gross')[0];
  assert.ok(gross, 'place 2 holds the machine');
  gross.click(); await warte();
  const panel = attrappe.body.querySelectorAll('.ma-panel')[0];
  assert.ok(panel, 'the pop-up is open');
  assert.equal(panel.querySelectorAll('.ll-gehaeuse').length, 1);
  assert.equal(panel.querySelectorAll('.ll-gehaeuse')[0].dataset.ctlGrund, 'lowline-stimme', 'the housing names its panel: the fixed box colours show without a controller (ADR 048)');
  assert.equal(panel.querySelectorAll('.ma-face-text').length, 0, 'no placeholder');
  panel.querySelectorAll('button.ma-zu')[0].click();
});

// ---------- the housing ----------
test('the head line: name, tempo, the bank 1..16, REC and ODUB, CHAIN, direction, length and swing', async () => {
  await aufbau();
  const kopf = eins('.ll-kopf');
  assert.ok(kopf, 'a head line');
  assert.match(kopf.textContent, /LOWLINE/);
  assert.match(eins('.ll-tempo').textContent, /124/);
  assert.deepEqual(alle('button.ll-muster').map((b) => b.textContent), Array.from({ length: 16 }, (_, i) => String(i + 1)));
  assert.equal(eins('button.ll-rec').textContent, 'REC');
  assert.equal(eins('button.ll-modus').textContent, 'ODUB');
  assert.equal(eins('button.ll-undo-pass').textContent, 'UNDO PASS');
  assert.equal(eins('button.ll-kette').textContent, 'CHAIN');
  assert.equal(eins('button.ll-kopie').textContent, 'COPY');
  assert.equal(eins('button.ll-leeren').textContent, 'CLEAR');
  assert.deepEqual(alle('select.ll-richtung option').map((o) => o.getAttribute('value')), ['fwd', 'bwd', 'rnd', 'pp', 'pp2']);
  assert.equal(eins('select.ll-len').value, '16');
  assert.equal(eins('input.ll-swing').getAttribute('max'), '50');
  assert.equal(eins('input.ll-swing').getAttribute('min'), '0');
});

test('swing: the field shows 0..50 of the machine swing and writes 50 + 0.6 x value as maschine_aendern', async () => {
  await aufbau({ stand: { swing: 56 } });
  assert.equal(eins('input.ll-swing').value, '10');
  eins('input.ll-swing').value = '50'; eins('input.ll-swing').dispatch('change'); await warte();
  assert.deepEqual(befehlPosts().map((p) => p.koerper), [{ platz: 1, label: 'Swing', befehle: [{ befehl: 'maschine_aendern', platz: 1, swing: 80 }] }]);
  eins('input.ll-swing').value = '99'; eins('input.ll-swing').dispatch('change'); await warte();
  assert.equal(befehlPosts().at(-1).koerper.befehle[0].swing, 80, 'clamped to 50');
  eins('input.ll-swing').value = '0'; eins('input.ll-swing').dispatch('change'); await warte();
  assert.equal(befehlPosts().at(-1).koerper.befehle[0].swing, 50);
});

test('bank keys launch the pattern, START and STOP address the one track, REC arms the take', async () => {
  await aufbau({ zelle: zelle16() });
  stand.spuren[0].zellen = [{ id: 'c1', farbe: 0 }, ...Array(15).fill(null)];
  haus.zeichne();
  alle('button.ll-muster')[0].click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/maschine/start').map((a) => a.koerper), [{ platz: 1, muster: 1, spur: 1 }]);
  eins('button.ll-stopp').click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/maschine/stopp').map((a) => a.koerper), [{ platz: 1, spur: 1 }]);
  eins('button.ll-rec').click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/maschine/aufnahme').map((a) => a.koerper), [{ platz: 1, spur: 1, an: true, modus: 'overdub' }]);
});

test('the sound field holds k1..k21 with the panel names; selectors are selects, a knob of ten labels is ten positions', async () => {
  await aufbau();
  const nr = alle('[data-regler]').map((b) => b.dataset.regler).filter((k) => /^k\d+$/.test(k));
  const soll = [];
  for (const s of PANEL.sections) for (const c of s.controls) { const m = /^k(\d+)$/.exec(c.bind.param);
    if (m && +m[1] <= 21) soll.push({ k: c.bind.param, c }); }
  assert.deepEqual(soll.map((x) => x.k).sort(), Array.from({ length: 21 }, (_, i) => `k${i + 1}`).sort(), 'the panel itself has k1..k21');
  for (const { k, c } of soll) {
    const box = alle(`[data-regler="${k}"]`)[0];
    assert.ok(box, `${k} ${c.label} is in the sound field`);
    assert.match(box.textContent, new RegExp(c.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${k} carries its panel name`);
  }
  assert.ok(nr.length >= 21);
  assert.equal(alle('select.ll-wahl').length, PANEL.sections.flatMap((s) => s.controls).filter((c) => c.type === 'selector').length);
  assert.deepEqual(alle('[data-regler="k19"] option').map((o) => o.textContent), ['0', '45', '90', '135', '180', '225', '270', '315']);
  assert.deepEqual(alle('[data-regler="k7"] option').map((o) => o.textContent), ['Saw', 'Square', 'Triangle']);
  assert.ok(!alle('[data-regler="k22"]').length, 'there is no k22');
});

test('a selector writes its position i/(n-1) live and into the cell kit', async () => {
  await aufbau();
  const sel = alle('[data-regler="k7"] select')[0];
  sel.value = '2'; sel.dispatch('change'); await warte();
  assert.deepEqual(lives.at(-1), ['k7', 1, 1]);
  assert.equal(letzteZelle().regler.k7, 1);
  const s19 = alle('[data-regler="k19"] select')[0];
  s19.value = '3'; s19.dispatch('change'); await warte();
  naehe(lives.at(-1)[1], 3 / 7);
});

test('mod division snaps to the ten stages i/9 while it is turned and is written as such', async () => {
  await aufbau();
  const k = alle('[data-regler="k21"] .knopf')[0] ?? alle('[data-regler="k21"]')[0];
  assert.ok(k, 'the knob of k21');
  const bereit = lives.length;
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 183, pointerId: 1 });
  const v = lives.at(-1);
  assert.ok(lives.length > bereit, 'a live value left');
  assert.equal(v[0], 'k21');
  naehe(v[1] * 9, Math.round(v[1] * 9), 'the live value is a stage');
  naehe(v[1], 4 / 9);
  assert.match(alle('[data-regler="k21"] .ll-wert')[0].textContent, /8/, 'the label of stage 4 is 8 beats');
  k.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.equal(zellPosts().length, 1);
  naehe(letzteZelle().regler.k21, 4 / 9);
  k.dispatch('dblclick'); await warte();
  naehe(lives.at(-1)[1], 3 / 9, 'a double click returns to the default stage (4 beats)');
});

test('the stage snap also holds for the knob of ten shapes (k20)', async () => {
  await aufbau();
  const k = alle('[data-regler="k20"] .knopf')[0] ?? alle('[data-regler="k20"]')[0];
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 165, pointerId: 1 });
  const v = lives.at(-1)[1];
  naehe(v * 9, Math.round(v * 9));
  k.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.match(alle('[data-regler="k20"] .ll-wert')[0].textContent, /Rise|Tri|Fall|Sine|Square|Step|Mix|Noise/);
});

test('a knob shows the value that sounds (stand werte), else the panel default; a free knob is written into the kit', async () => {
  await aufbau({ spurExtra: { werte: { k4: 0.8 } } });
  assert.equal(alle('[data-regler="k4"] .ll-wert')[0].textContent, '80 %');
  assert.equal(alle('[data-regler="k9"] .ll-wert')[0].textContent, '40 %', 'the panel default of the cutoff');
  const k = alle('[data-regler="k4"] .knopf')[0];
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 170, pointerId: 1 });
  k.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.equal(lives.at(-1)[0], 'k4');
  assert.ok(lives.at(-1)[1] > 0.8);
  naehe(letzteZelle().regler.k4, lives.at(-1)[1]);
});

test('after a hand move the knob and the selector follow the sounding value again (stand werte), not the old hand value', async () => {
  await aufbau({ spurExtra: { werte: { k4: 0.8, k7: 0 } } });
  const k = alle('[data-regler="k4"] .knopf')[0];
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 170, pointerId: 1 });
  k.dispatch('pointerup', { pointerId: 1 }); await warte();
  const sel = alle('[data-regler="k7"] select')[0];
  sel.value = '2'; sel.dispatch('change'); await warte();
  // the live echo of the server: what the hand set now sounds
  stand.spuren[0].werte.k4 = lives.findLast((l) => l[0] === 'k4')[1];
  stand.spuren[0].werte.k7 = 1;
  haus.zeichne();
  assert.equal(alle('[data-regler="k7"] select')[0].value, '2', 'the written choice is shown');
  stand.spuren[0].werte.k4 = 0.1; stand.spuren[0].werte.k7 = 0;
  haus.zeichne();
  assert.equal(alle('[data-regler="k4"] .ll-wert')[0].textContent, '10 %', 'an outside change shows on the knob');
  assert.equal(alle('[data-regler="k7"] select')[0].value, '0', 'an outside change shows on the selector');
});

test('locks are visible on the knobs they hold: the accent switch, and any knob a lane of the cell leads', async () => {
  const z = zelle16({ huellkurven: [...sechs([0, 0.5, 1.5], { acc: 1 }), { ziel: 'geraet.k7', punkte: punkte([0, 0.5], 0.5) }] });
  await aufbau({ zelle: z });
  assert.ok(alle('[data-regler="k25"]')[0].classList.contains('lock'), 'Accent has locks');
  assert.ok(alle('[data-regler="k7"]')[0].classList.contains('lock'), 'Wave has a lock lane');
  assert.ok(!alle('[data-regler="k4"]')[0].classList.contains('lock'));
  assert.match(alle('[data-regler="k7"]')[0].title, /lock/i);
  await aufbau({ zelle: zelle16() });
  assert.ok(!alle('[data-regler="k25"]')[0].classList.contains('lock'), 'neutral lanes are no lock');
  await aufbau({ zelle: null });
  assert.equal(alle('.lock').length, 0);
});

test('the step row: 16 steps a page, rows note, gate, accent, slide, pitch env, mod step, probability (percent and fraction apart) and fine tune',
  async () => {
  await aufbau({ zelle: zelle16() });
  assert.deepEqual(alle('.ll-reihe').map((r) => r.dataset.feld), ['ton', 'gate', 'acc', 'slide', 'penv', 'penvd', 'mod', 'tune', 'chance', 'bed']);
  for (const r of alle('.ll-reihe')) assert.equal(r.querySelectorAll('button.ll-zelle').length, 16, r.dataset.feld);
  assert.equal(zelleBei('ton', 0).textContent, 'c1');
  assert.equal(zelleBei('ton', 1).textContent, '·');
  assert.equal(zelleBei('gate', 0).textContent, '50');
  assert.equal(alle('button.ll-seite').length, 4);
  assert.deepEqual(alle('button.ll-seite').map((b) => b.disabled), [false, true, true, true], 'a cell of 16 steps has one page');
  assert.notEqual(eins('.ll-chance-reihe'), eins('.ll-bed-reihe'));
  assert.deepEqual(alle('.ll-chance-reihe button').map((b) => b.textContent), ['100', '90', '75', '50', '25', '10']);
  assert.deepEqual(alle('.ll-bed-reihe button').map((b) => b.textContent), ['—', '1/8', '2/8', '3/8', '4/8', '5/8', '6/8', '7/8']);
  assert.equal(alle('.ll-klavier button').length, 13);
});

test('four pages for 64 steps: the page keys switch the 16 steps shown', async () => {
  await aufbau({ zelle: { ...zelle16(), laenge_beats: 16, noten: [note(0, 36), note(9, 40)], huellkurven: sechs([0, 9]) } });
  assert.deepEqual(alle('button.ll-seite').map((b) => b.disabled), [false, false, false, false]);
  assert.equal(alle('[data-feld="ton"] button.ll-zelle').length, 64, 'the default range "all" shows the whole pattern');
  eins('button[data-ma-bereich="2"]').click();
  assert.equal(alle('[data-feld="ton"] button.ll-zelle').length, 32, '2 bars: 32 steps side by side');
  eins('button[data-ma-bereich="1"]').click();
  assert.equal(alle('[data-feld="ton"] button.ll-zelle').length, 16);
  assert.equal(zelleBei('ton', 0).dataset.schritt, '0');
  alle('button.ll-seite')[2].click();
  assert.equal(alle('[data-feld="ton"] button.ll-zelle')[0].dataset.schritt, '32');
  assert.equal(alle('[data-feld="ton"] button.ll-zelle')[15].dataset.schritt, '47');
  assert.equal(zelleBei('ton', 36).textContent, 'e1', 'the note on beat 9 is step 36, on the third page');
  alle('button.ll-seite')[0].click();
  assert.equal(alle('[data-feld="ton"] button.ll-zelle')[0].dataset.schritt, '0', 'back to the first page');
});

test('a cell of 128 steps shows four pages and says that more is kept', async () => {
  await aufbau({ zelle: { ...zelle16(), laenge_beats: 32, noten: [note(0, 36), note(31, 40)], huellkurven: sechs([0, 31]) } });
  assert.deepEqual(alle('button.ll-seite').map((b) => b.disabled), [false, false, false, false]);
  assert.equal(eins('.ll-hinweis').hidden, false);
});

test('a step edit is one whole-cell write with the six lanes: NOTE key, gate, accent, slide, pitch env, mod step, fine tune', async () => {
  await aufbau({ zelle: null });
  zelleBei('ton', 2).click();
  alle('.ll-klavier button')[7].click(); await warte();
  assert.equal(zellPosts().length, 1);
  assert.deepEqual({ ...zellPosts()[0].koerper, zelle: undefined }, { platz: 1, spur: 1, slot: 1, zelle: undefined });
  let z = letzteZelle();
  assert.equal(z.noten.length, 1);
  assert.equal(z.noten[0].beat, 0.5);
  assert.equal(z.noten[0].ton, 36 + 7, 'a new note takes the default octave (c1) and the key g');
  assert.equal(z.laenge_beats, 4);
  for (const b of BASS_BAHNEN) assert.equal(bahn(z, b.k).punkte.length, 1, `lane k${b.k}`);
  const feld = (s) => eins(s);
  feld('input.ll-gate').value = '70'; feld('input.ll-gate').dispatch('change'); await warte();
  naehe(letzteZelle().noten[0].laenge, 0.175, 'gate 70 percent of a step');
  feld('button.ll-acc').click(); await warte();
  naehe(bahn(letzteZelle(), 25).punkte[0].wert, 1);
  feld('button.ll-slide').click(); await warte();
  naehe(bahn(letzteZelle(), 26).punkte[0].wert, 1);
  feld('select.ll-penv').value = '3'; feld('select.ll-penv').dispatch('change'); await warte();
  naehe(bahn(letzteZelle(), 27).punkte[0].wert, 3 / 9);
  feld('select.ll-penvd').value = '7'; feld('select.ll-penvd').dispatch('change'); await warte();
  naehe(bahn(letzteZelle(), 28).punkte[0].wert, 6 / 8);
  feld('input.ll-mod').value = '32'; feld('input.ll-mod').dispatch('change'); await warte();
  naehe(bahn(letzteZelle(), 29).punkte[0].wert, 0.75);
  feld('input.ll-tune').value = '-25'; feld('input.ll-tune').dispatch('change'); await warte();
  naehe(bahn(letzteZelle(), 30).punkte[0].wert, 0.25);
  z = letzteZelle();
  assert.equal(z.noten.length, 1, 'still one note');
  assert.equal(zellPosts().length, 8, 'one write per gesture');
  assert.equal(zelleBei('acc', 2).textContent, '●');
  assert.equal(zelleBei('mod', 2).textContent, '32');
  assert.equal(zelleBei('tune', 2).textContent, '-25');
  assert.equal(zelleBei('penv', 2).textContent, '3');
  assert.ok(zelleBei('mod', 2).classList.contains('lock'), 'a value off neutral is marked on the step');
  assert.ok(!zelleBei('mod', 3).classList.contains('lock'));
});

test('values are clamped to their range: gate 10..100, pitch env 0..9, mod step +-64, fine tune +-50', async () => {
  await aufbau({ zelle: zelle16() });
  zelleBei('ton', 0).click();
  eins('input.ll-gate').value = '5'; eins('input.ll-gate').dispatch('change'); await warte();
  naehe(letzteZelle().noten.find((n) => n.beat === 0).laenge, 0.025);
  eins('input.ll-gate').value = '400'; eins('input.ll-gate').dispatch('change'); await warte();
  naehe(letzteZelle().noten.find((n) => n.beat === 0).laenge, 0.3125);
  eins('input.ll-mod').value = '300'; eins('input.ll-mod').dispatch('change'); await warte();
  naehe(bahn(letzteZelle(), 29).punkte[0].wert, 1);
  eins('input.ll-tune').value = '-300'; eins('input.ll-tune').dispatch('change'); await warte();
  naehe(bahn(letzteZelle(), 30).punkte[0].wert, 0);
});

test('probability: the percent row and the fraction row write chance and bed of the note, apart', async () => {
  await aufbau({ zelle: zelle16() });
  zelleBei('ton', 0).click();
  alle('.ll-chance-reihe button')[3].click(); await warte();
  let n = letzteZelle().noten.find((x) => x.beat === 0);
  assert.equal(n.chance, 50); assert.equal(n.bed, undefined);
  alle('.ll-bed-reihe button')[3].click(); await warte();
  n = letzteZelle().noten.find((x) => x.beat === 0);
  assert.equal(n.chance, 50); assert.equal(n.bed, '3/8');
  alle('.ll-chance-reihe button')[0].click(); await warte();
  n = letzteZelle().noten.find((x) => x.beat === 0);
  assert.equal(n.chance, undefined, '100 is no chance'); assert.equal(n.bed, '3/8');
  alle('.ll-bed-reihe button')[0].click(); await warte();
  n = letzteZelle().noten.find((x) => x.beat === 0);
  assert.equal(n.bed, undefined);
  assert.equal(zelleBei('chance', 0).textContent, '');
});

test('a double click on the note row switches a step on or off; the accent row toggles the accent of a note', async () => {
  await aufbau({ zelle: zelle16() });
  zelleBei('ton', 4).dispatch('dblclick'); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0, 0.5, 1, 1.5]);
  zelleBei('ton', 4).dispatch('dblclick'); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0, 0.5, 1.5]);
  zelleBei('acc', 3).click(); await warte();
  assert.equal(zellPosts().length, 2, 'a step without a note takes no accent');
  zelleBei('acc', 2).click(); await warte();
  assert.equal(zellPosts().length, 3);
  naehe(bahn(letzteZelle(), 25).punkte.find((q) => q.beat === 0.5).wert, 1);
});

test('direction and length are cell fields: fwd is not stored, a shorter length drops notes and lane points beyond the end', async () => {
  await aufbau({ zelle: zelle16() });
  const r = eins('select.ll-richtung');
  r.value = 'pp'; r.dispatch('change'); await warte();
  assert.equal(letzteZelle().richtung, 'pp');
  r.value = 'fwd'; r.dispatch('change'); await warte();
  assert.equal('richtung' in letzteZelle(), false);
  eins('select.ll-len').value = '4'; eins('select.ll-len').dispatch('change'); await warte();
  let z = letzteZelle();
  assert.equal(z.laenge_beats, 1);
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.5], 'the note on step 2 stays, the one on step 6 goes');
  assert.ok(BASS_BAHNEN.every((b) => bahn(z, b.k).punkte.every((q) => q.beat < 1)));
  const n0 = zellPosts().length;
  for (const frei of ['1', '2', '12', '200', '']) { eins('select.ll-len').value = frei; eins('select.ll-len').dispatch('change'); await warte(); }
  assert.equal(zellPosts().length, n0, 'a value that is not 4, 8, 16 or 32 writes nothing');
  eins('select.ll-len').value = '32'; eins('select.ll-len').dispatch('change'); await warte();
  assert.equal(letzteZelle().laenge_beats, 8, '32 steps');
  eins('select.ll-len').value = '4'; eins('select.ll-len').dispatch('change'); await warte();
  z = letzteZelle();
  assert.equal(z.noten.length, 2, 'back to 4 steps: the two notes before the end are kept');
});

test('the length is a choice of 4, 8, 16, 32: no free typing; a length from before shows as a disabled extra option; a new cell has 16', async () => {
  await aufbau({ zelle: zelle16() });
  assert.equal(eins('select.ll-len').tagName, 'SELECT');
  assert.deepEqual(alle('select.ll-len option').map((o) => o.getAttribute('value')), ['4', '8', '16', '32']);
  assert.equal(alle('input.ll-len').length, 0, 'no number field');
  await aufbau({ zelle: zelle16({ laenge_beats: 3 }) });   // 12 steps (old data, import)
  assert.equal(eins('select.ll-len').value, '12');
  assert.deepEqual(alle('select.ll-len option').map((o) => [o.getAttribute('value'), o.disabled === true]),
    [['4', false], ['8', false], ['12', true], ['16', false], ['32', false]]);
  const n0 = zellPosts().length;
  eins('select.ll-len').value = '12'; eins('select.ll-len').dispatch('change'); await warte();
  assert.equal(zellPosts().length, n0, 'the disabled option is never written back');
  eins('select.ll-len').value = '8'; eins('select.ll-len').dispatch('change'); await warte();
  assert.equal(letzteZelle().laenge_beats, 2);
  await aufbau({ zelle: null });
  assert.equal(eins('select.ll-len').value, '16', 'a free slot shows the default length');
  eins('select.ll-len').value = '16'; eins('select.ll-len').dispatch('change'); await warte();
  assert.equal(letzteZelle().laenge_beats, 4, 'a new cell has 16 steps');
});

test('the running light of the pass: the cell of the playing pattern lights the step, for bwd and pp with the longer pass', async () => {
  const lauf = { muster: 1, ab_beat: 0, wartend: null, durchlauf: 0 };
  await aufbau({ zelle: { ...zelle16(), richtung: 'bwd' }, spurExtra: { lauf } });
  const an = () => alle('[data-feld="ton"] button.ll-zelle').filter((b) => b.classList.contains('lauf')).map((b) => Number(b.dataset.schritt));
  beatJetzt = 0.5; haus.zeichne();
  assert.deepEqual(an(), [13]);
  await aufbau({ zelle: { ...zelle16(), richtung: 'pp' }, spurExtra: { lauf } });
  beatJetzt = 4; haus.zeichne();
  assert.deepEqual(an(), [14]);
  await aufbau({ zelle: { ...zelle16(), richtung: 'pp2' }, spurExtra: { lauf } });
  beatJetzt = 4; haus.zeichne();
  assert.deepEqual(an(), [15]);
  await aufbau({ zelle: { ...zelle16(), richtung: 'pp2' }, spurExtra: { lauf: { ...lauf, muster: 2 } } });
  beatJetzt = 4; haus.zeichne();
  assert.deepEqual(an(), [], 'another pattern plays');
  await aufbau({ zelle: zelle16(), spurExtra: { lauf: { ...lauf, muster: null } } });
  beatJetzt = 4; haus.zeichne();
  assert.deepEqual(an(), [], 'nothing plays');
});

test('the strip of the track and the master are there; the housing closes clean', async () => {
  await aufbau();
  assert.equal(alle('.tg-streifen [data-kz]').length > 0 || alle('.ll-streifen [data-kz]').length > 0, true);
  assert.equal(alle('.kz-master').length, 1);
  const w = eins('.ll-gehaeuse');
  haus.schliesse();
  assert.ok(w.parent === null);
  haus = null;
});

test('a touch on the housing makes its track the controller focus; the head carries the track id for the CTL mark', async () => {
  await aufbau();
  wurzelKnoten.querySelectorAll('.ll-gehaeuse')[0].dispatch('pointerdown', { pointerId: 1 });
  assert.deepEqual(fokusIds, ['s1']);
  assert.equal(wurzelKnoten.querySelectorAll('.ll-kopf')[0].dataset.ctlSpuren, 's1');
});

test('ghost steps: the open notes of the take are dashed steps on the NOTE row; one REC key in the housing', async () => {
  await aufbau({ zelle: zelle16(), spurExtra: { aufnahme: { modus: 'overdub', offen: 2, schritte: 0, pass: 1, einzaehl: null, geister: [{ schritt: 4, ton: 40 }, { schritt: 6, ton: 41 }], klick: false } } });
  assert.deepEqual(alle('button.ll-zelle').filter((b) => b.classList.contains('geist')).map((b) => b.dataset.schritt), ['4', '6'], 'only the NOTE row');
  assert.ok(schritt(4).classList.contains('geist') && !schritt(5).classList.contains('geist'));
  assert.equal(alle('button').filter((b) => b.textContent === 'REC').length, 1, 'one REC key');
  assert.match(eins('.al-status').textContent, /PASS 1 · 2 open/);
  stand.spuren[0].aufnahme = null; haus.zeichne();
  assert.equal(alle('button.ll-zelle').filter((b) => b.classList.contains('geist')).length, 0, 'gone with the take');
});
