// TAKT face part 1: trig keys, page dots, hold and latch, LEN, SPEED, TRIG page. Runs the real face on the DOM stand-in with the real write chain.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

let baueTaktFace, neuerSchreiber, proj, stand, edit, spurNr, face, wurzelKnoten, antwort;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
const notenPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/noten');
let neueId = 100;
const alle = (s) => wurzelKnoten.querySelectorAll(s);
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const trig = (i) => alle('button.tk-trig')[i];
const punkt = (s) => alle('button.tk-seite')[s];
const projZelle = () => proj.spuren[2].mzellen[0];   // the cell the stand-in server holds after a diff
const bei = (z, b) => z.noten.find((n) => Math.abs(n.beat - b) < 1e-9);
const noteBei = (z, b) => (z.noten ?? []).filter((n) => Math.abs(n.beat - b) < 1e-9);
const frischeZelle = () => ({ id: 'z1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 8, noten: [
  { id: 'a', ton: 36, vel: 110, beat: 0, laenge: 0.25 }, { id: 'b', ton: 38, vel: 100, beat: 0.5, laenge: 0.25, bed: '1st' },
  { id: 'c', ton: 40, vel: 90, beat: 1, laenge: 0.25 }, { id: 'd', ton: 43, vel: 90, beat: 5, laenge: 0.25 }] });
const druecke = (b, opt = {}) => { b.dispatch('pointerdown', {}); b.dispatch('pointerup', opt); };

async function aufbau({ zelle = frischeZelle(), spur = 3 } = {}) {
  face?.schliesse();
  const spuren = [1, 2, 3, 4].map((nr) => ({ id: `s${nr}`, nr, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: Array(16).fill(null) }));
  spuren[2].mzellen[0] = zelle;
  proj = { spuren };
  stand = { gruppe_id: 'g1', typ: 'takt16', raster: 'takt', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 } };
  edit = 1; spurNr = spur; antwort = null;
  attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  const ctx = { platz: 1, typ: 'takt16', projekt: () => proj, stand: () => stand, editMuster: () => edit, spur: () => spurNr, sende: schreiber.sende, melde: () => {}, beat: () => 0, bpm: () => 124 };
  face = baueTaktFace(wurzelKnoten, ctx);
  face.zeichne();
}
// like the server: the accepted cell lands in the project of the selected track (a new object), then the face draws
function serverNimmtAn(k) {
  if (antwort) return antwort(k);
  proj.spuren[k.spur - 1].mzellen[k.slot - 1] = { ...k.zelle, id: k.zelle.id ?? `neu${k.slot}` };
  return { j: { ok: true } };
}

// the server applies a note diff to the cell of the track: weg ids leave (a missing id is ignored), dazu notes get fresh ids
function serverNotenDiff(k) {
  if (antwort) return antwort(k);
  const spur = proj.spuren[k.spur - 1], alt = spur.mzellen[k.slot - 1];
  if (!alt) return { code: 409, j: { ok: false, fehler: 'muster_leer', text: 'that pattern slot is empty; write a pattern there first' } };
  const raus = new Set(k.weg ?? []);
  const noten = alt.noten.filter((n) => !raus.has(n.id)).concat((k.dazu ?? []).map((n) => ({ ...n, id: `n${neueId++}` })));
  spur.mzellen[k.slot - 1] = { ...alt, noten };
  return { j: { ok: true, rev: 1, zellen: [{ spur: k.spur, slot: k.slot, zelle: structuredClone(spur.mzellen[k.slot - 1]) }] } };   // slim answer
}

