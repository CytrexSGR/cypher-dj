// S-FEIN F2, TAKT face: the GRID choice of a track (1/16 | 1/32) next to LEN and SPEED, the time kept on a switch, locked options with a title,
// 32 steps over two pages on 1/32, a trig on step * 0.125 beat, the beat marks of the keys, euclid over the steps of the cell.
// Runs the real face on the DOM stand-in with the real write chain. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';
import { verfeinere } from '../public/maschine/schritt_grid.js';

let baueTaktFace, neuerSchreiber, proj, stand, face, wurzelKnoten, meldungen, recAn;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const zellenPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
const notenPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/noten');
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const trig = (i) => alle('button.tk-trig')[i];
const punkt = (s) => alle('button.tk-seite')[s];
const grid = () => eins('select.tk-grid');
const optionen = () => grid().children;
const druecke = (b) => { b.dispatch('pointerdown', {}); b.dispatch('pointerup', {}); };
const N = (beat, extra = {}) => ({ id: `n${beat}`, ton: 60, vel: 100, beat, laenge: 0.25, ...extra });
const projZelle = () => proj.spuren[2].mzellen[0];
const bei = (z, b) => (z.noten ?? []).filter((n) => Math.abs(n.beat - b) < 1e-9);
const waehleGrid = async (sb) => { grid().value = String(sb); grid().dispatch('change'); await warte(); };

