// Live play-in engine (project/einspiel.ts): raster chips, swing compensation, versatz rules, cells with tempo_faktor / richtung / schritt, today's ZELLE.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rasterId, rasterBeats, RASTER_IDS, tragbar, tragbareRaster, zellSchrittBeats, zellSchritte, passSchritteZelle, durchlaufBeats, maschinenSwing,
  quantisiereZeit, zuSchritt, einspielNote, einspielTake, laenge, velKurve, latenzBeats, latenzSamples,
  naechsterDurchlauf, einzaehlStart, einzaehlZahl, EINSPIEL_VORGABE, MUSTER_LAENGEN, VERSATZ_MAX,
} from '../project/einspiel.ts';
import { quantisiere, laengeSchritte } from '../project/machine_recording.ts';
import { reihenfolge } from '../project/machine_direction.ts';
import { ROLL_RASTER, stelle } from '../public/production/notes_tools.js';

const Z = (extra = {}) => ({ laenge_beats: 4, ...extra });                    // 16 steps of 1/16
const Z32 = (extra = {}) => ({ laenge_beats: 4, schritt: 0.125, ...extra });  // RAWLINE on 1/32: 32 steps
const Z8 = (extra = {}) => ({ laenge_beats: 4, schritt: 0.5, ...extra });     // RAWLINE on 1/8: 8 steps
const einst = (raster, extra = {}) => ({ ...EINSPIEL_VORGABE, raster, ...extra });
const nah = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// a small seeded generator so the "random" cases are the same on every run
const prng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

// the machine, written independently of the engine: where a note at (pos, versatz) sounds in its pass, in cell beats of the step grid (machine_ausrollen.ts)
const klingt = (zelle, pos, versatz, swing) => {
  const sb = zelle.schritt ?? 0.25;
  const ort = pos * sb, versch = pos % 2 === 1 ? sb * (2 * swing / 100 - 1) : 0;
  return Math.max(0, ort + versch + (versatz ?? 0) / 100 * sb);
};

// the same machine in CORE beats for a whole cell (tempo_faktor, schritt, richtung), also written independently of the engine: the core time at which a note on
// `schritt` with `versatz` sounds in pass `durchlauf`, for every position of the pass that plays that step (more than one for pp and pp2)
const klingtKern = (zelle, anker, durchlauf, schritt, versatz, swing) => {
  const sb = (zelle.schritt ?? 0.25) / (zelle.tempo_faktor ?? 1), L = Math.round(zelle.laenge_beats / (zelle.schritt ?? 0.25));
  const P = zelle.richtung === 'pp' ? 2 * L - 2 : zelle.richtung === 'pp2' ? 2 * L : L;
  const lage = zelle.richtung === 'bwd' || zelle.richtung === 'pp' || zelle.richtung === 'pp2' ? reihenfolge(L, zelle.richtung) : [...Array(L).keys()];
  const orte = [];
  lage.forEach((st, pos) => {
    if (st !== schritt) return;
    const start = pos * sb + (pos % 2 === 1 ? sb * (2 * swing / 100 - 1) : 0) + (versatz ?? 0) / 100 * sb;
    orte.push(anker + durchlauf * P * sb + Math.max(0, start));
  });
  return { orte, sb, P };
};

test('names: ids of ROLL_RASTER, the lower-case spelling of the stored tables, nothing else', () => {
  assert.deepEqual(RASTER_IDS, ['zelle', 'off', '1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32']);
  for (const id of RASTER_IDS) assert.equal(rasterId(id), id);
  assert.equal(rasterId('1/16t'), '1/16T');            // SCHRITT_WERTE / ARP_RATEN spelling
  assert.equal(rasterId('1/8t'), '1/8T');
  assert.equal(rasterId('ZELLE'), 'zelle');
  for (const x of ['bar', '1/4T', '1/2', '', 5, null, undefined]) assert.equal(rasterId(x), null);
  for (const id of RASTER_IDS.filter((x) => x !== 'zelle' && x !== 'off')) assert.equal(rasterBeats(id), ROLL_RASTER.find((r) => r.id === id).beats);
  assert.equal(rasterBeats('1/16t'), 1 / 6);
  assert.equal(rasterBeats('zelle'), null);
  assert.equal(rasterBeats('off'), null);
  assert.equal(rasterBeats('bar'), null);
});

test('cell step in core beats: schritt over tempo_faktor; lengths and pass', () => {
  assert.equal(zellSchrittBeats(Z()), 0.25);
  assert.equal(zellSchrittBeats(Z({ tempo_faktor: 2 })), 0.125);
  assert.equal(zellSchrittBeats(Z({ tempo_faktor: 0.5 })), 0.5);
  assert.equal(zellSchrittBeats(Z8()), 0.5);
  assert.equal(zellSchrittBeats(Z32({ tempo_faktor: 2 })), 0.0625);
  assert.deepEqual(MUSTER_LAENGEN, [4, 8, 16, 32]);
  assert.equal(zellSchritte(Z()), 16);
  assert.equal(zellSchritte(Z32()), 32);
  assert.equal(passSchritteZelle(Z({ richtung: 'pp' })), 30);
  assert.equal(passSchritteZelle(Z({ richtung: 'pp2' })), 32);
  assert.equal(durchlaufBeats(Z()), 4);
  assert.equal(durchlaufBeats(Z({ tempo_faktor: 2 })), 2);
  assert.equal(durchlaufBeats({ laenge_beats: 1 }), 1);                 // 4 steps of 1/16: one beat
  assert.equal(durchlaufBeats({ laenge_beats: 8, schritt: 0.25 }), 8);  // 32 steps
  assert.throws(() => zellSchrittBeats(Z({ tempo_faktor: 0 })), RangeError);
  assert.throws(() => durchlaufBeats({ laenge_beats: 0 }), RangeError);
  assert.equal(maschinenSwing({}, undefined), 50);
  assert.equal(maschinenSwing({}, 62), 62);
  assert.equal(maschinenSwing({ swing: 70 }, 62), 70);
});

