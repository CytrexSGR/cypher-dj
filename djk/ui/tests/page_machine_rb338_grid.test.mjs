// S-FEIN F3, GRID choice of the RB-338 unit: a select `1/16 | 1/32` next to STEPS, the time fixed, a locked option with its reason, REC locks it,
// 1/32 step keys and pages. Runs the real face on the DOM stand-in with the real write chain; fake routes answer.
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
    'POST /maschine/start': () => ({ j: { ok: true } }), 'POST /maschine/aufnahme': () => ({ j: { ok: true } }),
    'POST /maschine/note': () => ({ j: { ok: true, aufgenommen: true } }), 'POST /maschine/aufnahme_zurueck': () => ({ j: { ok: true } }) } });
  ({ baueRbFace, tonName } = await import('../public/maschine/rb338.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});

const gridWerte = () => alle('select.rb-grid option').map((o) => [o.getAttribute('value'), o.disabled === true, o.title ?? '']);
const waehleGrid = async (w) => { const f = eins('select.rb-grid'); f.value = String(w); f.dispatch('change'); await warte(); };
const zelle1_16 = (extra = {}) => ({ id: 'z1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten: [
  { id: 'n0', ton: 36, vel: 100, beat: 0, laenge: 0.125 }, { id: 'n1', ton: 43, vel: 127, beat: 0.5, laenge: 0.3125 }, { id: 'n2', ton: 45, vel: 100, beat: 1.5, laenge: 0.125 }], ...extra });

test('the GRID select shows 1/16 for a cell without `schritt`, both options free for a 16-step cell', async () => {
  await aufbau({ zelle: zelle1_16() });
  assert.equal(alle('select.rb-grid').length, 1);
  assert.equal(eins('select.rb-grid').value, '0.25');
  assert.deepEqual(gridWerte().map(([v, g]) => [v, g]), [['0.25', false], ['0.125', false]]);
  assert.equal(eins('select.rb-grid').disabled, false);
});

test('GRID 1/32 writes ONE cell: `schritt` 0.125, the same 4 beats, the notes where they were; the unit shows 32 steps on 2 pages', async () => {
  await aufbau({ zelle: zelle1_16() });
  await waehleGrid(0.125);
  assert.equal(posts().length, 1);
  const z = posts()[0].koerper.zelle;
  assert.equal(z.schritt, 0.125); assert.equal(z.laenge_beats, 4);
  assert.deepEqual(z.noten.map((n) => [n.beat, n.vel]), [[0, 100], [0.5, 127], [1.5, 100]]);
  assert.equal(eins('select.rb-len').value, '32', 'STEPS now counts 32 steps');
  assert.equal(eins('select.rb-grid').value, '0.125');
  assert.equal(alle('button.rb-schritt').length, 32, 'the window "all" shows the 32 keys');
  assert.equal(alle('button.rb-seite').length, 2, 'two pages of 16 steps');
  assert.equal(eins('span.rb-seiten').hidden, false);
});

test('GRID back to 1/16 writes a cell without `schritt` again (no note at an odd 1/32 step)', async () => {
  await aufbau({ zelle: zelle1_16() });
  await waehleGrid(0.125);
  await waehleGrid(0.25);
  assert.equal(posts().length, 2);
  const z = posts()[1].koerper.zelle;
  assert.equal('schritt' in z, false); assert.equal(z.laenge_beats, 4);
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.5, 1.5]);
  assert.equal(eins('select.rb-len').value, '16');
});

test('a 32-step 1/16 cell cannot go to 1/32 (4 beats at most): the option is locked with the reason and writes nothing', async () => {
  await aufbau({ zelle: zelle1_16({ laenge_beats: 8 }) });
  const [, [w, gesperrt, titel]] = gridWerte();
  assert.equal(w, '0.125'); assert.equal(gesperrt, true); assert.ok(titel.length > 5, `reason: ${titel}`);
  await waehleGrid(0.125);
  assert.equal(posts().length, 0);
});

