import test from 'node:test';
import assert from 'node:assert/strict';
import {
  trigsAusZelle, setzeTrig, seitenAusPanel, kitWert, lockWert, setzeLock, normalisiereLocks, setzeKit,
  lockPositionAusWert, wertAusLockPosition, lockPartnerVon, cutoffPos, cutoffHz, LAENGEN, RETRIG_RATEN,
} from '../public/maschine/bar_model.js';

const zelle = (extra = {}) => ({ id: 'z1', name: 'P1', farbe: '#fff', art: 'midi', laenge_beats: 8, noten: [], ...extra });
const mitTrigs = (steps, extra = {}) => zelle({
  noten: steps.map((s, k) => ({ id: 'n' + k, beat: s / 4, laenge: 0.25, ton: 60, vel: 100 })), ...extra,
});

test('constants', () => {
  assert.equal(LAENGEN.length, 12);
  assert.equal(RETRIG_RATEN.length, 17);
});

test('trigs over 32 steps (2 pages), first note of a step is the trig', () => {
  const z = zelle({ noten: [
    { id: 'a', beat: 0, laenge: 0.25, ton: 60, vel: 100 },
    { id: 'b', beat: 0.01, laenge: 0.25, ton: 64, vel: 90 },
    { id: 'c', beat: 6.5, laenge: 0.5, ton: 62, vel: 80, chance: 50, bed: '1:2' },
    { id: 'd', beat: 8, laenge: 0.25, ton: 60, vel: 100 },
  ] });
  const t = trigsAusZelle(z, 32);
  assert.equal(t.length, 32);
  assert.equal(t[0].ton, 60);
  assert.equal(t[26].chance, 50);
  assert.equal(t[26].bed, '1:2');
  assert.equal(t.filter(Boolean).length, 2);
  assert.ok(t[0].note === z.noten[0]);
});

test('add / remove / update a trig keeps id and bed', () => {
  let z = mitTrigs([2], { noten: [{ id: 'n0', beat: 0.5, laenge: 0.25, ton: 60, vel: 100, bed: 'pre', extra: 7 }] });
  const u = setzeTrig(z, 2, { ton: 67, vel: 200 }, null);
  assert.deepEqual(u.noten, [{ id: 'n0', beat: 0.5, laenge: 0.25, ton: 67, vel: 127, bed: 'pre', extra: 7 }]);
  assert.equal(z.noten[0].ton, 60);
  const a = setzeTrig(u, 5, { vel: 90 }, { ton: 48 });
  assert.equal(a.noten.length, 2);
  assert.deepEqual(a.noten[1], { beat: 1.25, ton: 48, vel: 90, laenge: 0.25 });
  assert.equal(setzeTrig(a, 5, null, null).noten.length, 1);
  assert.equal(setzeTrig(setzeTrig(a, 2, null, null), 5, null, null).noten.length, 0);
});

test('chance 100 removes the field; bed and length are checked', () => {
  const z = mitTrigs([0], { noten: [{ id: 'n', beat: 0, laenge: 0.25, ton: 60, vel: 100, chance: 40 }] });
  assert.equal('chance' in setzeTrig(z, 0, { chance: 100 }, null).noten[0], false);
  assert.equal(setzeTrig(z, 0, { chance: 0 }, null).noten[0].chance, 1);
  assert.equal(setzeTrig(z, 0, { bed: '3:2' }, null).noten[0].bed, undefined);
  assert.equal(setzeTrig(z, 0, { bed: '!2:4' }, null).noten[0].bed, '!2:4');
  assert.equal('bed' in setzeTrig(setzeTrig(z, 0, { bed: 'fill' }, null), 0, { bed: '' }, null).noten[0], false);
  assert.equal(setzeTrig(z, 0, { laenge: 0.6 }, null).noten[0].laenge, 0.5);
});

test('retrig replaces wdh', () => {
  const z = mitTrigs([0], { noten: [{ id: 'n', beat: 0, laenge: 0.25, ton: 60, vel: 100, wdh: 3 }] });
  const r = setzeTrig(z, 0, { retrig: { rate: 9, vfad: -20 } }, null).noten[0];
  assert.deepEqual(r.retrig, { rate: 9, vfad: -20 });
  assert.equal('wdh' in r, false);
  assert.equal('retrig' in setzeTrig(setzeTrig(z, 0, { retrig: { rate: 3, vfad: 0 } }, null), 0, { retrig: null }, null).noten[0], false);
});