test('tragbar: the grid may not be finer than the cell step', () => {
  const ids = (z) => tragbareRaster(z);
  assert.deepEqual(ids(Z()), ['zelle', 'off', '1/4', '1/8', '1/8T', '1/16']);
  assert.deepEqual(ids(Z32()), ['zelle', 'off', '1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32']);
  assert.deepEqual(ids(Z8()), ['zelle', 'off', '1/4', '1/8']);
  assert.equal(tragbar('1/16T', Z()), false);
  assert.equal(tragbar('1/32', Z()), false);
  assert.equal(tragbar('1/16T', Z32()), true);
  assert.equal(tragbar('1/16t', Z32()), true);          // legacy spelling
  assert.equal(tragbar('1/8T', Z8()), false);
  assert.equal(tragbar('bar', Z()), false);
  assert.equal(tragbar(undefined, Z()), false);
  // tempo_faktor moves the cell step in core beats: a faster cell carries finer rasters
  assert.equal(tragbar('1/32', Z({ tempo_faktor: 2 })), true);
  assert.equal(tragbar('1/16', Z({ tempo_faktor: 0.5 })), false);   // step 0.5 core beat
  assert.equal(tragbar('1/8', Z({ tempo_faktor: 0.5 })), true);
  assert.equal(tragbar('1/8', Z8({ tempo_faktor: 0.5 })), false);   // step 1 core beat
  // a triplet cell (not offered: 16 x 1/6 is no whole length) still carries its own raster
  assert.equal(tragbar('1/16T', Z({ schritt: 1 / 6, laenge_beats: 8 / 3 })), true);
  assert.equal(tragbar('1/8T', Z({ schritt: 1 / 6, laenge_beats: 8 / 3 })), true);
  assert.equal(tragbar('1/16', Z({ schritt: 1 / 6, laenge_beats: 8 / 3 })), true);
  assert.equal(tragbar('1/32', Z({ schritt: 1 / 6, laenge_beats: 8 / 3 })), false);
});

// every raster chip: a note played exactly on a slot lands on the expected step with the expected versatz
test('each raster on a 1/16 cell (swing 50): slots and rests', () => {
  const k = { anker: 8, zelle: Z() };
  const gespielt = (raster, beat) => { const q = quantisiereZeit(beat, { anker: 8, raster, staerke: 100, swing: 50, zelle: Z() }); return zuSchritt(q, k); };
  // 1/4: 0 1 2 3 beats -> steps 0 4 8 12
  assert.deepEqual([0, 1, 2, 3].map((b) => gespielt('1/4', 8 + b + 0.1).schritt), [0, 4, 8, 12]);
  assert.deepEqual([0, 1, 2, 3].map((b) => gespielt('1/4', 8 + b + 0.1).versatz), [undefined, undefined, undefined, undefined]);
  // 1/8: every second step
  assert.deepEqual([0, 0.5, 1, 1.5].map((b) => gespielt('1/8', 8 + b + 0.05).schritt), [0, 2, 4, 6]);
  // 1/16: every step, no versatz
  assert.deepEqual([0, 1, 2, 3, 4].map((s) => gespielt('1/16', 8 + s * 0.25 + 0.02)), [0, 1, 2, 3, 4].map((s) => ({ schritt: s, durchlauf: 0 })));
  // 1/8T: three slots per beat on a 1/16 cell: 0, 1/3, 2/3 -> step 0, step 1 +33 %, step 3 -33 %
  assert.deepEqual(gespielt('1/8T', 8), { schritt: 0, durchlauf: 0 });
  assert.deepEqual(gespielt('1/8T', 8 + 1 / 3), { schritt: 1, durchlauf: 0, versatz: 33 });
  assert.deepEqual(gespielt('1/8T', 8 + 2 / 3), { schritt: 3, durchlauf: 0, versatz: -33 });
  assert.deepEqual(gespielt('1/8T', 9), { schritt: 4, durchlauf: 0 });
  // 1/16T and 1/32 are no raster of this cell: the grid is finer than the step
  assert.equal(tragbar('1/16T', Z()), false);
});

test('1/16T and 1/32 on a 1/32 cell (RAWLINE): triplet sixteenths, thirty-seconds', () => {
  const zelle = Z32(), k = { anker: 0, zelle };
  const gespielt = (raster, beat) => zuSchritt(quantisiereZeit(beat, { anker: 0, raster, staerke: 100, swing: 50, zelle }), k);
  // 1/16T: 6 slots per beat; the 1/32 step is 0.125: slots 0, 1/6, 1/3, 1/2, 2/3, 5/6 -> steps 0, 1 (+33), 3 (-33), 4, 5 (+33), 7 (-33)
  const folge = [0, 1, 2, 3, 4, 5].map((i) => gespielt('1/16T', i / 6 + 0.003));
  assert.deepEqual(folge.map((x) => x.schritt), [0, 1, 3, 4, 5, 7]);
  assert.deepEqual(folge.map((x) => x.versatz), [undefined, 33, -33, undefined, 33, -33]);
  assert.deepEqual([0, 1, 2, 3].map((i) => gespielt('1/32', i * 0.125 + 0.01).schritt), [0, 1, 2, 3]);
  // 1/8T on 1/32: steps of 0.125, slots every 1/3 beat
  assert.deepEqual([0, 1, 2].map((i) => gespielt('1/8T', i / 3).schritt), [0, 3, 5]);
});

test('no collision: all slots of a raster hit different steps when the cell carries the raster', () => {
  const zellen = [['1/16', Z()], ['1/32', Z32()], ['1/8', Z8()], ['1/16 x2', Z({ tempo_faktor: 2 })], ['1/16 x.5', Z({ tempo_faktor: 0.5 })], ['1/32 x2', Z32({ tempo_faktor: 2 })]];
  let faelle = 0;
  for (const [name, zelle] of zellen) {
    for (const raster of tragbareRaster(zelle).filter((r) => r !== 'zelle' && r !== 'off')) {
      for (const swing of ['M', 50, 55, 62, 66, 70, 75, 80]) {
        for (const swingM of [50, 58, 66, 75, 80]) {
          const r = rasterBeats(raster), pass = durchlaufBeats(zelle), anker = 3;
          const slots = Math.floor(2 * pass / r + 1e-9);
          // played just after the slot, and played ON the swung slot (what a player who follows the click and the swing does)
          const eigen = swing === 'M' ? (Math.abs(r / zellSchrittBeats(zelle) - 1) < 1e-9 ? swingM : 50) : swing;
          for (const spiel of [(i) => anker + i * r + 0.0003, (i) => anker + stelle(i, r, eigen)]) {
            const gesehen = new Map();
            for (let i = 0; i < slots; i++) {
              const e = einspielNote({ beat: spiel(i), ton: 36, vel: 100 }, einst(raster, { swing }), { anker, zelle, swingM, typ: 'rawline' });
              const id = `${e.durchlauf}/${e.schritt}`;
              assert.ok(!gesehen.has(id), `${name} ${raster} swing ${swing} M ${swingM}: slots ${gesehen.get(id)} and ${i} both on ${id}`);
              gesehen.set(id, i); faelle++;
            }
          }
        }
      }
    }
  }
  assert.ok(faelle > 1000);
});