test('a 1/32 cell with a note on an odd step has 1/16 locked: nothing is rounded', async () => {
  await aufbau({ zelle: { ...zelle1_16(), schritt: 0.125, noten: [{ id: 'n0', ton: 36, vel: 100, beat: 0.125, laenge: 0.0625 }, { id: 'n1', ton: 40, vel: 100, beat: 0.5, laenge: 0.0625 }] } });
  assert.equal(eins('select.rb-grid').value, '0.125');
  const [[, g16, t16]] = gridWerte();
  assert.equal(g16, true); assert.ok(t16.length > 5);
  await waehleGrid(0.25);
  assert.equal(posts().length, 0);
});

test('a foreign step (1/8) shows as one more locked option and is never written back', async () => {
  await aufbau({ zelle: zelle1_16({ schritt: 0.5, laenge_beats: 4 }) });
  const werte = gridWerte();
  assert.ok(werte.some(([v, g]) => v === '0.5' && g === true));
  assert.equal(eins('select.rb-grid').value, '0.5');
  await waehleGrid(0.5);
  assert.equal(posts().length, 0);
});

test('a 1/32 cell: a key on step 3 writes a note at beat 0.375 with the gate of half a 1/32 step; the last step is beat 3.875', async () => {
  await aufbau({ zelle: { ...zelle1_16(), schritt: 0.125, noten: [] } });
  assert.equal(alle('button.rb-schritt').length, 32);
  schritt(3).click();
  eins('button.rb-taste[data-taste="4"]').click(); await warte();
  let p = notenPosts();
  assert.equal(p.length, 1);
  const n = p[0].koerper.dazu[0];
  assert.equal(n.ton, 40); assert.equal(n.beat, 0.375); assert.equal(n.laenge, 0.0625);
  assert.equal(nach(0).schritt, 0.125, 'the diff keeps the step of the cell');
  schritt(31).click();
  eins('button.rb-taste[data-taste="0"]').click(); await warte();
  p = notenPosts();
  assert.equal(p[1].koerper.dazu[0].beat, 3.875);
  assert.equal(schritt(3).querySelectorAll('.rb-name')[0].textContent, 'e1', 'drawn from the project after the write');
});

test('beat marks follow the step: 1/16 marks the bar on 0 and the beats on 4, 8, 12; 1/32 marks the bar on 0, the beats every 8 and the eighths on 4', async () => {
  const klassen = () => alle('button.rb-schritt').map((b) => (b.classList.contains('takt') ? 'T' : b.classList.contains('viertel') ? 'V' : b.classList.contains('achtel') ? 'A' : '-')).join('');
  await aufbau({ zelle: zelle1_16() });
  assert.equal(klassen(), 'T---V---V---V---');
  await aufbau({ zelle: { ...zelle1_16(), schritt: 0.125 } });
  assert.equal(klassen(), 'T---A---V---A---V---A---V---A---');
});

test('an empty pattern slot: GRID 1/32 writes an empty 4-beat cell with `schritt`', async () => {
  await aufbau({ zelle: null });
  await waehleGrid(0.125);
  assert.equal(posts().length, 1);
  const z = posts()[0].koerper.zelle;
  assert.equal(z.schritt, 0.125); assert.equal(z.laenge_beats, 4); assert.deepEqual(z.noten, []);
});

test('REC locks the GRID select like STEPS: disabled while recording, nothing written, free again after', async () => {
  await aufbau({ zelle: zelle1_16(), werte: {} });
  stand.spuren[0].aufnahme = { modus: 'overdub', offen: 0, schritte: 0 }; face.zeichne();
  assert.equal(eins('select.rb-grid').disabled, true);
  await waehleGrid(0.125);
  assert.equal(posts().length, 0);
  delete stand.spuren[0].aufnahme; face.zeichne();
  assert.equal(eins('select.rb-grid').disabled, false);
});
