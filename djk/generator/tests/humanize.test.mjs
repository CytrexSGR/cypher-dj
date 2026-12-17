// Rack W3-B: the pattern keeps control. An explicit `n` is "this variant" (wire flag 107, no group pick in the core), a name without `n` names the head of its
// group (kit.json schema 3 `gruppen`), and `humanize_ms` / `humanize_vel` (kit level, overridable per sound) shake time and velocity of a kit stream
// deterministically: the same window planned twice gives the same events, a window cut at another beat gives the same events for the same beats.
// All patterns go through real Strudel (kompiliere).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { kompiliere } from '../src/compile.mjs';
import { ereignisse } from '../src/window.mjs';
import { Planer } from '../src/planner.mjs';
import { ladeKit, ladeKits, noteFuer } from '../src/kit.mjs';
import { humanisiere, HUMANIZE_MS_MAX, HUMANIZE_VEL_MAX } from '../src/humanize.mjs';
import { dekodiere } from '../../contract/mock_core/osc.mjs';
import { ERZ_PARAMETER as P } from '../../contract/osc_addresses.ts';

const plan = (text, nr = 1) => [{ ab: 0, nr, muster: kompiliere(text).muster }];
const mitCode = (e, code) => e.param.filter((p) => p[0] === code);
const gleich = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));

// A kit as ladeKit builds it, written to disk: name, sounds [[note, "<s>:<n>", extra keys]], kit level keys.
function schreibeKit(tmp, name, klaenge, kopf = {}) {
  const ordner = path.join(tmp, name);
  fs.mkdirSync(ordner, { recursive: true });
  const schema = Object.keys(kopf).length || klaenge.some(([, , extra]) => extra) ? 3 : 1;
  fs.writeFileSync(path.join(ordner, 'kit.json'), JSON.stringify({ schema, name, ...kopf,
    klaenge: klaenge.map(([note, n, extra]) => ({ note, name: n, datei: `${n.replace(':', '_')}.f32`, frames: 1, ...extra })) }));
  return ordner;
}
const mitKit = (klaenge, kopf) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'erz-hum-'));
  try { return ladeKit(schreibeKit(tmp, 'k', klaenge, kopf)); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
};

// --- explicit n: this variant -------------------------------------------------------------------------------------------------------------

test('n(2) and "hh:2" set the wire flag 107; no n sets none', () => {
  const kit = mitKit([[0, 'bd:0'], [1, 'hh:0'], [2, 'hh:1'], [3, 'hh:2']]);
  const evs = (text) => ereignisse(plan(text), kit, 0, 4, 4).evs;
  assert.deepEqual(mitCode(evs('s("hh").n(2)')[0], P.variante), [[P.variante, 1]]);
  assert.equal(evs('s("hh").n(2)')[0].note, 3);
  assert.deepEqual(mitCode(evs('s("hh:2")')[0], P.variante), [[P.variante, 1]]);
  assert.equal(evs('s("hh:2")')[0].note, 3);
  assert.deepEqual(mitCode(evs('s("hh")')[0], P.variante), []);
  assert.deepEqual(mitCode(evs('s("hh:0")')[0], P.variante), [[P.variante, 1]], 'hh:0 names the variant 0 itself: the pick is off');
});

// --- groups: a name without n is the head of its group -------------------------------------------------------------------------------------