test('strength 0, 50 and 100', () => {
  const o = (staerke) => ({ anker: 0, raster: '1/4', staerke, swing: 50 });
  nah(quantisiereZeit(0.8, o(100)), 1);
  nah(quantisiereZeit(0.8, o(0)), 0.8);
  nah(quantisiereZeit(0.8, o(50)), 0.9);
  nah(quantisiereZeit(0.3, o(50)), 0.15);
  nah(quantisiereZeit(0.8, o(200)), 1);                 // clamped to 100
  nah(quantisiereZeit(0.8, o(-5)), 0.8);
  // strength 0 is OFF: the played time, written as step plus versatz
  const z = Z(), k = { anker: 0, zelle: z };
  assert.deepEqual(einspielNote({ beat: 0.8, ton: 36, vel: 100 }, einst('1/4', { staerke: 0 }), k), einspielNote({ beat: 0.8, ton: 36, vel: 100 }, einst('off'), k));
  // 50 % of the way to the step: 0.3 -> 0.15 = step 1 (0.25) minus 40 %
  assert.deepEqual(zuSchritt(quantisiereZeit(0.3, o(50)), k), { schritt: 1, durchlauf: 0, versatz: -40 });
  assert.throws(() => quantisiereZeit(0.3, { ...o(NaN) }), RangeError);
});

test('OFF keeps the played time: step plus rest as versatz; ZELLE never has a versatz', () => {
  const k = { anker: 0, zelle: Z() };
  assert.deepEqual(zuSchritt(quantisiereZeit(1.0625, { anker: 0, raster: 'off', staerke: 100, swing: 50 }), k), { schritt: 4, durchlauf: 0, versatz: 25 });
  assert.deepEqual(zuSchritt(1.2, k), { schritt: 5, durchlauf: 0, versatz: -20 });
  for (let i = 0; i < 50; i++) {
    const beat = i * 0.0731;
    const e = einspielNote({ beat, ton: 36, vel: 100 }, einst('zelle'), k);
    assert.equal(e.versatz, undefined);
  }
});

test('swing compensation: the triplet sounds where it was played, against the SWUNG step', () => {
  const zelle = Z();
  for (const M of [50, 58, 66, 75, 80]) {
    for (const raster of ['off', '1/8T', '1/16', '1/8']) {
      for (let i = 0; i < 40; i++) {
        const beat = 1 + i * 0.0411;
        const q = quantisiereZeit(beat, { anker: 1, raster, staerke: 100, swing: 'M', zelle, swingM: M });
        const s = zuSchritt(q, { anker: 1, zelle, swingM: M });
        const pass = s.durchlauf * 16 + s.schritt;
        const klang = 1 + s.durchlauf * 4 + klingt(zelle, s.schritt, s.versatz, M);
        // the machine plays the note where the grid time is, within the rounding of versatz (half a percent of a step), unless the clamp at step 0 applies
        if (s.schritt === 0 && q < 1) continue;
        nah(klang, q, 0.0051 * 0.25 + 1e-9);
        assert.ok(pass >= 0);
      }
    }
  }
  // worked case: M = 66, a 1/8T slot at 1/3 beat: step 1 sounds at 0.25 + 0.25 * 0.32 = 0.33, the slot is at 0.3333: versatz +1
  assert.deepEqual(zuSchritt(1 / 3, { anker: 0, zelle, swingM: 66 }), { schritt: 1, durchlauf: 0, versatz: 1 });
  // and at M = 50 the same time needs +33
  assert.deepEqual(zuSchritt(1 / 3, { anker: 0, zelle, swingM: 50 }), { schritt: 1, durchlauf: 0, versatz: 33 });
});

test("swing 'M' on a raster equal to the cell step follows the machine: no versatz; a numeric swing is the raster's own", () => {
  const zelle = Z();
  for (const M of [50, 58, 66, 80]) {
    for (let s = 0; s < 16; s++) {
      const e = einspielNote({ beat: 0.001 + s * 0.25 + (s % 2 ? 0.25 * (2 * M / 100 - 1) : 0), ton: 36, vel: 100 }, einst('1/16'), { anker: 0, zelle, swingM: M });
      assert.deepEqual([e.schritt, e.versatz], [s, undefined], `M ${M} step ${s}`);
    }
  }
  // grid swing 66 over a straight machine: the odd slots lie 32 % late
  const e1 = einspielNote({ beat: 0.33, ton: 36, vel: 100 }, einst('1/16', { swing: 66 }), { anker: 0, zelle, swingM: 50 });
  assert.deepEqual([e1.schritt, e1.versatz], [1, 32]);
  // 1/8 on a swung machine: even steps, straight
  const e2 = einspielNote({ beat: 0.49, ton: 36, vel: 100 }, einst('1/8'), { anker: 0, zelle, swingM: 66 });
  assert.deepEqual([e2.schritt, e2.versatz], [2, undefined]);
  assert.throws(() => quantisiereZeit(1, { anker: 0, raster: '1/16', staerke: 100, swing: 'M' }), TypeError);   // 'M' needs the cell
  assert.throws(() => quantisiereZeit(1, { anker: 0, raster: '1/16', staerke: 100, swing: 49 }), RangeError);
  assert.throws(() => quantisiereZeit(1, { anker: 0, raster: '1/16', staerke: 100, swing: 81 }), RangeError);
  nah(quantisiereZeit(0.3, { anker: 0, raster: '1/16', staerke: 100, swing: 66 }), 0.33);   // numeric swing needs no cell
});