async function aufbau({ zelle = null, swing } = {}) {
  face?.schliesse();
  const spuren = [1, 2, 3, 4].map((nr) => ({ id: `s${nr}`, nr, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null) }));
  spuren[2].mzellen[0] = zelle;
  proj = { spuren };
  stand = { gruppe_id: 'g1', typ: 'takt16', raster: 'takt', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 }, ...(swing !== undefined ? { swing } : {}) };
  meldungen = []; recAn = false;
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: 'takt16', projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => 3, sende: schreiber.sende,
    melde: (t, fehler) => meldungen.push({ t, fehler }), beat: () => 0, bpm: () => 124, rec: () => (recAn ? { druck() {}, los() {} } : null) };
  face = baueTaktFace(wurzelKnoten, ctx);
  face.zeichne();
}
// like the server: the accepted cell lands in the project of the track
function serverNimmtAn(k) {
  proj.spuren[k.spur - 1].mzellen[k.slot - 1] = { ...k.zelle, id: k.zelle.id ?? 'neu' };
  return { j: { ok: true } };
}
let neueId = 500;
function serverNotenDiff(k) {
  const spur = proj.spuren[k.spur - 1], alt = spur.mzellen[k.slot - 1];
  const raus = new Set(k.weg ?? []);
  spur.mzellen[k.slot - 1] = { ...alt, noten: alt.noten.filter((n) => !raus.has(n.id)).concat((k.dazu ?? []).map((n) => ({ ...n, id: `n${neueId++}` }))) };
  return { j: { ok: true, rev: 1, zellen: [{ spur: k.spur, slot: k.slot, zelle: structuredClone(spur.mzellen[k.slot - 1]) }] } };
}
const zelle = (extra = {}) => ({ id: 'z1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten: [N(0), N(0.5)], ...extra });

before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/zelle': (k) => serverNimmtAn(k), 'POST /maschine/noten': (k) => serverNotenDiff(k) } });
  ({ baueTaktFace } = await import('../public/maschine/bar.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});

test('GRID sits next to LEN and SPEED: 1/16 and 1/32, 1/16 chosen for a cell without schritt; the head shows nothing extra at 1/16', async () => {
  await aufbau({ zelle: zelle() });
  assert.deepEqual(alle('.tk-feld-name').map((n) => n.textContent).slice(0, 3), ['LEN', 'GRID', 'SPEED']);
  assert.deepEqual([...optionen()].map((o) => o.textContent), ['1/16', '1/32']);
  assert.equal(grid().value, '0.25');
  assert.ok([...optionen()].every((o) => !o.disabled), 'a 4 beat track with plain notes can go to 1/32');
  assert.equal(eins('.tk-kopf').textContent, 'A01TAKT-16BAR124 BPM', 'the head is as before at 1/16');
  assert.equal(alle('button.tk-seite').filter((b) => !b.disabled).length, 1);
});

test('1/16 -> 1/32 keeps the time: one whole-cell write with schritt 0.125, same beats and length, 32 steps over two pages, the head says 1/32', async () => {
  await aufbau({ zelle: zelle() });
  await waehleGrid(0.125);
  assert.equal(zellenPosts().length, 1);
  const z = zellenPosts()[0].koerper.zelle;
  assert.equal(z.schritt, 0.125);
  assert.equal(z.laenge_beats, 4);
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.5]);
  assert.equal(grid().value, '0.125');
  assert.deepEqual(alle('button.tk-seite').map((b) => !b.disabled), [true, true, false, false, false, false, false, false]);
  assert.ok(trig(0).classList.contains('an'));
  assert.ok(trig(4).classList.contains('an'), 'beat 0.5 is 1/32 step 4');
  assert.ok(!trig(2).classList.contains('an'));
  assert.equal(eins('.tk-kopf-grid').textContent, '1/32');
  assert.equal(grid().title, 'Step grid of the track: 1/16 or 1/32. The time stays, only the steps are split or joined');
});

test('on a 1/32 track a click on key 3 writes beat 0.375 with one 1/32 step of length; a second click clears it; page 2 starts at step 17', async () => {
  await aufbau({ zelle: zelle({ schritt: 0.125, noten: [] }) });
  druecke(trig(3)); await warte();
  assert.equal(notenPosts().length, 1);
  const n = bei(projZelle(), 0.375);
  assert.equal(n.length, 1);
  assert.deepEqual({ ton: n[0].ton, vel: n[0].vel, laenge: n[0].laenge }, { ton: 60, vel: 100, laenge: 0.125 });
  assert.ok(trig(3).classList.contains('an'));
  druecke(trig(3)); await warte();
  assert.equal(bei(projZelle(), 0.375).length, 0);
  punkt(1).click();
  assert.equal(trig(0).dataset.nr, '16');
  druecke(trig(15)); await warte();
  assert.equal(bei(projZelle(), 31 * 0.125).length, 1, 'the last step of 4 beats is beat 3.875');
});

test('a 1/16 track still writes beat 0.25 with length 0.25 (bit-equal to before)', async () => {
  await aufbau({ zelle: zelle({ noten: [] }) });
  druecke(trig(1)); await warte();
  const n = bei(projZelle(), 0.25);
  assert.equal(n.length, 1);
  assert.equal(n[0].laenge, 0.25);
});

test('1/32 -> 1/16 with notes on even 1/32 steps goes back, the beats stay and `schritt` leaves the cell', async () => {
  await aufbau({ zelle: zelle({ schritt: 0.125, noten: [N(0, { laenge: 0.125 }), N(0.25, { laenge: 0.125 }), N(1.5, { laenge: 0.125 })] }) });
  assert.ok(![...optionen()].some((o) => o.disabled));
  await waehleGrid(0.25);
  const z = zellenPosts()[0].koerper.zelle;
  assert.ok(!('schritt' in z));
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 0.25, 1.5]);
  assert.equal(z.laenge_beats, 4);
  assert.equal(eins('.tk-kopf-grid').textContent, '');
});

test('locked options: 1/16 stays disabled with its reason while a 1/32 note exists; a forced change writes nothing and says why', async () => {
  await aufbau({ zelle: zelle({ schritt: 0.125, noten: [N(0.125, { laenge: 0.125 })] }) });
  const o16 = [...optionen()].find((o) => o.value === '0.25');
  assert.ok(o16.disabled);
  assert.equal(o16.title, '1/32 notes present');
  await waehleGrid(0.25);
  assert.equal(zellenPosts().length, 0);
  assert.deepEqual(meldungen, [{ t: '1/32 notes present', fehler: true }]);
  assert.equal(grid().value, '0.125', 'the select shows the real grid again');
});

