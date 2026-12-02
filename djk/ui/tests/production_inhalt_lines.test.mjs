// Content lane, slice 1 (C13), task 12: the row of the lane in the row table, its head in the head order, and the page state behind the C button.
import test from 'node:test';
import assert from 'node:assert/strict';
import { zeilenFuer, zeilenHoehe, INHALT_HOEHE, SPUR_HOEHE, inhaltZeile, spurIndexBeiTabelle } from '../public/production/layout.js';
import { kopfFolge } from '../public/production/track_heads.js';
import { arrBild, inhaltIndizes } from '../public/production/timeline_operation.js';

const projekt = () => ({ spuren: [{ id: 's1', art: 'audio', clips: [] }, { id: 's2', art: 'instrument', clips: [] }, { id: 's3', art: 'audio', clips: [] }] });

test('without an open content lane the row table is unchanged', () => {
  const p = projekt();
  assert.deepEqual(zeilenFuer(p, [], new Map(), new Set(), new Set()), zeilenFuer(p));
  assert.equal(zeilenHoehe(zeilenFuer(p)), 3 * SPUR_HOEHE);
});

test('an open content lane is ONE row directly under its track and moves the rows below it', () => {
  const t = zeilenFuer(projekt(), [], new Map(), new Set(), new Set([0]));
  assert.deepEqual(t.map((z) => [z.art, z.spur]), [['spur', 0], ['inhalt', 0], ['spur', 1], ['spur', 2]]);
  assert.deepEqual(inhaltZeile(t, 0), { art: 'inhalt', spur: 0, y: SPUR_HOEHE, h: INHALT_HOEHE });
  assert.equal(t[2].y, SPUR_HOEHE + INHALT_HOEHE);
  assert.equal(zeilenHoehe(t), 3 * SPUR_HOEHE + INHALT_HOEHE);
  assert.equal(inhaltZeile(t, 2), null);
  assert.equal(spurIndexBeiTabelle(t, SPUR_HOEHE + 5), -1, 'a click in the lane row never hits a clip');
  assert.equal(spurIndexBeiTabelle(t, SPUR_HOEHE + INHALT_HOEHE + 5), 1);
});

test('the head order follows the table: a content head after the track head, for audio tracks only', () => {
  const p = projekt();
  assert.deepEqual(kopfFolge(p, new Set(), new Set(), new Set(['s1', 's3'])).map((f) => `${f.art}:${f.id}`), ['spur:s1', 'inhalt:s1', 'spur:s2', 'spur:s3', 'inhalt:s3']);
  assert.deepEqual(kopfFolge(p, new Set(), new Set(), new Set(['s2'])).map((f) => f.art), ['spur', 'spur', 'spur'], 'an instrument track has no content lane');
  assert.deepEqual(kopfFolge(p).map((f) => f.art), ['spur', 'spur', 'spur']);
});

test('the page state: track ids to indices (audio only), in the picture arguments of the arrangement', () => {
  const st = { projekt: projekt(), inhaltOffen: new Set(['s1', 's2', 'gone']), laneOffen: new Set(), takeOffen: new Set(), ansicht: {}, laneZiel: new Map() };
  assert.deepEqual([...inhaltIndizes(st)], [0]);
  assert.deepEqual([...arrBild(st).inhalt], [0]);
  assert.deepEqual([...inhaltIndizes({ projekt: projekt() })], []);
});