before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/zelle': (k) => serverNimmtAn(k), 'POST /maschine/noten': (k) => serverNotenDiff(k) } });
  ({ baueTaktFace } = await import('../public/maschine/bar.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});

test('16 trig keys, 8 page dots (2 enabled), header strip; dot 2 shows steps 16..31', async () => {
  await aufbau();
  assert.equal(alle('button.tk-trig').length, 16);
  assert.equal(alle('button.tk-seite').length, 8);
  assert.deepEqual(alle('button.tk-seite').map((b) => !b.disabled), [true, true, false, false, false, false, false, false]);
  assert.deepEqual(alle('button.tk-trig').map((b) => b.classList.contains('an')).map(Number).slice(0, 4), [1, 0, 1, 0], 'trigs on steps 0 and 2');
  assert.equal(eins('.tk-kopf').textContent, 'A01TAKT-16BAR124 BPM');
  punkt(1).click();
  assert.ok(punkt(1).classList.contains('an'));
  assert.equal(trig(0).dataset.nr, '16');
  assert.equal(trig(15).dataset.nr, '31');
  assert.ok(trig(4).classList.contains('an'), 'step 20 has the note on beat 5');
  assert.ok(!trig(0).classList.contains('an'));
});

test('a click on step 5 adds a note on beat 1.25 using the TRIG defaults; a second click removes it', async () => {
  await aufbau();
  druecke(trig(5)); await warte();
  assert.equal(notenPosts().length, 1);
  const n = noteBei(projZelle(), 1.25);
  assert.equal(n.length, 1);
  assert.deepEqual({ ton: n[0].ton, vel: n[0].vel, laenge: n[0].laenge }, { ton: 60, vel: 100, laenge: 0.25 });
  assert.ok(trig(5).classList.contains('an'));
  attrappe.anrufe.length = 0;
  druecke(trig(5)); await warte();
  assert.equal(notenPosts().length, 1);
  assert.equal(noteBei(projZelle(), 1.25).length, 0);
  assert.equal(projZelle().noten.length, 4);
});

test('hold a trig (300 ms) and set COND 1:2: bed on that note only; the controls show the held trig', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await aufbau();
    await aufbau();
    trig(4).dispatch('pointerdown', {});
    mock.timers.tick(300);
    assert.ok(trig(4).classList.contains('gehalten'));
    assert.deepEqual(face.gehalten(), [4]);
    assert.equal(eins('select.tk-note').value, '40', 'shows the held trig');
    const bed = eins('select.tk-bed');
    bed.value = '1:2'; bed.dispatch('change'); await warte();
    assert.equal(notenPosts().length, 1);
    const z = projZelle();
    assert.equal(bei(z, 1).bed, '1:2');
    assert.equal(bei(z, 0.5).bed, '1st', 'other notes untouched');
    assert.ok(!('bed' in bei(z, 0)));
    trig(4).dispatch('pointerup', {});
    assert.deepEqual(face.gehalten(), [], 'released');
    assert.equal(notenPosts().length, 1, 'the end of a hold toggles nothing');
  } finally { mock.timers.reset(); }
});

test('Shift + click latches two steps, VEL writes both notes in one write; Esc and a track change release', async () => {
  await aufbau();
  druecke(trig(0), { shiftKey: true }); druecke(trig(4), { shiftKey: true });
  assert.equal(posts().length, 0, 'latching writes nothing');
  assert.deepEqual(face.gehalten(), [0, 4]);
  assert.ok(trig(0).classList.contains('gehalten'));
  const k = eins('.tk-knopf[data-regler="vel"]');
  k.dispatch('pointerdown', { clientY: 100, pointerId: 1 }); k.dispatch('pointermove', { clientY: 130 }); k.dispatch('pointerup', {}); await warte();
  assert.equal(notenPosts().length, 1);
  const z = projZelle();
  const v = bei(z, 0).vel;
  assert.ok(v < 110, 'moved down');
  assert.equal(bei(z, 1).vel, v);
  assert.equal(bei(z, 5).vel, 90, 'unheld note untouched');
  druecke(trig(0), { shiftKey: true });
  assert.deepEqual(face.gehalten(), [4], 'Shift + click again unlatches');
  const e = { key: 'Escape' };
  eins('.tk-face').dispatch('keydown', e);
  assert.deepEqual(face.gehalten(), []);
  druecke(trig(0), { shiftKey: true });
  spurNr = 4; face.zeichne();
  assert.deepEqual(face.gehalten(), [], 'track change releases');
});

test('without held steps the controls set the defaults (no write) used by the next new trig', async () => {
  await aufbau();
  const bed = eins('select.tk-bed'); bed.value = '2:4'; bed.dispatch('change');
  const note = eins('select.tk-note'); note.value = '48'; note.dispatch('change');
  await warte();
  assert.equal(notenPosts().length, 0);
  druecke(trig(7)); await warte();
  const n = noteBei(projZelle(), 1.75)[0];
  assert.equal(n.ton, 48);
  assert.equal(n.bed, '2:4');
});