test('versatz: never 0, never fractional, within +-95, and the machine sounds the note at the quantised time', () => {
  const rnd = prng(7);
  const pick = (l) => l[Math.floor(rnd() * l.length)];
  const basis = [Z(), Z32(), Z8(), Z({ laenge_beats: 1 }), Z({ laenge_beats: 2 }), Z32({ laenge_beats: 8 })];
  let geprueft = 0;
  for (let i = 0; i < 12000; i++) {
    const zelle = { ...pick(basis), ...pick([{}, {}, { tempo_faktor: 0.5 }, { tempo_faktor: 1.5 }, { tempo_faktor: 2 }]), ...pick([{}, { richtung: 'fwd' }, { richtung: 'bwd' }, { richtung: 'pp' }, { richtung: 'pp2' }, { richtung: 'rnd' }]) };
    const M = pick([50, 60, 66, 75, 80]), swingM = M;
    const traeger = tragbareRaster(zelle);
    const raster = pick(traeger);
    const swing = rnd() < 0.5 ? 'M' : 50 + Math.floor(rnd() * 31);
    const staerke = pick([0, 50, 100]);
    const anker = Math.floor(rnd() * 100) / 4, beat = anker - 1 + rnd() * 3 * durchlaufBeats(zelle);
    const einst_ = einst(raster, { swing, staerke });
    const e = einspielNote({ beat, ton: 40, vel: 90 }, einst_, { anker, zelle, swingM, typ: 'rawline' });
    const q = quantisiereZeit(beat, { anker, raster, staerke, swing, zelle, swingM, typ: 'rawline' });
    if (e.versatz !== undefined) {
      assert.ok(Number.isInteger(e.versatz) && e.versatz !== 0, `versatz ${e.versatz}`);
      assert.ok(Math.abs(e.versatz) <= 95, `versatz ${e.versatz}`);
    }
    assert.ok(Number.isInteger(e.schritt) && e.schritt >= 0 && e.schritt < zellSchritte(zelle));
    // the sound: the machine plays the note at the quantised time within the rounding of versatz (half a percent of a step). The exception is the clamp:
    // a note quantised before the pass start sounds at the pass start, when its step is the first of the pass
    const { orte, sb, P } = klingtKern(zelle, anker, e.durchlauf, e.schritt, e.versatz, M);
    const tol = 0.0051 * sb + 1e-9, passStart = anker + e.durchlauf * P * sb, passEnde = passStart + P * sb;
    assert.ok(orte.length >= 1);
    const abw = orte.map((t) => Math.abs(t - q));
    const klemme = q < passStart - 1e-9;
    if (klemme) {
      assert.ok(orte.some((t) => Math.abs(t - passStart) < 1e-9), `clamped note must sound at the pass start: ${JSON.stringify({ zelle, e, q, passStart })}`);
    } else if (zelle.richtung === 'pp' || zelle.richtung === 'pp2') {
      // pp and pp2 play a step at two times of the pass: the note was meant for one of them (the engine does not say which, the test accepts either);
      // in pp2 the other one sits on a position of the other parity and is not compensated, which the next test pins
      assert.ok(Math.min(...abw) < tol, `${zelle.richtung}: ${JSON.stringify({ zelle, e, q, orte })}`);
      geprueft++;
    } else {   // fwd, bwd and rnd: one position per step, exact
      assert.equal(orte.length, 1);
      assert.ok(abw[0] < tol, `${JSON.stringify({ zelle, M, e, q, orte })}`);
      geprueft++;
    }
    assert.ok(Math.min(...orte) < passEnde - 1e-9, 'starts inside its pass');
  }
  assert.ok(geprueft > 9000, `only ${geprueft} cases checked against the sound`);
});

test('versatz limit: the literal 95 is the edge; a hint or a neighbour that needs more is refused', () => {
  const z = Z(), k = { anker: 0, zelle: z };
  assert.equal(VERSATZ_MAX, 95);
  // a grid hint on step 4 for a time that lies 95 % behind it is taken, at 97 % it is not
  assert.deepEqual(zuSchritt(1 + 0.95 * 0.25, { ...k, lane: 4 }), { schritt: 4, durchlauf: 0, versatz: 95 });
  assert.deepEqual(zuSchritt(1 + 0.97 * 0.25, { ...k, lane: 4 }), { schritt: 5, durchlauf: 0, versatz: -3 });
  assert.deepEqual(zuSchritt(1 - 0.95 * 0.25, { ...k, lane: 4 }), { schritt: 4, durchlauf: 0, versatz: -95 });
  assert.deepEqual(zuSchritt(1 - 0.97 * 0.25, { ...k, lane: 4 }), { schritt: 3, durchlauf: 0, versatz: 3 });
  // the end of a pass: step 15 at swing 80 sounds at 3.9; +95 % would start at 4.1375, behind the pass end, so the note goes to the next pass (4.0 + 55 %)
  assert.deepEqual(zuSchritt(3.9 + 0.95 * 0.25, { anker: 0, zelle: z, swingM: 80, lane: 15 }), { schritt: 0, durchlauf: 1, versatz: 55 });
});

test('the swing of the cell wins over the machine swing handed in (as the unroller: z.swing ?? m.swing ?? 50)', () => {
  const zelle = Z({ swing: 70 });
  // step 1 sounds at 0.25 + 0.25 * 0.4 = 0.35 whatever the machine swing says
  for (const swingM of [undefined, 50, 66, 80]) {
    assert.deepEqual(zuSchritt(0.35, { anker: 0, zelle, swingM }), { schritt: 1, durchlauf: 0 }, `swingM ${swingM}`);
    assert.equal(einspielNote({ beat: 0.35, ton: 36, vel: 100 }, einst('1/16'), { anker: 0, zelle, swingM }).versatz, undefined);
  }
  // without a swing of its own the cell takes the machine's
  assert.deepEqual(zuSchritt(0.33, { anker: 0, zelle: Z(), swingM: 66 }), { schritt: 1, durchlauf: 0 });
  assert.equal(maschinenSwing(zelle, 66), 70);
});

