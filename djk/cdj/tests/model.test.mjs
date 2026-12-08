// The model file holds types only: node strips them, so the module must load without runtime code (no enum, no namespace, no parameter properties)
// and export nothing. A runtime export here would be a sign that logic crept into the neutral model that the writers and the adapter share.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as modell from '../model.ts';

test('model.ts loads under type stripping and exports no runtime value', () => {
  assert.deepEqual(Object.keys(modell), []);
});
