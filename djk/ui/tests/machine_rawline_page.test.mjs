// RAWLINE task 21: the housing, VOICE page with the sequencer. Runs the real page and the real housing on the DOM stand-in; fake fetch, no studio port.
// Pure parts: the knob table (compared with rawline_vorgaben.py by running it), the step model, the knob maths. DOM parts: type choice, pop-up, head line,
// page tabs, VOICE knobs, the step grid and its writes, the hooks (loop rolls, step rate, random/mutate, MIDI) that stay off until their tasks land.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { voll } from './helpers/places.mjs';
import { BASS_PROFILE } from '../project/machine_bass_punkte.ts';
import { RAWLINE_GRAPH } from '../project/model_types.ts';
import { livePlayer } from './support/project.mjs';
import { fuehreListeAus } from '../project/commands.ts';
import { MZ_PASS_BEATS_MAX, passSchritte as tsPass, reihenfolge as tsReihe } from '../project/machine_direction.ts';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HIER, '..', 'public');
const DSP = path.join(HIER, '..', '..', 'instruments', 'modular_dsp');
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const naehe = (a, b, text) => assert.ok(Math.abs(a - b) < 1e-6, `${text ?? ''} ${a} vs ${b}`);

let M, K, G, S, baueRahmen, neuerSchreiber, maschineAnsicht, proj, stand, seite, haus, wurzelKnoten, lives, beatJetzt, aenderungen;
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const zellPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
const befehlPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/befehle');
const mmusterPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/muster');
const letzteZelle = () => zellPosts().at(-1).koerper.zelle;
const bahn = (z, k) => z.huellkurven?.find((h) => h.ziel === `geraet.k${k}`);
const kanalStand = (extra = {}) => ({ fader_db: -6, pan: 0, mute: false, delay: -200, delay_frei: true, ...extra });
const note = (beat, ton, extra = {}) => ({ id: `n${beat}`, beat, laenge: 0.125, ton, vel: 100, ...extra });
const punkte = (beats, wert) => beats.map((beat) => ({ beat, wert, form: 'sprung' }));
const zwei = (beats, werte = {}) => [{ ziel: 'geraet.k25', punkte: punkte(beats, werte.acc ?? 0) }, { ziel: 'geraet.k26', punkte: punkte(beats,
  werte.slide ?? 0) }];
const zelle16 = (extra = {}) => ({ id: 'c1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten: [note(0, 36), note(0.5, 43,
  { laenge: 0.3125 }), note(1.5, 48)],
  huellkurven: zwei([0, 0.5, 1.5]), ...extra });
const zelleBei = (feld, nr) => alle(`[data-feld="${feld}"]`)[0].querySelectorAll('button.rw-zelle').find((b) => b.dataset.schritt === String(nr));
const knopfBox = (k) => alle(`[data-regler="${k}"]`)[0];

const fokusIds = [];
async function aufbau({ zelle = null, stand: st = {}, spurExtra = {}, typ = 'rawline' } = {}) {
  haus?.schliesse();
  proj = { spuren: [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null), geraet: { art: 'intern', name: 'bk',
    graph: RAWLINE_GRAPH } }] };
  proj.spuren[0].mzellen[0] = zelle;
  stand = { gruppe_id: 'g1', typ, raster: 'takt', swing: 50, perform: false, lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    spuren: [{ spur_id: 's1', name: 'M1.1', zellen: [], werte: {}, ...spurExtra }], kanal: { 1: kanalStand(), master: kanalStand({ delay_fb: 0.4 }) }, ...st };
  seite = { gewaehlt: null, spur: 1 }; aenderungen = 0; lives = []; beatJetzt = 0;
  attrappe.anrufe.length = 0; fokusIds.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ, projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => 1, seite,
    beiAenderung: () => { aenderungen++; haus.zeichne(); }, sende: schreiber.sende, melde: () => {}, beat: () => beatJetzt, bpm: () => 124, fokus: (id) => fokusIds.push(id),
    live: (key, wert, spur) => lives.push([key, wert, spur]) };
  haus = G.baueRawlineGehaeuse(wurzelKnoten, ctx);
  haus.zeichne();
  await warte();
  haus.zeichne();
}

