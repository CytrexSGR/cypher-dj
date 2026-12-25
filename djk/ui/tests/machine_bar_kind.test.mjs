// The step face by kind of instrument: drum lanes, chords from the studio key or played on a keyboard, slice numbers of a break.
// The pure part (bar_kind_model.js), then the face (bar.js with bar_kind.js) on a DOM stand-in.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { aendereSchritt, akkordName, akkordToene, inReihenfolge, scheibenText, scheibenTon, setzeSchritt, stufenDerTonart, toeneImSchritt }
  from '../public/maschine/bar_kind_model.js';
import { setzeTrig, trigsAusZelle } from '../public/maschine/bar_model.js';
import { meldeNote } from '../public/maschine/notes_tasten.js';
import { TROMMEL_KARTEN } from '../project/trommel_map.ts';
import { euklidTreffer } from '../public/maschine/bar_euklid.js';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const zelle = (noten = []) => ({ id: 'z1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten });
const nt = (beat, ton, mehr = {}) => ({ beat, ton, vel: 100, laenge: 0.25, ...mehr });
const paare = (z) => z.noten.map((n) => [n.beat, n.ton]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

test('chord names, chords from root and type, the seven chords of a key', () => {
  assert.equal(akkordName([57, 60, 64]), 'Am');
  assert.equal(akkordName([60, 64, 67, 71]), 'Cmaj7');
  assert.equal(akkordName([64, 69, 72]), 'Am', 'an inversion is named by its root');
  assert.equal(akkordName([45, 52]), 'A5');
  assert.equal(akkordName([]), '');
  assert.deepEqual(akkordToene(9, 'm7'), [69, 72, 76, 79]);
  assert.deepEqual(stufenDerTonart({ grundton: 9, skala: 'minor' }).map((s) => s.name), ['Am', 'Bdim', 'C', 'Dm', 'Em', 'F', 'G']);
  assert.deepEqual(stufenDerTonart(undefined), []);
});

test('the notes of one step: a chord replaces them and keeps velocity and length, one drum lane leaves the others alone', () => {
  const z = zelle([nt(0, 36), nt(0, 42), nt(0.5, 60, { id: 'a', vel: 80, laenge: 1 })]);
  assert.deepEqual(toeneImSchritt(z, 0), [36, 42]);
  const chord = setzeSchritt(z, 2, [57, 60, 64]);
  assert.deepEqual(toeneImSchritt(chord, 2), [57, 60, 64]);
  assert.ok(chord.noten.filter((n) => n.beat === 0.5).every((n) => n.vel === 80 && n.laenge === 1));
  assert.deepEqual(toeneImSchritt(aendereSchritt(chord, 2, { ton: 62 }), 2), [62, 65, 69], 'NOTE moves the whole chord');
  assert.ok(aendereSchritt(chord, 2, { vel: 50 }).noten.filter((n) => n.beat === 0.5).every((n) => n.vel === 50));
  assert.deepEqual(paare(setzeTrig(z, 0, null, undefined, 42)), [[0, 36], [0.5, 60]]);
  assert.deepEqual(paare(setzeTrig(z, 0, {}, { ton: 39 }, 39)).filter((p) => p[0] === 0), [[0, 36], [0, 39], [0, 42]]);
  assert.equal(trigsAusZelle(z, 16, 42)[0].ton, 42);
  assert.equal(trigsAusZelle(z, 16, 39)[0], null);
  assert.equal(scheibenText(scheibenTon(4), 32), '5');
  assert.equal(scheibenText(scheibenTon(4, true), 32), '5R');
  assert.deepEqual(paare(inReihenfolge(zelle(), 4, 2)), [[0, 0], [0.25, 1], [0.5, 0], [0.75, 1]]);
});

// ---------- the face on a DOM stand-in ----------
let baueTaktFace, neuerSchreiber, proj, face, wurzel, ids = 0, stand;
const meldungen = [];
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
const eins = (s) => wurzel.querySelectorAll(s)[0];
const alle = (s) => wurzel.querySelectorAll(s);
const klick = async (el) => { el.click(); await warte(); face.zeichne(); };
const trig = async (i, opt = {}) => { const b = alle('button.tk-trig')[i]; b.dispatch('pointerdown', {}); b.dispatch('pointerup', opt); await warte(); face.zeichne(); };
const knopfMit = (klasse, text) => [...alle(`button.${klasse}`)].find((b) => b.textContent === text);

async function aufbau(art, noten = [], tonart = undefined) {
  face?.schliesse();
  const mitId = noten.map((n) => ({ ...n, id: n.id ?? `n${++ids}` }));   // stored notes always carry an id
  proj = { tonart, spuren: [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: [zelle(mitId), ...Array(15).fill(null)] }] };
  stand = { gruppe_id: 'g1', typ: 'frei', raster: 'takt', spuren: [{ face: art }], lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 } };
  attrappe.anrufe.length = 0;
  meldungen.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzel = new attrappe.body.constructor('div');
  face = baueTaktFace(wurzel, { platz: 1, typ: 'frei', projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => 1, sende: schreiber.sende,
    melde: (t) => meldungen.push(t), beat: () => 0, bpm: () => 124 });
  face.zeichne();
}
before(async () => {
  installiere({ html: '', antworten: {
    'POST /maschine/zelle': (k) => {
      const noten = k.zelle.noten.map((n) => ({ ...n, id: n.id ?? `n${++ids}` }));
      proj.spuren[k.spur - 1].mzellen[k.slot - 1] = { ...k.zelle, noten, id: k.zelle.id ?? 'neu' };
      return { j: { ok: true } };
    },
    'POST /maschine/noten': (k) => {   // as the server: the new notes get ids
      const z = proj.spuren[k.spur - 1].mzellen[k.slot - 1];
      const dazu = (k.dazu ?? []).map((n) => ({ ...n, id: `n${++ids}` }));
      proj.spuren[k.spur - 1].mzellen[k.slot - 1] = { ...z, noten: [...z.noten.filter((n) => !(k.weg ?? []).includes(n.id)), ...dazu] };
      return { j: { ok: true } };
    } } });
  ({ baueTaktFace } = await import('../public/maschine/bar.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});
const notenJetzt = () => paare(proj.spuren[0].mzellen[0]);

test('drum face: a lane per drum with its name; a lane cell and a trig key edit that drum only', async () => {
  await aufbau({ kind: 'drum', lanes: TROMMEL_KARTEN['drums-909'] }, [nt(0, 36, { id: 'k' })]);
  const namen = [...alle('button.tk-bahn-name')].map((b) => b.textContent);
  assert.deepEqual(namen.slice(0, 4), ['Kick', 'Rim', 'Snare', 'Clap']);
  const reihe = (i) => alle('.tk-bahn')[i].querySelectorAll('button.tk-punkt');
  await klick(reihe(3)[4]);   // clap on step 5
  await klick(reihe(3)[0]);   // clap on the kick step
  assert.deepEqual(notenJetzt(), [[0, 36], [0, 39], [1, 39]]);
  await trig(0);   // the trig keys work on the picked lane: the kick goes, the clap of that step stays
  assert.deepEqual(notenJetzt(), [[0, 39], [1, 39]]);
  await klick(alle('button.tk-bahn-name')[3]);
  assert.ok(alle('button.tk-trig')[4].classList.contains('an'));
  await trig(8);
  assert.deepEqual(notenJetzt(), [[0, 39], [1, 39], [2, 39]]);
  assert.equal(face.vorgabe().ton, 39, 'the REC pads play the picked drum');
});

test('poly face: a chord from the studio key goes onto the next steps and onto a held step; keys played on a keyboard too', async () => {
  await aufbau({ kind: 'poly' }, [], { grundton: 9, skala: 'minor' });
  await trig(0);
  assert.equal(notenJetzt().length, 1, 'without a pick a step is one note as before');
  await klick(knopfMit('tk-stufe', 'Am'));
  await trig(4);
  assert.deepEqual(toeneImSchritt(proj.spuren[0].mzellen[0], 4), [69, 72, 76]);
  assert.equal(alle('button.tk-trig')[4].textContent, 'Am');
  await trig(4, { shiftKey: true });   // latch the step
  await klick(knopfMit('tk-stufe', 'F'));
  assert.equal(alle('button.tk-trig')[4].textContent, 'F');
  for (const ton of [48, 52, 55]) meldeNote({ ton, vel: 90 });
  for (const ton of [48, 52, 55]) meldeNote({ ton, vel: 0 });
  await warte(); face.zeichne();
  assert.deepEqual(toeneImSchritt(proj.spuren[0].mzellen[0], 4), [48, 52, 55]);
  assert.equal(alle('button.tk-trig')[4].textContent, 'C');
  await trig(4, { shiftKey: true });
  const vorher = posts().length;
  meldeNote({ ton: 50, vel: 90 }); meldeNote({ ton: 50, vel: 0 });
  await warte();
  assert.equal(posts().length, vorher, 'without a held step a played key writes nothing');
});

test('slice face: the keys show slice numbers; pick a number and click steps; IN ORDER puts the break back', async () => {
  await aufbau({ kind: 'slice', slices: 16 }, inReihenfolge(zelle(), 16, 16).noten);
  // a slice on a key is marked, so it is not read as the number of the step
  assert.deepEqual([...alle('button.tk-trig')].slice(0, 4).map((b) => b.textContent), ['#1', '#2', '#3', '#4']);
  await klick(alle('button.tk-scheibe')[8]);
  await trig(1);
  assert.deepEqual(toeneImSchritt(proj.spuren[0].mzellen[0], 1), [8]);
  assert.equal(alle('button.tk-trig')[1].textContent, '#9');
  await klick(eins('button.tk-rueck'));
  await trig(2);
  assert.equal(alle('button.tk-trig')[2].textContent, '#9R');
  await trig(2);
  assert.deepEqual(toeneImSchritt(proj.spuren[0].mzellen[0], 2), [], 'the same pick again clears the step');
  await klick(eins('button.tk-gerade'));
  assert.deepEqual(notenJetzt(), Array.from({ length: 16 }, (_, k) => [k / 4, k]));
});

test('every other instrument keeps the plain face', async () => {
  await aufbau(null, [nt(0, 60, { id: 'a' })]);
  assert.ok(eins('.tk-art').hidden);
  assert.equal(alle('button.tk-trig')[0].textContent, '1');
});

test('poly face: after another octave is chosen the chord keys write in that octave', async () => {
  await aufbau({ kind: 'poly' }, [], { grundton: 9, skala: 'minor' });
  const oktave = eins('select.tk-oktave');
  oktave.value = '2';
  oktave.dispatch('change', {});
  await warte(); face.zeichne();
  await klick(knopfMit('tk-stufe', 'Am'));
  await trig(0);
  assert.deepEqual(toeneImSchritt(proj.spuren[0].mzellen[0], 0), [57, 60, 64]);
});

test('drum face: the lane of a Euclid drum shows its hits and takes no click; the other lanes work', async () => {
  await aufbau({ kind: 'drum', lanes: TROMMEL_KARTEN['drums-909'] });
  proj.spuren[0].mzellen[0].zeilen = { 36: { euklid: { p1: 4, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } };
  face.zeichne();
  const reihe = (i) => alle('.tk-bahn')[i].querySelectorAll('button.tk-punkt');
  const an = () => [...reihe(0)].flatMap((b, k) => (b.classList.contains('an') ? [k] : []));
  const hits = euklidTreffer(proj.spuren[0].mzellen[0].zeilen['36'].euklid, 16);
  assert.ok(hits.length > 0);
  assert.deepEqual(an(), hits, 'the kick that sounds is on its lane');
  await klick(reihe(0)[1]);
  assert.equal(posts().length, 0, 'a note there would never sound');
  assert.match(meldungen.at(-1) ?? '', /Euclid is on/);
  await klick(reihe(3)[4]);
  assert.deepEqual(notenJetzt(), [[1, 39]]);
});

test('a keyboard key released after leaving the poly track does not stay down and writes nothing elsewhere', async () => {
  await aufbau({ kind: 'poly' }, [], { grundton: 9, skala: 'minor' });
  await trig(0);
  meldeNote({ ton: 48, vel: 90 });
  stand.spuren[0].face = { kind: 'drum', lanes: TROMMEL_KARTEN['drums-909'] };
  face.zeichne();
  meldeNote({ ton: 48, vel: 0 });
  stand.spuren[0].face = { kind: 'poly' };
  face.zeichne();
  await trig(4, { shiftKey: true });
  for (const ton of [57, 60, 64]) meldeNote({ ton, vel: 90 });
  for (const ton of [57, 60, 64]) meldeNote({ ton, vel: 0 });
  await warte(); face.zeichne();
  assert.deepEqual(toeneImSchritt(proj.spuren[0].mzellen[0], 4), [57, 60, 64]);
});