const panel = {
  panel: {
    format: 'cypherdj-panel/2',
    pages: [{ id: 'p1', title: 'SRC' }, { id: 'p2', title: 'Filter' }, { id: 'amp', title: 'x' }, { id: 'p5', title: 'MOD' }],
    sections: [
      { id: 's1', page: 'p1', controls: [{ id: 'a', type: 'knob', label: 'Tune', bind: { param: 'k3' } }, { id: 'b', type: 'selector', bind: { param: 'k1' } }] },
      { id: 's2', page: 'p2', controls: [{ id: 'c', type: 'knob', label: 'Cutoff', bind: { param: 'k9' } }, { id: 'd', type: 'fader', bind: { param: 'k10' } }] },
      { id: 's3', page: 'amp', controls: [{ id: 'e', type: 'knob', bind: { param: 'k23' } }] },
      { id: 's5', page: 'p5', controls: Array.from({ length: 10 }, (_, i) => ({ id: 'm' + i, type: 'knob', label: 'M' + i, bind: { param: 'k' + (30 + i) } })) },
    ],
  },
  regler: { 3: { rastet: 1, vorgabe: 0.5 }, 10: { vorgabe: 0.2 }, 23: { rastet: 0, vorgabe: 0.5 } },
};

test('seitenAusPanel', () => {
  const s = seitenAusPanel(panel.panel, panel.regler, { k10: 'Reso' });
  assert.deepEqual(s.SRC, [{ nr: 3, name: 'Tune', rastet: true, vorgabe: 0.5 }]);
  assert.deepEqual(s.FLTR.map((k) => [k.nr, k.name, k.rastet, k.vorgabe]), [[9, 'Cutoff', false, 0.5], [10, 'Reso', false, 0.2]]);
  assert.deepEqual(s.AMP, [{ nr: 23, name: 'K23', rastet: false, vorgabe: 0.5 }]);
  assert.deepEqual(s.FX, []);
  assert.equal(s.MOD.length, 8);
  assert.equal(s.MOD[7].nr, 37);
  const fremd = seitenAusPanel({ pages: [{ id: 'main' }], sections: [{ page: 'main', controls: Array.from({ length: 10 }, (_, i) => ({ type: 'knob', bind: { param: 'k' + (i + 1) } })) }] }, {});
  assert.deepEqual([fremd.SRC.length, fremd.FLTR.length, fremd.AMP.length], [8, 2, 0], 'unknown page names: panel order, eight per page');
  assert.equal(seitenAusPanel({ sections: [{ controls: [{ type: 'knob', bind: { param: 'k5' } }] }] }, {}).SRC[0].nr, 5, 'a panel without pages');
  const leer = seitenAusPanel(null);
  assert.deepEqual(Object.keys(leer).sort(), ['AMP', 'FLTR', 'FX', 'MOD', 'SRC']);
  assert.ok(Object.values(leer).every((l) => l.length === 0));
});

const punkte = (z, nr) => z.huellkurven?.find((h) => h.ziel === 'geraet.k' + nr)?.punkte;

test('locks: set on two steps, kit holds elsewhere; lock equal to the kit is no lock', () => {
  const z0 = mitTrigs([0, 4, 8], { regler: { k3: 0.4 } });
  const z = setzeLock(z0, [0, 8], 3, 0.9, 0.5);
  assert.deepEqual(punkte(z, 3), [
    { beat: 0, wert: 0.9, form: 'sprung' }, { beat: 1, wert: 0.4, form: 'sprung' }, { beat: 2, wert: 0.9, form: 'sprung' }]);
  assert.equal(lockWert(z, 0, 3, 0.5), 0.9);
  assert.equal(lockWert(z, 4, 3, 0.5), null);
  const gleich = setzeLock(z0, [4], 3, 0.4, 0.5);
  assert.equal(gleich.huellkurven, undefined);
  assert.equal(z0.huellkurven, undefined);
});