test('locked options: a 1/16 track of 8 beats cannot go to 1/32 (too long), short 1/32 cannot go to 1/16, euclid blocks both ways', async () => {
  await aufbau({ zelle: zelle({ laenge_beats: 8 }) });
  const o32 = [...optionen()].find((o) => o.value === '0.125');
  assert.ok(o32.disabled);
  assert.equal(o32.title, 'Too long for 1/32: shorten to 16 steps first');
  await aufbau({ zelle: zelle({ schritt: 0.125, laenge_beats: 0.5, noten: [] }) });
  assert.equal([...optionen()].find((o) => o.value === '0.25').title, 'Too short for 1/16');
  await aufbau({ zelle: zelle({ zeilen: { 60: { euklid: { p1: 4, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } } }) });
  assert.equal([...optionen()].find((o) => o.value === '0.125').title, 'Not with a euclid row');
});

test('a pattern that has another step from outside (1/8) shows it as one more disabled option and offers no switch', async () => {
  await aufbau({ zelle: zelle({ schritt: 0.5, noten: [N(0, { laenge: 0.5 })] }) });
  assert.deepEqual([...optionen()].map((o) => o.textContent), ['1/8', '1/16', '1/32']);
  assert.equal(grid().value, '0.5');
  assert.deepEqual([...optionen()].filter((o) => !o.disabled).map((o) => o.value), ['0.5'], 'only the current step stays enabled: no switch to 1/16 or 1/32 is offered');
  assert.equal(eins('.tk-kopf-grid').textContent, '1/8');
  assert.equal(alle('button.tk-trig').filter((b) => !b.disabled).length, 8, 'drawn in its own step: 8 steps over 4 beats');
});

test('GRID is locked while REC is lit, like LEN and SPEED', async () => {
  await aufbau({ zelle: zelle() });
  recAn = true; face.zeichne();
  assert.ok(grid().disabled);
  assert.equal(grid().title, 'Stop REC to change the grid');
  await waehleGrid(0.125);
  assert.equal(zellenPosts().length, 0);
  recAn = false; face.zeichne();
  assert.ok(!grid().disabled);
});

test('an empty pattern slot takes 1/32 at once: a fresh 4 beat cell with schritt 0.125 (32 steps)', async () => {
  await aufbau({ zelle: null });
  assert.equal(grid().value, '0.25');
  await waehleGrid(0.125);
  const z = zellenPosts()[0].koerper.zelle;
  assert.deepEqual({ schritt: z.schritt, laenge_beats: z.laenge_beats, noten: z.noten }, { schritt: 0.125, laenge_beats: 4, noten: [] });
  assert.deepEqual(alle('button.tk-seite').filter((b) => !b.disabled).length, 2);
});

test('the grid switch uses the swing of the machine for notes that have to move, and one UNDO step takes it back', async () => {
  const z0 = zelle({ noten: [N(0.25, { versatz: 90 }), N(1)] });
  const mit66 = verfeinere(z0, 66).zelle, mit50 = verfeinere(z0, 50).zelle;
  assert.notDeepEqual(mit66.noten, mit50.noten, 'the case is one where the swing matters');
  await aufbau({ zelle: z0, swing: 66 });
  await waehleGrid(0.125);
  assert.deepEqual(zellenPosts()[0].koerper.zelle.noten, mit66.noten);
  face.zurueck(); await warte();
  assert.equal(zellenPosts().at(-1).koerper.zelle.schritt, undefined, 'UNDO restores the cell before the switch');
  assert.deepEqual(zellenPosts().at(-1).koerper.zelle.noten, z0.noten);
});

test('LEN on a 1/32 track counts 1/32 steps: 16 steps = 2 beats, notes behind the new end go', async () => {
  await aufbau({ zelle: zelle({ schritt: 0.125, noten: [N(0, { laenge: 0.125 }), N(1.5, { laenge: 0.125 })] }) });
  const len = eins('select.tk-len');
  assert.equal(len.value, '32');
  assert.ok(len.title.includes('1/32'), 'the title names the 4 beat limit');
  len.value = '16'; len.dispatch('change'); await warte();
  const z = zellenPosts()[0].koerper.zelle;
  assert.equal(z.laenge_beats, 2);
  assert.equal(z.schritt, 0.125);
  assert.deepEqual(z.noten.map((n) => n.beat), [0, 1.5]);
  len.value = '8'; len.dispatch('change'); await warte();
  const z2 = zellenPosts().at(-1).koerper.zelle;
  assert.equal(z2.laenge_beats, 1);
  assert.deepEqual(z2.noten.map((n) => n.beat), [0], 'beat 1.5 is behind the end of 1 beat');
});

test('the trig keys carry the beat marks: every 4th key at 1/16, every 8th at 1/32 with the eighths between', async () => {
  const marken = () => alle('button.tk-trig').map((b) => ['takt', 'viertel', 'achtel'].find((m) => b.classList.contains(`tk-${m}`)) ?? '');
  await aufbau({ zelle: zelle() });
  assert.deepEqual(marken().map((m, i) => (m ? `${i}:${m}` : '')).filter(Boolean), ['0:takt', '4:viertel', '8:viertel', '12:viertel']);
  await aufbau({ zelle: zelle({ schritt: 0.125 }) });
  assert.deepEqual(marken().map((m, i) => (m ? `${i}:${m}` : '')).filter(Boolean), ['0:takt', '4:achtel', '8:viertel', '12:achtel']);
  punkt(1).click();
  assert.deepEqual(marken().map((m, i) => (m ? `${i}:${m}` : '')).filter(Boolean), ['0:viertel', '4:achtel', '8:viertel', '12:achtel'], 'page 2 starts at step 16 = beat 2');
});

test('the trig defaults follow the grid: one step long until the hand picks a length, then that length stays through a GRID switch', async () => {
  await aufbau({ zelle: zelle() });
  assert.equal(face.vorgabe().laenge, 0.25);
  await waehleGrid(0.125);
  assert.equal(face.vorgabe().laenge, 0.125);
  const lw = eins('select.tk-laenge');
  assert.equal(lw.value, '0.125');
  lw.value = '0.5'; lw.dispatch('change');
  assert.equal(face.vorgabe().laenge, 0.5);
  await waehleGrid(0.25);
  assert.equal(face.vorgabe().laenge, 0.5, 'a chosen length is the hand\'s, the grid does not touch it');
});

test('euclid on a 1/32 track spreads over 32 steps (two pages), P1/P2 may reach 32', async () => {
  await aufbau({ zelle: zelle({ schritt: 0.125, noten: [] }) });
  eins('button.tk-euklid').click();
  eins('button.tk-eu-an').click(); await warte();
  const z = zellenPosts().at(-1).koerper.zelle;
  const e = Object.values(z.zeilen)[0].euklid;
  assert.equal(e.p1, 4);
  face.zeichne();
  assert.equal(eins('input.tk-eu-p1').getAttribute('max'), '32');
  assert.deepEqual(alle('button.tk-trig').map((b, i) => (b.classList.contains('euklid') ? i : -1)).filter((i) => i >= 0), [0, 8], 'E(4,32): steps 0, 8 on page 1');
  punkt(1).click();
  assert.deepEqual(alle('button.tk-trig').map((b, i) => (b.classList.contains('euklid') ? i : -1)).filter((i) => i >= 0), [0, 8], 'and 16, 24 on page 2 (keys 0 and 8)');
});

test('a lock on a held trig of a 1/32 track sits on its beat (step 3 = 0.375)', async () => {
  await aufbau({ zelle: zelle({ schritt: 0.125, noten: [N(0, { laenge: 0.125 }), N(0.375, { laenge: 0.125 })] }) });
  assert.ok(trig(3).classList.contains('an'));
  assert.ok(!trig(3).classList.contains('lock'));
  proj.spuren[2].mzellen[0] = { ...projZelle(), huellkurven: [{ ziel: 'geraet.k44', punkte: [{ beat: 0.375, wert: 0.9, form: 'sprung' }] }] };
  face.zeichne();
  assert.ok(trig(3).classList.contains('lock'), 'the lock point at beat 0.375 belongs to step 3');
  assert.ok(!trig(0).classList.contains('lock'));
});
