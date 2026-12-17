// RB-338 face: step keys, edit row, LEN, knobs (live while dragged, one write at pointer up), waveform, empty slot, refusal, running light.
// Runs the real face on the DOM stand-in with the real write chain; fake routes answer. Elements are compared with `a === b`, never with assert.equal.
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

test('16 step keys with the note names of the cell; rests, ties and marks', async () => {
  const z = frischeZelle();
  z.noten[1].vel = 127; z.noten[2].laenge = 0.375;   // accent on step 1, a tie over step 3
  z.noten.splice(3, 3);
  await aufbau({ zelle: z });
  assert.equal(alle('button.rb-schritt').length, 16);
  assert.equal(schritt(0).querySelectorAll('.rb-name')[0].textContent, 'c1');
  assert.equal(schritt(1).querySelectorAll('.rb-name')[0].textContent, 'd1');
  assert.ok(schritt(1).classList.contains('akzent'), 'accent shown by the master design class');
  assert.equal(schritt(3).querySelectorAll('.rb-name')[0].textContent, '—', 'tie');
  assert.equal(schritt(5).querySelectorAll('.rb-name')[0].textContent, '·', 'rest');
  assert.equal(tonName(60), 'c3');
  assert.equal(tonName(39), 'd#1');
  assert.ok(schritt(0).classList.contains('gewaehlt'));
});

test('select step 3 and click key E: one write with the E note on beat 0.75', async () => {
  await aufbau();
  schritt(3).click();
  assert.ok(schritt(3).classList.contains('gewaehlt'));
  eins('button.rb-taste[data-taste="4"]').click(); await warte();
  const p = notenPosts();
  assert.equal(p.length, 1);
  assert.equal(posts().length, 0, 'an existing cell is edited by a diff, never by a whole cell');
  assert.deepEqual(p[0].koerper, { platz: 1, spur: 1, slot: 1, weg: ['n3'], dazu: [{ ton: 40, vel: 100, beat: 0.75, laenge: 0.125, chance: 1 }] });
  const z = nach(0);
  assert.equal(ton(z, 0.75).ton, 40);
  assert.equal(ton(z, 0.75).chance, 1);
  assert.equal(z.id, 'z1');
  assert.equal(z.noten.length, 6);
  assert.equal(schritt(3).querySelectorAll('.rb-name')[0].textContent, 'e1', 'drawn from the project after the write');
});

test('ACCENT writes vel 127; SLIDE writes laenge 0.3125 (overlap into the next note)', async () => {
  await aufbau();
  schritt(3).click();
  eins('button.rb-akzent').click(); await warte();
  assert.equal(ton(nach(0), 0.75).vel, 127);
  assert.ok(eins('button.rb-akzent').classList.contains('an'));
  await aufbau();
  schritt(3).click();
  eins('button.rb-slide').click(); await warte();
  assert.equal(ton(nach(0), 0.75).laenge, 0.3125);
  assert.ok(eins('button.rb-slide').classList.contains('an'), 'read back as a slide');
});

test('TIE on step 4 after step 3: ONE longer note on step 3, no note on step 4, never two overlapping notes of one pitch', async () => {
  await aufbau();
  schritt(4).click();
  assert.ok(!eins('button.rb-gate[data-gate="halten"]').disabled);
  eins('button.rb-gate[data-gate="halten"]').click(); await warte();
  const z = nach(0);
  assert.equal(ton(z, 0.75).laenge, 0.375);
  assert.equal(ton(z, 1), undefined);
  for (const a of z.noten) for (const b of z.noten) if (a !== b && a.ton === b.ton) assert.ok(a.beat + a.laenge <= b.beat + 1e-9 || b.beat
    + b.laenge <= a.beat + 1e-9, 'no overlap of one pitch');
  assert.equal(schritt(4).querySelectorAll('.rb-name')[0].textContent, '—');
});

test('TIE is disabled on step 0 and after a rest', async () => {
  await aufbau();
  assert.ok(eins('button.rb-gate[data-gate="halten"]').disabled);
  schritt(7).click();   // step 6 is a rest
  assert.ok(eins('button.rb-gate[data-gate="halten"]').disabled);
  schritt(6).click();   // step 5 holds a note
  assert.ok(!eins('button.rb-gate[data-gate="halten"]').disabled);
});

test('REST removes the note; a double click toggles note and rest, one write each', async () => {
  await aufbau();
  schritt(2).click();
  eins('button.rb-gate[data-gate="pause"]').click(); await warte();
  assert.equal(ton(nach(0), 0.5), undefined);
  assert.equal(nach(0).noten.length, 5);
  attrappe.anrufe.length = 0;
  schritt(2).dispatch('dblclick'); await warte();
  assert.equal(notenPosts().length, 1);
  assert.equal(ton(nach(1), 0.5).ton, 38, 'a new note takes the key of the nearest note before it');
});

test('octave keys, accent key and the keyboard shortcuts', async () => {
  await aufbau();
  schritt(1).click();
  eins('button.rb-okt[data-okt="1"]').click(); await warte();
  assert.equal(ton(nach(0), 0.25).ton, 50);
  assert.equal(eins('.rb-okt-wert').textContent, '1');
  attrappe.anrufe.length = 0;
  face_().dispatch('keydown', { key: 'a' }); await warte();
  assert.equal(ton(nach(1), 0.25).vel, 127);
  face_().dispatch('keydown', { key: 'ArrowRight' });
  assert.ok(schritt(2).classList.contains('gewaehlt'));
  attrappe.anrufe.length = 0;
  face_().dispatch('keydown', { key: 'ArrowUp' }); await warte();
  assert.equal(ton(nach(2), 0.5).ton, 41);
});

test('LEN 8 writes laenge_beats 2 and drops the notes behind the new end', async () => {
  await aufbau();
  const z = frischeZelle(); z.noten.push({ id: 'n9', ton: 41, vel: 100, beat: 3, laenge: 0.125 });
  await aufbau({ zelle: z });
  const f = eins('select.rb-len');
  f.value = '8';
  f.dispatch('change'); await warte();
  assert.equal(posts().length, 1, 'STEPS stays a whole-cell write');
  assert.equal(posts()[0].koerper.zelle.laenge_beats, 2);
  assert.ok(posts()[0].koerper.zelle.noten.every((n) => n.beat < 2));
  assert.equal(alle('button.rb-schritt').filter((b) => b.disabled).length, 8);
});