before(async () => {
  installiere({
    html: fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8'),
    antworten: {
      'GET /bestand': { j: [] }, 'GET /loops': { j: [] },
      'GET /lage': () => ({ j: { plaetze: voll([{ typ: 'leer' }, { typ: 'maschine', gruppe: 'g1' }, { typ: 'leer' }, { typ: 'leer' }]),
        container: [{ art: 'modul' }, { art: 'player' }, { art: 'leer' }, { art: 'modul' }] } }),
      'GET /maschine/stand': () => ({ j: { 2: { gruppe_id: 'g1', typ: 'rawline', raster: 'takt', swing: 0, perform: false, laenge_steps: 16, fill: 0,
        lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 }, spuren: [{ spur_id: 's1', name: 'M2.1', zellen: [] }] } } }),
      'POST /maschine/zelle': () => ({ j: { ok: true } }), 'POST /maschine/zufall': () => ({ j: { ok: true } }),
        'POST /maschine/mutiere': () => ({ j: { ok: true } }), 'POST /maschine/befehle': () => ({ j: { ok: true } }),
        'POST /maschine/start': () => ({ j: { ok: true } }), 'POST /maschine/muster': () => ({ j: { ok: true } }),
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
  M = await import('../public/maschine/rawline.js');
  K = await import('../public/maschine/rawline_knoepfe.js');
  S = await import('../public/maschine/rawline_frame.js');
  G = await import('../public/maschine/rawline_gehaeuse.js');
  ({ baueRahmen } = await import('../public/maschine/frame.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
  ({ maschineAnsicht } = await import('../public/maschine/model.js'));
  const live = (await import('../public/live_view.js')).live;
  live.projekt = { gruppen: [{ id: 'g1', name: 'Bass', maschine: { typ: 'rawline', raster: 'takt' } }] };
  (await import('../public/page_state.js')).zustand.regler = {};
  await (await import('../public/slots_view.js')).holeLage();
  await warte();
});

// ---------- tables against the server side ----------
test('the knob table is the one of rawline_vorgaben.py (run, not parsed), the lanes and limits are those of the TS tables', () => {
  const py = 'import sys, json\nsys.path.insert(0, sys.argv[1])\nimport rawline_vorgaben as v\n'
    + 'print(json.dumps({"knoepfe": v.KNOEPFE, "optionen": {str(k): o for k, o in v.OPTIONEN.items()}, "raster": v.RASTER_D24, '
    + '"echo": [z[0] for z in v.ECHO_ZEITEN_D18]}))';
  const soll = JSON.parse(execFileSync('python3', ['-I', '-c', py, DSP], { encoding: 'utf8' }));
  assert.deepEqual(K.RW_KNOEPFE.map((r) => [...r]), soll.knoepfe, 'KNOEPFE; regenerate rawline_knoepfe.js from rawline_vorgaben.py after a change');
  assert.deepEqual(Object.fromEntries(Object.entries(K.RW_OPTIONEN).map(([k, o]) => [k, [...o]])), soll.optionen);
  assert.deepEqual(M.RASTER.map((r) => r[0]), soll.raster, 'the step grid names of D24');
  assert.deepEqual(K.RW_OPTIONEN[28], soll.echo);
  assert.equal(K.RW_KNOEPFE.length, 63, '63 of 64 knobs, k31 stays free');
  assert.equal(K.zeile(31), null);
  assert.deepEqual(M.RW_BAHNEN, BASS_PROFILE[RAWLINE_GRAPH].bahnen.map((b) => ({ ...b })), 'the two step lanes are the rawline profile');
  assert.equal(BASS_PROFILE[RAWLINE_GRAPH].gleitzeitKnopf, null);
  assert.equal(M.MZ_PASS_BEATS_MAX, MZ_PASS_BEATS_MAX);
  for (const r of ['fwd', 'bwd', 'pp', 'pp2']) for (const n of [2, 3, 8, 16]) {
    assert.equal(M.passSchritte(n, r), tsPass(n, r), `${r} ${n}`);
    assert.deepEqual(M.reihenfolge(n, r), tsReihe(n, r), `${r} ${n}`);
  }
});

test('the housing word and the step grid of D24: 1/16 is the default, the beats of a step', () => {
  assert.equal(M.RASTER.find((r) => r[0] === '1/16')[1], 0.25);
  assert.deepEqual(M.RASTER.map((r) => r[0]), ['1/8', '1/16', '1/32', '1/16T']);
  naehe(M.RASTER[3][1], 1 / 6);
  assert.equal(M.schrittBeats(null), 0.25);
  assert.equal(M.schrittBeats({ schritt: 0.5 }), 0.5);
  assert.equal(M.schrittBeats({ schritt: 0 }), 0.25, 'a bad field reads as the default');
});

// ---------- knob maths ----------
test('a knob position maps to its value (linear, log, stages) and back; the text shows the unit', () => {
  const z = (nr) => K.zeile(nr);
  naehe(K.wertVon(z(4), 0), 0.2); naehe(K.wertVon(z(4), 1), 2.0); naehe(K.wertVon(z(4), 0.5), Math.sqrt(0.2 * 2.0));
  naehe(K.positionVon(z(4), 0.6), Math.log(3) / Math.log(10));
  naehe(K.positionVon(z(16), 0.06), K.vorgabePos(z(16)));
  naehe(K.wertVon(z(16), K.vorgabePos(z(16))), 0.06);
  assert.equal(K.wertVon(z(17), 0), -24); assert.equal(K.wertVon(z(17), 1), 24); assert.equal(K.wertVon(z(17), 0.5), 0);
  naehe(K.vorgabePos(z(17)), 0.5);
  assert.equal(K.wertVon(z(21), 0), 1); assert.equal(K.wertVon(z(21), 1), 7);
  naehe(K.vorgabePos(z(21)), 0, 'one voice is the first stage');
  naehe(K.vorgabePos(z(28)), 7 / 11, 'the echo time default is stage 7 of 12');
  assert.equal(K.stufenZahl(z(17)), 49); assert.equal(K.stufenZahl(z(9)), 0); assert.equal(K.stufenZahl(z(1)), 4);
  assert.equal(K.stufeVon(0.51, 49), 24); naehe(K.stufenPos(24, 49), 0.5);
  assert.equal(K.wertText(z(9), 0.5), '50 %');
  assert.equal(K.wertText(z(4), K.vorgabePos(z(4))), '450 ms');
  assert.equal(K.wertText(z(4), 1), '2.00 s');
  assert.equal(K.wertText(z(16), K.vorgabePos(z(16))), '60 ms');
  assert.equal(K.wertText(z(13), 0), '0.0 ms');
  assert.equal(K.wertText(z(17), 0.5), '0 st'); assert.equal(K.wertText(z(17), 1), '+24 st');
  assert.equal(K.wertText(z(7), 0.5), '0 dB'); assert.equal(K.wertText(z(7), 1), '+12 dB');
  assert.equal(K.wertText(z(21), 1), '7');
  assert.equal(K.wertText(z(1), 1 / 3), 'Pulse');
  assert.equal(K.wertText(z(28), K.vorgabePos(z(28))), '1/8.');
  assert.equal(K.wertText(z(32), K.vorgabePos(z(32))), '83 Hz');
  assert.equal(K.wertText(z(34), K.vorgabePos(z(34))), '4.3 kHz');
  assert.equal(K.wertText(z(20), 1), '+50 ct');
});

// ---------- the pure step model ----------
test('the 13 keys, UP and DOWN: a pitch is an octave offset plus a key, round trip for every pitch', () => {
  assert.deepEqual(M.lageVon(36), { taste: 0, okt: 0 });
  assert.deepEqual(M.lageVon(43), { taste: 7, okt: 0 });
  assert.deepEqual(M.lageVon(48), { taste: 12, okt: 0 }, 'the C above the octave is key 12');
  assert.deepEqual(M.lageVon(49), { taste: 1, okt: 1 });
  assert.deepEqual(M.lageVon(60), { taste: 12, okt: 1 });
  assert.deepEqual(M.lageVon(35), { taste: 11, okt: -1 });
  assert.deepEqual(M.lageVon(24), { taste: 0, okt: -1 });
  for (let t = 0; t <= 127; t++) { const l = M.lageVon(t); assert.ok(l.taste >= 0 && l.taste <= 12, `key of ${t}`); assert.equal(M.tonVon(l.okt,
    l.taste), t, `round trip ${t}`); }
});

test('a cell reads as steps: note, gate, accent, slide, loop; a step without a note is empty', () => {
  const z = zelle16({ noten: [note(0, 36), note(0.5, 43, { laenge: 0.3125, schleife: 4 }), note(1.5, 48, { laenge: 0.0375 })],
    huellkurven: zwei([0, 0.5, 1.5]).map((b) => (b.ziel === 'geraet.k25' ? { ...b, punkte: [{ beat: 0, wert: 0, form: 'sprung' },
      { beat: 0.5, wert: 1, form: 'sprung' }, { beat: 1.5, wert: 0, form: 'sprung' }] } : b)) });
  const s = M.schritteAusZelle(z, 16);
  assert.equal(s.length, 16);
  assert.equal(s.filter((x) => x.an).length, 3);
  assert.equal(s[0].gate, 50); assert.equal(s[2].gate, 100, 'a note over the next start is legato'); assert.equal(s[2].acc, 1); assert.equal(s[0].acc, 0);
  assert.equal(s[6].gate, 15);
  assert.equal(s[2].schleife, 4); assert.equal(s[0].schleife, 0);
  assert.equal(s[1].an, false);
  assert.equal(M.schritteAusZelle(null, 8).length, 8);
});

test('writing steps: a sprung point in both lanes on every note start, none where no note starts; a deleted step takes its points', () => {
  const s = M.schritteAusZelle(null, 16);
  const mit = M.setzeSchritt(M.setzeSchritt(s, 2, { an: true }), 5, { an: true, acc: 1, slide: 1, gate: 100 });
  const z = M.zelleAusSchritten(mit, null, { name: 'P1', farbe: 0 });
  assert.equal(z.laenge_beats, 4);
  assert.deepEqual(z.noten.map((n) => n.beat), [0.5, 1.25]);
  assert.deepEqual(z.huellkurven.map((h) => h.ziel).sort(), ['geraet.k25', 'geraet.k26'], 'two lanes, no k27..k31');
  for (const k of [25, 26]) { assert.deepEqual(bahn(z, k).punkte.map((q) => q.beat), [0.5, 1.25]); assert.ok(bahn(z,
    k).punkte.every((q) => q.form === 'sprung')); }
  naehe(bahn(z, 25).punkte[0].wert, 0); naehe(bahn(z, 25).punkte[1].wert, 1); naehe(bahn(z, 26).punkte[1].wert, 1);
  naehe(z.noten[1].laenge, 0.3125);
  const weg = M.zelleAusSchritten(M.setzeSchritt(mit, 5, { an: false }), z);
  assert.deepEqual(weg.noten.map((n) => n.beat), [0.5]);
  assert.equal(M.zelleAusSchritten(M.setzeSchritt(M.schritteAusZelle(weg, 16), 2, { an: false }), weg).huellkurven, undefined);
});

test('a step edit keeps what the grid cannot show and the cell fields; a note of a loop keeps its field, 0 removes it', () => {
  const z = zelle16({ swing: 60, tempo_faktor: 2, regler: { k1: 0.2 }, noten: [note(0, 36), note(0, 40), note(0.3, 41), note(0.5, 43, { schleife: 8 })],
    huellkurven: [...zwei([0, 0.3, 0.5]), { ziel: 'geraet.k7', punkte: punkte([0, 0.5], 0.5) }] });
  const s = M.schritteAusZelle(z, 16);
  const neu = M.zelleAusSchritten(M.setzeSchritt(s, 2, { ton: 45 }), z);
  assert.deepEqual(neu.noten.map((n) => [n.beat, n.ton]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), [[0, 36], [0, 40], [0.3, 41], [0.5, 45]]);
  assert.equal(neu.noten.find((n) => n.beat === 0.5).schleife, 8);
  assert.equal(neu.swing, 60); assert.deepEqual(neu.regler, { k1: 0.2 });
  assert.deepEqual(bahn(neu, 7), { ziel: 'geraet.k7', punkte: punkte([0, 0.5], 0.5) });
  assert.equal(M.verborgenes(z, s), true);
  assert.equal(M.verborgenes(zelle16(), M.schritteAusZelle(zelle16(), 16)), false);
  const ohne = M.zelleAusSchritten(M.setzeSchritt(s, 2, { schleife: 0 }), z);
  assert.equal('schleife' in ohne.noten.find((n) => n.beat === 0.5), false, 'loop 0 means the field is absent');
  const mit = M.zelleAusSchritten(M.setzeSchritt(s, 0, { schleife: 3 }), z);
  assert.equal(mit.noten.find((n) => n.beat === 0 && n.ton === 36).schleife, 3);
});

test('SLIDE on a step lets the note before it, when it is right next to it, reach over the start: legato', () => {
  const s = M.setzeSchritt(M.setzeSchritt(M.setzeSchritt(M.schritteAusZelle(null, 16), 3, { an: true }), 4, { an: true }), 8, { an: true });
  assert.equal(M.setzeSchritt(s, 4, { slide: 1 })[3].gate, 100);
  assert.equal(M.setzeSchritt(s, 8, { slide: 1 })[4].gate, 50, 'a rest between: nothing to glide from, the note before stays');
  assert.equal(M.setzeSchritt(s, 3, { slide: 1 })[2].an, false, 'no note before: nothing changes');
  assert.equal(M.setzeSchritt(M.setzeSchritt(s, 4, { slide: 1 }), 4, { slide: 0 })[4].slide, 0);
});

test('UP and DOWN write the pitch plus or minus an octave and toggle back; a key keeps the octave offset', () => {
  const s = M.setzeSchritt(M.schritteAusZelle(null, 16), 0, { an: true, ton: 43 });
  assert.equal(M.hochRunter(s[0], 1).ton, 55);
  assert.equal(M.hochRunter(M.setzeSchritt(s, 0, { ton: 55 })[0], 1).ton, 43, 'lit UP toggles back');
  assert.equal(M.hochRunter(s[0], -1).ton, 31);
  assert.equal(M.hochRunter(M.setzeSchritt(s, 0, { ton: 31 })[0], -1).ton, 43);
  assert.equal(M.tasteSetzen(M.setzeSchritt(s, 0, { ton: 55 })[0], 2).ton, 38 + 12, 'key d in the upper octave');
  assert.equal(M.hochRunter(M.setzeSchritt(s, 0, { ton: 122 })[0], 1).ton, 122, 'clamped at the end of the range');
});

test('the length of a cell counts steps of the cell field `schritt`; the pass in beats follows direction and tempo_faktor', () => {
  assert.equal(M.zellenLaenge({ laenge_beats: 4 }), 16);
  assert.equal(M.zellenLaenge({ laenge_beats: 4, schritt: 0.5 }), 8);
  assert.equal(M.zellenLaenge({ laenge_beats: 2, schritt: 0.125 }), 16);
  assert.equal(M.zellenLaenge({ laenge_beats: 0.1 }), 2, 'at least two steps');
  naehe(M.passBeats({ laenge_beats: 4 }), 4);
  naehe(M.passBeats({ laenge_beats: 4, richtung: 'pp2' }), 8);
  naehe(M.passBeats({ laenge_beats: 4, richtung: 'pp', tempo_faktor: 0.5 }), 2 * 15 * 0.25 / 0.5 / 2 * 2,
    'pp has 2n-2 steps, a slow factor stretches the pass');
  assert.equal(M.passZuLang({ laenge_beats: 16, richtung: 'pp2', tempo_faktor: 0.1 }), true);
  assert.equal(M.passZuLang({ laenge_beats: 16 }), false);
});

test('loop rolls cover steps: 2 = the step and the next, 3 and 4 = four steps, 8 and 16 = two steps; the rest of the grid is free', () => {
  const s = M.schritteAusZelle(null, 16);
  assert.deepEqual(M.schleifeAbdeckung(M.setzeSchritt(s, 2, { an: true, schleife: 2 })), [{ von: 2, bis: 3, wert: 2 }]);
  assert.deepEqual(M.schleifeAbdeckung(M.setzeSchritt(s, 4, { an: true, schleife: 3 })), [{ von: 4, bis: 7, wert: 3 }]);
  assert.deepEqual(M.schleifeAbdeckung(M.setzeSchritt(s, 4, { an: true, schleife: 4 })), [{ von: 4, bis: 7, wert: 4 }]);
  assert.deepEqual(M.schleifeAbdeckung(M.setzeSchritt(s, 6, { an: true, schleife: 16 })), [{ von: 6, bis: 7, wert: 16 }]);
  assert.deepEqual(M.schleifeAbdeckung(M.setzeSchritt(s, 15, { an: true, schleife: 8 })), [{ von: 15, bis: 15, wert: 8 }], 'cut at the end of the cell');
  assert.deepEqual(M.schleifeAbdeckung(s), []);
});

test('the running light follows the order of the pass and the step size of the cell', () => {
  const lauf = { muster: 1, ab_beat: 8, wartend: null };
  const z = (richtung, extra = {}) => ({ laenge_beats: 4, ...(richtung ? { richtung } : {}), ...extra });
  assert.equal(M.laeuferSchritt(lauf, z(), 8), 0);
  assert.equal(M.laeuferSchritt(lauf, z(), 8.5), 2);
  assert.equal(M.laeuferSchritt(lauf, z('bwd'), 8), 15);
  assert.equal(M.laeuferSchritt(lauf, z('rnd'), 8), null);
  assert.equal(M.laeuferSchritt(lauf, z(null, { schritt: 0.5 }), 9), 2, 'step size 1/8: beat 1 is step 2');
  assert.equal(M.laeuferSchritt(lauf, z(null, { tempo_faktor: 2 }), 8.5), 4);
  assert.equal(M.laeuferSchritt(lauf, z(), 7), null);
  assert.equal(M.laeuferSchritt({ ...lauf, muster: null }, z(), 8), null);
});

test('the hooks: loop, rate, random/mutate and MIDI are wired', () => {
  assert.deepEqual({ ...M.BEREIT }, { schleife: true, rate: true, zufall: true, midi: true });
  const s = M.schritteAusZelle(null, 16);
  assert.equal(M.schleifeSetzen(s, 0, 4), null, 'a rest has no loop');
  const mit = M.schleifeSetzen(M.setzeSchritt(s, 0, { an: true }), 0, 4);
  assert.equal(mit[0].schleife, 4);
  assert.equal(M.schleifeSetzen(mit, 0, 7), null, 'only 2, 3, 4, 8, 16 (or 0)');
  assert.equal(M.schleifeSetzen(mit, 0, 0)[0].schleife, 0);
  // rate: the whole pattern scales with the step (steps stay, beats follow); 1/16 is never stored
  const z = { id: 'c', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, noten: [{ id: 'n', beat: 0.5, laenge: 0.25, ton: 36, vel: 100 }],
    huellkurven: [{ id: 'h', ziel: 'x', punkte: [{ beat: 0.5, wert: 1, form: 'sprung' }] }] };
  const r = M.rateSetzen(z, 0.5);
  assert.equal(r.schritt, 0.5); assert.equal(r.laenge_beats, 8); assert.equal(r.noten[0].beat, 1); assert.equal(r.noten[0].laenge, 0.5);
  assert.equal(r.huellkurven[0].punkte[0].beat, 1);
  assert.equal(M.zellenLaenge(r), 16, 'same number of steps');
  const zurueck = M.rateSetzen(r, 0.25);
  assert.equal('schritt' in zurueck, false); assert.equal(zurueck.laenge_beats, 4); assert.equal(zurueck.noten[0].beat, 0.5);
  const t = M.rateSetzen(z, 1 / 6);
  // the server wants laenge_beats in multiples of 0.25 and of the step: 1/16T takes multiples of three steps: the four lengths there are 6, 12, 24, 48 (16 steps -> 24)
  assert.equal(t.laenge_beats, 4); assert.equal(M.zellenLaenge(t), 24); assert.equal(t.schritt, 1 / 6);
  assert.ok(Math.abs(t.noten[0].beat - 1 / 3) < 1e-9, 'step 2 stays step 2');
  assert.equal(M.rateSetzen({ ...z, laenge_beats: 0.5 }, 0.125).laenge_beats, 0.5, 'at least half a beat');
  assert.equal(M.rateSetzen(z, 0.3), null, 'only the stored steps');
  assert.deepEqual(M.zufallAnfrage('random', { modus: 'alles', seed: 7 }, 2, 3), { pfad: '/maschine/zufall', daten: { platz: 2, spur: 1, slot: 3,
    seed: 7, modus: 'alles' } });
  assert.deepEqual(M.zufallAnfrage('mutate', { seed: 0, staerke: 0.5 }, 1, 1), { pfad: '/maschine/mutiere', daten: { platz: 1, spur: 1, slot: 1,
    seed: 0, staerke: 0.5 } });
  assert.deepEqual(M.zufallAnfrage('mutate', { seed: 4 }, 1, 1).daten, { platz: 1, spur: 1, slot: 1, seed: 4 });
  for (const schlecht of [['random', { modus: 'x', seed: 1 }], ['random', { modus: 'alles', seed: -1 }], ['random', { modus: 'alles', seed: 1.5 }],
    ['mutate', { seed: 1, staerke: 0 }], ['mutate', { seed: 1, staerke: 1.5 }], ['dice', { seed: 1,
      modus: 'alles' }]]) assert.equal(M.zufallAnfrage(schlecht[0], schlecht[1], 1, 1), null);
  // MIDI: the requests of the two routes of task 18 (machine_midi_route.ts)
  assert.deepEqual(M.midiHaken.aus(2, 3), { pfad: '/maschine/midi_hinaus', daten: { platz: 2, spur: 1, slot: 3 } });
  assert.deepEqual(M.midiHaken.ein(2, 3, Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 255]), 'riff.mid'),
    { pfad: '/maschine/midi_herein', daten: { platz: 2, spur: 1, slot: 3, daten_b64: 'TVRoZP8=', name: 'riff.mid' } });
  assert.equal(M.midiHaken.ein(2, 3, new Uint8Array(0), 'x.mid'), null, 'an empty file is no request');
  assert.equal(M.midiHaken.aus(0, 3), null); assert.equal(M.midiHaken.aus(1, 17), null); assert.equal(M.midiHaken.ein(1, 1, 'not bytes', 'x'), null);
});

// ---------- type choice, workbench of the place, pop-up ----------
test('the type choice lists RAWLINE and a click creates a rawline machine', async () => {
  const modell = await import('../public/maschine/model.js');
  assert.equal(modell.TYP_WORT.rawline, 'RAWLINE');
  await import('../public/maschine/platz.js');
  const kopf1 = attrappe.body.querySelectorAll('.platzkopf').find((x) => x.dataset.platzKopf === '1');
  kopf1.querySelectorAll('[data-platz-typ="maschine"]')[0].click();
  const menue = attrappe.body.querySelectorAll('.ma-wahl')[0];
  assert.ok(menue, 'the menu is open');
  assert.ok(menue.querySelectorAll('button').map((b) => b.textContent).includes('RAWLINE'));
  attrappe.anrufe.length = 0;
  menue.querySelectorAll('[data-ma-typ="rawline"]')[0].click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.methode === 'POST').map((a) => [a.url, a.koerper]), [['/maschine/neu', { platz: 1, typ: 'rawline' }]]);
});