test('PROB 100 removes chance; PROB below 100 sets it', async () => {
  const z = frischeZelle(); z.noten[0].chance = 40;
  await aufbau({ zelle: z });
  druecke(trig(0), { shiftKey: true });
  assert.equal(eins('.tk-knopf[data-regler="prob"]').getAttribute('aria-valuenow'), '40.00');
  const k = eins('.tk-knopf[data-regler="prob"]');
  k.dispatch('dblclick', {}); await warte();   // back to the neutral value 100
  assert.equal(notenPosts().length, 1);
  assert.ok(!('chance' in bei(projZelle(), 0)));
  attrappe.anrufe.length = 0;
  k.dispatch('pointerdown', { clientY: 100 }); k.dispatch('pointermove', { clientY: 130 }); k.dispatch('pointerup', {}); await warte();
  const c = bei(projZelle(), 0).chance;
  assert.ok(c >= 1 && c < 100);
});

test('RETRIG 1/16 writes {rate: 9, vfad: 0} and shows VFAD; off removes it', async () => {
  await aufbau();
  druecke(trig(4), { shiftKey: true });
  assert.ok(eins('.tk-vfad').hidden);
  const r = eins('select.tk-retrig'); r.value = '9'; r.dispatch('change'); await warte();
  assert.deepEqual(bei(projZelle(), 1).retrig, { rate: 9, vfad: 0 });
  assert.ok(!eins('.tk-vfad').hidden);
  attrappe.anrufe.length = 0;
  r.value = 'aus'; r.dispatch('change'); await warte();
  assert.ok(!('retrig' in bei(projZelle(), 1)));
});

test('LEN is a choice of 4, 8, 16, 32 steps: no number field, a length from before shows as a disabled option, a new cell has 16', async () => {
  const wahl = () => alle('select.tk-len option').map((o) => [o.getAttribute('value'), o.disabled === true]);
  const waehle = async (n) => { const f = eins('select.tk-len'); f.value = String(n); f.dispatch('change'); await warte(); };
  await aufbau();
  assert.equal(alle('input.tk-len').length, 0);
  assert.equal(eins('select.tk-len').value, '32');
  assert.deepEqual(wahl(), [['4', false], ['8', false], ['16', false], ['32', false]]);
  for (const frei of ['2', '3', '12', '64', '128', '']) await waehle(frei);
  assert.equal(posts().length, 0, 'a value outside the choice writes nothing');
  await waehle(16); assert.equal(posts()[0].koerper.zelle.laenge_beats, 4);
  await aufbau({ zelle: { ...frischeZelle(), laenge_beats: 3 } });   // 12 steps: old data
  assert.equal(eins('select.tk-len').value, '12');
  assert.deepEqual(wahl(), [['4', false], ['8', false], ['12', true], ['16', false], ['32', false]]);
  await waehle(12); assert.equal(posts().length, 0, 'the disabled option is never written back');
  await waehle(8); assert.equal(posts()[0].koerper.zelle.laenge_beats, 2);
  await aufbau({ zelle: { ...frischeZelle(), laenge_beats: 24 } });   // 96 steps: beyond the choice
  assert.equal(eins('select.tk-len').value, '96');
  assert.deepEqual(wahl().at(-1), ['96', true]);
  spurNr = 4; face.zeichne();
  assert.equal(eins('select.tk-len').value, '16', 'an empty track shows the default of a new cell');
  assert.deepEqual(wahl(), [['4', false], ['8', false], ['16', false], ['32', false]], 'the extra option goes with the cell');
  attrappe.anrufe.length = 0;
  await waehle(16); assert.equal(posts().at(-1).koerper.spur, 4); assert.equal(posts().at(-1).koerper.zelle.laenge_beats, 4, 'a new cell has 16 steps');
});

test('LEN 8 removes the trigs behind the end; SPEED 2 writes tempo_faktor 2, SPEED 1 removes it', async () => {
  await aufbau();
  const f = eins('select.tk-len'); f.value = '8'; f.dispatch('change'); await warte();
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].koerper.zelle.laenge_beats, 2);
  assert.ok(posts()[0].koerper.zelle.noten.every((n) => n.beat < 2));
  assert.equal(posts()[0].koerper.zelle.noten.length, 3);
  assert.equal(alle('button.tk-trig').filter((b) => b.disabled).length, 8);
  assert.equal(alle('button.tk-seite').filter((b) => !b.disabled).length, 1);
  attrappe.anrufe.length = 0;
  const s = eins('select.tk-speed'); s.value = '2'; s.dispatch('change'); await warte();
  assert.equal(posts()[0].koerper.zelle.tempo_faktor, 2);
  attrappe.anrufe.length = 0;
  s.value = '1'; s.dispatch('change'); await warte();
  assert.ok(!('tempo_faktor' in posts()[0].koerper.zelle));
});

