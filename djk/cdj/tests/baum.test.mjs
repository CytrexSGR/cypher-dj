// baueBaum (plan task 19): the playlist tree of a stick from the resolved wish. Pure: no files, no catalog.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueBaum } from '../baum.ts';

/** The tree as the stage-1 command line built it inline (kept here as the reference the extraction must reproduce). */
const stufeEins = (entwurf, idVon) => entwurf.map((l, n) => ({
  id: n + 1, name: l.name.trim() === '' ? l.slug : l.name, eltern: 0, ordner: false, sort: n,
  tracks: l.shas.filter((s) => idVon.has(s)).map((s) => idVon.get(s)),
}));

const ENTWURF = [
  { slug: 'warmup', name: 'Warm up', art: 'set', shas: ['a', 'b', 'c'] },
  { slug: 'peak', name: '   ', art: 'playlist', shas: ['c', 'x', 'a'] },
  { slug: 'leer', name: 'Empty', art: 'playlist', shas: [] },
  { slug: 'nur-fremd', name: 'Only unknown', art: 'set', shas: ['x', 'y'] },
];
const IDS = new Map([['a', 3], ['b', 1], ['c', 2]]);

test('ids count up from 1, parent 0, no folders, sort is the position', () => {
  const b = baueBaum(ENTWURF, IDS);
  assert.deepEqual(b.map((k) => [k.id, k.eltern, k.ordner, k.sort]), [[1, 0, false, 0], [2, 0, false, 1], [3, 0, false, 2], [4, 0, false, 3]]);
});

test('a blank name falls back to the slug, a real name is kept as given', () => {
  const b = baueBaum(ENTWURF, IDS);
  assert.deepEqual(b.map((k) => k.name), ['Warm up', 'peak', 'Empty', 'Only unknown']);
});

test('posts without an id are dropped, the order of the rest is the order of the wish', () => {
  const b = baueBaum(ENTWURF, IDS);
  assert.deepEqual(b.map((k) => k.tracks), [[3, 1, 2], [2, 3], [], []]);
});

test('the result equals the stage-1 inline tree on the same input', () => {
  assert.deepEqual(baueBaum(ENTWURF, IDS), stufeEins(ENTWURF, IDS));
  assert.deepEqual(baueBaum([], IDS), []);
  assert.deepEqual(baueBaum(ENTWURF, new Map()), stufeEins(ENTWURF, new Map()));
});

test('the input is not changed', () => {
  const kopie = structuredClone(ENTWURF);
  baueBaum(ENTWURF, IDS);
  assert.deepEqual(ENTWURF, kopie);
});
