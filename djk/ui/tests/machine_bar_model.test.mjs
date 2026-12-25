import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  trigsAusZelle, setzeTrig, seitenAusPanel, kitWert, lockWert, setzeLock, normalisiereLocks, setzeKit,
  lockPositionAusWert, wertAusLockPosition, lockPartnerVon, cutoffPos, cutoffHz, LAENGEN, RETRIG_RATEN, TRIG_VORGABE, trigVorgabe, seitenZahl,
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
  assert.deepEqual(s.AMP, [{ nr: 23, name: 'Param 23', rastet: false, vorgabe: 0.5 }]);
  assert.deepEqual(s.FX, []);
  assert.equal(s.MOD.length, 10, 'a named page shows all its knobs');
  assert.equal(s.MOD[9].nr, 39);
  const fremd = seitenAusPanel({ pages: [{ id: 'main' }], sections: [{ page: 'main', controls: Array.from({ length: 10 }, (_, i) => ({ type: 'knob', bind: { param: 'k' + (i + 1) } })) }] }, {});
  assert.deepEqual([fremd.SRC.length, fremd.FLTR.length, fremd.AMP.length], [8, 2, 0], 'unknown page names: panel order, eight per page');
  assert.equal(seitenAusPanel({ sections: [{ controls: [{ type: 'knob', bind: { param: 'k5' } }] }] }, {}).SRC[0].nr, 5, 'a panel without pages');
  const leer = seitenAusPanel(null);
  assert.deepEqual(Object.keys(leer).sort(), ['AMP', 'FLTR', 'FX', 'MOD', 'SRC']);
  assert.ok(Object.values(leer).every((l) => l.length === 0));
});

// The boxes of a free box set some things with a selector or a switch (Rhythm, Follow note, Mode, Shape, Time, Freeze): the TAKT face dropped all of them.
test('seitenAusPanel: selectors and switches are on the pages too, next to their knobs', () => {
  const wahl = (nr, label, options, mehr) => ({ type: 'selector', label, bind: { param: `k${nr}` }, options, ...mehr });
  const k = (nr) => ({ type: 'knob', label: `N${nr}`, bind: { param: `k${nr}` } });
  const benannt = seitenAusPanel({ pages: [{ id: 'src' }], sections: [{ page: 'src', controls: [wahl(1, 'Mode', ['Siren', 'Zap', 'Horn'], { default: 2 }), k(2),
    { type: 'switch', label: 'Freeze', bind: { param: 'k3' } }] }] }, {});
  assert.deepEqual(benannt.SRC.map((e) => [e.nr, e.name, e.wahl, e.vorgabe]), [[1, 'Mode', ['Siren', 'Zap', 'Horn'], 1], [2, 'N2', undefined, 0.5], [3, 'Freeze', ['OFF', 'ON'], 0.5]]);
  // a panel without page names: the knobs stay where they were (eight per page), a selector goes to the page of the knob before it
  const knoepfe = Array.from({ length: 10 }, (_, i) => k(i + 1));
  const frei = seitenAusPanel({ sections: [{ controls: [wahl(20, 'First', ['A', 'B']), ...knoepfe.slice(0, 8), wahl(21, 'Rhythm', ['Flat', 'Gallop']), ...knoepfe.slice(8),
    wahl(22, 'Follow note', ['Off', 'On'])] }] }, { 21: { vorgabe: 1 } });
  assert.deepEqual(frei.SRC.map((e) => e.nr), [20, 1, 2, 3, 4, 5, 6, 7, 8, 21]);
  assert.deepEqual(frei.FLTR.map((e) => e.nr), [9, 10, 22]);
  assert.equal(frei.SRC.at(-1).vorgabe, 1, 'the default of the graph wins');
});