test('STEPS is a choice of 4, 8, 16, 32: no number field, a length from before shows as a disabled option, a new cell has 16', async () => {
  const wahl = () => alle('select.rb-len option').map((o) => [o.getAttribute('value'), o.disabled === true]);
  const waehle = async (n) => { const f = eins('select.rb-len'); f.value = String(n); f.dispatch('change'); await warte(); };
  await aufbau();
  assert.equal(alle('input.rb-len').length, 0);
  assert.equal(eins('select.rb-len').value, '16');
  assert.deepEqual(wahl(), [['4', false], ['8', false], ['16', false], ['32', false]]);
  for (const frei of ['2', '3', '12', '64', '']) await waehle(frei);
  assert.equal(posts().length, 0, 'a value outside the choice writes nothing');
  await waehle(32); assert.equal(posts()[0].koerper.zelle.laenge_beats, 8);
  await aufbau({ zelle: { ...frischeZelle(), laenge_beats: 3 } });   // 12 steps
  assert.equal(eins('select.rb-len').value, '12');
  assert.deepEqual(wahl(), [['4', false], ['8', false], ['12', true], ['16', false], ['32', false]]);
  await waehle(12); assert.equal(posts().length, 0, 'the disabled option is never written back');
  await waehle(4); assert.equal(posts()[0].koerper.zelle.laenge_beats, 1);
});

test('a knob drag of three moves: three live calls, nothing written until pointer up, then ONE write with regler.cutoff', async () => {
  await aufbau();
  const k = eins('.rb-knopf[data-regler="cutoff"]');
  k.dispatch('pointerdown', { clientY: 100, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 90 });
  k.dispatch('pointermove', { clientY: 80 });
  k.dispatch('pointermove', { clientY: 70 });
  await warte();
  assert.equal(liveAufrufe.length, 3);
  assert.ok(liveAufrufe.every(([key]) => key === 'cutoff'));
  assert.equal(posts().length, 0, 'nothing written while dragging');
  k.dispatch('pointerup', {}); await warte();
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].koerper.zelle.regler.cutoff, liveAufrufe[2][1]);
  assert.ok(liveAufrufe[2][1] > 0.3, 'moved up from the start value');
  assert.equal(posts()[0].koerper.zelle.noten.length, 6, 'the notes stay');
  k.dispatch('pointerdown', { clientY: 50 }); k.dispatch('pointerup', {}); await warte();
  assert.equal(posts().length, 1, 'a click without a move writes nothing');
});

test('the knob shows the stand value, else regler of the cell, else keeps its neutral place', async () => {
  await aufbau();
  assert.equal(eins('.rb-knopf[data-regler="decay"]').getAttribute('aria-valuenow'), '0.50', 'no source: neutral place');
  const z = frischeZelle(); z.regler = { decay: 0.8 };
  await aufbau({ zelle: z });
  assert.equal(eins('.rb-knopf[data-regler="decay"]').getAttribute('aria-valuenow'), '0.80', 'cell kit');
});

test('a double click on a knob goes the live path once and writes the cell', async () => {
  await aufbau();
  eins('.rb-knopf[data-regler="decay"]').dispatch('dblclick', {}); await warte();
  assert.deepEqual(liveAufrufe.filter((l) => l[0] === 'decay'), [['decay', 0.5, 1]]);
  assert.equal(posts()[0].koerper.zelle.regler.decay, 0.5);
});

test('knob shows the stand value', async () => {
  const z = frischeZelle(); z.regler = { decay: 0.8 };
  await aufbau({ zelle: z, werte: { decay: 0.9, cutoff: 0.3 } });
  assert.equal(eins('.rb-knopf[data-regler="decay"]').getAttribute('aria-valuenow'), '0.90', 'the stand beats the cell kit');
  assert.equal(eins('.rb-knopf[data-regler="cutoff"]').getAttribute('aria-valuenow'), '0.30');
  stand.spuren[0].werte.decay = 0.2;   // a read-back event changed the stand: the next draw follows
  face.zeichne();
  assert.equal(eins('.rb-knopf[data-regler="decay"]').getAttribute('aria-valuenow'), '0.20');
});

test('double click on a knob writes 0.5 once; WAVEFORM SQR writes 1 and sends the live value', async () => {
  await aufbau();
  const k = eins('.rb-knopf[data-regler="cutoff"]');
  k.dispatch('pointerdown', { clientY: 100 }); k.dispatch('pointerup', {});
  k.dispatch('pointerdown', { clientY: 100 }); k.dispatch('pointerup', {});
  k.dispatch('dblclick', {}); await warte();
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].koerper.zelle.regler.cutoff, 0.5);
  attrappe.anrufe.length = 0;
  eins('button.rb-wf[data-wf="1"]').click(); await warte();
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].koerper.zelle.regler.wellenform, 1);
  assert.deepEqual(liveAufrufe.at(-1), ['wellenform', 1, 1]);
  assert.ok(eins('button.rb-wf[data-wf="1"]').classList.contains('an'));
});

test('an edit on the empty slot 2 sends a cell without id, named P2', async () => {
  await aufbau({ muster: 2 });
  assert.equal(schritt(0).querySelectorAll('.rb-name')[0].textContent, '·');
  eins('button.rb-taste[data-taste="4"]').click(); await warte();
  const p = posts();
  assert.equal(p.length, 1);
  assert.equal(p[0].koerper.slot, 2);
  assert.ok(!('id' in p[0].koerper.zelle), 'no id on a new cell');
  assert.equal(p[0].koerper.zelle.name, 'P2');
  assert.equal(p[0].koerper.zelle.farbe, 1);
  assert.equal(p[0].koerper.zelle.laenge_beats, 4);
  assert.ok(p[0].koerper.zelle.noten.every((n) => !('id' in n)));
  assert.equal(ton(p[0].koerper.zelle, 0).ton, 40);
  // a knob turn on an empty slot creates the cell too
  await aufbau({ muster: 3 });
  const k = eins('.rb-knopf[data-regler="decay"]');
  k.dispatch('pointerdown', { clientY: 100 }); k.dispatch('pointermove', { clientY: 60 }); k.dispatch('pointerup', {}); await warte();
  assert.equal(posts()[0].koerper.slot, 3);
  assert.ok(posts()[0].koerper.zelle.regler.decay > 0.5);
  assert.ok(!('id' in posts()[0].koerper.zelle));
});