test('the pop-up of a rawline machine holds the housing', async () => {
  const gross = attrappe.body.querySelectorAll('section.maschplatz[data-maschine="2"] button.ma-gross')[0];
  assert.ok(gross, 'place 2 holds the machine');
  gross.click(); await warte();
  const panel = attrappe.body.querySelectorAll('.ma-panel')[0];
  assert.ok(panel, 'the pop-up is open');
  assert.equal(panel.querySelectorAll('.rw-gehaeuse').length, 1);
  assert.equal(panel.querySelectorAll('.rw-gehaeuse')[0].dataset.ctlGrund, 'rawline-stimme', 'the housing names its panel: the fixed box colours show without a controller (ADR 048)');
  assert.equal(panel.querySelectorAll('.ma-face-text').length, 0, 'no placeholder');
  panel.querySelectorAll('button.ma-zu')[0].click();
});

// ---------- head line and pages ----------
test('the head line: name, tempo, no page tabs, REC and ODUB, echo, FOLLOW, transpose and volume; the pattern keys and CHAIN are the frame\'s, not repeated',
  async () => {
  await aufbau();
  const kopf = eins('.rw-kopf');
  assert.ok(kopf);
  assert.equal(eins('.rw-titel').textContent, 'RAWLINE');
  assert.match(eins('.rw-tempo').textContent, /124/);
  assert.equal(alle('.rw-tab').length, 0, 'no page tabs: the knobs of VOICE, STACK and BANDS are all visible');
  assert.equal(alle('.rw-seite[hidden], .rw-sektion[hidden], .rl-sektion[hidden]').length, 0, 'no page or group is hidden');
  assert.equal(alle('button.rw-muster').length, 0, 'one row of pattern keys 1..16 (the frame\'s), none in the housing');
  assert.equal(alle('button.rw-kette').length, 0, 'CHAIN collects pattern keys: the one of the frame');
  assert.equal(eins('button.rw-rec').textContent, 'REC'); assert.equal(eins('button.rw-modus').textContent, 'ODUB');
  assert.equal(eins('button.rw-echo').textContent, 'ECHO');
  assert.equal(eins('button.rw-folge').textContent, 'FOLLOW');
  assert.ok(eins('.rw-klang [data-regler="k17"]'), 'transpose in the OUTPUT box'); assert.ok(eins('.rw-klang [data-regler="k23"]'), 'volume in the OUTPUT box');
  assert.equal(kopf.querySelectorAll('[data-regler]').length, 0, 'the head line holds no knobs any more');
  assert.equal(eins('.rw-klang [data-regler="k17"] .rw-knopf-name').textContent, 'Transpose');
  assert.equal(eins('.rw-klang [data-regler="k23"] .rw-knopf-name').textContent, 'Volume');
});

