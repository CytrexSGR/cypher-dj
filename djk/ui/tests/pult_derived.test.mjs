// The shared derived values of the page and the page server (public/pult_derived.js): stream lists by kind and the non-capturing form of a pattern.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pultStreamNumbers, pultStreamKind } from '../public/pult.js';
import { uncaptured, KIT_STREAMS, INSTRUMENT_KIND_STREAMS, STUDIO_STREAMS } from '../public/pult_derived.js';
import { pathCorpus } from './support/regex_equivalence.mjs';

const ofKind = (...kinds) => pultStreamNumbers.filter((n) => kinds.includes(pultStreamKind[n]));

test('the stream lists follow the stream kinds of the source', () => {
  assert.deepEqual([...KIT_STREAMS], ofKind('kit'));
  assert.deepEqual([...KIT_STREAMS], [1]);
  assert.deepEqual([...INSTRUMENT_KIND_STREAMS], ofKind('instrument'));
  assert.deepEqual([...INSTRUMENT_KIND_STREAMS], [2, 3]);
  assert.deepEqual([...STUDIO_STREAMS], ofKind('kit', 'instrument'));
  assert.deepEqual([...STUDIO_STREAMS], [1, 2, 3]);
});

test('uncaptured turns every capturing group into a non-capturing one', () => {
  assert.equal(uncaptured('([1-9]|1[0-6])'), '(?:[1-9]|1[0-6])');
  assert.equal(uncaptured('(?:a)(b)'), '(?:a)(?:b)');
});

test('pult_derived.js is a leaf: it imports only ./pult.js', () => {
  const text = fs.readFileSync(new URL('../public/pult_derived.js', import.meta.url), 'utf8');
  const from = [...text.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
  assert.ok(from.length > 0);
  for (const f of from) assert.equal(f, './pult.js');
});

test('pathCorpus builds the member and neighbour paths of a suffix', () => {
  const c = pathCorpus(['bk/<n>']);
  assert.ok(c.includes('deck/1/bk/64'));
  assert.ok(c.includes('fx/3/bk/65'));
});