test('noteFuer: without n the head of the group of variant 0; with n exactly that variant; a kit without gruppen or with "gruppen": [] keeps variant 0', () => {
  const klaenge = [[0, 'bd:0'], [4, 'hh:0'], [5, 'hh:1'], [6, 'hh:2'], [7, 'hh:3']];
  const ohne = mitKit(klaenge);
  assert.equal(noteFuer(ohne, 'hh'), 4);
  assert.equal(noteFuer(ohne, { s: 'hh', n: 2 }), 6);
  const leer = mitKit(klaenge, { gruppen: [] });
  assert.equal(noteFuer(leer, { s: 'hh' }), 4);
  // the head of the group is not the note of hh:0 (a kit author built the group starting at hh:1): the pattern name still names the head
  const kopf = mitKit(klaenge, { gruppen: [{ art: 'rr', noten: [5, 4, 6, 7] }] });
  assert.equal(noteFuer(kopf, { s: 'hh' }), 5, 'no n: the head of the group that holds hh:0');
  assert.equal(noteFuer(kopf, { s: 'hh', n: 0 }), 4, 'n(0) is variant 0, not the head');
  assert.equal(noteFuer(kopf, { s: 'hh', n: 3 }), 7);
  assert.equal(noteFuer(kopf, { s: 'bd' }), 0, 'a sound outside every group');
  assert.equal(noteFuer(kopf, { s: 'nix' }), null);
});

