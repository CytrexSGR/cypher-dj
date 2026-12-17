// S-FEIN F2, TAKT overview: tracks of different steps stand under each other in the FINEST step (a 1/16 track spans two columns per cell), the window and the
// bars count in beats, a click writes the step of its own track, the running light follows each track in its own step.
// Runs the real overview on the DOM stand-in. Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let baueTaktUebersicht, neuerSchreiber, proj, stand, seite, ue, wurzelKnoten, beat;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const zellenPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
// a wide window wraps into several segments of one row: all of them are the row
const zellen = (i) => wurzelKnoten.querySelectorAll(`.sz-zeile[data-zeile="${i}"]`).flatMap((z) => z.querySelectorAll('button.sz'));
const N = (b, extra = {}) => ({ id: `n${b}`, ton: 60, vel: 100, beat: b, laenge: 0.25, ...extra });
const Z = (extra = {}) => ({ id: 'z', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten: [], ...extra });

// cells: one per track (null = empty slot)
async function aufbau(zellenListe, { lauf = [] } = {}) {
  ue?.schliesse();
  proj = { spuren: zellenListe.map((z, i) => ({ id: `s${i + 1}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: [z, ...Array(15).fill(null)] })) };
  stand = { gruppe_id: 'g1', typ: 'takt16', raster: 'takt', lauf: { muster: null, ab_beat: 0 },
    spuren: zellenListe.map((_, i) => ({ spur_id: `s${i + 1}`, name: `T${i + 1}`, lauf: lauf[i] ?? { muster: null, ab_beat: 0 } })), kanal: {} };
  seite = { spur: 1 }; beat = 0;
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => seite.spur, seite, sende: schreiber.sende, melde: () => {}, beat: () => beat };
  ue = baueTaktUebersicht(wurzelKnoten, ctx, { waehle: () => {}, vorgabe: () => null });
  ue.zeichne();
}
before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/zelle': (k) => { proj.spuren[k.spur - 1].mzellen[k.slot - 1] = { ...k.zelle, id: 'neu' }; return { j: { ok: true } }; } } });
  ({ baueTaktUebersicht } = await import('../public/maschine/bar_uebersicht.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});
const klassen = (i) => zellen(i).map((b) => ['takt', 'viertel', 'achtel'].find((m) => b.classList.contains(m)) ?? '');

test('all tracks at 1/16: 16 cells a row, no spanning, the marks as ever (bar start and beats)', async () => {
  await aufbau([Z({ noten: [N(0.5)] }), Z(), null]);
  for (let i = 0; i < 3; i++) {
    assert.equal(zellen(i).length, 16);
    assert.ok(zellen(i).every((b) => b.style.gridColumn === undefined), 'no span');
  }
  assert.deepEqual(klassen(0).map((m, i) => (m ? `${i}:${m}` : '')).filter(Boolean), ['0:takt', '4:viertel', '8:viertel', '12:viertel']);
  assert.ok(zellen(0)[2].classList.contains('an'));
});

test('a 1/32 track among 1/16 tracks: 32 columns, the 1/16 rows span two per cell, equal times stand under each other', async () => {
  await aufbau([Z({ schritt: 0.125, noten: [N(0.5, { laenge: 0.125 })] }), Z({ noten: [N(0.5)] }), null]);
  assert.equal(zellen(0).length, 32);
  assert.equal(zellen(1).length, 16);
  assert.equal(zellen(2).length, 16, 'an empty slot counts as a 1/16 track');
  assert.ok(zellen(0).every((b) => b.style.gridColumn === undefined));
  assert.ok(zellen(1).every((b) => b.style.gridColumn === 'span 2'));
  assert.ok(zellen(2).every((b) => b.style.gridColumn === 'span 2'));
  // beat 0.5: step 4 of the 1/32 row, step 2 of the 1/16 row = column 4 in both
  assert.ok(zellen(0)[4].classList.contains('an'));
  assert.ok(zellen(1)[2].classList.contains('an'));
  // the marks follow each row's own step: 1/32 has the eighth, 1/16 does not
  assert.deepEqual(klassen(0).map((m, i) => (m ? `${i}:${m}` : '')).filter(Boolean), ['0:takt', '4:achtel', '8:viertel', '12:achtel', '16:viertel', '20:achtel', '24:viertel', '28:achtel']);
  assert.deepEqual(klassen(1).map((m, i) => (m ? `${i}:${m}` : '')).filter(Boolean), ['0:takt', '4:viertel', '8:viertel', '12:viertel']);
});

test('all tracks at 1/32: 32 cells a row, no spanning', async () => {
  await aufbau([Z({ schritt: 0.125 }), Z({ schritt: 0.125 })]);
  assert.equal(zellen(0).length, 32);
  assert.equal(zellen(1).length, 32);
  assert.ok(zellen(1).every((b) => b.style.gridColumn === undefined));
});

test('a click writes the step of its own track: cell 3 of a 1/16 row is beat 0.75, cell 3 of a 1/32 row beat 0.375 with a 1/32 note', async () => {
  await aufbau([Z({ schritt: 0.125 }), Z()]);
  zellen(1)[3].click(); await warte();
  assert.equal(zellenPosts().length, 1);
  assert.deepEqual(zellenPosts()[0].koerper.zelle.noten.map((n) => [n.beat, n.laenge]), [[0.75, 0.25]]);
  assert.equal(zellenPosts()[0].koerper.zelle.schritt, undefined);
  zellen(0)[3].click(); await warte();
  const z = zellenPosts()[1].koerper.zelle;
  assert.equal(zellenPosts()[1].koerper.spur, 1);
  assert.deepEqual(z.noten.map((n) => [n.beat, n.laenge]), [[0.375, 0.125]]);
  assert.equal(z.schritt, 0.125, 'the step of the cell is kept');
  assert.ok(zellen(0)[3].classList.contains('an'));
});

test('the bars chips count beats: 1 bar is 32 view steps with a 1/32 track, a 1/16 row of 8 beats shows half of its cells', async () => {
  await aufbau([Z({ schritt: 0.125 }), Z({ laenge_beats: 8 })]);
  seite.bereich = 1; ue.zeichne();
  assert.equal(zellen(0).length, 32, '4 beats of 1/32');
  assert.equal(zellen(1).length, 16, '4 beats of 1/16 = the first half of the 8 beat row');
  assert.deepEqual(wurzelKnoten.querySelectorAll('button.tu-seite').map((b) => b.textContent), ['1', '2', '3', '4'], '64 view steps in pages of 16');
  seite.bereich = 'all'; ue.zeichne();
  assert.equal(zellen(1).length, 32, 'all: the 8 beat row of 1/16 spans 64 view steps = 32 cells');
  assert.equal(zellen(0).length, 64, 'the 1/32 row shows its 32 steps and the rest as off cells to keep the width');
  assert.ok(zellen(0).slice(32).every((b) => b.classList.contains('aus')));
  assert.ok(zellen(1).every((b) => b.style.gridColumn === 'span 2'));
});

test('without a 1/32 track the bars chips and pages are exactly as before (1 bar = 16 steps, all = the longest track)', async () => {
  await aufbau([Z({ laenge_beats: 8 }), Z()]);
  seite.bereich = 1; ue.zeichne();
  assert.equal(zellen(0).length, 16);
  seite.bereich = 'all'; ue.zeichne();
  assert.equal(zellen(0).length, 32);
  assert.deepEqual(wurzelKnoten.querySelectorAll('button.tu-seite').map((b) => b.textContent), ['1', '2']);
});

test('the running light follows each track in its own step: at beat 1 the 1/32 track is on step 8, the 1/16 track on step 4', async () => {
  const lauf = { muster: 1, ab_beat: 0 };
  await aufbau([Z({ schritt: 0.125, noten: [N(1, { laenge: 0.125 })] }), Z({ noten: [N(1)] })], { lauf: [lauf, lauf] });
  beat = 1; ue.zeichne();
  assert.deepEqual(zellen(0).map((b, i) => (b.classList.contains('lauf') ? i : -1)).filter((i) => i >= 0), [8]);
  assert.deepEqual(zellen(1).map((b, i) => (b.classList.contains('lauf') ? i : -1)).filter((i) => i >= 0), [4]);
  beat = 2.125; ue.zeichne();
  assert.deepEqual(zellen(0).map((b, i) => (b.classList.contains('lauf') ? i : -1)).filter((i) => i >= 0), [17]);
  assert.deepEqual(zellen(1).map((b, i) => (b.classList.contains('lauf') ? i : -1)).filter((i) => i >= 0), [8], '2.125 is still step 8 of the 1/16 track (beat 2.0 to 2.25)');
});