test('START and STOP address the one track, REC arms the take', async () => {
  await aufbau({ zelle: zelle16() });
  stand.spuren[0].zellen = [{ id: 'c1', farbe: 0 }, ...Array(15).fill(null)];
  haus.zeichne();
  eins('button.rw-start').click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/maschine/start').map((a) => a.koerper), [{ platz: 1, muster: 1, spur: 1 }]);
  eins('button.rw-stopp').click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/maschine/stopp').map((a) => a.koerper), [{ platz: 1, spur: 1 }]);
  eins('button.rw-rec').click(); await warte();
  assert.deepEqual(attrappe.anrufe.filter((a) => a.url === '/maschine/aufnahme').map((a) => a.koerper), [{ platz: 1, spur: 1, an: true, modus: 'overdub' }]);
});

test('no tabs: the groups of VOICE, STACK and BANDS stand in the DOM at once, a builder registered here is built, drawn and closed', async () => {
  await aufbau();
  assert.deepEqual(alle('.rw-seite').map((x) => x.dataset.seite), ['VOICE', 'STACK', 'BANDS']);
  assert.equal(alle('.rw-seite').filter((x) => x.hidden).length, 0, 'every page is visible');
  assert.ok(eins('.rw-seite[data-seite="VOICE"] [data-sektion="filter"]'), 'FILTER');
  assert.ok(eins('.rw-seite[data-seite="STACK"] .rl-stack'), 'STACK is the page of task 22, built without a click');
  assert.ok(alle('.rw-seite[data-seite="STACK"] [data-regler="k18"]').length === 1, 'its knobs sit on the knob field of the housing');
  assert.ok(eins('.rw-seite[data-seite="BANDS"] .rl-baender'), 'BANDS is there too');
  assert.equal(alle('[data-regler="k17"]').length, 1, 'transpose: one box (OUTPUT), not a second view on another page');
  assert.equal(alle('[data-regler="k23"]').length, 1, 'volume: one box');
  assert.ok(eins('.rw-raster-slot .rw-flaeche'), 'the step face stands below the knob groups');
  // a page builder of task 22: (slot, kontext) -> { zeichne(), schliesse() }
  const ereignisse = [];
  const bandsBauer = S.SEITEN_BAUER.BANDS;
  S.SEITEN_BAUER.BANDS = (slot, kontext) => {
    assert.ok(kontext.knoepfe && kontext.schreiber && kontext.ctx && kontext.rasterSlot, 'the page context');
    slot.append(el0('div', 'rw-bands-probe'));
    ereignisse.push('gebaut');
    return { zeichne: () => ereignisse.push('zeichne'), schliesse: () => ereignisse.push('zu') };
  };
  try {
    await aufbau();
    assert.equal(alle('.rw-bands-probe').length, 1);
    assert.ok(ereignisse.includes('gebaut') && ereignisse.includes('zeichne'));
    haus.schliesse(); haus = null;
    assert.ok(ereignisse.includes('zu'), 'the page is closed with the housing');
  } finally { S.SEITEN_BAUER.BANDS = bandsBauer; }
});
const el0 = (tag, klasse) => { const e = new attrappe.body.constructor(tag); e.className = klasse; return e; };

// ---------- the VOICE knobs ----------
test('the VOICE page holds Wave, Cutoff floor, Cutoff, Resonance, Env mod, Decay, Accent, Bass, Treble, Density, Filter type, Gate, Env attack, '
  + 'Accent decay, Accent sweep, Slide time',
  async () => {
  await aufbau();
  const seiteV = eins('.rw-seite[data-seite="VOICE"]');
  const nr = seiteV.querySelectorAll('[data-regler]').map((b) => b.dataset.regler);
  assert.deepEqual(nr.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))), ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9', 'k10', 'k11',
    'k12', 'k13', 'k14', 'k15', 'k16', 'k17', 'k23']);
  for (const n of nr) {
    const z = K.zeile(Number(n.slice(1)));
    assert.equal(seiteV.querySelectorAll(`[data-regler="${n}"] .rw-knopf-name`)[0].textContent, z[2], `name of ${n}`);
  }
  assert.deepEqual(seiteV.querySelectorAll('select.rw-wahl').map((s) => s.parent.dataset.regler).sort(), ['k1', 'k11']);
  assert.deepEqual(knopfBox('k1').querySelectorAll('option').map((o) => o.textContent), ['Saw', 'Pulse', 'Saw drift', 'Pulse drift']);
  assert.deepEqual(knopfBox('k11').querySelectorAll('option').map((o) => o.textContent), ['Diode', 'Ladder']);
  assert.deepEqual(seiteV.querySelectorAll('.rw-sektion').map((s) => s.dataset.sektion), ['filter', 'ton', 'huelle', 'output']);
  assert.equal(alle('[data-regler="k9"] .rw-wert')[0].textContent, '15 %', 'the default of the cutoff');
  assert.equal(alle('[data-regler="k4"] .rw-wert')[0].textContent, '450 ms');
  assert.equal(alle('[data-regler="k16"] .rw-wert')[0].textContent, '60 ms');
  assert.equal(alle('[data-regler="k17"] .rw-wert')[0].textContent, '0 st');
});

test('the knobs of the housing carry the value arc like the strip; bipolar ones (Transpose) start it in the middle, selectors stay selectors', async () => {
  await aufbau();
  const bogen = (k) => knopfBox(k).querySelectorAll('.knopf .bogen')[0];
  assert.ok(bogen('k9'), 'Cutoff has an arc');
  assert.ok(knopfBox('k17').querySelectorAll('.knopf .spur')[0], 'Transpose has its track');
  assert.equal(knopfBox('k17').querySelectorAll('.knopf .bogen')[0].getAttribute('d') ?? '', '', 'Transpose at 0 st: no arc, it starts in the middle');
  assert.equal(knopfBox('k1').querySelectorAll('.knopf').length, 0, 'Wave is a selector, no knob');
  assert.equal(knopfBox('k11').querySelectorAll('.knopf').length, 0, 'Filter type is a selector, no knob');
});

test('a knob shows the value that sounds (stand werte); a turn goes live and is written once into the kit when the gesture ends', async () => {
  await aufbau({ spurExtra: { werte: { k4: 0, k9: 0.8 } } });
  assert.equal(alle('[data-regler="k4"] .rw-wert')[0].textContent, '200 ms');
  assert.equal(alle('[data-regler="k9"] .rw-wert')[0].textContent, '80 %');
  const k = alle('[data-regler="k9"] .knopf')[0];
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 170, pointerId: 1 });
  assert.equal(lives.at(-1)[0], 'k9'); assert.equal(lives.at(-1)[2], 1);
  assert.ok(lives.at(-1)[1] > 0.8);
  assert.equal(zellPosts().length, 0, 'nothing is written while turning');
  k.dispatch('pointerup', { pointerId: 1 }); await warte();
  assert.equal(zellPosts().length, 1);
  naehe(letzteZelle().regler.k9, lives.at(-1)[1]);
  k.dispatch('dblclick'); await warte();
  naehe(lives.at(-1)[1], 0.15, 'a double click returns to the default');
  naehe(letzteZelle().regler.k9, 0.15);
});