test('track key 4 switches the edited cell (an empty track: no trigs, a click creates a cell on track 4)', async () => {
  await aufbau();
  assert.ok(trig(0).classList.contains('an'));
  spurNr = 4; face.zeichne();
  assert.ok(!trig(0).classList.contains('an'));
  assert.equal(eins('select.tk-len').value, '16');
  druecke(trig(3)); await warte();
  assert.equal(posts()[0].koerper.spur, 4);
  assert.ok(!('id' in posts()[0].koerper.zelle));
  assert.equal(posts()[0].koerper.zelle.name, 'P1');
  assert.equal(noteBei(posts()[0].koerper.zelle, 0.75).length, 1);
});

test('the TRIG key row and the empty parameter pages; the running light and the blinking dot', async () => {
  await aufbau();
  assert.equal(alle('button.tk-pseite').length, 0, 'no tabs: the groups sit side by side');
  assert.equal(alle('.tk-sektion-name').map((b) => b.textContent).join(' '), 'TRIG', 'only the TRIG group without a panel');
  assert.ok(!eins('.tk-trigseite').hidden);
  stand.lauf = { muster: 1, ab_beat: 8, wartend: null, durchlauf: 0 };
  face.zeichne();
  punkt(1).click();
  const ctxBeat = 0;   // beat() returns 0 < ab_beat: nothing runs yet
  assert.equal(alle('button.tk-trig').filter((b) => b.classList.contains('lauf')).length, ctxBeat);
});

test("running light follows the selected track's own run", async () => {
  await aufbau({ spur: 2 });
  stand.lauf = { muster: 1, ab_beat: 0, wartend: null, durchlauf: 0 };
  stand.spuren = [1, 2, 3, 4].map((nr) => ({ spur_id: `s${nr}`, name: `M1.${nr}`, zellen: [], werte: {} }));
  stand.spuren[1].lauf = { muster: 3, ab_beat: 0, wartend: null, durchlauf: 0 };
  edit = 3;
  proj.spuren[1].mzellen[2] = frischeZelle();
  face.zeichne();
  face.zeichne();
  assert.ok(trig(0).classList.contains('lauf'), 'track 2 plays slot 3 = the edit pattern: step 0 lights');
  edit = 1;   // the machine lauf names slot 1, but track 2 does not play it
  face.zeichne();
  assert.ok(!trig(0).classList.contains('lauf'));
});

test('a refused write leaves the drawing as the project has it', async () => {
  await aufbau();
  antwort = () => ({ code: 400, j: { ok: false, text: 'refused' } });
  druecke(trig(5)); await warte();
  assert.equal(notenPosts().length, 1);
  assert.ok(!trig(5).classList.contains('an'));
});

test('schliesse removes the face', async () => {
  await aufbau();
  face.schliesse();
  assert.equal(wurzelKnoten.querySelectorAll('.tk-face').length, 0);
});

test('a held trig ends on a lost pointer capture or Escape; a right button holds nothing; a cancelled pointer does not swallow the next keyboard click', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    await aufbau();
    trig(4).dispatch('pointerdown', { button: 2 });
    mock.timers.tick(300);
    assert.deepEqual(face.gehalten(), [], 'a right button starts no hold');
    trig(4).dispatch('pointerdown', { button: 0, pointerId: 7 });
    mock.timers.tick(300);
    assert.deepEqual(face.gehalten(), [4]);
    trig(4).dispatch('lostpointercapture', { pointerId: 7 });
    assert.deepEqual(face.gehalten(), [], 'released without a pointerup on the key');
    trig(4).dispatch('pointerdown', { button: 0 });
    mock.timers.tick(300);
    assert.deepEqual(face.gehalten(), [4]);
    wurzelKnoten.querySelectorAll('.tk-face')[0].dispatch('keydown', { key: 'Escape' });
    assert.deepEqual(face.gehalten(), [], 'Escape clears the hold');
    await aufbau();
    trig(1).dispatch('pointerdown', { button: 0 });
    trig(1).dispatch('pointercancel', {});
    attrappe.anrufe.length = 0;
    trig(1).click(); await warte();
    assert.equal(notenPosts().length, 1, 'the keyboard click after a cancelled pointer toggles the trig');
  } finally { mock.timers.reset(); }
});