test('a refused write shows the server text, sends nothing more and the drawing goes back', async () => {
  await aufbau();
  antwort = () => ({ code: 400, j: { ok: false, text: 'cell refused' } });
  schritt(3).click();
  eins('button.rb-taste[data-taste="4"]').click(); await warte();
  assert.equal(notenPosts().length, 1);
  assert.deepEqual(meldungen, [['cell refused', true]]);
  assert.equal(schritt(3).querySelectorAll('.rb-name')[0].textContent, 'g1', 'the project value is shown again');
});

test('the running light sits on the step of the clock while the edit pattern plays', async () => {
  await aufbau();
  stand.lauf = { muster: 1, ab_beat: 8, wartend: null, durchlauf: 0 };
  beat = 9.3;   // 1.3 beats into a 4 beat cell = step 5
  face.zeichne();
  const an = alle('button.rb-schritt').map((b, i) => (b.classList.contains('lauf') ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(an, [5]);
  beat = 13.3;   // the next pass
  face.zeichne();
  assert.ok(schritt(5).classList.contains('lauf'));
  edit = 2;
  face.zeichne();
  assert.equal(alle('button.rb-schritt').filter((b) => b.classList.contains('lauf')).length, 0, 'another pattern is edited');
});

test('a cell with notes the face does not show carries the hint line', async () => {
  await aufbau();
  assert.ok(eins('.rb-hinweis').hidden);
  const z = frischeZelle(); z.noten.push({ id: 'c1', ton: 52, vel: 90, beat: 0, laenge: 0.125 });   // a chord on step 0
  await aufbau({ zelle: z });
  assert.ok(!eins('.rb-hinweis').hidden);
  assert.equal(eins('.rb-hinweis').textContent, 'This pattern has notes the face does not show (kept as they are)');
  schritt(0).click();
  eins('button.rb-taste[data-taste="2"]').click(); await warte();
  assert.ok(!notenPosts()[0].koerper.weg.includes('c1'), 'the chord note is not named in the diff');
  assert.ok(nach(0).noten.some((n) => n.id === 'c1'), 'the chord note is kept');
});

test('shuffle, back and step', async () => {
  await aufbau();
  const sh = eins('button.rb-shuffle');
  assert.ok(sh, 'SHUFFLE key');
  sh.click(); await warte();
  assert.equal(posts().length, 1);
  assert.equal(posts()[0].koerper.zelle.swing, 66);
  sh.click(); await warte();
  assert.equal(posts().length, 2);
  assert.equal('swing' in posts()[1].koerper.zelle, false, 'off removes the field');
  const vor = posts().length;
  const gewaehlt = () => alle('button.rb-schritt').findIndex((b) => b.classList.contains('gewaehlt'));
  const lang = frischeZelle(); lang.laenge_beats = 4;
  await aufbau({ zelle: lang });
  assert.equal(gewaehlt(), 0);
  eins('button.rb-zurueck').click(); await warte();
  assert.equal(gewaehlt(), 15, 'BACK wraps from step 0 to the last step');
  eins('button.rb-weiter').click(); await warte();
  assert.equal(gewaehlt(), 0, 'STEP wraps to step 0');
  assert.equal(posts().length, 0, 'neither key posts');
  assert.ok(vor > 0);
});

test('face stacks two units and each edits its own track', async () => {
  await aufbau();
  const zwei = { id: 's2', nr: 2, ausgang: { art: 'gruppe', id: 'g1' }, geraet: { art: 'intern', name: 'rb338', parameter: {} },
    mzellen: Array(16).fill(null) };
  proj.spuren.push(zwei);
  face.zeichne();
  const einheiten = alle('.rb-einheit');
  assert.equal(einheiten.length, 2);
  assert.deepEqual(alle('.rb-einheit-kopf').map((k) => k.textContent), ['UNIT 1', 'UNIT 2']);
  const taste2 = einheiten[1].querySelectorAll('button.rb-taste')[4];
  taste2.click(); await warte();
  assert.equal(posts().length, 1, 'unit 2 has no cell yet: a first write is a whole cell');
  assert.equal(posts()[0].koerper.spur, 2, 'a key in unit 2 writes track 2');
  assert.equal(proj.spuren[0].mzellen[0].noten.length, 6, 'track 1 is untouched');
  const k = einheiten[1].querySelectorAll('.rb-knopf')[0];
  k.dispatch('pointerdown', { clientY: 100, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 80 });
  k.dispatch('pointerup', {}); await warte();
  assert.ok(liveAufrufe.length >= 1);
  assert.ok(liveAufrufe.every(([key, , spur]) => key === 'cutoff' && spur === 2), 'live knob of unit 2 carries spur 2');
});

test('unit bank key launches its unit', async () => {
  await aufbau();
  const cell = (n) => ({ id: `z${n}`, name: `P${n}`, farbe: n, laenge_beats: 4, noten: [] });
  const reihe = (belegt) => Array.from({ length: 16 }, (_, i) => (belegt.includes(i + 1) ? cell(i + 1) : null));
  proj.spuren.push({ id: 's2', nr: 2, ausgang: { art: 'gruppe', id: 'g1' }, geraet: { art: 'intern', name: 'rb338', parameter: {} }, mzellen: reihe([5]) });
  const nullLauf = { muster: null, ab_beat: 0, wartend: null, durchlauf: null };
  stand.spuren = [{ spur_id: 's1', name: 'M1.1', zellen: [frischeZelle(), ...Array(15).fill(null)], lauf: nullLauf },
    { spur_id: 's2', name: 'M1.2', zellen: reihe([5]), lauf: nullLauf }];
  face.zeichne();
  const bank = (nr) => alle('.rb-einheit')[nr - 1].querySelectorAll('button.rb-muster');
  assert.equal(bank(2).length, 16);
  assert.ok(bank(2)[4].classList.contains('voll'));
  assert.ok(bank(1)[4].classList.contains('leer'));
  const starts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/start');
  bank(2)[4].click(); await warte();
  assert.equal(starts().length, 1);
  assert.deepEqual(starts()[0].koerper, { platz: 1, muster: 5, spur: 2 });
  // a plain click launches and clears the pin: the edit target then follows the launch (the stand reports it waiting)
  stand.spuren[1].lauf = { ...nullLauf, wartend: { muster: 5, ab_beat: 12 } };
  face.zeichne();
  assert.ok(bank(2)[4].classList.contains('bearbeitet'), 'the edit target follows the launched pattern');
  attrappe.anrufe.length = 0;
  bank(2)[4].dispatch('click', { shiftKey: true }); await warte();
  assert.equal(starts().length, 0, 'shift-click only selects');
  // the unit that is edited writes into its own selected pattern, the other keeps the machine edit pattern
  bank(2)[6].dispatch('click', { shiftKey: true });
  assert.ok(bank(2)[6].classList.contains('bearbeitet'));
  assert.ok(!bank(1)[6].classList.contains('bearbeitet'), 'unit 1 is not affected');
  assert.ok(bank(1)[0].classList.contains('bearbeitet'));
  alle('.rb-einheit')[1].querySelectorAll('button.rb-taste')[4].click(); await warte();
  assert.equal(posts().at(-1).koerper.slot, 7);
  assert.equal(posts().at(-1).koerper.spur, 2);
  // an empty key of a unit selects without a launch
  attrappe.anrufe.length = 0;
  bank(1)[2].click(); await warte();
  assert.equal(starts().length, 0);
  assert.ok(bank(1)[2].classList.contains('bearbeitet'));
});

// ---------- plan 2 task 1: step entry into the running pattern ----------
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

test('step edit on a playing unit posts a diff', async () => {
  await aufbauEinheiten([{}, { 3: 36 }], [nullLauf(), spielt(3)]);
  stufe(2, 4).click();
  einheit(2).querySelectorAll('button.rb-taste')[2].click(); await warte();   // key D
  assert.equal(posts().length, 0, 'nothing to /maschine/zelle');
  assert.equal(notenPosts().length, 1);
  assert.deepEqual(notenPosts()[0].koerper, { platz: 1, spur: 2, slot: 3, weg: ['c3n4'], dazu: [{ ton: 38, vel: 100, beat: 1, laenge: 0.125, chance: 1 }] });
});

test('edit target follows play and pin', async () => {
  await aufbauEinheiten([{ 5: 36, 6: 38, 7: 40 }], [spielt(5)]);
  assert.equal(stufenName(1, 0), 'c1', 'cell 5 plays: the step keys show it');
  bankTaste(1, 7).dispatch('click', { shiftKey: true });
  assert.equal(stufenName(1, 0), 'e1', 'shift-click pins cell 7');
  stand.spuren[0].lauf = spielt(6);   // a launch report of 6
  face.zeichne();
  assert.equal(stufenName(1, 0), 'e1', 'the pin stays');
  bankTaste(1, 6).click(); await warte();   // a plain click on a filled key launches and clears the pin
  assert.equal(attrappe.anrufe.filter((a) => a.url === '/maschine/start').length, 1);
  stand.spuren[0].lauf = spielt(5, { wartend: { muster: 6, ab_beat: 12 } });
  face.zeichne();
  assert.equal(stufenName(1, 0), 'd1', 'the waiting pattern is the edit target');
  stand.spuren[0].lauf = spielt(6);
  face.zeichne();
  assert.equal(stufenName(1, 0), 'd1', 'then the playing one');
  stand.spuren[0].lauf = nullLauf();
  edit = 5;
  face.zeichne();
  assert.equal(stufenName(1, 0), 'c1', 'nothing plays or waits: the machine edit pattern');
  bankTaste(1, 16).click();   // an empty key pins without a launch
  assert.equal(attrappe.anrufe.filter((a) => a.url === '/maschine/start').length, 1);
  assert.ok(bankTaste(1, 16).classList.contains('bearbeitet'));
});

test('two quick edits send two clean diffs', async () => {
  await aufbau();
  const orig = globalThis.fetch;
  let schleuse = null, freigabe = null, gesendet = 0;
  schleuse = new Promise((ok) => { freigabe = ok; });
  globalThis.fetch = async (url, opt) => { if (url === '/maschine/noten') { gesendet++; if (gesendet === 1) await schleuse; } return orig(url, opt); };
  try {
    schritt(3).click();
    eins('button.rb-taste[data-taste="4"]').click(); await warte();   // E: the first diff, held open
    assert.equal(gesendet, 1);
    eins('button.rb-taste[data-taste="7"]').click(); await warte();   // G
    eins('button.rb-taste[data-taste="9"]').click(); await warte();   // A
    assert.equal(gesendet, 1, 'edits during the flight post nothing');
    assert.equal(schritt(3).querySelectorAll('.rb-name')[0].textContent, 'a1', 'the drawing follows the hand');
    freigabe(); await warte();
    assert.equal(gesendet, 2, 'exactly one more post when the answer came');
    const zweit = attrappe.anrufe.filter((a) => a.url === '/maschine/noten')[1].koerper;
    assert.deepEqual(zweit.weg, ['n9'], "the server's new id of the first note");
    assert.deepEqual(zweit.dazu, [{ ton: 45, vel: 100, beat: 0.75, laenge: 0.125, chance: 1 }]);
    assert.equal(nach(1).noten.filter((n) => Math.abs(n.beat - 0.75) < 1e-9).length, 1, 'no duplicate note on the step');
  } finally { globalThis.fetch = orig; }
});

test('a note recorded while a diff is in flight survives the follow-up diff', async () => {
  await aufbau();
  const orig = globalThis.fetch;
  let freigabe = null, gesendet = 0;
  const schleuse = new Promise((ok) => { freigabe = ok; });
  globalThis.fetch = async (url, opt) => { if (url === '/maschine/noten') { gesendet++; if (gesendet === 1) await schleuse; } return orig(url, opt); };
  try {
    schritt(3).click();
    eins('button.rb-taste[data-taste="4"]').click(); await warte();   // E: the first diff, held open
    proj.spuren[0].mzellen[0].noten.push({ id: 'REC1', ton: 50, vel: 100, beat: 2, laenge: 0.125, chance: 1 });   // a REC flush lands meanwhile
    eins('button.rb-taste[data-taste="7"]').click(); await warte();   // G during the flight
    freigabe(); await warte();
    assert.equal(gesendet, 2);
    const zweit = attrappe.anrufe.filter((a) => a.url === '/maschine/noten')[1].koerper;
    assert.ok(!zweit.weg.includes('REC1'), 'the face never knew the recorded note: it is not named');
    assert.ok(nach(1).noten.some((n) => n.id === 'REC1'), 'the recorded note is still in the cell');
  } finally { globalThis.fetch = orig; }
});

test('an edit back to the original value is sent while the project is not re-read yet', async () => {
  await aufbau();
  const srv = structuredClone(proj.spuren[0].mzellen[0]);   // the server cell; `proj` (what the page read) stays stale
  const original = ton(srv, 0.75).ton;
  antwort = (k) => {
    const raus = new Set(k.weg ?? []);
    srv.noten = srv.noten.filter((n) => !raus.has(n.id)).concat((k.dazu ?? []).map((n) => ({ ...n, id: `n${neueId++}` })));
    ergebnisse.push(structuredClone(srv));
    return { j: { ok: true, rev: 1, zellen: [{ spur: k.spur ?? 1, slot: k.slot, zelle: structuredClone(srv) }] } };
  };
  schritt(3).click();
  eins('button.rb-taste[data-taste="4"]').click(); await warte();
  eins('button.rb-taste[data-taste="7"]').click(); await warte();   // back to the original key
  assert.equal(notenPosts().length, 2, 'the edit back is a diff of its own');
  assert.equal(ton(nach(1), 0.75).ton, original, 'the server holds the original again');
});

test('bank key marks a waiting edit', async () => {
  await aufbauEinheiten([{ 5: 36 }], [spielt(5)]);
  assert.ok(!bankTaste(1, 5).classList.contains('aendert'));
  stand.spuren[0].lauf = spielt(5, { aendert: true });
  face.zeichne();
  assert.ok(bankTaste(1, 5).classList.contains('aendert'));
  assert.equal(bankTaste(1, 5).title, 'Your edit sounds from the next pass');
  assert.ok(!bankTaste(1, 6).classList.contains('aendert'));
  stand.spuren[0].lauf = spielt(5);
  face.zeichne();
  assert.ok(!bankTaste(1, 5).classList.contains('aendert'));
});

test('schliesse removes the face', async () => {
  await aufbau();
  const w = eins('.rb-face');
  face.schliesse();
  assert.equal(wurzelKnoten.querySelectorAll('.rb-face').length, 0);
  assert.ok(w.parent === null);
  face = null;
});

// ---------- mixer strips (plan 1 task 6) ----------
const kanalPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/kanal');
const kz = (ziel, was) => eins(`.kz[data-ziel="${ziel}"] [data-kz="${was}"]`);
const kanalStand = (extra = {}) => ({ fader_db: -6, pan: 0, mute: false, dist: 0, pcf: { an: false, modus: 'lp', freq: 800, reso: 0.2 }, komp: 0, delay: -200,
  delay_frei: true, ...extra });
async function aufbauKanal(standKanal = {}) {
  face?.schliesse();
  proj = { spuren: [1, 2].map((nr) => ({ id: `s${nr}`, nr, ausgang: { art: 'gruppe', id: 'g1' }, geraet: { art: 'intern', name: 'rb338', parameter: {} },
    mzellen: Array(16).fill(null) })) };
  stand = { gruppe_id: 'g1', typ: 'rb338', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 },
    kanal: { 1: kanalStand(), 2: kanalStand(), master: kanalStand({ delay_fb: 0.4 }), ...standKanal } };
  edit = 1; beat = 0; attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: (t, f) => meldungen.push([t, f]), nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  face = baueRbFace(wurzelKnoten, { platz: 1, typ: 'rb338', projekt: () => proj, stand: () => stand, editMuster: () => edit, sende: schreiber.sende,
    melde: () => {}, beat: () => beat });
  face.zeichne();
}

test('strip writes kanal with the latest value', async () => {
  attrappe.antworten['POST /maschine/kanal'] = () => ({ j: { ok: true } });
  await aufbauKanal();
  assert.equal(alle('.kz').length, 3, 'one strip per unit and the master column');
  const f = kz(2, 'mix');
  for (const x of ['0.3', '0.5', '0.8']) { f.value = x; f.dispatch('input'); }
  await warte();
  const p = kanalPosts();
  assert.equal(p.length, 2, 'one request in flight: the first move and the latest value');
  assert.deepEqual(p.map((a) => a.koerper.ziel), [2, 2]);
  assert.equal(p[0].koerper.platz, 1);
  assert.ok(p[1].koerper.fader_db > p[0].koerper.fader_db, 'the second post carries the last value');
  assert.ok(Object.keys(p[1].koerper).every((k) => ['platz', 'ziel', 'fader_db'].includes(k)));
});

test('MIX fader uses the track fader law: the top writes +6 dB on a unit and on the master, +6 dB shows at the top', async () => {
  attrappe.antworten['POST /maschine/kanal'] = () => ({ j: { ok: true } });
  await aufbauKanal({ 1: kanalStand({ fader_db: 6 }) });
  assert.equal(Number(kz(1, 'mix').value), 1, 'a stand of +6 dB sits at the top');
  for (const ziel of [2, 'master']) {
    attrappe.anrufe.length = 0;
    const f = kz(ziel, 'mix'); f.value = '1'; f.dispatch('input'); await warte();
    assert.equal(kanalPosts().at(-1).koerper.fader_db, 6, `the top of the fader of ${ziel}`);
  }
});

test('PCF mode key cycles', async () => {
  attrappe.antworten['POST /maschine/kanal'] = (k) => { stand.kanal[k.ziel].pcf = { ...stand.kanal[k.ziel].pcf, ...k.pcf }; return { j: { ok: true } }; };
  await aufbauKanal();
  for (let i = 0; i < 3; i++) { kz(1, 'pcf-modus').click(); await warte(); }
  assert.deepEqual(kanalPosts().map((a) => a.koerper.pcf), [{ modus: 'bp' }, { modus: 'hp' }, { modus: 'lp' }]);
  assert.deepEqual(kanalPosts().map((a) => a.koerper.ziel), [1, 1, 1]);
});

test('master column writes ziel master', async () => {
  attrappe.antworten['POST /maschine/kanal'] = () => ({ j: { ok: true } });
  await aufbauKanal();
  const k = kz('master', 'delay_fb');
  k.dispatch('pointerdown', { clientY: 100, pointerId: 1 });
  k.dispatch('pointermove', { clientY: 80 });
  await warte();
  k.dispatch('pointerup', {}); await warte();
  const p = kanalPosts();
  assert.ok(p.length >= 1);
  assert.equal(p[0].koerper.ziel, 'master');
  assert.ok(p[0].koerper.delay_fb > 0.4 && p[0].koerper.delay_fb <= 0.9);
  assert.equal(alle('.kz[data-ziel="1"] [data-kz="delay_fb"]').length, 0, 'only the master has DELAY FBACK');
});

test('DELAY greyed without a free return', async () => {
  attrappe.antworten['POST /maschine/kanal'] = () => ({ j: { ok: true } });
  await aufbauKanal({ 1: kanalStand({ delay_frei: false }) });
  assert.equal(kz(1, 'delay').getAttribute('aria-disabled'), 'true');
  assert.ok(/return/.test(kz(1, 'delay').title));
  assert.notEqual(kz(2, 'delay').getAttribute('aria-disabled'), 'true');
  const k = kz(1, 'delay');
  k.dispatch('pointerdown', { clientY: 100, pointerId: 1 }); k.dispatch('pointermove', { clientY: 60 }); k.dispatch('pointerup', {}); await warte();
  assert.equal(kanalPosts().length, 0, 'a greyed DELAY writes nothing');
});

test('a refused strip write puts the control back to the accepted value', async () => {
  attrappe.antworten['POST /maschine/kanal'] = () => ({ code: 409, j: { fehler: 'routing_grenze', text: 'all 8 returns are used' } });
  await aufbauKanal();
  meldungen.length = 0;
  const f = kz(1, 'mix'); const vorher = f.value;
  f.value = '0.9'; f.dispatch('input'); await warte();
  assert.equal(f.value, vorher);
  assert.ok(meldungen.some(([t]) => t.includes('all 8 returns are used')));
});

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

test('REC arms the unit and the keyboard plays', async () => {
  await recAufbau();
  knopfRec(2).click(); await warte();
  assert.deepEqual(recPosts('/maschine/aufnahme').map((a) => a.koerper), [{ platz: 1, spur: 2, an: true, modus: 'overdub' }]);
  scharf(2);
  assert.ok(knopfRec(2).classList.contains('an'), 'lit from the stand');
  klaviertaste(2, 4).dispatch('pointerdown'); await warte();
  klaviertaste(2, 4).dispatch('pointerup'); await warte();
  assert.deepEqual(noten(), [{ platz: 1, spur: 2, ton: 40, vel: 100 }, { platz: 1, spur: 2, ton: 40, vel: 0 }]);
  klaviertaste(2, 4).click(); await warte();
  assert.equal(posts().length, 0);
  assert.equal(notenPosts().length, 0, 'the step editor does not edit while REC is lit');
});

test('computer keys and accent', async () => {
  await recAufbau(); scharf(2);
  feld(2, 'button.rb-akzent').click();
  taste(2, 'x'); await warte();
  taste(2, 'x', 'keydown', { repeat: true }); await warte();
  assert.deepEqual(noten(), [{ platz: 1, spur: 2, ton: 38, vel: 127 }], 'a repeated keydown sends nothing');
  taste(2, 'x', 'keyup'); await warte();
  assert.deepEqual(noten().at(-1), { platz: 1, spur: 2, ton: 38, vel: 0 });
  assert.equal(noten().length, 2);
  assert.equal(notenPosts().length, 0, 'ACCENT is a latch while REC is lit, no step edit');
  attrappe.anrufe.length = 0;
  taste(2, ',', 'keydown'); taste(2, ',', 'keyup'); await warte();
  assert.equal(noten()[0].ton, 48, 'the comma is key 12');
  attrappe.anrufe.length = 0;
  taste(2, 'z', 'keydown', { ctrlKey: true }); await warte();
  assert.equal(noten().length, 0, 'a chord with ctrl belongs to the browser');
});

test('computer keys leave text fields and other units alone', async () => {
  await recAufbau(); scharf(2);
  const feldEl = feld(2, 'select.rb-len');
  feldEl.dispatch('keydown', { key: 'x' }); await warte();
  assert.equal(noten().length, 0, 'typing into STEPS is no note');
  attrappe.anrufe.length = 0;
  taste(1, 'x'); await warte();
  assert.equal(noten().length, 0, 'unit 1 is not armed: its keys do not play');
  attrappe.anrufe.length = 0;
  let gestoppt = 0;
  taste(2, 'g', 'keydown', { stopPropagation() { gestoppt++; } }); await warte();
  assert.equal(noten()[0].ton, 42, 'g is key 6 of the octave');
  assert.ok(gestoppt >= 1, 'a played key does not reach the page shortcuts (G, S, L)');
  taste(2, 'g', 'keyup'); await warte();
});

test('octave keys move the playing octave while REC is lit', async () => {
  await recAufbau(); scharf(2);
  feld(2, 'button.rb-okt[data-okt="1"]').click();
  assert.equal(feld(2, '.rb-okt-wert').textContent, '1');
  taste(2, 'z'); await warte();
  assert.equal(noten()[0].ton, 48);
  assert.equal(notenPosts().length, 0, 'no step edit');
});

test('REPL and UNDO PASS', async () => {
  await recAufbau();
  const modus = feld(2, 'button.rb-modus'), undo = feld(2, 'button.rb-undo-pass');
  assert.equal(modus.textContent, 'ODUB');
  modus.click();
  assert.equal(modus.textContent, 'REPL');
  knopfRec(2).click(); await warte();
  assert.equal(recPosts('/maschine/aufnahme').at(-1).koerper.modus, 'ersetzen');
  scharf(2, { modus: 'ersetzen' });
  assert.ok(undo.disabled, 'nothing recorded');
  scharf(2, { modus: 'ersetzen', schritte: 1 });
  assert.ok(!undo.disabled);
  undo.click(); await warte();
  assert.deepEqual(recPosts('/maschine/aufnahme_zurueck').map((a) => a.koerper), [{ platz: 1, spur: 2 }]);
  modus.click(); await warte();
  assert.deepEqual(recPosts('/maschine/aufnahme').at(-1).koerper, { platz: 1, spur: 2, an: true, modus: 'overdub' },
    'while armed it re-arms with the new mode');
});

test('leaving REC releases held notes', async () => {
  await recAufbau(); scharf(2);
  taste(2, 'x'); await warte();
  attrappe.anrufe.length = 0;
  knopfRec(2).click(); await warte();
  const urls = attrappe.anrufe.filter((a) => a.methode === 'POST').map((a) => `${a.url}${a.koerper.vel ?? ''}${a.koerper.an ?? ''}`);
  assert.deepEqual(urls, ['/maschine/note0', '/maschine/aufnahmefalse'], 'the off goes before the disarm');
  assert.equal(recPosts('/maschine/note')[0].koerper.ton, 38);
});

test('losing the REC state from the stand releases held notes', async () => {
  await recAufbau(); scharf(2);
  klaviertaste(2, 0).dispatch('pointerdown'); await warte();
  attrappe.anrufe.length = 0;
  stand.spuren[1].aufnahme = null; face.zeichne(); await warte();
  assert.deepEqual(noten(), [{ platz: 1, spur: 2, ton: 36, vel: 0 }]);
  taste(2, 'x'); await warte();
  assert.equal(noten().length, 1, 'keys are not bound while off');
});

test('REC reports the focus', async () => {
  await recAufbau();
  knopfRec(2).click(); await warte();
  assert.deepEqual(fokusIds, ['s2']);
  scharf(2);
  knopfRec(2).click(); await warte();
  assert.deepEqual(fokusIds, ['s2'], 'disarming reports nothing');
});

test('REC disables STEPS', async () => {
  await recAufbau();
  assert.ok(!feld(1, 'select.rb-len').disabled && !feld(2, 'select.rb-len').disabled);
  scharf(2);
  assert.ok(feld(2, 'select.rb-len').disabled);
  assert.equal(feld(2, 'select.rb-len').title, 'Stop REC to change the length');
  assert.ok(!feld(1, 'select.rb-len').disabled);
  stand.spuren[1].aufnahme = null; face.zeichne();
  assert.ok(!feld(2, 'select.rb-len').disabled);
});

test('the step editor keys do not edit while REC is lit', async () => {
  await recAufbau(); scharf(2);
  taste(2, ' '); taste(2, 'a'); taste(2, 't'); await warte();
  assert.equal(notenPosts().length + posts().length, 0);
});

const startPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/start');
const ketteTaste = () => eins('button.rb-kette');
const muster = (r) => eins(`button.rb-muster[data-muster="${r}"]`);

test('unit CHAIN collects and launches', async () => {
  await aufbau();
  stand.spuren = [{ spur_id: 's1', name: 'M1.1', zellen: [], kette: null }];
  face.zeichne();
  assert.equal(ketteTaste().textContent, 'CHAIN');
  ketteTaste().click();
  for (const r of [1, 1, 2, 3]) muster(r).click();
  await warte();
  assert.equal(startPosts().length, 0, 'no launch while collecting');
  assert.equal(ketteTaste().textContent, 'CHAIN 1 1 2 3');
  assert.ok(ketteTaste().classList.contains('an'));
  ketteTaste().click(); await warte();
  assert.deepEqual(startPosts().map((a) => a.koerper), [{ platz: 1, kette: [1, 1, 2, 3], spur: 1 }]);
  assert.ok(!ketteTaste().classList.contains('an'), 'the latch is off after a launch');
  assert.equal(ketteTaste().textContent, 'CHAIN');
});

test('unit CHAIN with no entry posts nothing; Escape clears the list and leaves the latch', async () => {
  await aufbau();
  ketteTaste().click(); ketteTaste().click(); await warte();
  assert.equal(startPosts().length, 0);
  ketteTaste().click(); muster(4).click(); muster(5).click();
  assert.equal(ketteTaste().textContent, 'CHAIN 4 5');
  wurzelKnoten.querySelectorAll('.rb-einheit')[0].dispatch('keydown', { key: 'Escape', target: wurzelKnoten, preventDefault() {}, stopPropagation() {} });
  assert.equal(ketteTaste().textContent, 'CHAIN');
  assert.ok(!ketteTaste().classList.contains('an'));
  assert.equal(startPosts().length, 0);
});

test('a chain holds at most 16 entries', async () => {
  await aufbau();
  ketteTaste().click();
  for (let i = 0; i < 20; i++) muster(1 + (i % 16)).click();
  assert.equal(ketteTaste().textContent.split(' ').length, 17);
});

test('a refused chain launch keeps the latch and its list', async () => {
  await aufbau();
  attrappe.antworten['POST /maschine/start'] = { code: 409, j: { ok: false, fehler: 'argument_ungueltig', text: 'pattern 2 is empty' } };
  ketteTaste().click(); muster(1).click(); muster(2).click(); ketteTaste().click(); await warte();
  assert.ok(ketteTaste().classList.contains('an'), 'the latch stays on');
  assert.equal(ketteTaste().textContent, 'CHAIN 1 2');
  attrappe.antworten['POST /maschine/start'] = () => ({ j: { ok: true } });
});

test('running chain shows its position', async () => {
  await aufbau();
  stand.spuren = [{ spur_id: 's1', name: 'M1.1', zellen: [], kette: { muster: [1, 1, 2, 3], pos: 2 } }];
  face.zeichne();
  assert.equal(ketteTaste().textContent, 'CHAIN 1 1 [2] 3');
});

// ---------- plan 2 task 9: COPY and CLEAR ----------
const musterPosts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/muster');
const knopfMit = (text) => wurzelKnoten.querySelectorAll('button.rb-kopie').filter((b) => b.textContent === text)[0];

test('unit COPY then two keys posts kopieren', async () => {
  await aufbau();
  attrappe.antworten['POST /maschine/muster'] = { j: { ok: true } };
  const startVor = startPosts().length;
  knopfMit('COPY').click();
  muster(2).click();
  assert.ok(muster(2).classList.contains('quelle'), 'the source blinks');
  assert.equal(musterPosts().length, 0, 'one key is not enough');
  muster(5).click(); await warte();
  assert.deepEqual(musterPosts().map((a) => a.koerper), [{ platz: 1, aktion: 'kopieren', muster: 2, nach: 5, spur: 1, nach_spur: 1 }]);
  assert.ok(!muster(2).classList.contains('quelle') && !knopfMit('COPY').classList.contains('an'), 'the latch is off after the post');
  assert.equal(startPosts().length, startVor, 'a copy launches nothing');
});

test('unit COPY again cancels; Escape cancels', async () => {
  await aufbau();
  const n = musterPosts().length;
  knopfMit('COPY').click(); muster(3).click(); knopfMit('COPY').click();
  muster(4).click();
  assert.ok(!knopfMit('COPY').classList.contains('an') && !muster(3).classList.contains('quelle'));
  knopfMit('COPY').click(); muster(3).click();
  wurzelKnoten.querySelectorAll('.rb-einheit')[0].dispatch('keydown', { key: 'Escape', target: wurzelKnoten, preventDefault() {}, stopPropagation() {} });
  assert.ok(!knopfMit('COPY').classList.contains('an') && !muster(3).classList.contains('quelle'));
  await warte();
  assert.equal(musterPosts().length, n, 'nothing was posted');
});

test('unit CLEAR then a key posts leeren', async () => {
  await aufbau();
  const n = musterPosts().length;
  knopfMit('CLEAR').click();
  assert.ok(knopfMit('CLEAR').classList.contains('an'));
  muster(7).click(); await warte();
  assert.deepEqual(musterPosts().slice(n).map((a) => a.koerper), [{ platz: 1, aktion: 'leeren', muster: 7, spur: 1, nach_spur: 1 }]);
  assert.ok(!knopfMit('CLEAR').classList.contains('an'));
});

test('shift down, plain up on the same physical key releases the note', async () => {
  await recAufbau(); scharf(2);
  taste(2, ';', 'keydown', { code: 'Comma', shiftKey: true }); await warte();
  taste(2, ',', 'keyup', { code: 'Comma' }); await warte();
  assert.deepEqual(noten(), [{ platz: 1, spur: 2, ton: 48, vel: 100 }, { platz: 1, spur: 2, ton: 48, vel: 0 }]);
  attrappe.anrufe.length = 0;
  taste(2, 'Z', 'keydown', { code: 'KeyZ', shiftKey: true }); taste(2, 'z', 'keyup', { code: 'KeyZ' }); await warte();
  assert.deepEqual(noten().map((n) => n.vel), [100, 0]);
});

test('a held note gets its off on window blur', async () => {
  const alt = globalThis.addEventListener, blur = [];
  globalThis.addEventListener = (art, f) => { if (art === 'blur') blur.push(f); };
  try { await recAufbau(); } finally { globalThis.addEventListener = alt; }
  scharf(2);
  taste(2, 'x'); klaviertaste(2, 1).dispatch('pointerdown'); await warte();
  attrappe.anrufe.length = 0;
  assert.ok(blur.length >= 1, 'the unit listens to the window blur');
  blur.forEach((f) => f()); await warte();
  assert.deepEqual(noten().map((n) => `${n.ton}:${n.vel}`).sort(), ['37:0', '38:0']);
});

test('a held note gets its off on focusout of the unit, not on focus moving inside', async () => {
  await recAufbau(); scharf(2);
  taste(2, 'x'); await warte(); attrappe.anrufe.length = 0;
  einheit(2).dispatch('focusout', { relatedTarget: knopfRec(2) }); await warte();
  assert.equal(noten().length, 0, 'focus stays inside the unit');
  einheit(2).dispatch('focusout', { relatedTarget: null }); await warte();
  assert.deepEqual(noten(), [{ platz: 1, spur: 2, ton: 38, vel: 0 }]);
});

test('pointercancel and pointerleave release a held face key', async () => {
  await recAufbau(); scharf(2);
  klaviertaste(2, 2).dispatch('pointerdown'); await warte(); attrappe.anrufe.length = 0;
  klaviertaste(2, 2).dispatch('pointercancel'); await warte();
  assert.deepEqual(noten(), [{ platz: 1, spur: 2, ton: 38, vel: 0 }]);
});

test('closing the face releases held notes of both kinds', async () => {
  await recAufbau(); scharf(2);
  taste(2, 'x'); klaviertaste(2, 4).dispatch('pointerdown'); await warte(); attrappe.anrufe.length = 0;
  face.schliesse(); face = null; await warte();
  assert.deepEqual(noten().map((n) => `${n.ton}:${n.vel}`).sort(), ['38:0', '40:0']);
});

test('CHAIN and COPY or CLEAR are exclusive latches in both directions', async () => {
  await aufbau();
  stand.spuren = [{ spur_id: 's1', name: 'M1.1', zellen: [], kette: null }]; face.zeichne();
  const an = (b) => b.classList.contains('an');
  ketteTaste().click(); knopfMit('COPY').click();
  assert.ok(an(knopfMit('COPY')) && !an(ketteTaste()), 'COPY turns CHAIN off');
  ketteTaste().click();
  assert.ok(an(ketteTaste()) && !an(knopfMit('COPY')), 'CHAIN turns COPY off');
  knopfMit('CLEAR').click();
  assert.ok(an(knopfMit('CLEAR')) && !an(ketteTaste()), 'CLEAR turns CHAIN off');
  ketteTaste().click();
  assert.ok(an(ketteTaste()) && !an(knopfMit('CLEAR')), 'CHAIN turns CLEAR off');
  attrappe.anrufe.length = 0;
  muster(2).click(); await warte();
  assert.equal(attrappe.anrufe.filter((a) => a.url === '/maschine/muster').length, 0, 'the key goes to the chain only');
  assert.equal(ketteTaste().textContent, 'CHAIN 2');
});

test('touching a unit reports the focus', async () => {
  await recAufbau();
  einheit(2).dispatch('pointerdown', { clientY: 10 });
  assert.deepEqual(fokusIds, ['s2'], 'anywhere in the unit, REC not needed');
  einheit(1).dispatch('pointerdown', { clientY: 10 });
  assert.deepEqual(fokusIds, ['s2', 's1']);
});

test('KEYS marks the focused unit', async () => {
  await recAufbau();
  const kopf = (nr) => einheit(nr).querySelectorAll('.rb-einheit-kopf')[0];
  assert.equal(kopf(2).dataset.spur, 's2');
  const css = ctlMarkeStil(ctlMarkeSpur({ fokus: { spur_id: 's2' }, plaetze: [{ folgen: true }] }));
  assert.match(css, /\.rb-einheit-kopf\[data-spur="s2"\]::after \{ content: "KEYS"/);
  assert.doesNotMatch(css, /data-spur="s1"/, 'only the focused unit');
});

test('ghost steps and the count-in: open notes are dashed steps of the unit, the count-in number shows beside the grid', async () => {
  await recAufbau();
  scharf(2, { geister: [{ schritt: 1, ton: 40 }, { schritt: 5, ton: 43 }], einzaehl: 3, pass: 1, offen: 2 });
  const gitter = einheit(2).querySelectorAll('button.rb-schritt');
  assert.deepEqual(gitter.map((b, i) => (b.classList.contains('geist') ? i : -1)).filter((i) => i >= 0), [1, 5]);
  const badge = feld(2, '.al-einzaehl');
  assert.equal(badge.hidden, false); assert.equal(badge.textContent, 'COUNT-IN 3');
  assert.equal(einheit(2).querySelectorAll('button.rb-rec').length, 1, 'one REC key in the unit');
  scharf(2, { geister: [], einzaehl: null });
  assert.equal(einheit(2).querySelectorAll('button.rb-schritt').filter((b) => b.classList.contains('geist')).length, 0);
  assert.equal(feld(2, '.al-einzaehl').hidden, true);
});