test('a group on the extra kit is moved by 128 like its sounds', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'erz-hum-'));
  try {
    const a = schreibeKit(tmp, 'a', [[0, 'bd:0']]);
    const b = schreibeKit(tmp, 'b', [[0, 'cp:0'], [1, 'cp:1'], [2, 'cp:2']], { gruppen: [{ art: 'zufall', noten: [1, 0, 2] }] });
    const kit = ladeKits(a, b);
    assert.equal(noteFuer(kit, 'cp'), 129, 'head = note 1 of the extra kit = 128 + 1');
    assert.equal(noteFuer(kit, { s: 'cp', n: 0 }), 128);
    assert.equal(noteFuer(kit, 'bd'), 0);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// --- humanize keys of kit.json ------------------------------------------------------------------------------------------------------------

test('ladeKit reads humanize_ms and humanize_vel at kit level and per sound (the sound overrides); the extra kit keeps its own', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'erz-hum-'));
  try {
    const a = schreibeKit(tmp, 'a', [[0, 'bd:0'], [1, 'hh:0', { humanize_ms: 4 }], [2, 'sd:0', { humanize_ms: 0, humanize_vel: 0 }]], { humanize_ms: 10, humanize_vel: 0.2 });
    const b = schreibeKit(tmp, 'b', [[0, 'cp:0', { humanize_vel: 0.1 }], [1, 'cp:1']]);
    const kit = ladeKits(a, b);
    assert.deepEqual(kit.humanize.get(0), { ms: 10, vel: 0.2 });
    assert.deepEqual(kit.humanize.get(1), { ms: 4, vel: 0.2 });
    assert.equal(kit.humanize.has(2), false, 'a sound that switches both off has no entry');
    assert.deepEqual(kit.humanize.get(128), { ms: 0, vel: 0.1 });
    assert.equal(kit.humanize.has(129), false, 'the extra kit has no kit level default');
    assert.equal(mitKit([[0, 'bd:0']]).humanize.size, 0, 'a kit without the keys has no entry at all');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// --- humanize: deterministic, bounded --------------------------------------------------------------------------------------------------------

const HUM = { name: 'h', note: new Map([['hh:0', 1], ['sd:0', 2], ['bd:0', 0]]), bank: new Map([['hh', 1], ['sd', 1], ['bd', 1]]),
  humanize: new Map([[1, { ms: 20, vel: 0.3 }], [2, { ms: 20, vel: 0 }]]) };

test('humanisiere: the same (beat, note, pattern) gives the same offsets; every one stays inside [0, ms] and +-vel; they are spread, not constant', () => {
  const a = humanisiere({ ms: 20, vel: 0.3 }, 1.5, 1, 7, 0.8);
  gleich(a, humanisiere({ ms: 20, vel: 0.3 }, 1.5, 1, 7, 0.8));
  const nudges = new Set();
  const velocities = new Set();
  for (let i = 0; i < 400; i++) {
    const h = humanisiere({ ms: 20, vel: 0.3 }, i / 4, i % 3, 1 + (i % 5), 0.8);
    assert.ok(h.nudge >= 0 && h.nudge <= 0.020 + 1e-12, `nudge ${h.nudge}`);
    assert.ok(Math.abs(h.velocity - 0.8) <= 0.8 * 0.3 + 1e-12, `velocity ${h.velocity}`);
    nudges.add(h.nudge.toFixed(6));
    velocities.add(h.velocity.toFixed(6));
  }
  assert.ok(nudges.size > 300 && velocities.size > 300, 'the hash spreads');
  assert.notDeepEqual(humanisiere({ ms: 20, vel: 0.3 }, 1.5, 1, 7, 0.8), humanisiere({ ms: 20, vel: 0.3 }, 1.5, 1, 8, 0.8), 'another pattern number, other offsets');
  assert.notDeepEqual(humanisiere({ ms: 20, vel: 0.3 }, 1.5, 1, 7, 0.8), humanisiere({ ms: 20, vel: 0.3 }, 1.5, 2, 7, 0.8), 'another note');
  assert.notDeepEqual(humanisiere({ ms: 20, vel: 0.3 }, 1.5, 1, 7, 0.8), humanisiere({ ms: 20, vel: 0.3 }, 1.75, 1, 7, 0.8), 'another beat');
});

test('humanisiere: velocity stays in 0..1, neutral amounts change nothing, the amounts are clamped to the limits of kit_param.h', () => {
  for (let i = 0; i < 200; i++) {
    const h = humanisiere({ ms: 0, vel: 0.5 }, i, 3, 1, 1);
    assert.ok(h.velocity >= 0 && h.velocity <= 1);
    assert.equal(h.nudge, 0);
  }
  assert.deepEqual(humanisiere({ ms: 0, vel: 0 }, 1, 1, 1, 0.7), { nudge: 0, velocity: 0.7 });
  assert.equal(HUMANIZE_MS_MAX, 30);
  assert.equal(HUMANIZE_VEL_MAX, 0.5);
  assert.ok(humanisiere({ ms: 500, vel: 0 }, 1, 1, 1, 1).nudge <= 0.030 + 1e-12);
  assert.ok(Math.abs(humanisiere({ ms: 0, vel: 9 }, 1, 1, 1, 1).velocity - 1) <= 0.5 + 1e-12);
});

test('the same window planned twice gives identical events (a re-sent window keeps its offsets)', () => {
  const p = plan('s("hh*8, sd*2")', 5);
  gleich(ereignisse(p, HUM, 0, 4, 4).evs, ereignisse(p, HUM, 0, 4, 4).evs);
});

test('a window cut at another beat gives the same events for the same beats (the hash has no window in it)', () => {
  const p = plan('s("hh*8")', 3);
  const ganz = ereignisse(p, HUM, 0, 8, 4).evs;
  const teile = [...ereignisse(p, HUM, 0, 3, 4).evs, ...ereignisse(p, HUM, 3, 8, 4).evs];
  gleich(teile, ganz);
});

test('offsets within the humanize amounts: nudge pair 106 in 0..ms, velocity within +-vel of the hit, the beat itself untouched', () => {
  const ohne = ereignisse(plan('s("hh*16")'), { ...HUM, humanize: new Map() }, 0, 4, 4).evs;
  const mit = ereignisse(plan('s("hh*16")'), HUM, 0, 4, 4).evs;
  assert.equal(mit.length, 16);
  for (let i = 0; i < mit.length; i++) {
    assert.equal(mit[i].beat, ohne[i].beat, 'the onset beat is the pattern beat; the offset rides on the nudge pair');
    const n = mitCode(mit[i], P.nudge);
    assert.equal(n.length, 1);
    assert.ok(n[0][1] >= 0 && n[0][1] <= 0.020 + 1e-12);
    assert.ok(Math.abs(mit[i].velocity - 1) <= 0.3 + 1e-12 && mit[i].velocity <= 1);
  }
  assert.ok(new Set(mit.map((e) => mitCode(e, P.nudge)[0][1])).size > 10, 'the hats do not all move by the same amount');
  assert.ok(new Set(mit.map((e) => e.velocity)).size > 10);
});

test('a sound without an entry is untouched: no nudge pair, velocity as written; vel 0 leaves the velocity, ms 0 sends no nudge', () => {
  const { evs } = ereignisse(plan('s("bd*4").velocity(.6)'), HUM, 0, 4, 4);
  assert.ok(evs.every((e) => e.velocity === 0.6 && e.param.length === 0));
  const sd = ereignisse(plan('s("sd*8")'), HUM, 0, 4, 4).evs;   // ms 20, vel 0
  assert.ok(sd.every((e) => e.velocity === 1 && mitCode(e, P.nudge).length === 1));
  const nurVel = ereignisse(plan('s("hh*8")'), { ...HUM, humanize: new Map([[1, { ms: 0, vel: 0.2 }]]) }, 0, 4, 4).evs;
  assert.ok(nurVel.every((e) => mitCode(e, P.nudge).length === 0 && e.velocity <= 1));
});

test('an explicit .nudge() of the pattern is kept and the humanize offset adds to it (one pair)', () => {
  const ohne = ereignisse(plan('s("hh*4").nudge(.01)'), { ...HUM, humanize: new Map() }, 0, 4, 4).evs;
  const mit = ereignisse(plan('s("hh*4").nudge(.01)'), HUM, 0, 4, 4).evs;
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(mitCode(ohne[i], P.nudge), [[P.nudge, 0.01]]);
    assert.equal(mitCode(mit[i], P.nudge).length, 1);
    assert.ok(mitCode(mit[i], P.nudge)[0][1] >= 0.01 && mitCode(mit[i], P.nudge)[0][1] <= 0.03 + 1e-12);
  }
});

