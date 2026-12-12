// Wave edit core (design docs/wave-editor-design.md §3.1, §5): exact sample values and lengths per op on small synthetic buffers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KERN_VERSION, NAHT_FRAMES, abbildung, fade, gain, kurvenWert, loeschen, lufs, normalisieren, nulldurchgang, pruefeOps, spitze, stille, trim, umkehren, wendeAn,
} from '../wave/core.ts';
import { WaveFehler } from '../wave/model.ts';
import { lufsFenster } from '../sampler/loudness.ts';

// a ramp: left = frame index, right = -frame index (so a channel swap would show)
const rampe = (n) => { const d = new Float32Array(2 * n); for (let i = 0; i < n; i++) { d[2 * i] = i; d[2 * i + 1] = -i; } return d; };
const dc = (n, x = 0.5) => new Float32Array(2 * n).fill(x);
const sinus = (n, hz = 1000, a = 0.5) => { const d = new Float32Array(2 * n); for (let i = 0; i < n; i++) { const x = a * Math.sin(2 * Math.PI * hz * i / 48000); d[2 * i] = x; d[2 * i + 1] = x; } return d; };
const links = (d) => Array.from({ length: d.length / 2 }, (_, i) => d[2 * i]);
const rechts = (d) => Array.from({ length: d.length / 2 }, (_, i) => d[2 * i + 1]);
const fehler = (grund) => (e) => e instanceof WaveFehler && e.grund === grund;
const nah = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b} (eps ${eps})`);

test('the kernel version is 1', () => assert.equal(KERN_VERSION, 1));

test('trim keeps exactly the range, both channels, and leaves the input alone', () => {
  const d = rampe(20), vorher = d.slice();
  const t = trim(d, { von: 5, bis: 12 });
  assert.equal(t.length / 2, 7);
  assert.deepEqual(links(t), [5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(rechts(t), [-5, -6, -7, -8, -9, -10, -11]);
  assert.deepEqual(d, vorher);
});

test('ranges are checked: integers, inside the buffer, at least 4 frames', () => {
  const d = rampe(20);
  assert.throws(() => trim(d, { von: 1.5, bis: 10 }), fehler('argument_ungueltig'));
  assert.throws(() => trim(d, { von: 10, bis: 21 }), fehler('bereich_ausserhalb'));
  assert.throws(() => trim(d, { von: 10, bis: 10 }), fehler('bereich_ausserhalb'));
  assert.throws(() => trim(d, { von: 10, bis: 13 }), fehler('bereich_zu_kurz'));
  assert.doesNotThrow(() => trim(d, { von: 16, bis: 20 }));
});

test('loeschen without room for a crossfade (range at the start) closes up sample exact', () => {
  const t = loeschen(rampe(20), { von: 0, bis: 8 });
  assert.equal(t.length / 2, 12);
  assert.deepEqual(links(t), [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
});

test('loeschen: length shrinks by the range, the joint is a 96-frame equal-power crossfade that reaches frame bis', () => {
  const n = 1000, d = rampe(n), von = 300, bis = 500;
  const t = loeschen(d, { von, bis });
  assert.equal(t.length / 2, n - (bis - von));
  const l = links(t);
  for (let i = 0; i < von - NAHT_FRAMES; i++) assert.equal(l[i], i);           // untouched before the joint
  for (let i = von; i < t.length / 2; i++) assert.equal(l[i], i + (bis - von)); // after the joint: the material from bis on
  for (let i = 0; i < NAHT_FRAMES; i++) {                                       // the joint: cos/sin weights of x = (i + 0.5) / 96
    const x = (i + 0.5) / NAHT_FRAMES, a = von - NAHT_FRAMES + i, c = bis - NAHT_FRAMES + i;
    nah(l[a], a * Math.cos(x * Math.PI / 2) + c * Math.sin(x * Math.PI / 2), 1e-3);
  }
  // on DC the equal-power joint sums to cos + sin >= 1 (no dip), at most sqrt(2)
  const j = links(loeschen(dc(1000), { von, bis }));
  for (let i = von - NAHT_FRAMES; i < von; i++) assert.ok(j[i] >= 0.5 - 1e-6 && j[i] <= 0.5 * Math.SQRT2 + 1e-6);
  assert.throws(() => loeschen(d, { von: 0, bis: n }), fehler('alles_weg'));
});

test('loeschen: the crossfade is shorter when the range or the part before it is shorter', () => {
  const t = loeschen(rampe(100), { von: 10, bis: 30 });   // n = min(96, 10, 20) = 10
  const l = links(t);
  assert.equal(t.length / 2, 80);
  assert.equal(l[10], 30);
  nah(l[0], 0 * Math.cos(0.05 * Math.PI / 2) + 20 * Math.sin(0.05 * Math.PI / 2), 1e-4);
});

test('stille zeroes exactly the range and keeps the length', () => {
  const t = stille(rampe(10), { von: 2, bis: 7 });
  assert.equal(t.length, 20);
  assert.deepEqual(links(t), [0, 1, 0, 0, 0, 0, 0, 7, 8, 9]);
  assert.deepEqual(rechts(t).map((x) => x + 0), [-0, -1, 0, 0, 0, 0, 0, -7, -8, -9].map((x) => x + 0));
});

test('the three curves at 0, 1/2 and 1', () => {
  for (const k of ['linear', 'equal_power', 'log']) { nah(kurvenWert(k, 0), 0, 1e-12); nah(kurvenWert(k, 1), 1, 1e-12); }
  nah(kurvenWert('linear', 0.5), 0.5, 1e-12);
  nah(kurvenWert('equal_power', 0.5), Math.SQRT1_2, 1e-12);
  nah(kurvenWert('log', 0.5), 9 / 99, 1e-12);   // (10 - 1) / 99
});

test('fade in and out on DC: first and last frame of the range, the middle, and nothing outside', () => {
  const n = 101, d = dc(200, 1);
  for (const kurve of ['linear', 'equal_power', 'log']) {
    const ein = links(fade(d, { von: 50, bis: 50 + n }, 'ein', kurve));
    nah(ein[50], 0); nah(ein[150], 1); nah(ein[100], kurvenWert(kurve, 0.5));
    assert.equal(ein[49], 1); assert.equal(ein[151], 1);
    const aus = links(fade(d, { von: 50, bis: 50 + n }, 'aus', kurve));
    nah(aus[50], 1); nah(aus[150], 0); nah(aus[100], kurvenWert(kurve, 0.5));
    assert.equal(fade(d, { von: 50, bis: 150 }, 'ein', kurve).length, 400);
  }
  assert.throws(() => fade(d, { von: 0, bis: 10 }, 'auf', 'linear'), fehler('argument_ungueltig'));
  assert.throws(() => fade(d, { von: 0, bis: 10 }, 'ein', 's'), fehler('argument_ungueltig'));
});

test('gain in dB: whole buffer and range only, limits -96..+24', () => {
  const d = dc(10, 0.5);
  const g = links(gain(d, -6.0206));
  for (const x of g) nah(x, 0.25, 1e-5);
  const r = links(gain(d, 20, { von: 4, bis: 8 }));
  assert.deepEqual(r.map((x) => Math.round(x * 1e5) / 1e5), [0.5, 0.5, 0.5, 0.5, 5, 5, 5, 5, 0.5, 0.5]);
  assert.throws(() => gain(d, 25), fehler('argument_ungueltig'));
  assert.throws(() => gain(d, -97), fehler('argument_ungueltig'));
});

test('normalisieren spitze: the peak becomes the target exactly, a range only scales the range', () => {
  const d = sinus(4800, 440, 0.3);
  const r = normalisieren(d, 'spitze', -1);
  nah(spitze(r.daten), 10 ** (-1 / 20), 1e-6);
  nah(r.gain_db, -1 - 20 * Math.log10(spitze(d)), 1e-6);
  assert.equal(r.daten.length, d.length);
  const b = normalisieren(rampe(10).map((x) => x / 100), 'spitze', 0, { von: 0, bis: 5 });   // peak of 0..4 is 0.04 -> x 25
  nah(b.daten[8], 1, 1e-6); nah(b.daten[10], 0.05, 1e-7);
  assert.throws(() => normalisieren(dc(100, 0), 'spitze', -1), fehler('stille'));
  assert.throws(() => normalisieren(d, 'spitze', 1), fehler('argument_ungueltig'));
});

test('normalisieren lufs: a 1 kHz sine lands within 0.1 LU of sampler/loudness.ts, and the peak cap holds', () => {
  const n = 48000, d = sinus(n, 1000, 0.1);
  const r = normalisieren(d, 'lufs', -14);
  const l = links(r.daten), rr = rechts(r.daten);
  assert.ok(Math.abs(lufsFenster(l, rr, 0, n) - -14) < 0.1, `${lufsFenster(l, rr, 0, n)}`);
  nah(lufs(d), lufsFenster(links(d), rechts(d), 0, n), 1e-9);
  assert.equal(r.begrenzt, false);
  // a spiky signal: reaching -6 LUFS would pass -0.3 dBFS, so the gain stops at the peak cap
  const s = sinus(n, 1000, 0.01); s[1000] = 0.5; s[1001] = 0.5;
  const c = normalisieren(s, 'lufs', -6);
  assert.equal(c.begrenzt, true);
  nah(spitze(c.daten), 10 ** (-0.3 / 20), 1e-6);
});

test('umkehren: whole and range, twice is the identity', () => {
  const d = rampe(8);
  assert.deepEqual(links(umkehren(d)), [7, 6, 5, 4, 3, 2, 1, 0]);
  assert.deepEqual(rechts(umkehren(d)), [-7, -6, -5, -4, -3, -2, -1, -0]);
  assert.deepEqual(links(umkehren(d, { von: 2, bis: 6 })), [0, 1, 5, 4, 3, 2, 6, 7]);
  assert.deepEqual(umkehren(umkehren(sinus(999))), sinus(999));
});

test('abbilden for each op', () => {
  const t = abbildung({ op: 'trim', bereich: { von: 10, bis: 20 } }, 100);
  assert.deepEqual([0, 10, 15, 20, 50].map(t), [0, 0, 5, 10, 10]);
  const l = abbildung({ op: 'loeschen', bereich: { von: 10, bis: 20 } }, 100);
  assert.deepEqual([5, 10, 15, 20, 50, 100].map(l), [5, 10, 10, 10, 40, 90]);
  const u = abbildung({ op: 'umkehren' }, 100);
  assert.deepEqual([0, 99, 40].map(u), [99, 0, 59]);
  const ub = abbildung({ op: 'umkehren', bereich: { von: 10, bis: 20 } }, 100);
  assert.deepEqual([5, 10, 19, 25].map(ub), [5, 19, 10, 25]);
  for (const op of [{ op: 'stille', bereich: { von: 0, bis: 4 } }, { op: 'gain', db: 3 }, { op: 'fade', bereich: { von: 0, bis: 4 }, richtung: 'ein', kurve: 'linear' },
    { op: 'normalisieren', art: 'spitze', ziel: -1 }]) assert.equal(abbildung(op, 100)(37), 37);
});

test('wendeAn applies in order with ranges in the coordinates of the buffer before each op, composes abbilden', () => {
  const d = rampe(100);
  const r = wendeAn(d, [{ op: 'trim', bereich: { von: 20, bis: 80 } }, { op: 'loeschen', bereich: { von: 0, bis: 10 } }, { op: 'gain', db: 0 }]);
  assert.equal(r.daten.length / 2, 50);
  assert.equal(r.daten[0], 30);
  assert.equal(r.abbilden(30), 0);    // 30 -> trim 10 -> loeschen 0..10 removed -> 0 (next kept frame)
  assert.equal(r.abbilden(50), 20);   // 50 -> 30 -> 20
  const n = wendeAn(sinus(4800, 440, 0.1), [{ op: 'normalisieren', art: 'spitze', ziel: -1 }]);
  assert.match(n.meldungen[0], /^normalised by \+\d/);
  assert.throws(() => wendeAn(d, [{ op: 'trim', bereich: { von: 0, bis: 50 } }, { op: 'stille', bereich: { von: 40, bis: 60 } }]),
    (e) => e instanceof WaveFehler && e.grund === 'bereich_ausserhalb' && /ops\[1\]/.test(e.text));
  const leer = wendeAn(d, []);
  assert.deepEqual(leer.daten, d); assert.notEqual(leer.daten, d);
});

test('wendeAn refuses a non-finite result', () => {
  const d = dc(10, 1); d[3] = Infinity;
  assert.throws(() => wendeAn(d, [{ op: 'gain', db: 0 }]), fehler('nicht_endlich'));
});

test('pruefeOps: shapes, unknown ops and fields, warp rule, 64 ops', () => {
  assert.deepEqual(pruefeOps([{ op: 'gain', db: -3 }]), [{ op: 'gain', db: -3 }]);
  assert.throws(() => pruefeOps([{ op: 'zoom' }]), fehler('edit_op_unbekannt'));
  assert.throws(() => pruefeOps([{ op: 'gain', db: -3, x: 1 }]), fehler('argument_ungueltig'));
  assert.throws(() => pruefeOps([{ op: 'trim' }]), fehler('argument_ungueltig'));
  assert.throws(() => pruefeOps([]), fehler('argument_ungueltig'));
  assert.deepEqual(pruefeOps([], { leerOk: true }), []);
  assert.throws(() => pruefeOps([{ op: 'umkehren' }], { warp: true }), fehler('warp_an'));
  assert.doesNotThrow(() => pruefeOps([{ op: 'gain', db: 1 }, { op: 'fade', bereich: { von: 0, bis: 10 }, richtung: 'aus', kurve: 'log' }], { warp: true }));
  assert.throws(() => pruefeOps(Array.from({ length: 65 }, () => ({ op: 'gain', db: 0 }))), fehler('zu_viele_ops'));
});

test('nulldurchgang finds the nearest sign change of the mono mix', () => {
  const d = sinus(4800, 100, 0.5);   // period 480 frames: zero crossings at 0, 240, 480 ...
  assert.equal(nulldurchgang(d, 250), 240);
  assert.equal(nulldurchgang(d, 470), 480);
  assert.equal(nulldurchgang(dc(100, 0.5), 50, 10), 50);   // none in reach
});

test('same input and ops give the same bytes (determinism)', () => {
  const ops = [{ op: 'fade', bereich: { von: 0, bis: 480 }, richtung: 'ein', kurve: 'equal_power' }, { op: 'normalisieren', art: 'lufs', ziel: -14 },
    { op: 'loeschen', bereich: { von: 1000, bis: 2000 } }, { op: 'umkehren' }];
  const a = wendeAn(sinus(9600), ops).daten, b = wendeAn(sinus(9600), ops).daten;
  assert.deepEqual(Buffer.from(a.buffer), Buffer.from(b.buffer));
});