test('after a hand move the knob follows the sounding value again, not the old hand value', async () => {
  await aufbau({ spurExtra: { werte: { k9: 0.8 } } });
  const k = alle('[data-regler="k9"] .knopf')[0];
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 }); k.dispatch('pointermove', { clientY: 170, pointerId: 1 });
  k.dispatch('pointerup', { pointerId: 1 }); await warte();
  stand.spuren[0].werte.k9 = 0.1; haus.zeichne();
  assert.equal(alle('[data-regler="k9"] .rw-wert')[0].textContent, '10 %');
});

test('a selector writes its position i/(n-1) live and into the kit; Filter type has two stages, Wave four', async () => {
  await aufbau();
  const s = knopfBox('k1').querySelectorAll('select')[0];
  s.value = '2'; s.dispatch('change'); await warte();
  naehe(lives.at(-1)[1], 2 / 3); assert.equal(lives.at(-1)[0], 'k1');
  naehe(letzteZelle().regler.k1, 2 / 3);
  const f = knopfBox('k11').querySelectorAll('select')[0];
  f.value = '1'; f.dispatch('change'); await warte();
  naehe(letzteZelle().regler.k11, 1);
  assert.equal(letzteZelle().regler.k1 > 0.6, true, 'the earlier value of the kit stays');
  f.value = '7'; f.dispatch('change'); await warte();
  assert.equal(zellPosts().length, 2, 'a stage that does not exist writes nothing');
});

test('Transpose is a knob of 49 stages: it snaps while turned and writes the position i/48', async () => {
  await aufbau();
  const k = alle('.rw-klang [data-regler="k17"] .knopf')[0];
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 }); k.dispatch('pointermove', { clientY: 180, pointerId: 1 });
  const v = lives.at(-1)[1];
  naehe(v * 48, Math.round(v * 48), 'a stage');
  k.dispatch('pointerup', { pointerId: 1 }); await warte();
  naehe(letzteZelle().regler.k17, v);
  assert.match(alle('.rw-klang [data-regler="k17"] .rw-wert')[0].textContent, /st$/);
});

test('a lane of the cell on a knob shows as lock; neutral lanes of accent and slide are no lock', async () => {
  const z = zelle16({ huellkurven: [...zwei([0, 0.5, 1.5]), { ziel: 'geraet.k9', punkte: punkte([0, 0.5], 0.7) }] });
  await aufbau({ zelle: z });
  assert.ok(knopfBox('k9').classList.contains('lock'));
  assert.match(knopfBox('k9').title, /lock/i);
  assert.ok(!knopfBox('k10').classList.contains('lock'));
  await aufbau({ zelle: null });
  assert.equal(alle('.lock').length, 0);
});

test('ECHO switches the echo mix to 0 and back to the value it had; without a remembered value it takes 0.35', async () => {
  await aufbau({ spurExtra: { werte: { k29: 0.6 } } });
  assert.ok(eins('button.rw-echo').classList.contains('an'), 'on while the mix is above 0');
  eins('button.rw-echo').click(); await warte();
  naehe(letzteZelle().regler.k29, 0); naehe(lives.at(-1)[1], 0); assert.equal(lives.at(-1)[0], 'k29');
  stand.spuren[0].werte.k29 = 0; haus.zeichne();
  assert.ok(!eins('button.rw-echo').classList.contains('an'));
  eins('button.rw-echo').click(); await warte();
  naehe(letzteZelle().regler.k29, 0.6, 'the remembered mix');
  await aufbau();
  eins('button.rw-echo').click(); await warte();
  naehe(letzteZelle().regler.k29, 0.35);
});

// ---------- the step grid ----------
test('the grid: UP, the 13 keys, DOWN, ACCENT, SLIDE, LOOP and GATE rows of 16 steps; one page of 16 for a cell of 16', async () => {
  await aufbau({ zelle: zelle16() });
  assert.deepEqual(alle('.rw-reihe').map((r) => r.dataset.feld),
    ['up', 't12', 't11', 't10', 't9', 't8', 't7', 't6', 't5', 't4', 't3', 't2', 't1', 't0', 'down', 'acc', 'slide', 'schleife', 'gate']);
  for (const r of alle('.rw-reihe')) assert.equal(r.querySelectorAll('button.rw-zelle').length, 16, r.dataset.feld);
  assert.ok(zelleBei('t0', 0).classList.contains('an'), 'step 0 is c');
  assert.ok(zelleBei('t7', 2).classList.contains('an'), 'step 2 is g (43)');
  assert.ok(zelleBei('t12', 6).classList.contains('an'), 'step 6 is the C above (48)');
  assert.ok(!zelleBei('t0', 1).classList.contains('an'));
  assert.equal(alle('button.rw-seite-taste').length, 4);
  assert.deepEqual(alle('button.rw-seite-taste').map((b) => b.disabled), [false, true, true, true]);
  assert.equal(zelleBei('gate', 0).textContent, 'NOTE'); assert.equal(zelleBei('gate', 1).textContent, 'REST');
  assert.equal(alle('.rw-klavier button').length, 13);
});

test('a key cell writes the note: one whole-cell write with both lanes; the same key again changes nothing, another key moves the note', async () => {
  await aufbau({ zelle: null });
  zelleBei('t7', 2).click(); await warte();
  assert.equal(zellPosts().length, 1);
  assert.deepEqual({ ...zellPosts()[0].koerper, zelle: undefined }, { platz: 1, spur: 1, slot: 1, zelle: undefined });
  const z = letzteZelle();
  assert.equal(z.noten.length, 1);
  assert.equal(z.noten[0].beat, 0.5);
  assert.equal(z.noten[0].ton, 43, 'a new note: the octave c1, the key g');
  naehe(z.noten[0].laenge, 0.125);
  assert.equal(z.laenge_beats, 4);
  for (const k of [25, 26]) { assert.equal(bahn(z, k).punkte.length, 1); naehe(bahn(z, k).punkte[0].wert, 0); }
  assert.equal(z.huellkurven.length, 2);
  assert.ok(zelleBei('t7', 2).classList.contains('an'));
  zelleBei('t2', 2).click(); await warte();
  assert.equal(letzteZelle().noten[0].ton, 38);
  assert.equal(letzteZelle().noten.length, 1);
});

test('a key cell on a step in another octave keeps the octave; UP and DOWN write +12 and -12 and toggle back', async () => {
  await aufbau({ zelle: zelle16() });
  zelleBei('up', 0).click(); await warte();
  assert.equal(letzteZelle().noten[0].ton, 48);
  assert.ok(zelleBei('up', 0).classList.contains('an'));
  zelleBei('t4', 0).click(); await warte();
  assert.equal(letzteZelle().noten[0].ton, 52, 'key e in the upper octave');
  zelleBei('up', 0).click(); await warte();
  assert.equal(letzteZelle().noten[0].ton, 40, 'lit UP toggles back');
  zelleBei('down', 0).click(); await warte();
  assert.equal(letzteZelle().noten[0].ton, 28);
  assert.ok(zelleBei('down', 0).classList.contains('an'));
  zelleBei('up', 1).click(); await warte();
  assert.equal(zellPosts().length, 4, 'UP on a rest writes nothing');
});

test('ACCENT and SLIDE rows toggle the lane point of a note; SLIDE also lets the note before reach over; a rest has nothing to toggle', async () => {
  await aufbau({ zelle: zelle16({ noten: [note(0, 36), note(0.25, 38), note(1, 43)], huellkurven: zwei([0, 0.25, 1]) }) });
  zelleBei('acc', 0).click(); await warte();
  naehe(bahn(letzteZelle(), 25).punkte[0].wert, 1);
  assert.ok(zelleBei('acc', 0).classList.contains('an')); assert.equal(zelleBei('acc', 0).textContent, '●');
  zelleBei('slide', 1).click(); await warte();
  naehe(bahn(letzteZelle(), 26).punkte[1].wert, 1);
  naehe(letzteZelle().noten[0].laenge, 0.3125, 'the note before it is held over the start');
  zelleBei('acc', 0).click(); await warte();
  naehe(bahn(letzteZelle(), 25).punkte[0].wert, 0);
  const n = zellPosts().length;
  zelleBei('acc', 3).click(); await warte();
  assert.equal(zellPosts().length, n, 'a rest writes nothing');
  assert.equal(zellPosts().length, 3);
});

test('the GATE row switches a step between NOTE and REST; a rest takes its lane points with it, a note takes the pitch of the one before', async () => {
  await aufbau({ zelle: zelle16() });
  zelleBei('gate', 0).click(); await warte();
  let z = letzteZelle();
  assert.deepEqual(z.noten.map((n) => n.beat), [0.5, 1.5]);
  assert.ok(bahn(z, 25).punkte.every((q) => q.beat !== 0));
  zelleBei('gate', 4).click(); await warte();
  z = letzteZelle();
  assert.equal(z.noten.find((n) => n.beat === 1).ton, 43, 'a switched-on step takes the pitch of the note before');
  assert.equal(zelleBei('gate', 4).textContent, 'NOTE');
});