test('no negative versatz where the machine clamps: the first step of a pass', () => {
  const k = { anker: 8, zelle: Z() };
  // a note 0.05 beat before the loop start: off raster, step 0, the rest would be negative: dropped, the model says what sounds (the clamp)
  assert.deepEqual(zuSchritt(7.95, k), { schritt: 0, durchlauf: 0 });
  assert.deepEqual(zuSchritt(8.04, k), { schritt: 0, durchlauf: 0, versatz: 16 });
  // far enough before it, the note belongs to the end of the previous pass (positive versatz is fine there: 0.3 beat before the start)
  assert.deepEqual(zuSchritt(7.7, k), { schritt: 15, durchlauf: -1, versatz: -20 });
  // bwd: the step that sounds first is the last one; its negative versatz is dropped, step 0 may keep its own
  const bwd = { anker: 0, zelle: Z({ richtung: 'bwd' }) };
  assert.deepEqual(zuSchritt(-0.05, bwd), { schritt: 15, durchlauf: 0 });
  assert.deepEqual(zuSchritt(0.25 * 15 - 0.05, bwd), { schritt: 0, durchlauf: 0, versatz: -20 });
  // a swung machine: the odd steps move, so the first step of a pass is never swung and the clamp only concerns it
  assert.deepEqual(zuSchritt(-0.02, { anker: 0, zelle: Z(), swingM: 80 }), { schritt: 0, durchlauf: 0 });
  // pp2: step 0 sounds at position 0 (clamped) AND at the last position 31, where a negative versatz is real and stays
  const pp2 = { anker: 0, zelle: Z({ richtung: 'pp2' }) };
  assert.deepEqual(zuSchritt(31 * 0.25 - 0.05, pp2), { schritt: 0, durchlauf: 0, versatz: -20 });
  assert.deepEqual(zuSchritt(-0.05, pp2), { schritt: 0, durchlauf: 0 });
  // pp: step 0 only at position 0
  assert.deepEqual(zuSchritt(-0.05, { anker: 0, zelle: Z({ richtung: 'pp' }) }), { schritt: 0, durchlauf: 0 });
});

test('the end of a pass: a note that would start behind it goes to the first step of the next pass', () => {
  // swung machine: step 15 (odd) sounds at 3.75 + 0.15 = 3.9 at swing 80
  const k = { anker: 0, zelle: Z(), swingM: 80 };
  assert.deepEqual(zuSchritt(3.9, k), { schritt: 15, durchlauf: 0 });
  assert.deepEqual(zuSchritt(3.95, k), { schritt: 15, durchlauf: 0, versatz: 20 });
  // nearer to the next pass start (4.0) than to step 15 (3.9): the next pass; its negative rest is dropped (clamp at the pass start)
  assert.deepEqual(zuSchritt(3.99, k), { schritt: 0, durchlauf: 1 });
  assert.deepEqual(zuSchritt(4.02, k), { schritt: 0, durchlauf: 1, versatz: 8 });
  // the machine drops a hit that starts at or after the pass end (`start < L - EPS`): a grid hint on step 15 with +60 % would start at 4.05, so the
  // note goes to the first step of the next pass instead of vanishing
  assert.deepEqual(zuSchritt(4.05, { ...k, lane: 15 }), { schritt: 0, durchlauf: 1, versatz: 20 });
  // a hint that fits is taken even when it is not the nearest step
  assert.deepEqual(zuSchritt(3.97, { ...k, lane: 15 }), { schritt: 15, durchlauf: 0, versatz: 28 });
  // a hint that would need more than +-95 % is ignored
  assert.deepEqual(zuSchritt(1.0, { anker: 0, zelle: Z(), lane: 9 }), { schritt: 4, durchlauf: 0 });
  const w = einspielNote({ beat: 3.99, ton: 36, vel: 100 }, einst('1/16'), { anker: 0, zelle: Z() });
  assert.deepEqual([w.schritt, w.durchlauf], [0, 1]);
  const w2 = einspielNote({ beat: 4.01, ton: 36, vel: 100 }, einst('1/4'), { anker: 0, zelle: Z() });
  assert.deepEqual([w2.schritt, w2.durchlauf], [0, 1]);
  // a note on the last slot of the pass keeps pass 0
  const w3 = einspielNote({ beat: 3.76, ton: 36, vel: 100 }, einst('1/16'), { anker: 0, zelle: Z() });
  assert.deepEqual([w3.schritt, w3.durchlauf], [15, 0]);
});

test('tempo_faktor 2 and 0.5: the step is in core beats', () => {
  const fast = Z({ tempo_faktor: 2 }), slow = Z({ tempo_faktor: 0.5 });
  // fast: step 0.125 core beats, pass 2 beats
  assert.deepEqual(zuSchritt(quantisiereZeit(1.3, { anker: 0, raster: 'zelle', staerke: 100, swing: 'M', zelle: fast }), { anker: 0, zelle: fast }), { schritt: 10, durchlauf: 0 });
  assert.deepEqual(zuSchritt(2.01, { anker: 0, zelle: fast }), { schritt: 0, durchlauf: 1, versatz: 8 });
  // slow: step 0.5 core beats, pass 8 beats
  assert.deepEqual(zuSchritt(1.3, { anker: 0, zelle: slow }), { schritt: 3, durchlauf: 0, versatz: -40 });
  assert.deepEqual(zuSchritt(8.2, { anker: 0, zelle: slow }), { schritt: 0, durchlauf: 1, versatz: 40 });
  // a 1/16 raster on a fast cell hits every second step, on a slow cell every step is one beat apart: the raster must be carried
  const e = einspielNote({ beat: 0.26, ton: 36, vel: 100 }, einst('1/16'), { anker: 0, zelle: fast });
  assert.deepEqual([e.schritt, e.versatz], [2, undefined]);
  // 1/8T on a slow cell: slots 1/3 beat apart are finer than the 0.5 step: not carried
  assert.equal(tragbar('1/8T', slow), false);
});