test('humanize applies to an explicit variant too (the variant is fixed, the feel is not); an instrument stream (kit.midi) is never humanized', () => {
  const n2 = ereignisse(plan('s("hh").n(0)'), HUM, 0, 4, 4).evs[0];
  assert.equal(mitCode(n2, P.variante).length, 1);
  assert.equal(mitCode(n2, P.nudge).length, 1);
  const midi = ereignisse(plan('note("60 62")'), { midi: true, humanize: HUM.humanize }, 0, 4, 4).evs;
  assert.ok(midi.every((e) => mitCode(e, P.nudge).length === 0));
});

test('the Planer puts the nudge pair on the wire, and the same window sent again carries the same values', () => {
  const bundles = [];
  const p = new Planer({ strom: 1, kit: HUM, sende: (b) => bundles.push(b), jetztUs: () => 0, taktart: 4 });
  p.setze(kompiliere('s("hh*4")').muster, -Infinity);
  const nudges = () => bundles.flatMap((b) => dekodiere(b).elemente.slice(1)).map((e) => e.werte.slice(7)).map((w) => {
    const i = w.findIndex((x, k) => k % 2 === 0 && x === P.nudge);
    return w[i + 1];
  });
  p.schicke(0, 8);
  const erst = nudges();
  assert.equal(erst.length, 8, 'two bars of 4 hats');
  assert.ok(erst.every((x) => x >= 0 && x <= 0.020 + 1e-12));
  assert.ok(new Set(erst).size > 4);
  bundles.length = 0;
  p.schicke(0, 8);
  gleich(nudges(), erst);
});

test('the limits of humanize.mjs are the rows of KIT_HUMANIZE_FELDER in kit_param.h', () => {
  const kopf = fs.readFileSync(new URL('../../core/include/cypherdj/kit_param.h', import.meta.url), 'utf8');
  const zeile = (name) => new RegExp(`\\{"${name}",\\s*0,\\s*KP_ZAHL,\\s*KP_UEBERSCHREIBT,\\s*([0-9.]+),\\s*([0-9.]+),`).exec(kopf);
  assert.deepEqual([Number(zeile('humanize_ms')[1]), Number(zeile('humanize_ms')[2])], [0, HUMANIZE_MS_MAX]);
  assert.deepEqual([Number(zeile('humanize_vel')[1]), Number(zeile('humanize_vel')[2])], [0, HUMANIZE_VEL_MAX]);
});