test('the editor of the selected step: gate in percent, LEGATO, the 13-key row sets the key and keeps the octave', async () => {
  await aufbau({ zelle: zelle16() });
  zelleBei('t0', 0).click();
  eins('input.rw-gate').value = '70'; eins('input.rw-gate').dispatch('change'); await warte();
  naehe(letzteZelle().noten[0].laenge, 0.175);
  eins('button.rw-legato').click(); await warte();
  naehe(letzteZelle().noten[0].laenge, 0.3125);
  assert.ok(eins('button.rw-legato').classList.contains('an'));
  alle('.rw-klavier button')[5].click(); await warte();
  assert.equal(letzteZelle().noten[0].ton, 41);
  eins('input.rw-gate').value = '500'; eins('input.rw-gate').dispatch('change'); await warte();
  naehe(letzteZelle().noten[0].laenge, 0.3125, 'clamped to 100');
  zelleBei('t0', 1).click(); await warte();
  assert.equal(eins('.rw-bearb-kopf').textContent, 'STEP 2');
});

test('the LOOP row shows the loop of a note with the outline over the covered steps; rests have no loop', async () => {
  await aufbau({ zelle: zelle16({ noten: [note(0, 36, { schleife: 4 }), note(2, 43, { schleife: 2 })], huellkurven: zwei([0, 2]) }) });
  assert.equal(zelleBei('schleife', 0).textContent, '4');
  assert.equal(zelleBei('schleife', 8).textContent, '2');
  assert.deepEqual(alle('[data-feld="schleife"] button.rw-zelle').filter((b) => b.classList.contains('deckt')).map((b) => Number(b.dataset.schritt)),
    [0, 1, 2, 3, 8, 9]);
  assert.ok(zelleBei('schleife', 0).classList.contains('rand-links') && zelleBei('schleife', 3).classList.contains('rand-rechts'));
  assert.equal(zelleBei('schleife', 0).disabled, false); assert.equal(zelleBei('schleife', 1).disabled, true);
});

test('with the loop switch off the LOOP row is dead and says why', async () => {
  const alt = { ...M.BEREIT };
  try {
    M.BEREIT.schleife = false;
    await aufbau({ zelle: zelle16() });
    assert.ok(alle('[data-feld="schleife"] button.rw-zelle').every((b) => b.disabled));
    assert.match(zelleBei('schleife', 0).title, /task|later|not yet/i);
    const n = zellPosts().length;
    zelleBei('schleife', 0).click(); await warte();
    assert.equal(zellPosts().length, n);
  } finally { Object.assign(M.BEREIT, alt); }
});

test('a click on the LOOP row cycles 0, 2, 3, 4, 8, 16 through the hook function', async () => {
  const alt = { ...M.BEREIT };
  try {
    await aufbau({ zelle: zelle16() });
    assert.ok(zelleBei('schleife', 0).disabled === false);
    assert.ok(zelleBei('schleife', 1).disabled === true, 'a rest has no loop');
    zelleBei('schleife', 0).click(); await warte();
    assert.equal(letzteZelle().noten[0].schleife, 2, 'the first value of the cycle');
    zelleBei('schleife', 0).click(); await warte();
    assert.equal(letzteZelle().noten[0].schleife, 3);
    for (let i = 0; i < 3; i++) { zelleBei('schleife', 0).click(); await warte(); }
    assert.equal(letzteZelle().noten[0].schleife, 16);
    zelleBei('schleife', 0).click(); await warte();
    assert.equal('schleife' in letzteZelle().noten[0], false, 'after 16 the field is gone again');
  } finally { Object.assign(M.BEREIT, alt); }
});

test('direction and length are cell fields (fwd is not stored; a shorter length drops notes and lane points beyond the end); '
  + 'swing is 0..50, written as 50 + 0.6 x', async () => {
  await aufbau({ zelle: zelle16(), stand: { swing: 56 } });
  assert.deepEqual(alle('select.rw-richtung option').map((o) => o.getAttribute('value')), ['fwd', 'bwd', 'rnd', 'pp', 'pp2']);
  assert.equal(eins('select.rw-len').value, '16');
  assert.equal(eins('input.rw-swing').value, '10');
  eins('select.rw-richtung').value = 'pp'; eins('select.rw-richtung').dispatch('change'); await warte();
  assert.equal(letzteZelle().richtung, 'pp');
  eins('select.rw-richtung').value = 'fwd'; eins('select.rw-richtung').dispatch('change'); await warte();
  assert.equal('richtung' in letzteZelle(), false);
  eins('select.rw-len').value = '4'; eins('select.rw-len').dispatch('change'); await warte();
  const z = letzteZelle();
  assert.equal(z.laenge_beats, 1);
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.5]);
  assert.ok(bahn(z, 25).punkte.every((q) => q.beat < 1));
  eins('input.rw-swing').value = '50'; eins('input.rw-swing').dispatch('change'); await warte();
  assert.deepEqual(befehlPosts().at(-1).koerper, { platz: 1, label: 'Swing', befehle: [{ befehl: 'maschine_aendern', platz: 1, swing: 80 }] });
});

test('RATE is the step grid of D24: it shows the cell, a change rewrites the cell (steps stay, beats follow)', async () => {
  await aufbau({ zelle: zelle16({ schritt: 0.5 }) });
  assert.deepEqual(alle('select.rw-rate option').map((o) => o.textContent), ['1/8', '1/16', '1/32', '1/16T']);
  assert.equal(eins('select.rw-rate').value, '0.5');
  assert.equal(eins('select.rw-rate').disabled, false);
  assert.equal(eins('select.rw-len').value, '8', 'length 4 beats at 1/8 is 8 steps');
  assert.equal(alle('[data-feld="gate"]')[0].querySelectorAll('button.rw-zelle').filter((b) => !b.disabled).length, 8);
  await aufbau({ zelle: zelle16() });
  assert.equal(eins('select.rw-rate').value, '0.25');
  eins('select.rw-rate').value = '0.125'; eins('select.rw-rate').dispatch('change'); await warte();
  const z = letzteZelle();
  assert.equal(z.schritt, 0.125); assert.equal(z.laenge_beats, 2); assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.25, 0.75]);
  eins('select.rw-rate').value = '0.25'; eins('select.rw-rate').dispatch('change'); await warte();
  assert.equal('schritt' in letzteZelle(), false); assert.equal(letzteZelle().laenge_beats, 4);
});

test('the length is a choice of 4, 8, 16, 32 steps; at 1/16T it is 6, 12, 24, 48 (the server takes multiples of three there); other lengths show disabled', async () => {
  const wahl = () => alle('select.rw-len option').map((o) => [o.getAttribute('value'), o.disabled === true]);
  const waehle = async (n) => { eins('select.rw-len').value = String(n); eins('select.rw-len').dispatch('change'); await warte(); };
  await aufbau({ zelle: zelle16() });
  assert.equal(alle('input.rw-len').length, 0, 'no number field');
  assert.deepEqual(wahl(), [['4', false], ['8', false], ['16', false], ['32', false]]);
  const n0 = zellPosts().length;
  for (const frei of ['3', '12', '64', '']) await waehle(frei);
  assert.equal(zellPosts().length, n0, 'a value outside the choice writes nothing');
  await waehle(32); assert.equal(letzteZelle().laenge_beats, 8);
  // 1/32: all four are valid (granule of two steps)
  await aufbau({ zelle: zelle16({ schritt: 0.125, laenge_beats: 2 }) });
  assert.deepEqual(wahl(), [['4', false], ['8', false], ['16', false], ['32', false]]);
  await waehle(4); assert.equal(letzteZelle().laenge_beats, 0.5);
  // 1/16T: 6, 12, 24, 48 steps = 1, 2, 4, 8 beats
  await aufbau({ zelle: zelle16({ schritt: 1 / 6, laenge_beats: 4 }) });
  assert.deepEqual(wahl(), [['6', false], ['12', false], ['24', false], ['48', false]]);
  assert.equal(eins('select.rw-len').value, '24');
  await waehle(12); assert.equal(letzteZelle().laenge_beats, 2); assert.equal(M.zellenLaenge(letzteZelle()), 12);
  await waehle(4); assert.equal(M.zellenLaenge(letzteZelle()), 12, '4 is not offered at 1/16T and writes nothing');
  // a length from before (3 beats at 1/16 = 12 steps) is shown, not offered
  await aufbau({ zelle: zelle16({ laenge_beats: 3 }) });
  assert.equal(eins('select.rw-len').value, '12');
  assert.deepEqual(wahl(), [['4', false], ['8', false], ['12', true], ['16', false], ['32', false]]);
});

test('RATE keeps the length inside the choice: 1/16 to 1/16T moves 4, 8, 16, 32 to 6, 12, 24, 48 (and back to the same place of the choice, unless notes stand behind it); a foreign length takes the old rounding', () => {
  const zelle = (n) => ({ id: 'c', name: 'c', farbe: 1, art: 'midi', laenge_beats: n / 4, noten: [] });
  for (const [a, b, zurueck] of [[4, 6, 4], [8, 12, 8], [16, 24, 16], [32, 48, 32]]) {
    const sechstel = M.rateSetzen(zelle(a), 1 / 6);
    assert.equal(M.zellenLaenge(sechstel), b, `${a} -> ${b} at 1/16T`);
    assert.equal(M.zellenLaenge(M.rateSetzen(sechstel, 0.25)), zurueck, `${b} back: the same place of the choice, the same beats`);
  }
  // a note on step 21 of the 24 at 1/16T: back at 1/16 the length takes the next choice that holds it (32), the note stays
  const voll = { ...M.rateSetzen(zelle(16), 1 / 6) }; voll.noten = [{ id: 'n', beat: 20 / 6, ton: 36, vel: 100, laenge: 1 / 12 }];
  const zurueckVoll = M.rateSetzen(voll, 0.25);
  assert.equal(M.zellenLaenge(zurueckVoll), 32); assert.equal(zurueckVoll.noten.length, 1);
  assert.deepEqual([0.5, 0.25, 0.125].map((r) => M.laengenFuer(r)), [[4, 8, 16, 32], [4, 8, 16, 32], [4, 8, 16, 32]]);
  assert.deepEqual(M.laengenFuer(1 / 6), [6, 12, 24, 48]);
  assert.equal(M.zellenLaenge(M.rateSetzen(zelle(12), 1 / 6)), 12, 'a foreign length (12) keeps the old rule: next valid count');
  assert.equal(M.zellenLaenge(M.rateSetzen(zelle(32), 0.5)), 32);
});