// The big synthesizers have the pages Main, Mod and FX: only Mod and FX were shown, so a free box had no oscillator, filter or amp knob for them.
test('seitenAusPanel: a section on a page with another name goes into the box its name says; no instrument loses a control', () => {
  const k = (nr, label) => ({ type: 'knob', label, bind: { param: `k${nr}` } });
  const s = seitenAusPanel({ pages: [{ id: 'main', title: 'Main' }, { id: 'mod', title: 'Mod' }], sections: [
    { page: 'main', title: 'OSCILLATORS', controls: [k(1, 'Wave')] },
    { page: 'main', title: 'FILTER ENV', controls: [k(3, 'Attack')] },
    { page: 'main', title: 'AMP ENV', controls: [k(4, 'Attack')] },
    { title: 'FILTER', controls: [{ type: 'xy', label: 'Cutoff / Depth', xformat: 'hz', bind: { x: { param: 'k2' }, y: { param: 'k5' } }}] },
    { page: 'main', title: 'LFO', controls: [k(6, 'Rate'), k(7, 'LFO amount')] },
    { page: 'mod', title: 'LFO 2', controls: [k(8, 'Rate'), k(9, 'Amount')] }] }, { 2: { vorgabe: 0.7 }, 5: { vorgabe: 0.2 } });
  assert.deepEqual(Object.fromEntries(Object.entries(s).map(([box, l]) => [box, l.map((e) => `${e.nr} ${e.name}`)])), {
    SRC: ['1 Wave'], FLTR: ['3 Attack', '2 Cutoff', '5 Depth'], AMP: ['4 Attack'], FX: [], MOD: ['6 LFO Rate', '7 LFO amount', '8 LFO 2 Rate', '9 LFO 2 Amount'] });
  assert.deepEqual(s.FLTR.slice(1).map((e) => e.vorgabe), [0.7, 0.2], 'an XY field is two knobs');
  const dir = new URL('../../instruments/modular_dsp/paneele/', import.meta.url);
  let seen = 0;
  for (const f of fs.readdirSync(dir)) {
    const p = f.endsWith('.json') ? JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')) : null;
    if (!p?.sections) continue;
    seen++;
    const all = new Set(p.sections.flatMap((x) => x.controls ?? []).filter((c) => ['knob', 'fader', 'switch', 'xy'].includes(c.type) || (c.type === 'selector' && c.options?.length > 1))
      .flatMap((c) => (c.type === 'xy' ? [c.bind.x.param, c.bind.y.param] : [c.bind?.param])).filter((x) => /^k\d+$/.test(x ?? '')));
    const boxes = Object.values(seitenAusPanel(p, {}, {}));
    assert.deepEqual(new Set(boxes.flat().map((e) => `k${e.nr}`)), all, f);
    for (const box of boxes) assert.equal(new Set(box.map((e) => e.name)).size, box.length, `${f}: two knobs of one box with one name`);
  }
  assert.ok(seen > 200, String(seen));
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

// ---- S-FEIN F2: the step of the cell (1/16 default, 1/32 = schritt 0.125) -----------------------------------------------------------------------------------------
// The fixed-1/16 code of main, copied here so the new readers and writers are compared with it on cells WITHOUT `schritt` (bit equality, no tolerance).
// This copy goes when F2 is merged.
const ALT_EPS = 1e-6;
const altSchrittVon = (beat) => Math.floor(beat * 4 + ALT_EPS);
function altTrigNoten(z, L) {
  const karte = new Map();
  for (const n of z?.noten || []) {
    if (!(n.beat >= 0)) continue;
    const i = altSchrittVon(n.beat);
    if (i >= L) continue;
    const alt = karte.get(i);
    if (!alt || n.beat < alt.beat - ALT_EPS) karte.set(i, n);
  }
  return karte;
}
const altLaenge = (z, L) => L ?? Math.round((z?.laenge_beats ?? 4) * 4);
const altTrigs = (z, L) => {
  const len = altLaenge(z, L), aus = Array.from({ length: len }, () => null);
  for (const [i, n] of altTrigNoten(z, len)) aus[i] = { ton: n.ton, vel: n.vel, laenge: n.laenge, note: n };
  return aus;
};
const prng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const fein = (extra = {}) => zelle({ schritt: 0.125, laenge_beats: 4, ...extra });
const NB = (beat, extra = {}) => ({ id: `n${beat}`, beat, laenge: 0.125, ton: 60, vel: 100, ...extra });

test('F2: a cell without schritt reads and writes exactly as the fixed 1/16 code did (random cells)', () => {
  const r = prng(7);
  for (let k = 0; k < 60; k++) {
    const laenge = [1, 2, 4, 8][Math.floor(r() * 4)];
    const noten = Array.from({ length: Math.floor(r() * 10) }, (_, i) => ({ id: `n${i}`, beat: Math.floor(r() * laenge * 8) / 8 + (r() < 0.2 ? 0.01 : 0), laenge: 0.25, ton: 36 + Math.floor(r() * 5), vel: 90 }));
    const z = zelle({ laenge_beats: laenge, noten });
    const L = Math.round(laenge * 4);
    assert.deepEqual(trigsAusZelle(z, L).map((t) => t && { ton: t.ton, vel: t.vel, laenge: t.laenge, id: t.note.id }), altTrigs(z, L).map((t) => t && { ton: t.ton, vel: t.vel, laenge: t.laenge, id: t.note.id }));
    assert.equal(trigsAusZelle(z).length, altTrigs(z).length, 'no L: the steps of the cell');
    const i = Math.floor(r() * L);
    const neu = setzeTrig(z, i, {}, { ton: 61, vel: 80, laenge: 0.25 });
    const da = altTrigs(z, L)[i];
    if (!da) assert.deepEqual(neu.noten.at(-1), { beat: i / 4, ton: 61, vel: 80, laenge: 0.25 }, 'a new trig at i / 4');
    // locks: points sit on i / 4 and are read there
    const mitLock = setzeLock(setzeTrig(z, i, {}, { ton: 60 }), [i], 9, 0.8, 0.5);
    assert.deepEqual(mitLock.huellkurven[0].punkte.map((q) => q.beat), mitLock.huellkurven[0].punkte.map((q) => Math.floor(q.beat * 4 + ALT_EPS) / 4));
    assert.equal(lockWert(mitLock, i, 9, 0.5), 0.8);
  }
});

test('F2: on a 1/32 cell the step is 0.125 beat: 32 steps over 4 beats, a note at 0.375 is step 3', () => {
  const z = fein({ noten: [NB(0), NB(0.375), NB(3.875)] });
  const t = trigsAusZelle(z);
  assert.equal(t.length, 32);
  assert.deepEqual(t.map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [0, 3, 31]);
  assert.equal(seitenZahl(32), 2);
  assert.equal(trigsAusZelle(z, 16).filter(Boolean).length, 2, 'an explicit L still cuts');
  // 1/16 reads the same beat as step 1 (0.25 / 0.25), 1/32 as step 2
  assert.equal(trigsAusZelle(zelle({ noten: [NB(0.25)], laenge_beats: 4 }))[1].ton, 60);
  assert.equal(trigsAusZelle(fein({ noten: [NB(0.25)] }))[2].ton, 60);
});

test('F2: setzeTrig adds at step * 0.125 with a note length of one 1/32 step, edits and removes by 1/32 step', () => {
  let z = fein();
  z = setzeTrig(z, 3, {}, { ton: 38 });
  assert.deepEqual(z.noten.map(({ beat, ton, vel, laenge }) => ({ beat, ton, vel, laenge })), [{ beat: 0.375, ton: 38, vel: 100, laenge: 0.125 }]);
  assert.equal(trigVorgabe(z).laenge, 0.125);
  assert.equal(trigVorgabe(zelle()).laenge, TRIG_VORGABE.laenge);
  // an explicit default length of the hand wins
  assert.equal(setzeTrig(fein(), 1, {}, { laenge: 0.5 }).noten[0].laenge, 0.5);
  z = setzeTrig(z, 3, { vel: 64 });
  assert.equal(z.noten.length, 1); assert.equal(z.noten[0].vel, 64);
  z = setzeTrig(z, 3, null);
  assert.equal(z.noten.length, 0);
  // step 2 is beat 0.25: a note at 0.2 + 0.1 does not belong to step 3
  const w = setzeTrig(fein({ noten: [NB(0.375), NB(0.25)] }), 3, null);
  assert.deepEqual(w.noten.map((n) => n.beat), [0.25]);
});

test('F2: locks sit on i * 0.125 on a 1/32 cell and are found there; normalisiereLocks keeps them', () => {
  let z = fein({ noten: [NB(0), NB(0.375), NB(1.5)] });
  z = setzeLock(z, [3], 9, 0.8, 0.5);
  assert.deepEqual(z.huellkurven[0].punkte.map((q) => q.beat), [0, 0.375, 1.5]);
  assert.equal(lockWert(z, 3, 9, 0.5), 0.8);
  assert.equal(lockWert(z, 12, 9, 0.5), null, 'step 12 (beat 1.5) has a trig but no lock');
  assert.equal(lockWert(z, 6, 9, 0.5), null, 'beat 0.75 is not a lock point');
  const n = normalisiereLocks(z, { 9: 0.5 });
  assert.deepEqual(n.huellkurven[0].punkte.map((q) => q.beat), [0, 0.375, 1.5]);
  assert.equal(lockWert(n, 3, 9, 0.5), 0.8);
  // a lock written on the 1/16 cell sits on i / 4 (bit-equal to before)
  const grob = setzeLock(zelle({ noten: [NB(0.75)] }), [3], 9, 0.8, 0.5);
  assert.deepEqual(grob.huellkurven[0].punkte.map((q) => q.beat), [0.75]);
});

test('F2: a cell from outside with another step (1/8, 1/16 triplet) is read in its own step', () => {
  const acht = zelle({ schritt: 0.5, laenge_beats: 4, noten: [NB(0), NB(1.5)] });
  const t = trigsAusZelle(acht);
  assert.equal(t.length, 8);
  assert.deepEqual(t.map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [0, 3]);
  assert.equal(setzeTrig(acht, 5, {}).noten.at(-1).beat, 2.5);
  const tri = zelle({ schritt: 1 / 6, laenge_beats: 4 / 3 * 2, noten: [NB(1 / 6), NB(0.5)] });
  assert.deepEqual(trigsAusZelle(tri).map((x, i) => (x ? i : -1)).filter((i) => i >= 0), [1, 3]);
});