test('trig edit on an existing cell posts a diff', async () => {
  await aufbau();
  druecke(trig(5)); await warte();
  assert.equal(posts().length, 0, 'no whole-cell write');
  assert.equal(notenPosts().length, 1);
  const k = notenPosts()[0].koerper;
  assert.deepEqual({ platz: k.platz, spur: k.spur, slot: k.slot, weg: k.weg }, { platz: 1, spur: 3, slot: 1, weg: [] });
  assert.equal(k.dazu.length, 1);
  assert.deepEqual({ ton: k.dazu[0].ton, beat: k.dazu[0].beat }, { ton: 60, beat: 1.25 });
  assert.ok(!('id' in k.dazu[0]));
  assert.ok(trig(5).classList.contains('an'));
  attrappe.anrufe.length = 0;
  druecke(trig(5)); await warte();
  assert.equal(notenPosts().length, 1);
  assert.equal(notenPosts()[0].koerper.dazu.length, 0);
  assert.equal(notenPosts()[0].koerper.weg.length, 1, 'only the note of that step leaves');
});

test('a condition change posts a diff naming the changed note', async () => {
  await aufbau();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    trig(4).dispatch('pointerdown', {});
    mock.timers.tick(300);
  } finally { mock.timers.reset(); }
  const bed = eins('select.tk-bed'); bed.value = '1:2'; bed.dispatch('change'); await warte();
  assert.equal(posts().length, 0);
  assert.equal(notenPosts().length, 1);
  assert.deepEqual(notenPosts()[0].koerper.weg, ['c']);
  assert.equal(notenPosts()[0].koerper.dazu[0].bed, '1:2');
  trig(4).dispatch('pointerup', {});
  assert.ok(projZelle().noten.some((n) => n.bed === '1:2'));
});

test('changes outside the notes (a lock, LEN) stay whole-cell writes', async () => {
  await aufbau();
  const f = eins('select.tk-len'); f.value = '8'; f.dispatch('change'); await warte();
  assert.equal(posts().length, 1);
  assert.equal(notenPosts().length, 0);
});

test('a note a recording added meanwhile is never removed, and a follow-up diff goes against the last answer', async () => {
  await aufbau();
  const real = serverNotenDiff;
  let erste = true;
  antwort = (k) => {   // a recorded note lands in the cell together with the first diff
    if (erste) { erste = false; proj.spuren[2].mzellen[0].noten.push({ id: 'rec1', ton: 50, vel: 90, beat: 3, laenge: 0.25 }); }
    antwort = null;
    return real(k);
  };
  druecke(trig(5)); druecke(trig(7)); await warte();   // the second edit is typed while the first diff is in flight
  druecke(trig(5)); await warte();                   // remove the first one again
  const alleP = notenPosts().map((p) => p.koerper);
  assert.ok(alleP.every((k) => !k.weg.includes('rec1')), 'the foreign note is never named in weg');
  assert.ok(proj.spuren[2].mzellen[0].noten.some((n) => n.id === 'rec1'));
  assert.equal(proj.spuren[2].mzellen[0].noten.filter((n) => Math.abs(n.beat - 1.25) < 1e-9).length, 0, 'the removed trig is gone');
  assert.equal(proj.spuren[2].mzellen[0].noten.filter((n) => Math.abs(n.beat - 1.75) < 1e-9).length, 1, 'the second trig stays once');
});

test('muster_leer shows the refusal and the face re-reads the project', async () => {
  await aufbau();
  antwort = () => ({ code: 409, j: { ok: false, fehler: 'muster_leer', text: 'that pattern slot is empty; write a pattern there first' } });
  druecke(trig(5)); await warte();
  assert.equal(notenPosts().length, 1);
  assert.ok(!trig(5).classList.contains('an'), 'the drawing shows the project again');
});
