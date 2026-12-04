// Groovebox plan 2 task 7: the pure rules of a pattern chain (runs of equal entries, the next launch beat).
import test from 'node:test';
import assert from 'node:assert/strict';
import { kettenLaeufe, naechsterStart } from '../areas/live/machine_chain.ts';

test('kettenLaeufe joins consecutive equal entries into one run', () => {
  assert.deepEqual(kettenLaeufe([1, 1, 2, 3]), [{ muster: 1, durchlaeufe: 2, pos: 0 },
    { muster: 2, durchlaeufe: 1, pos: 2 }, { muster: 3, durchlaeufe: 1, pos: 3 }]);
  assert.deepEqual(kettenLaeufe([2]), [{ muster: 2, durchlaeufe: 1, pos: 0 }]);
  assert.deepEqual(kettenLaeufe([1, 2, 1]), [{ muster: 1, durchlaeufe: 1, pos: 0 }, { muster: 2, durchlaeufe: 1, pos: 1 },
    { muster: 1, durchlaeufe: 1, pos: 2 }], 'three runs: the wrap relaunches 1');
  assert.deepEqual(kettenLaeufe([]), []);
});

test('naechsterStart: the end of the run, and a later pass end when the report is late', () => {
  assert.equal(naechsterStart({ ab_beat: 8, durchlaeufe: 2, passBeats: 4, beatJetzt: 8.5, vorlaufBeats: 0.16 }), 16);
  assert.equal(naechsterStart({ ab_beat: 8, durchlaeufe: 2, passBeats: 4, beatJetzt: 16.2, vorlaufBeats: 0.16 }), 20, 'never in the past');
  assert.equal(naechsterStart({ ab_beat: 8, durchlaeufe: 2, passBeats: 4, beatJetzt: 15.9, vorlaufBeats: 0.16 }), 20, 'inside the lead');
});
