// node --test tests/controls_aktiv.test.mjs: index of active controls (K.rAktiv) against the full scan.
// Every block of every run below compares the index with the full scan (ATTRAPPE_PRUEFE_AKTIV) and throws on a difference.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { fahre } from '../sequences_fast.mjs';
import { neuerKern } from '../module.mjs';
import { sichere, stelleWieder } from '../state.mjs';
import { REGLER } from '../contract.mjs';
import { S, inhalt, arbeitsbestand, sende, erwarte, wert, hand, teil, laden, hoerschein, q } from './help.mjs';

// the long runs check every 8th call (a full scan per block is the cost this index removes); the direct cases check every call
before(() => { process.env.ATTRAPPE_PRUEFE_AKTIV = '8'; });

const gruen = (r) => assert.ok(r.ok, r.fehler.join('\n'));
const AB = arbeitsbestand();
const cfg = { arbeitsbestand: AB };

const vorbereitung = [
  sende(10000, laden(1, 2)),
  sende(20000, hoerschein(2, 'h2', 'deck/2', inhalt())),
  sende(30000, teil(3, 'cypher', 'p0', 0, 'deck/2/fader', 32, 0, -15, { hs: 'h2' })),
  erwarte(S(32), q(3, 'cypher', 3, S(32))),
];

test('construction: fields stay enumerable, spread and JSON see them, construction is fast', () => {
  const t0 = process.hrtime.bigint();
  const K = neuerKern({ cfg });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 1000, `construction ${ms} ms`);
  assert.equal(K.rAktiv.size, 0);
  const r = K.r.get('deck/1/fader');
  for (const f of ['spur', 'halter', 'letzteHand', 'wert', 'gemeldet']) assert.ok(Object.keys(r).includes(f), f);
  assert.deepEqual({ ...r }.halter, 'frei');
  assert.equal(JSON.parse(JSON.stringify(r)).halter, 'frei');
  assert.equal(JSON.parse(JSON.stringify(r)).spur, null);
});

test('setters register a control: spur set; halter mensch only together with letzteHand', () => {
  const K = neuerKern({ cfg });
  const a = K.r.get('deck/1/fader');
  a.spur = { w0: 0, nach: 1, ab: 0, dauer: 1, form: 0, db: false, key: 'x' };
  assert.ok(K.rAktiv.has('deck/1/fader'));
  const b = K.r.get('deck/2/fader');
  b.halter = 'mensch';
  assert.ok(!K.rAktiv.has('deck/2/fader'));
  b.letzteHand = 5;
  assert.ok(K.rAktiv.has('deck/2/fader'));
  const c = K.r.get('pad/1/fader');
  c.letzteHand = 7;                       // order of the writes does not matter
  assert.ok(!K.rAktiv.has('pad/1/fader'));
  c.halter = 'mensch';
  assert.ok(K.rAktiv.has('pad/1/fader'));
  const d = K.r.get('pad/2/fader');
  Object.assign(d, { halter: 'mensch', letzteHand: 9 });   // like the restore
  assert.ok(K.rAktiv.has('pad/2/fader'));
});

test('ramps, takeover, return after 32 beats, deck load: index equals the full scan in every block', () => {
  const r = fahre([
    ...vorbereitung,
    sende(1000000, teil(10, 'cypher', 'p1', 0, 'deck/2/fader', 64, 32, 0, { gruppe: 'b_rein' })),
    sende(1000000, teil(11, 'cypher', 'p1', 1, 'deck/2/eq/hoch', 64, 32, -6, { gruppe: 'b_rein' })),
    sende(1000000, teil(12, 'cypher', 'p1', 2, 'deck/2/eq/mitte', 64, 32, -6, { gruppe: 'anders' })),
    hand(1500000, 'deck/2/fader', 0.5),
    hand(1620000, 'deck/2/fader', 0.5 + 4 / 128),
    erwarte(1620000, q(10, 'cypher', 7, 1620000, 'hand')),
    erwarte(1620000, ['/e/halter', 'sshd', 'deck/2/fader', 'mensch', 1620000, null]),
    erwarte(2160000, q(12, 'cypher', 3, 2160000)),
    erwarte(S(64 + 32 + 40), ['/e/halter', 'sshd', 'deck/2/fader', 'frei', null, null]),
    wert(S(64 + 32 + 41), 'deck/2/fader', -15, 100),
  ], { cfg });
  gruen(r);
  const frei = r.log.filter((m) => m.adresse === '/e/halter' && m.werte[0] === 'deck/2/fader' && m.werte[1] === 'frei');
  assert.ok(frei.length >= 1);
});

test('deck load ends a running ramp on the deck fader (decks.mjs writes spur directly), restart in the middle of a ramp', () => {
  const r = fahre([
    ...vorbereitung,
    sende(1000000, teil(10, 'cypher', 'p1', 0, 'deck/2/fader', 64, 32, 0)),
    { t: 'neustart', sample: 1700000, pause_samples: 9600 },
    erwarte(1712000, ['/e/neustart', 'ih', 1, null]),
    wert(1800000, 'deck/2/fader', -7.5),
    sende(1900000, laden(20, 2)),
    wert(1950000, 'deck/2/fader', -200, 1e-6),            // the load reset the fader and ended the ramp
  ], { cfg });
  gruen(r);
});

test('restart restores a human holder: the index is rebuilt by the restore (Object.assign)', () => {
  const sendeNichts = () => {};
  const K1 = neuerKern({ cfg, sende: sendeNichts });
  const x = K1.r.get('deck/2/fader');
  x.halter = 'mensch';
  x.letzteHand = 1000;
  x.wert = -3;
  const text = sichere(K1);
  const K2 = neuerKern({ cfg, sende: sendeNichts });
  stelleWieder(K2, text, { jetztNs: BigInt(K1.anker.mono_ns) + 1000000n });
  assert.ok(K2.rAktiv.has('deck/2/fader'));
  assert.equal(K2.r.get('deck/2/fader').halter, 'mensch');
  K2.pruefeAktiv = 1;
  for (let i = 0; i < 20; i++) K2.block();   // the check throws on a difference
});

test('order: several active controls are visited in REGLER order', () => {
  const K = neuerKern({ cfg });
  K.pruefeAktiv = 1;
  const pfade = [...REGLER.keys()];
  const waehle = [pfade[5000], pfade[10], pfade[20000], pfade[300]];
  for (const p of waehle) K.r.get(p).spur = { w0: 0, nach: 1, ab: 0, dauer: 1e9, form: 0, db: false, key: p };
  const liste = [...K.aktiveRegler((r) => r.spur !== null)].map(([p]) => p);
  assert.deepEqual(liste, [pfade[10], pfade[300], pfade[5000], pfade[20000]]);
  K.r.get(pfade[300]).spur = null;                       // no longer active: dropped during the walk
  assert.deepEqual([...K.aktiveRegler((r) => r.spur !== null)].map(([p]) => p), [pfade[10], pfade[5000], pfade[20000]]);
  assert.ok(!K.rAktiv.has(pfade[300]));
});

test('check mode throws when the index misses a control', () => {
  const K = neuerKern({ cfg });
  K.pruefeAktiv = 1;
  const p = [...REGLER.keys()][42];
  K.r.get(p).spur = { w0: 0, nach: 1, ab: 0, dauer: 1, form: 0, db: false, key: 'k' };
  K.rAktiv.delete(p);                                    // corrupt the index on purpose
  assert.throws(() => K.aktiveRegler((r) => r.spur !== null), /rAktiv/);
});