test('richtung: bwd, pp, pp2 map the position back to the step; for rnd and fwd the played position is the step (the engine rule, no outside proof)', () => {
  for (const richtung of ['bwd', 'pp', 'pp2', 'rnd', 'fwd', undefined]) {
    const zelle = Z(richtung ? { richtung } : {});
    const P = passSchritteZelle(zelle);
    for (let pos = 0; pos < P; pos++) {
      const erwartet = richtung === 'bwd' || richtung === 'pp' || richtung === 'pp2' ? reihenfolge(16, richtung)[pos] : pos;
      const e = einspielNote({ beat: 5 + pos * 0.25 + 0.01, ton: 36, vel: 100 }, einst('zelle'), { anker: 5, zelle });
      assert.deepEqual([e.schritt, e.durchlauf], [erwartet, 0], `${richtung} pos ${pos}`);
    }
    // the pass after: the same steps, durchlauf 1
    const e = einspielNote({ beat: 5 + P * 0.25 + 0.01, ton: 36, vel: 100 }, einst('zelle'), { anker: 5, zelle });
    assert.deepEqual([e.schritt, e.durchlauf], [richtung === 'bwd' ? 15 : 0, 1]);
  }
  // the swing counts the PLAYED position: bwd step 15 sounds at position 0 (not swung), step 14 at position 1 (swung)
  const zb = Z({ richtung: 'bwd' });
  assert.deepEqual(zuSchritt(0.25 + 0.25 * 0.32, { anker: 0, zelle: zb, swingM: 66 }), { schritt: 14, durchlauf: 0 });
  assert.deepEqual(zuSchritt(0.25, { anker: 0, zelle: zb, swingM: 66 }), { schritt: 14, durchlauf: 0, versatz: -32 });
  // pp: pass of 30 positions, the step of position 16 is 14
  assert.deepEqual(zuSchritt(16 * 0.25, { anker: 0, zelle: Z({ richtung: 'pp' }) }), { schritt: 14, durchlauf: 0 });
  assert.deepEqual(zuSchritt(30 * 0.25, { anker: 0, zelle: Z({ richtung: 'pp' }) }), { schritt: 0, durchlauf: 1 });
  // pp2 plays step 3 at position 3 (swung, odd) and at position 28 (straight, even): the versatz is compensated for the position that was played, not the mirror
  const p2 = { anker: 0, zelle: Z({ richtung: 'pp2' }), swingM: 66 };
  assert.deepEqual(zuSchritt(3 * 0.25 + 0.25 * 0.32, p2), { schritt: 3, durchlauf: 0 });             // played at the swung position 3: no versatz
  assert.deepEqual(zuSchritt(28 * 0.25, p2), { schritt: 3, durchlauf: 0 });                          // played at the straight position 28: no versatz either
  assert.deepEqual(klingtKern(Z({ richtung: 'pp2' }), 0, 0, 3, undefined, 66).orte.map((t) => Math.round(t * 1000) / 1000), [0.83, 7]);   // so it sounds at both times, once swung and once straight
});

test('schritt 1/8 and 1/32 cells: the step is the cell step', () => {
  const k8 = { anker: 0, zelle: Z8() }, k32 = { anker: 0, zelle: Z32() };
  assert.deepEqual(zuSchritt(1.0, k8), { schritt: 2, durchlauf: 0 });
  assert.deepEqual(zuSchritt(1.1, k8), { schritt: 2, durchlauf: 0, versatz: 20 });
  assert.deepEqual(zuSchritt(1.0, k32), { schritt: 8, durchlauf: 0 });
  assert.deepEqual(zuSchritt(1.0625, k32), { schritt: 8, durchlauf: 0, versatz: 50 });
  assert.deepEqual(zuSchritt(4.0, k32), { schritt: 0, durchlauf: 1 });
  // swing moves the 1/32 steps by the 1/32 step, not by a sixteenth
  assert.deepEqual(zuSchritt(0.125 + 0.125 * 0.32, { anker: 0, zelle: Z32(), swingM: 66, typ: 'rawline' }), { schritt: 1, durchlauf: 0 });
});

test('ZELLE gives exactly quantisiere() of today, over random cells and beats', () => {
  const rnd = prng(11);
  const richtungen = [undefined, 'fwd', 'bwd', 'pp', 'pp2', 'rnd'];
  for (let i = 0; i < 4000; i++) {
    const L = [4, 8, 16, 32][Math.floor(rnd() * 4)], schritt = [undefined, 0.5, 0.125][Math.floor(rnd() * 3)];
    const sb = schritt ?? 0.25;
    const zelle = { id: 'z', name: 'A', farbe: 0, art: 'midi', noten: [], laenge_beats: L * sb, ...(schritt ? { schritt } : {}),
      ...(rnd() < 0.5 ? { tempo_faktor: [0.5, 2, 1.5, 3][Math.floor(rnd() * 4)] } : {}), ...(richtungen[Math.floor(rnd() * 6)] ? { richtung: richtungen[Math.floor(rnd() * 6)] } : {}),
      ...(rnd() < 0.5 ? { swing: 50 + Math.floor(rnd() * 31) } : {}) };
    const ab_beat = Math.floor(rnd() * 400) / 8, beat = ab_beat + (rnd() * 6 - 1) * durchlaufBeats(zelle);
    const alt = quantisiere({ beat, ab_beat, zelle });
    const neu = einspielNote({ beat, ton: 36, vel: 100 }, EINSPIEL_VORGABE, { anker: ab_beat, zelle, typ: 'rawline' });
    assert.deepEqual([neu.schritt, neu.durchlauf], [alt.schritt, alt.durchlauf], JSON.stringify({ zelle, ab_beat, beat }));
    assert.equal(neu.versatz, undefined);
    // and the lengths
    const aus = beat + rnd() * 5;
    assert.equal(laenge(beat, aus, zelle), laengeSchritte(beat, aus, zelle));
    assert.equal(einspielNote({ beat, aus_beat: aus, ton: 36, vel: 100 }, EINSPIEL_VORGABE, { anker: ab_beat, zelle, typ: 'rawline' }).schritte, laengeSchritte(beat, aus, zelle));
  }
  assert.equal(EINSPIEL_VORGABE.raster, 'zelle');
  assert.equal(EINSPIEL_VORGABE.staerke, 100);
  assert.equal(EINSPIEL_VORGABE.swing, 'M');
});

test('length in steps and an open note', () => {
  assert.equal(laenge(9.0, 9.6, Z()), 2);
  assert.equal(laenge(9.0, 9.05, Z()), 1);
  assert.equal(laenge(9.0, 49, Z()), 16);
  assert.equal(einspielNote({ beat: 1, ton: 36, vel: 100 }, einst('zelle'), { anker: 0, zelle: Z() }).schritte, 1);   // no note off yet
});

test('velocity curves: roh, weich, hart, 100', () => {
  for (const v of [-5, 0, 1, 64, 127, 200]) assert.equal(velKurve(v, 'roh'), Math.min(127, Math.max(1, v)));
  for (const v of [1, 64, 127]) assert.equal(velKurve(v, '100'), 100);
  for (const art of ['roh', 'weich', 'hart']) {
    assert.equal(velKurve(1, art), 1);
    assert.equal(velKurve(127, art), 127);
    let letzte = 0;
    for (let v = 1; v <= 127; v++) { const x = velKurve(v, art); assert.ok(Number.isInteger(x) && x >= 1 && x <= 127 && x >= letzte); letzte = x; }
  }
  assert.ok(velKurve(64, 'weich') > 64);
  assert.ok(velKurve(64, 'hart') < 64);
  assert.throws(() => velKurve(64, 'laut'), RangeError);
  assert.throws(() => velKurve(NaN, 'roh'), RangeError);
});

