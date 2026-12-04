// node --test tests/hand_stellung.test.mjs: /k/hand/stellung (INTERFACES 4.3), the stand-in side of the value feedback of a controller bridge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fahre } from '../sequences_fast.mjs';
import { S, sende, erwarte, hand, q } from './help.mjs';

test('/k/hand/stellung: position only, it takes no holder and is silent; an unknown path is answered with ausserhalb_bereich', () => {
  const r = fahre([
    hand(S(2), 'pad/1/fader', 0), hand(S(3), 'pad/1/fader', 127),
    sende(S(4), ['/k/hand/stellung', 'hssf', 1, 'andreas', 'pad/1/fader', 0.5]),
    sende(S(5), ['/k/hand/stellung', 'hssf', 2, 'andreas', 'pad/9/nichts', 0.5]),
    erwarte(S(5) + 1000, q(2, 'andreas', 6, null, 'ausserhalb_bereich')),
  ]);
  assert.ok(r.ok, r.fehler.join('\n'));
});