test('kit change keeps locks and moves the rest; removing the last lock removes the lane', () => {
  const z = setzeLock(mitTrigs([0, 4, 8], { regler: { k3: 0.4 } }), [0, 8], 3, 0.9, 0.5);
  const k = setzeKit(z, 3, 0.2, 0.5);
  assert.equal(kitWert(k, 3, 0.5), 0.2);
  assert.deepEqual(punkte(k, 3).map((q) => q.wert), [0.9, 0.2, 0.9]);
  const a = setzeLock(k, [0], 3, null, 0.5);
  assert.deepEqual(punkte(a, 3).map((q) => q.wert), [0.2, 0.2, 0.9]);
  const b = setzeLock(a, [8], 3, null, 0.5);
  assert.equal(b.huellkurven, undefined);
});

test('a new trig after a locked step gets the kit value; other lanes stay', () => {
  const fremd = { ziel: 'spur_pan', punkte: [{ beat: 0, wert: 0 }] };
  let z = setzeLock(mitTrigs([0, 4], { regler: { k3: 0.4 }, huellkurven: [fremd] }), [0], 3, 0.9, 0.5);
  z = setzeTrig(z, 2, { vel: 100 }, null);
  z = normalisiereLocks(z, { 3: 0.5 });
  assert.deepEqual(punkte(z, 3).map((q) => [q.beat, q.wert]), [[0, 0.9], [0.5, 0.4], [1, 0.4]]);
  assert.ok(z.huellkurven.includes(fremd));
  z = setzeTrig(z, 0, null, null);
  z = normalisiereLocks(z, { 3: 0.5 });
  assert.equal(punkte(z, 3), undefined);
});

test('lock partners: Cutoff lock goes to k42 with neutral 0.5, others 43..45', () => {
  assert.deepEqual([9, 10, 23, 24].map(lockPartnerVon), [42, 43, 44, 45]);
  const z0 = mitTrigs([0, 4, 8], { regler: { k9: 1000 } });
  const pos = lockPositionAusWert(9, 2000, 1000);          // +12 st of -48..48
  assert.ok(Math.abs(pos - 0.625) < 1e-9);
  const z = setzeLock(z0, [4], 42, pos, 0.5);
  assert.deepEqual(punkte(z, 42).map((q) => q.wert), [0.5, 0.625, 0.5]);
  assert.equal(lockWert(z, 4, 42, 0.5), pos);
  assert.equal(lockWert(z, 0, 42, 0.5), null);
  assert.equal(setzeKit(z, 42, 0.1, 0.5).regler.k42, 0.1);   // the model is graph blind: the caller keeps partners off the kit
  assert.equal(setzeLock(z, [4], 42, 0.5, 0.5).huellkurven, undefined);
  // normalise keeps neutral on partner lanes even when the kit has a value
  const n = normalisiereLocks(setzeTrig(z, 1, { vel: 90 }, null), { 42: 0.5 });
  assert.deepEqual(punkte(n, 42).map((q) => q.wert), [0.5, 0.5, 0.625, 0.5]);
});

test('partner conversions: cutoff, reso, volume, pan, both directions', () => {
  assert.ok(Math.abs(wertAusLockPosition(9, pos(9, 2000, 1000), 1000) - 2000) < 1e-6);
  assert.equal(lockPositionAusWert(9, 20000, 20), 1);        // clamped to +48 st
  assert.ok(Math.abs(lockPositionAusWert(10, 0.7, 0.2) - 0.75) < 1e-9);
  assert.ok(Math.abs(wertAusLockPosition(10, 0.75, 0.2) - 0.7) < 1e-9);
  assert.ok(Math.abs(lockPositionAusWert(23, 1.5, 1) - 0.75) < 1e-9);
  assert.ok(Math.abs(wertAusLockPosition(23, 0.75, 1) - 1.5) < 1e-9);
  assert.equal(lockPositionAusWert(24, 0.3, 0.3), 0.5);
  assert.equal(wertAusLockPosition(24, 1, 0.8), 1);          // clamped
  assert.equal(lockPositionAusWert(5, 1, 1), null);
  assert.ok(Math.abs(cutoffHz(cutoffPos(440)) - 440) < 1e-6);
  function pos(n, g, b) { return lockPositionAusWert(n, g, b); }
});
