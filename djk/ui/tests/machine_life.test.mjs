// LIFE, the living layer of a machine: amount 0 changes nothing, the rules per kind of track, what a setting may hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { maschinenStroeme } from '../project/playback.ts';
import { mergeLife, lifeFault, variationOf, lifePeriod, changedSteps } from '../project/machine_life.ts';
import { lifeCell, soundingCell, sliceKind } from '../project/machine_life_rules.ts';
import { lifeTracks } from '../project/machine_life_row.ts';
import { ALL_KNOBS, ACID, BREAK, CHORDS, TECHNO, cell, freeBox, machine, members, note, run } from './support/life_fixtures.mjs';

const streams = (p, hold) => [...maschinenStroeme(p, members(p).g, () => ALL_KNOBS, hold)];
const setLife = (p, life) => run(p, { befehl: 'maschine_aendern', platz: 1, life });
const PASSES = 200;
const vary = (z, t, amount, variation, extra = {}) => lifeCell(z, t, { amount, slot: 1, track: 1, variation, ...extra });
const DRUM = { sort: 'drum', art: 'bk', profile: null, kick: false, mode: 0 };
const SYNTH = { sort: 'synth', art: 'bk', profile: null, kick: false, mode: 0 };
const bass = () => { const p = machine('rawline', [ACID()]); return lifeTracks(members(p).g.maschine, members(p).spuren)[0]; };
const pcs = (z) => [...new Set(z.noten.map((n) => n.ton % 12))].sort((a, b) => a - b);

