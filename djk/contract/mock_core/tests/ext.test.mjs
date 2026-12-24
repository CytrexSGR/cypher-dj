// node --test tests/ext.test.mjs: external instruments on a device port, /k/ext/* and /e/ext, /e/ext/probe (INTERFACES §4.14, §5.15)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fahre } from '../sequences_fast.mjs';
import { arbeitsbestand, sende, erwarte, q } from './help.mjs';
import { pultDevicePorts, pultInputPairs } from '../../pult.ts';

const gruen = (r) => assert.ok(r.ok, r.fehler.join('\n'));
const cfg = { arbeitsbestand: arbeitsbestand() };
const [P] = pultDevicePorts;
const cmd = (adresse, id, ...werte) => [adresse, `hs${'i'.repeat(werte.length)}`, id, 'andreas', ...werte];
const meldungen = (r, adresse) => r.log.filter((m) => m.adresse === adresse).map((m) => m.werte);

test('clock, lead and run are accepted on a device port and reported; run needs the clock, another port is refused', () => {
  const r = fahre([
    sende(1000, cmd('/k/ext/run', 1, P, 1)),
    erwarte(3000, q(1, 'andreas', 6, null, 'ausserhalb_bereich')),
    sende(3500, cmd('/k/ext/clock', 2, P, 1)),
    erwarte(5000, q(2, 'andreas', 3)),
    erwarte(5000, ['/e/ext', 'iiii', P, 1, 0, 0]),
    sende(5500, cmd('/k/ext/lead', 3, P, 960)),
    erwarte(7000, ['/e/ext', 'iiii', P, 1, 0, 960]),
    sende(7500, cmd('/k/ext/run', 4, P, 1)),
    erwarte(9000, ['/e/ext', 'iiii', P, 1, 2, 960]),
    sende(9500, cmd('/k/ext/probe', 5, P, 1, 0, 1, 60)),
    erwarte(11000, q(5, 'andreas', 6, null, 'ueberlappung')),
    sende(11500, cmd('/k/ext/clock', 6, P, 0)),
    erwarte(13000, ['/e/ext', 'iiii', P, 0, 0, 960]),
    sende(13500, cmd('/k/ext/clock', 7, 1, 1)),
    erwarte(15000, q(7, 'andreas', 6, null, 'ausserhalb_bereich')),
    sende(15500, cmd('/k/ext/lead', 8, P, 24001)),
    erwarte(17000, q(8, 'andreas', 6, null, 'ausserhalb_bereich')),
    sende(17500, cmd('/k/ext/probe', 9, P, pultInputPairs + 1, 0, 1, 60)),
    erwarte(19000, q(9, 'andreas', 6, null, 'ausserhalb_bereich')),
  ], { cfg });
  gruen(r);
});

test('a probe with the clock on is answered with nothing heard (the mock has no audio)', () => {
  const r = fahre([
    sende(1000, cmd('/k/ext/clock', 1, P, 1)),
    sende(2000, cmd('/k/ext/probe', 2, P, 1, 0, 1, 60)),
    erwarte(4000, q(2, 'andreas', 3)),
    erwarte(4000, ['/e/ext/probe', 'hiii', 2, P, -1, 256]),
  ], { cfg });
  gruen(r);
  assert.equal(meldungen(r, '/e/ext/probe').length, 1);
});
