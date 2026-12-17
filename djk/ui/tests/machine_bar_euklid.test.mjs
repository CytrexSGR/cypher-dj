// TAKT euclid: the generator (one source for page and server) has fixed values; the face writes the euclid row of the selected track.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { bjorklund, euklidMuster, euklidTreffer, setzeEuklid, euklidSchritte } from '../public/maschine/bar_euklid.js';
import { rolleZeileAus } from '../project/machine_ausrollen.ts';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const zeige = (g) => g.map((x) => (x ? 'x' : '.')).join('');

test('bjorklund and euklidMuster give fixed values (E(3,8), E(5,8), op sub, tro, rotation)', () => {
  assert.equal(zeige(bjorklund(3, 8)), 'x..x..x.');
  assert.equal(zeige(bjorklund(5, 8)), 'x.xx.xx.');
  assert.equal(zeige(bjorklund(0, 4)) + zeige(bjorklund(9, 4)) + bjorklund(3, 0).length, '....xxxx0');
  const e = (o) => ({ p1: 5, p2: 3, r1: 0, r2: 0, tro: 0, op: 'or', ...o });
  assert.equal(zeige(euklidMuster(e({ op: 'sub' }), 8)), '..x..x..');
  assert.equal(zeige(euklidMuster(e({ op: 'sub', tro: 2 }), 8)), '....x..x');
  assert.equal(zeige(euklidMuster(e({ p2: 0, r1: 1 }), 8)), '.x.xx.xx');
  assert.deepEqual(euklidTreffer(e({ p2: 0 }), 16), [0, 3, 6, 9, 12]);
});