test('latency: samples to beats; output lead plus device latency, no PDC on top', () => {
  nah(latenzBeats(48000, 48000, 120), 2);
  nah(latenzBeats(480, 48000, 120), 0.02);
  nah(latenzBeats(0, 48000, 120), 0);
  assert.equal(latenzSamples(1000, 200), 1200);
  assert.equal(latenzSamples(1000, 0), 1000);
  assert.equal(latenzSamples(0, 0), 0);
  assert.equal(latenzSamples(NaN, undefined), 0);
  assert.throws(() => latenzBeats(100, 0, 120), RangeError);
  assert.throws(() => latenzBeats(100, 48000, 0), RangeError);
  // a note played at the end of step 3 (heard late by 40 ms at 120 bpm = 0.08 beat) belongs to step 4 minus the latency: step 3
  const k = { anker: 0, zelle: Z() };
  const ohne = einspielNote({ beat: 0.9, ton: 36, vel: 100 }, einst('zelle'), k);
  const mit = einspielNote({ beat: 0.9, ton: 36, vel: 100 }, einst('zelle'), { ...k, latenz: { rate: 48000, bpm: 120, vorhalt_samples: 1920 } });
  assert.equal(ohne.schritt, 4);   // 0.9 / 0.25 = 3.6
  assert.equal(mit.schritt, 3);    // 0.9 - 0.04 beat? 1920 samples = 0.04 s = 0.08 beat: 0.82 / 0.25 = 3.28
  // the device latency of the event adds to the output lead
  const geraet = einspielNote({ beat: 0.9, ton: 36, vel: 100, versatz_samples: 960 }, einst('zelle'), { ...k, latenz: { rate: 48000, bpm: 120, vorhalt_samples: 960 } });
  assert.equal(geraet.schritt, 3);
  // the note off moves with the note on: the length does not change
  const l = einspielNote({ beat: 0.9, aus_beat: 1.4, ton: 36, vel: 100 }, einst('zelle'), { ...k, latenz: { rate: 48000, bpm: 120, vorhalt_samples: 9600 } });
  assert.equal(l.schritte, 2);
});

test('QUANT LETZTE: a take written again with a new setting, same order', () => {
  const roh = [0.04, 0.33, 0.71, 1.02].map((beat, i) => ({ beat, aus_beat: beat + 0.2, ton: 36 + i, vel: 100 }));
  const k = { anker: 0, zelle: Z() };
  const a = einspielTake(roh, einst('1/16'), k), b = einspielTake(roh, einst('1/8'), k), c = einspielTake(roh, einst('off'), k);
  assert.deepEqual(a.map((n) => n.ton), [36, 37, 38, 39]);
  assert.deepEqual(a.map((n) => n.schritt), [0, 1, 3, 4]);
  assert.deepEqual(b.map((n) => n.schritt), [0, 2, 2, 4]);
  assert.deepEqual(c.map((n) => [n.schritt, n.versatz]), [[0, 16], [1, 32], [3, -16], [4, 8]]);
  assert.equal(roh[0].beat, 0.04);   // the raw events stay as they were
});

test('count-in and pass start: LOOP waits for the pass start, VORZ leaves at least one bar', () => {
  assert.equal(naechsterDurchlauf(10, 8, 4), 12);
  assert.equal(naechsterDurchlauf(12, 8, 4), 12);
  assert.equal(naechsterDurchlauf(12.0000001, 8, 4), 12);   // within 1e-6 beat counts as now
  assert.equal(naechsterDurchlauf(12.01, 8, 4), 16);
  assert.equal(naechsterDurchlauf(3, 8, 4), 4);              // before the anchor: the passes before it continue
  // 4/4 and a 4-beat pass: from 10.5 on, 4 beats of count-in leave 14.5 -> next start 16
  assert.deepEqual(einzaehlStart({ jetzt: 10.5, anker: 8, durchlaufBeat: 4, proTakt: 4 }), { ab_beat: 16, einzaehl_beats: 5.5 });
  // exactly at a pass start: a whole bar of count-in (never less than one)
  assert.deepEqual(einzaehlStart({ jetzt: 12, anker: 8, durchlaufBeat: 4, proTakt: 4 }), { ab_beat: 16, einzaehl_beats: 4 });
  // 3/4 with a 16-step pass of 4 beats: 3 beats at least
  assert.deepEqual(einzaehlStart({ jetzt: 12.5, anker: 8, durchlaufBeat: 4, proTakt: 3 }), { ab_beat: 16, einzaehl_beats: 3.5 });
  // a pass shorter than a bar (4 steps = 1 beat) in 7/4: seven beats at least, on a pass start
  assert.deepEqual(einzaehlStart({ jetzt: 0.5, anker: 0, durchlaufBeat: 1, proTakt: 7 }), { ab_beat: 8, einzaehl_beats: 7.5 });
  assert.deepEqual(einzaehlStart({ jetzt: 1, anker: 0, durchlaufBeat: 1, proTakt: 7 }), { ab_beat: 8, einzaehl_beats: 7 });
  // a 32-step pass of 8 beats in 4/4
  assert.deepEqual(einzaehlStart({ jetzt: 1, anker: 0, durchlaufBeat: 8, proTakt: 4 }), { ab_beat: 8, einzaehl_beats: 7 });
  assert.throws(() => einzaehlStart({ jetzt: 0, anker: 0, durchlaufBeat: 4, proTakt: 1 }), RangeError);
  assert.throws(() => einzaehlStart({ jetzt: 0, anker: 0, durchlaufBeat: 4, proTakt: 13 }), RangeError);
  assert.throws(() => einzaehlStart({ jetzt: 0, anker: 0, durchlaufBeat: 0, proTakt: 4 }), RangeError);
  // the number: 3 2 1 in 3/4, nothing before the last bar
  assert.deepEqual([13, 14, 15].map((b) => einzaehlZahl(b + 0.01, 16, 3)), [3, 2, 1]);
  assert.equal(einzaehlZahl(12.5, 16, 3), null);
  assert.equal(einzaehlZahl(16, 16, 3), null);
  assert.equal(einzaehlZahl(17, 16, 3), null);
});