test('CLEAR, COPY, PASTE, UNDO and REDO work', async () => {
  await aufbau({ zelle: zelle16() });
  for (const k of ['leeren', 'kopieren', 'einfuegen', 'undo', 'redo']) assert.ok(eins(`button.rw-${k}`), k);
  assert.equal(eins('button.rw-undo').disabled, true, 'nothing to undo yet'); assert.equal(eins('button.rw-redo').disabled, true);
  assert.equal(eins('button.rw-einfuegen').disabled, true, 'nothing copied yet');
  zelleBei('gate', 0).click(); await warte();
  assert.equal(eins('button.rw-undo').disabled, false);
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0.5, 1.5]);
  eins('button.rw-undo').click(); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0, 0.5, 1.5], 'undo brings the note back');
  assert.ok(bahn(letzteZelle(), 25).punkte.some((q) => q.beat === 0));
  assert.equal(eins('button.rw-redo').disabled, false);
  eins('button.rw-redo').click(); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0.5, 1.5]);
  eins('button.rw-kopieren').click();
  assert.equal(eins('button.rw-einfuegen').disabled, false);
  eins('button.rw-leeren').click(); await warte();
  assert.deepEqual(mmusterPosts().at(-1).koerper, { platz: 1, aktion: 'leeren', muster: 1, spur: 1, nach_spur: 1 });
  eins('button.rw-einfuegen').click(); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0.5, 1.5], 'paste writes the copied cell into the edited pattern');
});

test('RANDOM and MUTATE post to the server routes with a mode, one undo step each, and keep the cell for the UNDO of the page', async () => {
  await aufbau({ zelle: zelle16() });
  assert.equal(eins('button.rw-zufall').textContent, 'RANDOM'); assert.equal(eins('button.rw-mutiere').textContent, 'MUTATE');
  assert.equal(eins('button.rw-zufall').disabled, false); assert.equal(eins('button.rw-mutiere').disabled, false, 'the cell has notes');
  assert.deepEqual(eins('select.rw-zufall-modus').children.map((o) => o.getAttribute('value')), ['noten', 'akzente', 'alles']);
  eins('select.rw-zufall-modus').value = 'akzente'; eins('button.rw-zufall').click(); await warte();
  const zp = attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zufall');
  assert.equal(zp.length, 1, 'one request');
  const kz = zp[0].koerper;
  assert.deepEqual({ ...kz, seed: typeof kz.seed }, { platz: 1, spur: 1, slot: 1, seed: 'number', modus: 'akzente' });
  assert.equal(eins('button.rw-undo').disabled, false, 'the cell before is kept for the UNDO of the page');
  eins('button.rw-mutiere').click(); await warte();
  const mp = attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/mutiere');
  assert.equal(mp.length, 1);
  eins('button.rw-undo').click(); await warte(); eins('button.rw-undo').click(); await warte();
  assert.equal(letzteZelle().noten.length, 3);
});

test('a selector of the STACK page and a BANDS page write the knob into the cell kit of the housing', async () => {
  await aufbau({ zelle: zelle16() });
  const wahl = eins('.rw-seite[data-seite="STACK"] [data-regler="k27"] select');
  wahl.value = '1'; wahl.dispatch('change'); await warte();
  assert.equal(letzteZelle().regler.k27, 1, 'Unison retrig: stage 1 of 2 is position 1');
  assert.equal(letzteZelle().noten.length, 3, 'the pattern stays');
  assert.equal(alle('.rw-seite[data-seite="BANDS"] .rl-baender').length, 1, 'BANDS is the page of task 22');
});

// Audit G2: RANDOM is drawn by the server; its answer names the cell, and what is recorded into it afterwards stays.
test('UNDO of RANDOM takes it back from the cell of the answer, and writes nothing over a note recorded afterwards', async () => {
  const alt = attrappe.antworten['POST /maschine/zufall'];
  attrappe.antworten['POST /maschine/zufall'] = () => {
    proj.spuren[0].mzellen[0] = zelle16({ noten: [note(1, 40)] });
    return { j: { ok: true, zellen: [{ spur: 1, slot: 1, zelle: structuredClone(proj.spuren[0].mzellen[0]) }] } };
  };
  try {
    for (const eingespielt of [[], [note(2, 52)]]) {
      await aufbau({ zelle: zelle16() });
      eins('button.rw-zufall').click(); await warte();
      proj.spuren[0].mzellen[0] = { ...proj.spuren[0].mzellen[0], noten: [note(1, 40), ...eingespielt] };
      haus.zeichne();
      eins('button.rw-undo').click(); await warte();
      assert.equal(zellPosts().length, eingespielt.length ? 0 : 1, `recorded ${eingespielt.length} note(s)`);
    }
  } finally { attrappe.antworten['POST /maschine/zufall'] = alt; }
});

test('the knob values of a cell stay when an edit is undone (undo reverts the pattern, not the hand knobs)', async () => {
  await aufbau({ zelle: zelle16({ regler: { k9: 0.3 } }) });
  zelleBei('gate', 0).click(); await warte();
  const k = alle('[data-regler="k9"] .knopf')[0];
  k.dispatch('pointerdown', { clientY: 200, pointerId: 1 }); k.dispatch('pointermove', { clientY: 170, pointerId: 1 }); k.dispatch('pointerup',
    { pointerId: 1 }); await warte();
  const gedreht = letzteZelle().regler.k9;
  eins('button.rw-undo').click(); await warte();
  naehe(letzteZelle().regler.k9, gedreht);
  assert.equal(letzteZelle().noten.length, 3);
});

// UNDO / REDO through pattern_history.js (shared with TAKT-16 and LOWLINE): the keys of the housing, the REC lock, a refused write
test('Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y undo and redo on the housing and stop the key; never in a field, never while REC is lit', async () => {
  await aufbau({ zelle: zelle16() });
  zelleBei('gate', 0).click(); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0.5, 1.5]);
  let stopp = 0;
  eins('button.rw-undo').dispatch('keydown', { key: 'z', ctrlKey: true, stopPropagation() { stopp++; } }); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0, 0.5, 1.5], 'Ctrl+Z undoes'); assert.ok(stopp >= 1, 'the key does not reach the project undo');
  eins('button.rw-undo').dispatch('keydown', { key: 'Z', ctrlKey: true, shiftKey: true }); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0.5, 1.5], 'Ctrl+Shift+Z redoes');
  eins('button.rw-undo').dispatch('keydown', { key: 'z', ctrlKey: true }); await warte();
  eins('button.rw-undo').dispatch('keydown', { key: 'y', ctrlKey: true }); await warte();
  assert.deepEqual(letzteZelle().noten.map((n) => n.beat), [0.5, 1.5], 'Ctrl+Y redoes');
  const n0 = zellPosts().length;
  const feldEl = alle('input')[0];
  if (feldEl) { feldEl.dispatch('keydown', { key: 'z', ctrlKey: true }); await warte(); assert.equal(zellPosts().length, n0, 'not in an input field'); }
  stand.spuren[0].aufnahme = { modus: 'overdub', offen: 0, schritte: 0 }; haus.zeichne();
  eins('button.rw-undo').dispatch('keydown', { key: 'z', ctrlKey: true }); await warte();
  assert.equal(zellPosts().length, n0, 'REC lit: the key does nothing');
});

test('a refused write leaves no undo step; the history ends with a pattern change (RAWLINE keeps one cell)', async () => {
  await aufbau({ zelle: zelle16() });
  attrappe.antworten['POST /maschine/zelle'] = () => ({ code: 409, j: { ok: false, fehler: 'x', text: 'refused' } });
  try {
    zelleBei('gate', 0).click(); await warte();
    assert.equal(eins('button.rw-undo').disabled, true, 'a refused write is no step');
  } finally { attrappe.antworten['POST /maschine/zelle'] = () => ({ j: { ok: true } }); }
  zelleBei('gate', 0).click(); await warte();
  assert.equal(eins('button.rw-undo').disabled, false);
  haus.schliesse();
  await aufbau({ zelle: zelle16() });
  assert.equal(eins('button.rw-undo').disabled, true, 'a new housing starts without a history');
});

test('the pass limit of 256 beats is shown before the server refuses', async () => {
  await aufbau({ zelle: zelle16() });
  assert.equal(eins('.rw-passgrenze').hidden, true);
  await aufbau({ zelle: zelle16({ laenge_beats: 16, richtung: 'pp2', tempo_faktor: 0.1 }) });
  assert.equal(eins('.rw-passgrenze').hidden, false);
  assert.match(eins('.rw-passgrenze').textContent, /256/);
});