test('setzeEuklid sets, keeps other row fields, removes the entry when empty', () => {
  const z = { id: 'z', noten: [] };
  const an = setzeEuklid(z, 60, { p1: 4, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' });
  assert.equal(an.zeilen['60'].euklid.p1, 4);
  assert.ok(!('zeilen' in setzeEuklid(an, 60, null)));
  const mit = setzeEuklid({ ...z, zeilen: { 60: { x: 1 } } }, 60, { p1: 1, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' });
  assert.deepEqual(Object.keys(setzeEuklid(mit, 60, null).zeilen['60']), ['x']);
});

// ---------- DOM part ----------
let baueTaktFace, neuerSchreiber, proj, face, wurzelKnoten, meldungen;
const warte = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
const posts = () => attrappe.anrufe.filter((a) => a.methode === 'POST' && a.url === '/maschine/zelle');
const eins = (s) => wurzelKnoten.querySelectorAll(s)[0];
const trigs = () => wurzelKnoten.querySelectorAll('button.tk-trig');

async function aufbau(zelle) {
  face?.schliesse();
  proj = { spuren: [{ id: 's1', nr: 1, ausgang: { art: 'gruppe', id: 'g1' }, mzellen: [zelle, ...Array(15).fill(null)] }] };
  const stand = { gruppe_id: 'g1', typ: 'takt16', raster: 'takt', lauf: { muster: null, ab_beat: 0, wartend: null, durchlauf: 0 } };
  meldungen = []; attrappe.anrufe.length = 0;
  const schreiber = neuerSchreiber({ melde: () => {}, nachher: async () => {} });
  wurzelKnoten = new attrappe.body.constructor('div');
  face = baueTaktFace(wurzelKnoten, { platz: 1, typ: 'takt16', projekt: () => proj, stand: () => stand, editMuster: () => 1, spur: () => 1, sende: schreiber.sende,
    melde: (t) => meldungen.push(t), beat: () => 0, bpm: () => 124 });
  face.zeichne();
}
before(async () => {
  installiere({ html: '', antworten: { 'POST /maschine/zelle': (k) => { proj.spuren[k.spur - 1].mzellen[k.slot - 1] = { ...k.zelle, id: k.zelle.id ?? 'neu' }; return { j: { ok: true } }; } } });
  ({ baueTaktFace } = await import('../public/maschine/bar.js'));
  ({ neuerSchreiber } = await import('../public/maschine/write.js'));
});
const zelle16 = () => ({ id: 'z1', name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten: [{ id: 'a', ton: 38, vel: 100, beat: 0.25, laenge: 0.25 }] });

test('face: ON writes the default entry on the first trig pitch, P1 7 writes p1: 7, hits shown, trig click refused, OFF removes it', async () => {
  await aufbau(zelle16());
  eins('button.tk-euklid').click();
  assert.ok(!eins('.tk-euklid-streifen').hidden);
  eins('button.tk-eu-an').click(); await warte();
  assert.equal(posts().length, 1);
  assert.deepEqual(posts()[0].koerper.zelle.zeilen, { 38: { euklid: { p1: 4, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } });
  assert.equal(posts()[0].koerper.zelle.noten.length, 1, 'stored trigs stay');
  const p1 = eins('input.tk-eu-p1'); p1.value = '7'; p1.dispatch('change'); await warte();
  assert.equal(posts().length, 2);
  assert.equal(posts()[1].koerper.zelle.zeilen['38'].euklid.p1, 7);
  assert.deepEqual([...Array(16).keys()].filter((i) => trigs()[i].classList.contains('euklid')), euklidTreffer({ p1: 7, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' }, 16));
  assert.ok(trigs()[1].classList.contains('verdeckt'), 'the stored trig on step 1 is dimmed');
  trigs()[2].dispatch('pointerdown', {}); trigs()[2].dispatch('pointerup', {}); await warte();
  assert.equal(posts().length, 2, 'a trig click writes nothing');
  assert.deepEqual(meldungen, ['Euclid is on for this track: switch it off to edit trigs']);
  eins('button.tk-eu-an').click(); await warte();
  assert.equal(posts().length, 3);
  assert.ok(!('zeilen' in posts()[2].koerper.zelle));
  assert.equal(posts()[2].koerper.zelle.noten.length, 1, 'the trigs come back');
  assert.ok(!trigs()[0].classList.contains('euklid') && trigs()[1].classList.contains('an') && !trigs()[1].classList.contains('verdeckt'));
});

test('face: an empty track uses the TRIG default note 60; E(5,16) hits on keys 1 4 7 10 13', async () => {
  await aufbau({ ...zelle16(), noten: [] });
  eins('button.tk-euklid').click();
  eins('button.tk-eu-an').click(); await warte();
  assert.deepEqual(Object.keys(posts()[0].koerper.zelle.zeilen), ['60']);
  const p1 = eins('input.tk-eu-p1'); p1.value = '5'; p1.dispatch('change'); await warte();
  assert.deepEqual([...Array(16).keys()].filter((i) => trigs()[i].classList.contains('euklid')), [0, 3, 6, 9, 12]);
});

// ---- S-FEIN F2: the steps of the generator are the steps of the cell ----
test('euklidSchritte: 16 over a bar of 1/16, 32 over a bar of 1/32, 2..128 like the face', () => {
  assert.equal(euklidSchritte({ laenge_beats: 4 }), 16);
  assert.equal(euklidSchritte({ laenge_beats: 4, schritt: 0.125 }), 32);
  assert.equal(euklidSchritte({ laenge_beats: 2, schritt: 0.125 }), 16);
  assert.equal(euklidSchritte({ laenge_beats: 16, schritt: 0.125 }), 128);
  assert.equal(euklidSchritte({ laenge_beats: 64 }), 128);
  assert.equal(euklidSchritte(null), 16);
});

test('the unroller spreads E(5,32) over the 32 steps of a 1/32 cell, the hits sit on step * 0.125 beat', () => {
  const e = { p1: 5, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' };
  const z = { id: 'c', name: 'c', farbe: 1, art: 'midi', laenge_beats: 4, schritt: 0.125, noten: [], zeilen: { 60: { euklid: e } } };
  const n = euklidSchritte(z);
  assert.equal(n, 32);
  const ev = rolleZeileAus({ typ: 'takt16', raster: 'takt' }, [z], { rastend: () => new Set() }).strom[0].einlauf.n;
  const an = ev.filter((x) => x[3] === 1).map((x) => x[0]).sort((a, b) => a - b);
  assert.deepEqual(an, euklidTreffer(e, n).map((i) => i * 0.125));
  assert.equal(an.length, 5);
});