test('bad input is refused, not guessed', () => {
  assert.throws(() => zuSchritt(NaN, { anker: 0, zelle: Z() }), RangeError);
  assert.throws(() => zuSchritt(1, { anker: Infinity, zelle: Z() }), RangeError);
  assert.throws(() => zuSchritt(1, { anker: 0, zelle: Z(), swingM: 90 }), RangeError);
  assert.throws(() => quantisiereZeit(NaN, { anker: 0, raster: '1/16', staerke: 100, swing: 50 }), RangeError);
  assert.throws(() => quantisiereZeit(1, { anker: 0, raster: 'bar', staerke: 100, swing: 50 }), RangeError);
  assert.throws(() => quantisiereZeit(1, { anker: 0, raster: 'zelle', staerke: 100, swing: 50 }), TypeError);
});

test('S-FEIN: a 1/32 cell on TAKT swings on the sixteenth, RAWLINE on its own step (typ in the context)', () => {
  const zelle = Z32(), anker = 2, swingM = 66;
  // the sounding time of 1/32 step i, written independently: the swing grid is the sixteenth (0.25) on TAKT, the step (0.125) on RAWLINE
  const klingtTyp = (i, ssb) => anker + i * 0.125 + (Math.floor(i * 0.125 / ssb + 1e-6) % 2 === 1 ? ssb * (2 * swingM / 100 - 1) : 0);
  for (const [typ, ssb] of [['takt16', 0.25], ['rb338', 0.25], ['lowline', 0.25], ['rawline', 0.125]]) {
    for (let i = 0; i < 32; i++) {
      // OFF keeps the played time: a note played where the machine sounds step i is step i without a rest
      const e = einspielNote({ beat: klingtTyp(i, ssb), ton: 36, vel: 100 }, einst('off'), { anker, zelle, swingM, typ });
      assert.equal(e.schritt, i, `${typ} step ${i}`);
      assert.equal(e.versatz, undefined, `${typ} step ${i}`);
    }
  }
  // raster 1/16 with swing 'M' follows the machine's swing where the swing grid is the sixteenth (TAKT 1/32 cell), and is the raster's own 50 on a finer swing grid
  const spiel = (typ, beat) => quantisiereZeit(beat, { anker, raster: '1/16', staerke: 100, swing: 'M', swingM, zelle, typ });
  nah(spiel('takt16', anker + 0.25 + 0.01), anker + 0.25 + 0.25 * 0.32);
  nah(spiel('rawline', anker + 0.25 + 0.01), anker + 0.25);
});

test('S-FEIN: cells without schritt play in as before with or without typ', () => {
  const zelle = Z(), anker = 1, swingM = 62;
  for (const raster of ['1/16', '1/8', '1/4', 'off']) for (const swing of ['M', 50, 58]) for (let k = 0; k < 40; k++) {
    const roh = { beat: anker + k * 0.0937 + 0.011, ton: 36, vel: 100 };
    const ohne = einspielNote(roh, einst(raster, { swing }), { anker, zelle, swingM });
    for (const typ of ['takt16', 'rb338', 'lowline', 'rawline']) assert.deepEqual(einspielNote(roh, einst(raster, { swing }), { anker, zelle, swingM, typ }), ohne, `${raster} ${swing} ${typ}`);
  }
});

test('S-FEIN: a 1/32 cell with swing needs the machine type, a missing type is not guessed', () => {
  const zelle = Z32();
  assert.throws(() => zuSchritt(1, { anker: 0, zelle, swingM: 66 }), TypeError);
  assert.throws(() => zuSchritt(1, { anker: 0, zelle: { ...zelle, swing: 60 } }), TypeError);
  assert.throws(() => quantisiereZeit(1, { anker: 0, raster: '1/16', staerke: 100, swing: 50, zelle, swingM: 66 }), TypeError);
  assert.throws(() => einspielNote({ beat: 1, ton: 36, vel: 100 }, einst('1/16'), { anker: 0, zelle, swingM: 66 }), TypeError);
  // without swing the type does not matter; with a type it never throws
  assert.deepEqual(zuSchritt(1, { anker: 0, zelle }), { schritt: 8, durchlauf: 0 });
  for (const typ of ['takt16', 'rb338', 'lowline', 'rawline']) assert.doesNotThrow(() => zuSchritt(1, { anker: 0, zelle, swingM: 66, typ }));
  // 1/16 cells never need it
  assert.doesNotThrow(() => zuSchritt(1, { anker: 0, zelle: Z(), swingM: 66 }));
});

test('S-FEIN: 1/32 cell, swing up to 80: the sounding time is exact up to swing 72, above it off by at most half the gap between step 1 and the swung step 2', () => {
  // the swung sixteenth moves by 0.25 * (2s/100 - 1) beats = 2 * (2s/100 - 1) steps; versatz reaches +-95 percent, so the time between 1.95 and 1.05 + that is out of reach
  const zelle = Z32(), anker = 4;
  for (const typ of ['takt16', 'rb338', 'lowline']) for (let swing = 50; swing <= 80; swing++) {
    const luecke = Math.max(0, 2 * (2 * swing / 100 - 1) - 0.9) * 0.125;   // beats
    let schlimmst = 0;
    for (let t = 0; t < 3.9; t += 0.0013) {
      const z = zuSchritt(anker + t, { anker, zelle, swingM: swing, typ });
      assert.ok(z.versatz === undefined || (Number.isInteger(z.versatz) && Math.abs(z.versatz) <= VERSATZ_MAX), `versatz ${z.versatz}`);
      const ort = anker + Math.max(0, z.schritt * 0.125 + (Math.floor(z.schritt * 0.125 / 0.25 + 1e-6) % 2 === 1 ? 0.25 * (2 * swing / 100 - 1) : 0) + (z.versatz ?? 0) / 100 * 0.125);
      schlimmst = Math.max(schlimmst, Math.abs(ort - (anker + t)));
    }
    assert.ok(schlimmst <= luecke / 2 + 0.125 * 0.005 + 1e-9, `${typ} swing ${swing}: error ${schlimmst} beats, gap ${luecke}`);
    if (swing <= 72) assert.ok(luecke === 0 && schlimmst <= 0.125 * 0.005 + 1e-9, `swing ${swing}`);
  }
});