function fixtures() {
  return {
    takt16: machine('takt16', [cell([0, 1, 2, 3].map((b) => note(b, 60))), cell([note(1, 60), note(3, 60)])]),
    rb338: machine('rb338', [ACID(), ACID()]),
    lowline: machine('lowline', [ACID()]),
    rawline: machine('rawline', [ACID()]),
    free: freeBox(['bk:drums-909', 'rb338', 'bk:synth-poly'], [TECHNO(), ACID(), CHORDS()]),
    conditions: machine('takt16', [cell([note(0, 60, 100, 0.25, { chance: 50 }), note(1, 60, 100, 0.25, { bed: '1:2' }), note(2, 60, 100, 0.25, { bed: 'fill' })])]),
    euclid: machine('takt16', [cell([note(0, 60)], { zeilen: { 60: { euklid: { p1: 5, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } } })]),
  };
}

test('amount 0 gives byte-equal playback lists for every fixture, with every other field of the setting', () => {
  for (const [name, p] of Object.entries(fixtures())) {
    const before = JSON.stringify(streams(p));
    for (const life of [{ amount: 0, every: 4 }, { amount: 0, seed: 9, off: [1] }]) {
      assert.equal(JSON.stringify(streams(setLife(p, life))), before, `${name} ${JSON.stringify(life)}`);
    }
  }
});

test('every track off gives byte-equal lists at full amount', () => {
  const p = fixtures().free;
  assert.equal(JSON.stringify(streams(setLife(p, { amount: 100, off: [1, 2, 3] }))), JSON.stringify(streams(p)));
});

// the list pass `n` since a launch on `launch` plays, as the core picks it (arr_mlauncher.cpp): `by_beat` streams count by the pass start on the song
const listOf = (s, n, launch = 0) => {
  if (s.by_beat) return s.schleife[Math.floor((launch + n * s.pass_beats) / s.pass_beats + 1e-9) % s.schleife.length];
  return n === 0 ? s.einlauf : s.schleife[(n - 1) % s.schleife.length];
};

test('living rows without conditions count their passes by the song position, so a chain or a relaunch does not start over', () => {
  const plain = streams(fixtures().free);
  const living = streams(setLife(fixtures().free, { amount: 60, every: 4 }));
  living.forEach(([, rows], i) => {
    const s = rows[0];
    assert.equal(s.by_beat, 1, 'counted by the song position');
    assert.deepEqual(s.schleife[0], plain[i][1][0].einlauf, 'the first group of the song is the stored pattern');
    assert.deepEqual(s.schleife[3], s.schleife[0], 'a group of 4');
  });
  const drum = living[0][1][0];
  // the chain 1111 2222: pattern 1 is launched again every 8 passes (32 beats). Its four passes differ from round to round
  const round = (launch) => JSON.stringify([0, 1, 2, 3].map((n) => listOf(drum, n, launch)));
  assert.ok(new Set([0, 32, 64, 96, 128, 160].map(round)).size >= 4, 'the rounds of a chain differ');
  const fixedRow = streams(setLife(fixtures().conditions, { amount: 80 }))[0][1][0];
  assert.equal(fixedRow.by_beat, undefined, 'a row with trig conditions keeps counting from its launch');
  assert.equal(plain[0][1][0].by_beat, undefined);
});

test('the pattern KEEP wrote plays as written until LIFE is touched', () => {
  assert.deepEqual(mergeLife({ amount: 30 }, { seed: 1, kept: [2] }), { life: { amount: 30, seed: 1, kept: [2] } });
  assert.deepEqual(mergeLife({ amount: 30, kept: [2] }, { amount: 30 }), { life: { amount: 30 } }, 'any change releases');
  assert.deepEqual(mergeLife({ amount: 30, kept: [2] }, { off: [1] }), { life: { amount: 30, off: [1] } });
  assert.equal(lifeFault({ amount: 30, kept: [1, 3] }), null);
  assert.equal(lifeFault({ amount: 30, kept: [3, 1] })[0], '.kept');
  const p = fixtures().free;
  assert.equal(JSON.stringify(streams(setLife(p, { amount: 90, kept: [1] }))), JSON.stringify(streams(p)));
});

// ---------- the offbeat pulse ----------
const OFFBEAT = () => cell([...TECHNO().noten.filter((n) => n.ton === 36 || n.ton === 39), ...[0.5, 1.5, 2.5, 3.5].map((b) => note(b, 46, 100))]);
test('a lane on the offbeat eighths is the pulse: below 60 percent no hit of it leaves, moves, rolls or gets a ghost beside it', () => {
  for (const z of [OFFBEAT(), TECHNO()]) {
    const pulse = z.noten.filter((n) => Math.abs((n.beat % 1) - 0.5) < 1e-6 && (n.ton === 46 || n.ton === 42));
    assert.ok(pulse.length >= 4);
    for (const amount of [10, 20, 50, 59]) {
      for (let v = 1; v <= PASSES; v++) {
        const out = vary(z, DRUM, amount, v);
        for (const n of pulse) {
          assert.ok(out.noten.some((m) => m.ton === n.ton && m.beat === n.beat && m.versatz === undefined && m.wdh === undefined),
            `${n.ton} on beat ${n.beat} stays at ${amount}, pass ${v}`);
        }
        if (z.noten.every((n) => n.ton !== 46 || Math.abs((n.beat % 1) - 0.5) < 1e-6)) {
          assert.equal(out.noten.filter((n) => n.ton === 46).length, z.noten.filter((n) => n.ton === 46).length, `no extra open hat (${amount}, ${v})`);
        }
      }
    }
  }
});

test('the job of a single drum voice comes from its graph, not from the note it was entered at', () => {
  const sync = (ton) => cell([0, 3, 6, 8, 11, 14].map((i) => note(i / 4, ton)));
  const p = freeBox(['bk:percussion-metallic', 'bk:kick-synth'], [sync(36), sync(60)]);
  const [metal, kick] = lifeTracks(members(p).g.maschine, members(p).spuren);
  let metalMoved = 0;
  for (let v = 1; v <= PASSES; v++) {
    metalMoved += changedSteps(sync(36), vary(sync(36), metal, 30, v)).notes.length;
    const out = vary(sync(60), kick, 30, v, { track: 2 });
    assert.deepEqual(changedSteps(sync(60), out).notes, [], `the kick keeps its figure and gets no ghost, pass ${v}`);
  }
  assert.ok(metalMoved > PASSES / 4, `percussion at note 36 lives: ${metalMoved} steps changed`);
});

test('at a low amount a bass line rarely leaves its octave, high up it does often', () => {
  const t = bass();
  const jumps = (amount) => {
    let n = 0;
    for (let v = 1; v <= PASSES; v++) {
      const out = vary(ACID(), t, amount, v), was = ACID().noten;
      n += out.noten.filter((x, i) => x.ton !== was[i].ton).length;
    }
    return n / PASSES;
  };
  assert.ok(jumps(20) <= 0.6, `notes at another pitch per pass at 20: ${jumps(20)}`);
  assert.ok(jumps(80) >= 2, `at 80: ${jumps(80)}`);
});

test('a sliced break is a break wherever its Mode is stored: in the kit of the cell or on the device', () => {
  const z = { ...BREAK(), regler: { k1: 1 } };
  const t = { sort: 'takt', art: 'bk', profile: null, kick: false, mode: 0 };
  let swapped = 0;
  for (let v = 1; v <= PASSES; v++) {
    const out = vary(z, t, 70, v);
    out.noten.forEach((n, i) => {
      assert.equal(sliceKind(n.ton % 64), sliceKind(z.noten[i].ton % 64), `pass ${v} step ${i}`);
      assert.ok(z.noten.some((m) => m.ton === n.ton), `a slice the break has (${n.ton})`);
      if (n.ton !== z.noten[i].ton) swapped++;
    });
  }
  assert.ok(swapped > PASSES / 2, `${swapped} slices changed places`);
});

test('the same seed gives the same streams, another seed other ones; the written pattern stays in the pass after a launch', () => {
  const p = setLife(fixtures().free, { amount: 40 });
  assert.equal(JSON.stringify(streams(p)), JSON.stringify(streams(p)));
  assert.notEqual(JSON.stringify(streams(p)), JSON.stringify(streams(setLife(p, { seed: 7 }))));
  const plain = streams(fixtures().free);
  streams(p).forEach(([, rows], i) => {
    assert.deepEqual(rows[0].einlauf, plain[i][1][0].einlauf, 'the launch plays what was written');
    assert.equal(rows[0].schleife.length, 64, '64 passes before the streams repeat');
  });
});

test('a living row kept from the last build is rolled again when its cell changes', () => {
  const p = setLife(fixtures().free, { amount: 40 });
  const first = JSON.stringify(streams(p));
  const unit = members(p).spuren[0];
  const q = run(p, { befehl: 'maschine_zelle_setzen', spur_id: unit.id, slot: 1, zelle: cell([...TECHNO().noten, note(3.75, 36, 90)]) });
  assert.notEqual(JSON.stringify(streams(q)), first);
  assert.equal(JSON.stringify(streams(p)), first, 'and the old row is the old row again');
});

test('a variation lasts `every` passes', () => {
  const p = setLife(fixtures().free, { amount: 60, every: 4 });
  const drum = streams(p)[0][1][0];
  const pass = (n) => JSON.stringify(listOf(drum, n));
  for (let n = 0; n < 64; n++) assert.equal(pass(n), pass(n - n % 4), `pass ${n} plays its group`);
  assert.ok(new Set(Array.from({ length: 16 }, (_, g) => pass(g * 4))).size >= 12, 'the groups differ from each other');
  assert.equal(pass(64), pass(0));
});

test('variationOf and lifePeriod', () => {
  assert.deepEqual([0, 1, 3, 4, 63, 64].map((n) => variationOf(n, 4, 64)), [0, 0, 0, 1, 15, 0]);
  assert.equal(lifePeriod(1, 1, 40, 20, 1), 64);
  assert.equal(lifePeriod(3, 4, 40, 20, 1), 60, 'a multiple of the row period and of every');
  assert.ok(lifePeriod(1, 1, 700, 80, 16) >= 4, 'a full machine keeps at least four variations');
  assert.ok((lifePeriod(1, 1, 700, 80, 16) + 1) * 700 * 16 <= 262144 / 4, 'and stays inside its share of the playback');
  assert.equal(lifePeriod(1, 1, 9000, 9000, 1), 1, 'a stream too dense for living passes plays as written');
});

// ---------- drums ----------
const onQuarter = (b) => Math.abs(b - Math.round(b)) < 1e-6;
test('drums below 60 percent: kick and the hits on the beat stay over 200 passes, density about the same', () => {
  const z = TECHNO();
  for (const amount of [10, 35, 59]) {
    let hits = 0, ghosts = 0, rolls = 0;
    for (let v = 1; v <= PASSES; v++) {
      const out = vary(z, DRUM, amount, v);
      const kick = out.noten.filter((n) => n.ton === 36);
      assert.deepEqual(kick.map((n) => [n.beat, n.vel, n.versatz, n.wdh]), [0, 1, 2, 3].map((b) => [b, 100, undefined, undefined]), `kick, amount ${amount} pass ${v}`);
      for (const n of z.noten.filter((x) => onQuarter(x.beat))) {
        assert.ok(out.noten.some((m) => m.ton === n.ton && m.beat === n.beat && m.versatz === undefined), `${n.ton} on beat ${n.beat} stays (${amount}, ${v})`);
      }
      hits += out.noten.reduce((s, n) => s + (n.wdh ?? 1), 0);
      ghosts += out.noten.filter((n) => n.id.startsWith('life')).length;
      rolls += out.noten.filter((n) => n.wdh === 2).length;
    }
    const density = hits / PASSES / z.noten.length;
    assert.ok(density > 0.93 && density < 1.07, `density ${density.toFixed(3)} at ${amount}`);
    if (amount >= 35) assert.ok(ghosts > 0 && rolls > 0, `ghosts ${ghosts}, rolls ${rolls}`);
  }
});

test('turning the amount up only adds: more steps differ, pass by pass', () => {
  const z = TECHNO();
  const share = (amount) => {
    let n = 0;
    for (let v = 1; v <= PASSES; v++) n += changedSteps(z, vary(z, DRUM, amount, v)).notes.length;
    return n / PASSES / 16;
  };
  const s = [5, 20, 40, 70, 100].map(share);
  for (let i = 1; i < s.length; i++) assert.ok(s[i] >= s[i - 1], `steps changed ${s.map((x) => x.toFixed(2))}`);
  assert.ok(s[0] < 0.1, `at 5 percent hardly a step moves: ${s[0]}`);
});

// ---------- lines ----------
test('a bass line keeps root and rhythm below 60 percent and stays in its notes', () => {
  const z = ACID(), t = bass();
  const beats = z.noten.map((n) => n.beat);
  let octaves = 0, accents = 0, slides = 0, tones = 0;
  for (let v = 1; v <= PASSES; v++) {
    const out = vary(z, t, 45, v);
    assert.deepEqual(out.noten.map((n) => n.beat), beats, `rhythm, pass ${v}`);
    assert.equal(out.noten[0].ton, 33, 'the one is the root');
    out.noten.forEach((n, i) => {
      const was = z.noten[i];
      if (was.ton % 12 === 33 % 12) assert.equal(n.ton % 12, 33 % 12, `a root stays a root (pass ${v})`);
      else if (onQuarter(was.beat)) assert.equal(n.ton % 12, was.ton % 12, `a note on the beat keeps its pitch class (pass ${v})`);
      assert.ok(Math.abs(n.ton - was.ton) <= 24);
      if (Math.abs(n.ton - was.ton) === 12) octaves++; else if (n.ton !== was.ton) tones++;
    });
    assert.ok(pcs(out).every((p) => [9, 0, 2, 4, 7, 11, 5].includes(p) || pcs(z).includes(p)), `pitch classes ${pcs(out)}`);
    const lane = (k) => (out.huellkurven ?? []).find((h) => h.ziel === `geraet.k${k}`)?.punkte.filter((q) => q.wert >= 0.5).length ?? 0;
    accents += lane(25); slides += lane(26);
  }
  assert.ok(octaves > 0 && tones > 0 && accents > 0 && slides > 0, `octaves ${octaves} tones ${tones} accents ${accents} slides ${slides}`);
});

test('the key of the project bounds the neighbour notes', () => {
  const p = machine('rawline', [ACID()]);
  const t = lifeTracks(members(p).g.maschine, members(p).spuren, { grundton: 9, skala: 'phrygian' })[0];
  const scale = [9, 10, 0, 2, 4, 5, 7];
  for (let v = 1; v <= PASSES; v++) {
    const out = vary(ACID(), t, 100, v), was = new Set(pcs(ACID()));
    assert.ok(pcs(out).every((x) => scale.includes(x) || was.has(x)), `pass ${v}: ${pcs(out)}`);
  }
});

// ---------- chords ----------
test('chords change the inversion, never the harmony, and not the rhythm', () => {
  const z = CHORDS();
  const harmony = (c) => [0, 1, 2, 3].map((b) => [...new Set(c.noten.filter((n) => n.beat === b).map((n) => n.ton % 12))].sort((a, x) => a - x).join());
  let turned = 0;
  for (let v = 1; v <= PASSES; v++) {
    const out = vary(z, SYNTH, 80, v);
    assert.deepEqual(harmony(out), harmony(z), `pass ${v}`);
    assert.deepEqual(out.noten.map((n) => n.beat), z.noten.map((n) => n.beat));
    if (out.noten.some((n) => !z.noten.some((m) => m.beat === n.beat && m.ton === n.ton))) turned++;
  }
  assert.ok(turned > PASSES / 2, `${turned} passes with another inversion`);
});

// ---------- breaks ----------
test('a sliced break swaps slices of the same kind', () => {
  const z = BREAK(), t = { sort: 'takt', art: 'bk', profile: null, kick: false, mode: 1 };
  let swapped = 0;
  for (let v = 1; v <= PASSES; v++) {
    const out = vary(z, t, 70, v);
    assert.equal(out.noten.length, z.noten.length);
    out.noten.forEach((n, i) => {
      assert.equal(n.beat, z.noten[i].beat);
      assert.equal(sliceKind(n.ton % 64), sliceKind(z.noten[i].ton % 64), `pass ${v} step ${i}`);
      if (n.ton !== z.noten[i].ton) swapped++;
    });
    assert.equal(out.noten[0].ton, z.noten[0].ton, 'the one keeps its slice');
  }
  assert.ok(swapped > PASSES, `${swapped} slices changed places`);
});

test('a euclid row plays out into notes before it varies, and conditions stay on their notes', () => {
  const z = cell([note(0, 60)], { zeilen: { 60: { euklid: { p1: 5, p2: 0, r1: 0, r2: 0, tro: 0, op: 'or' } } } });
  assert.equal(soundingCell(z).noten.length, 5);
  assert.equal(soundingCell(z).zeilen, undefined);
  const p = setLife(fixtures().conditions, { amount: 80 });
  const stream = streams(p)[0][1][0];
  const at = (pass, beat) => pass.n.some((e) => e[3] === 1 && Math.abs(e[0] - beat) < 0.1);
  stream.schleife.forEach((pass, j) => assert.equal(at(pass, 1), (j + 1) % 2 === 0, `1:2 in pass ${j + 1}`));
});

test('the setting: merge, defaults are never written, the model checks it', () => {
  assert.deepEqual(mergeLife(undefined, { amount: 30 }), { life: { amount: 30 } });
  assert.deepEqual(mergeLife({ amount: 30, every: 4 }, { every: 1, off: [3, 1, 3] }), { life: { amount: 30, off: [1, 3] } });
  assert.deepEqual(mergeLife({ amount: 30 }, { amount: 0 }), { life: undefined });
  assert.deepEqual(mergeLife({ amount: 30 }, null), { life: undefined });
  assert.equal(typeof mergeLife(undefined, { amount: 101 }), 'string');
  assert.equal(typeof mergeLife(undefined, { every: 3 }), 'string');
  assert.equal(lifeFault({ amount: 30, every: 1 })[0], '.every');
  assert.equal(lifeFault({ amount: 30, off: [2, 1] })[0], '.off');
  const p = setLife(fixtures().free, { amount: 25, every: 2 });
  assert.deepEqual(members(p).g.maschine.life, { amount: 25, every: 2 });
  assert.throws(() => setLife(p, { amount: -1 }), (e) => e.grund === 'argument_ungueltig');
});

test('AGAIN: a held variation plays in every pass', () => {
  const p = setLife(fixtures().free, { amount: 60 });
  const held = streams(p, [5, 5, 5]);
  const drum = held[0][1][0], free = streams(p)[0][1][0];
  for (const pass of [drum.einlauf, ...drum.schleife]) assert.deepEqual(pass, listOf(free, 5));
});