test('FOLLOW lets the housing edit the pattern that plays; a pinned pattern wins while FOLLOW is off', async () => {
  const lauf = { muster: 3, ab_beat: 0, wartend: null, durchlauf: 0 };
  await aufbau({ zelle: zelle16(), spurExtra: { lauf } });
  eins('button.rw-folge').click(); haus.zeichne();
  assert.ok(eins('button.rw-folge').classList.contains('an'));
  zelleBei('gate', 0).click(); await warte();
  assert.equal(zellPosts().at(-1).koerper.slot, 3, 'the playing pattern is edited');
  eins('button.rw-folge').click(); haus.zeichne();
  assert.ok(!eins('button.rw-folge').classList.contains('an'));
  seite.gewaehlt = 5; haus.zeichne();   // a key of the frame pinned pattern 5 (the one row of pattern keys is the frame's)
  zelleBei('gate', 0).click(); await warte();
  assert.equal(zellPosts().at(-1).koerper.slot, 5, 'the pinned pattern is edited while FOLLOW is off');
});

test('the running light of the pass: the cell of the playing pattern lights the step, also with a step size of the cell', async () => {
  const lauf = { muster: 1, ab_beat: 0, wartend: null, durchlauf: 0 };
  const an = () => alle('[data-feld="gate"] button.rw-zelle').filter((b) => b.classList.contains('lauf')).map((b) => Number(b.dataset.schritt));
  await aufbau({ zelle: { ...zelle16(), richtung: 'bwd' }, spurExtra: { lauf } });
  beatJetzt = 0.5; haus.zeichne();
  assert.deepEqual(an(), [13]);
  await aufbau({ zelle: { ...zelle16(), richtung: 'pp2' }, spurExtra: { lauf } });
  beatJetzt = 4; haus.zeichne();
  assert.deepEqual(an(), [15]);
  await aufbau({ zelle: zelle16({ schritt: 0.5 }), spurExtra: { lauf } });
  beatJetzt = 1.2; haus.zeichne();
  assert.deepEqual(an(), [2]);
  await aufbau({ zelle: zelle16(), spurExtra: { lauf: { ...lauf, muster: 2 } } });
  beatJetzt = 4; haus.zeichne();
  assert.deepEqual(an(), []);
  assert.ok(eins('.rw-titel').classList.contains('rw-spielt') === false);
  await aufbau({ zelle: zelle16(), spurExtra: { lauf } });
  assert.ok(eins('.rw-titel').classList.contains('rw-spielt'), 'the play display lights while a pattern runs');
});

test('four pages of 16 steps for a cell of 64; a cell of more says that more is kept', async () => {
  await aufbau({ zelle: zelle16({ laenge_beats: 16, noten: [note(0, 36), note(9, 43)], huellkurven: zwei([0, 9]) }) });
  assert.deepEqual(alle('button.rw-seite-taste').map((b) => b.disabled), [false, false, false, false]);
  assert.equal(alle('[data-feld="gate"] button.rw-zelle').length, 64, 'the default range "all" shows the whole pattern');
  eins('button[data-ma-bereich="2"]').click();
  assert.equal(alle('[data-feld="gate"] button.rw-zelle').length, 32, '2 bars: 32 steps side by side');
  eins('button[data-ma-bereich="1"]').click();
  assert.equal(alle('[data-feld="gate"] button.rw-zelle').length, 16);
  assert.ok(!zelleBei('t0', 0).disabled);
  alle('button.rw-seite-taste')[2].click();
  assert.ok(zelleBei('t7', 36), 'page 3 shows steps 33..48');
  assert.ok(zelleBei('t7', 36).classList.contains('an'));
  await aufbau({ zelle: zelle16({ laenge_beats: 40 }) });
  assert.equal(eins('.rw-hinweis').hidden, false);
});

test('the strip of the track and the master are there; the housing closes clean', async () => {
  await aufbau();
  assert.equal(alle('.rw-streifen [data-kz]').length > 0, true);
  assert.equal(alle('.kz-master').length, 1);
  const w = eins('.rw-gehaeuse');
  haus.schliesse();
  assert.ok(w.parent === null);
  haus = null;
});

// ---------- the server takes what the page writes ----------
test('the cells the page writes pass the server check: steps with loop, accent and slide at every step rate, shortened, with a pass of every direction', () => {
  const live = livePlayer([{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }], 'live');
  const p = fuehreListeAus(live, [{ befehl: 'maschine_neu', platz: 1, typ: 'rawline' }]).projekt;
  const spurId = p.spuren.find((x) => x.mzellen).id;
  const setze = (z) => fuehreListeAus(p, [{ befehl: 'maschine_zelle_setzen', spur_id: spurId, slot: 1, zelle: z }]).projekt;
  const ohneId = (z) => ({ ...z, id: undefined, noten: z.noten.map(({ id, ...n }) => n) });
  let s = M.schritteAusZelle(null, 16);
  s = M.setzeSchritt(s, 0, { an: true, ton: 43 }); s = M.setzeSchritt(s, 1, { an: true, acc: 1 }); s = M.setzeSchritt(s, 2, { an: true, slide: 1 });
  s = M.schleifeSetzen(s, 4, 4) ?? M.setzeSchritt(s, 4, { an: true, schleife: 4 });
  s = M.setzeSchritt(s, 8, { an: true, schleife: 3 });
  const basis = M.zelleAusSchritten(s, null, { name: 'P1', farbe: 0 });
  setze(ohneId(basis));
  for (const rate of [0.5, 0.125, 1 / 6, 0.25]) {
    const z = M.rateSetzen(basis, rate);
    assert.ok(z, `rate ${rate}`);
    setze(ohneId(z));
    setze(ohneId(M.kuerze(z, 6)));
    for (const richtung of ['bwd', 'pp', 'pp2']) setze(ohneId({ ...z, richtung }));
  }
});

// ---------- BANDS in the housing: a gesture of several knobs is ONE cell write = ONE undo step of the project ----------
test('BANDS: GENERATE, INIT and the page UNDO / REDO each write the cell once (not once per knob)', async () => {
  await aufbau({ zelle: zelle16() });
  const taste = (k) => eins(`.rl-baender-tasten .${k}`);
  const vor = () => zellPosts().length;
  taste('rl-gen').click(); await warte();
  assert.equal(vor(), 1, 'GENERATE: one write');
  const reglerGen = letzteZelle().regler;
  for (const nr of [52, 53, 56, 57, 58, 59, 60, 61]) assert.ok(`k${nr}` in reglerGen, `k${nr} is in the same write`);
  taste('rl-init').click(); await warte();
  assert.equal(vor(), 2, 'INIT: one write for the 13 band values');
  assert.ok(Object.keys(letzteZelle().regler).filter((k) => /^k(5[2-9]|6[0-4])$/.test(k)).length === 13);
  taste('rl-undo').click(); await warte();
  assert.equal(vor(), 3, 'UNDO: one write');
  taste('rl-redo').click(); await warte();
  assert.equal(vor(), 4, 'REDO: one write');
});

// ---------- MIDI out and in ----------
const midiPosts = (pfad) => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === pfad);
test('MIDI OUT posts the pattern to /maschine/midi_hinaus and shows the file that was written', async () => {
  attrappe.antworten['POST /maschine/midi_hinaus'] = () => ({ j: { ok: true, ordner: 'maschine-midi', datei: 'm1-1-1-P1.mid', noten: 3, bytes: 120 } });
  await aufbau({ zelle: zelle16() });
  assert.equal(eins('.rw-midi-aus').disabled, false); assert.equal(eins('.rw-midi-ein').disabled, false);
  eins('.rw-midi-aus').click(); await warte(); haus.zeichne();
  assert.deepEqual(midiPosts('/maschine/midi_hinaus').map((a) => a.koerper), [{ platz: 1, spur: 1, slot: 1 }]);
  assert.match(eins('.rw-midi-status').textContent, /maschine-midi\/m1-1-1-P1\.mid/);
  assert.match(eins('.rw-midi-status').textContent, /3 notes/);
  await aufbau();   // an empty pattern has nothing to send
  assert.equal(eins('.rw-midi-aus').disabled, true);
});

test('MIDI IN: a dropped or picked file goes to /maschine/midi_herein as base64, one request, the pattern of the page can be taken back', async () => {
  attrappe.antworten['POST /maschine/midi_herein'] = () => ({ j: { ok: true } });
  await aufbau({ zelle: zelle16() });
  const bytes = Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6]);
  await haus.midiHerein({ name: 'riff.mid', arrayBuffer: async () => bytes.buffer });
  const p = midiPosts('/maschine/midi_herein');
  assert.equal(p.length, 1);
  assert.deepEqual(p[0].koerper, { platz: 1, spur: 1, slot: 1, daten_b64: 'TVRoZAAAAAY=', name: 'riff.mid' });
  eins('.rw-midi-ein').click();   // the picker opens (a file input of the page)
  assert.ok(eins('input.rw-midi-datei'), 'the file picker');
  assert.equal(eins('input.rw-midi-datei').getAttribute('type'), 'file');
  await haus.midiHerein({ name: 'leer.mid', arrayBuffer: async () => new ArrayBuffer(0) });
  assert.equal(midiPosts('/maschine/midi_herein').length, 1, 'an empty file is refused before it is sent');
});

test('a touch on the housing makes its track the controller focus; the head carries the track id for the CTL mark', async () => {
  await aufbau();
  wurzelKnoten.querySelectorAll('.rw-gehaeuse')[0].dispatch('pointerdown', { pointerId: 1 });
  assert.deepEqual(fokusIds, ['s1']);
  assert.equal(wurzelKnoten.querySelectorAll('.rw-kopf')[0].dataset.ctlSpuren, 's1');
});
