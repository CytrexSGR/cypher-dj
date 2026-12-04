// TAKT euclid: the page copy equals the server generator; the face writes the euclid row of the selected track.
// Elements are compared with `a === b`, never with assert.equal.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { bjorklund as sBj, euklidMuster as sMuster } from '../project/machine_euklid.ts';
import { bjorklund, euklidMuster, euklidTreffer, setzeEuklid } from '../public/maschine/bar_euklid.js';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

const serverTreffer = (e, n) => sMuster(e, n).flatMap((an, i) => (an ? [i] : []));

test('bjorklund equals the server function for n 8, 13, 16, 32 and every k 0..n', () => {
  for (const n of [8, 13, 16, 32]) for (let k = 0; k <= n; k++) assert.deepEqual(bjorklund(k, n), sBj(k, n), `E(${k},${n})`);
});

test('euklidTreffer equals the server combination for 12 settings (each op, rotations, tro both ways)', () => {
  const tabelle = [
    [{ p1: 5, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' }, 16], [{ p1: 5, p2: 3, r1: 0, r2: 0, tro: 0, op: 'or' }, 16],
    [{ p1: 5, p2: 3, r1: 0, r2: 0, tro: 0, op: 'xor' }, 16], [{ p1: 7, p2: 4, r1: 1, r2: 0, tro: 0, op: 'and' }, 16],
    [{ p1: 7, p2: 4, r1: 1, r2: 2, tro: 0, op: 'sub' }, 16], [{ p1: 3, p2: 2, r1: -3, r2: 5, tro: 2, op: 'or' }, 8],
    [{ p1: 9, p2: 5, r1: 20, r2: -20, tro: -4, op: 'xor' }, 13], [{ p1: 4, p2: 4, r1: 0, r2: 0, tro: 0, op: 'sub' }, 16],
    [{ p1: 11, p2: 6, r1: 127, r2: -127, tro: 127, op: 'and' }, 32], [{ p1: 13, p2: 7, r1: 5, r2: 9, tro: -127, op: 'or' }, 32],
    [{ p1: 20, p2: 0, r1: 0, r2: 0, tro: 3, op: 'sub' }, 16], [{ p1: 0, p2: 5, r1: 2, r2: 2, tro: -1, op: 'xor' }, 16]];
  assert.equal(tabelle.length, 12);
  for (const [e, n] of tabelle) {
    assert.deepEqual(euklidMuster(e, n), sMuster(e, n), JSON.stringify(e));
    assert.deepEqual(euklidTreffer(e, n), serverTreffer(e, n), JSON.stringify(e));
  }
  assert.deepEqual(euklidTreffer({ p1: 5, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' }, 16), [0, 3, 6, 9, 12]);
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
