// Riser-Sampler, Reverse Echo (spec docs/superpowers/specs/2026-12-19-riser-sampler.md, behaviour 1 and 2). Pure TypeScript: no program is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { echoWiederholungen, rasterBeats, echoLaengeBeats, RISER_VORGABE } from '../riser/model.ts';
import { echoSwell } from '../riser/echo.ts';
import { rendereRiser } from '../riser/render.ts';
import { SR } from './support/wave_ext_mess.mjs';

const impuls = (frames, bei = 0, amp = 1) => { const d = new Float32Array(2 * frames); d[2 * bei] = d[2 * bei + 1] = amp; return d; };
const nahe = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
const echo = { ...RISER_VORGABE, art: 'echo', menge: 0.5, raster: '1/16', gefuehl: 'gerade', mix: 1 };

test('the repeats: round(2 + 12 x)', () => {
  assert.equal(echoWiederholungen(0), 2); assert.equal(echoWiederholungen(0.5), 8); assert.equal(echoWiederholungen(1), 14);
});

test('the grid in beats: a quarter is one beat, dotted times 1.5, triplet times 2/3', () => {
  const soll = { '1/2': 2, '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/64': 0.0625 };
  for (const [r, b] of Object.entries(soll)) nahe(rasterBeats(r, 'gerade'), b);
  nahe(rasterBeats('1/16', 'gerade'), 0.25); nahe(rasterBeats('1/8', 'punktiert'), 0.75); nahe(rasterBeats('1/4', 'triole'), 2 / 3);
  nahe(echoLaengeBeats({ ...echo, menge: 0.5 }), 2);                        // 8 repeats of 1/16
  nahe(echoLaengeBeats({ ...echo, menge: 1, raster: '1/8', gefuehl: 'punktiert' }), 14 * 0.75);
});

test('echoSwell: copy k starts k steps before the word with gain ((n + 1 - k) / n)^2', () => {
  const n = 8, g = 6000, s = echoSwell(impuls(100), n, g, false);
  assert.equal(s.length, 2 * n * g);
  let treffer = 0;
  for (let i = 0; i < s.length / 2; i++) if (s[2 * i] !== 0) treffer++;
  assert.equal(treffer, n);
  for (let k = 1; k <= n; k++) {
    const f = n * g - k * g;
    nahe(s[2 * f], (9 - k) ** 2 / 64); nahe(s[2 * f + 1], (9 - k) ** 2 / 64);
  }
});

test('rendereRiser echo: length N * g beats at the render tempo, the impulse of copy 8 at frame 0 is removed by the fade-in', async () => {
  const r = await rendereRiser(impuls(2000), echo, 120);
  assert.equal(r.length / 2, 8 * 6000);                                     // 8 repeats of 1/16 at 120 bpm: 0.125 s each = 48000 frames
  assert.equal(r[0], 0); assert.equal(r[1], 0);
  nahe(r[2 * (48000 - 6000)], 1, 1e-5);                                     // copy 1, gain 1, mix 1, outside both fades
  nahe(r[2 * (48000 - 2 * 6000)], (7 / 8) ** 2, 1e-5);
  const langsam = await rendereRiser(impuls(2000), echo, 60);
  assert.equal(langsam.length / 2, 8 * 12000);
  const punkt = await rendereRiser(impuls(2000), { ...echo, menge: 1, raster: '1/8', gefuehl: 'punktiert' }, 120);
  assert.equal(punkt.length / 2, Math.round(14 * 0.75 * 0.5 * SR));
});

test('rendereRiser echo: mix scales the riser, a slice under 20 ms gets none', async () => {
  const r = await rendereRiser(impuls(2000), { ...echo, mix: 0.5 }, 120);
  nahe(r[2 * (48000 - 6000)], 0.5, 1e-5);
  assert.equal(await rendereRiser(impuls(100), echo, 120), null);
});

test('ping-pong: odd copies right, even left, copy 1 centred; without it L = R everywhere', () => {
  const n = 8, g = 6000, quelle = impuls(100);
  const pp = echoSwell(quelle, n, g, true), glatt = echoSwell(quelle, n, g, false);
  const bei = (s, k) => { const f = n * g - k * g; return [s[2 * f], s[2 * f + 1]]; };
  const [l1, r1] = bei(pp, 1), [l2, r2] = bei(pp, 2), [l3, r3] = bei(pp, 3);
  nahe(l1, r1);
  assert.ok(l2 > r2, `copy 2 left ${l2} right ${r2}`);
  assert.ok(r3 > l3, `copy 3 right ${r3} left ${l3}`);
  for (let k = 1; k <= n; k++) {                                            // constant power: l^2 + r^2 = gain^2
    const [l, r] = bei(pp, k), gain = ((n + 1 - k) / n) ** 2;
    nahe(l * l + r * r, gain * gain, 1e-6);
  }
  for (let i = 0; i < glatt.length; i += 2) assert.equal(glatt[i], glatt[i + 1]);
  const [lw, rw] = bei(pp, n);                                              // widest far back: copy 8 sits fully left (even)
  assert.ok(lw > 0.9 * Math.hypot(lw, rw) && rw < 0.45 * Math.hypot(lw, rw), `copy 8 ${lw} ${rw}`);
});

test('ping-pong through rendereRiser follows the motion switch', async () => {
  const r = await rendereRiser(impuls(2000), { ...echo, bewegung: true }, 120);
  const f2 = 48000 - 2 * 6000, f3 = 48000 - 3 * 6000;
  assert.ok(r[2 * f2] > r[2 * f2 + 1]); assert.ok(r[2 * f3 + 1] > r[2 * f3]);
});

test('a slice longer than the spacing: copies overlap and sum, only the word onset cuts', () => {
  const n = 8, g = 6000, ende = n * g;
  const s = echoSwell(impuls(48000, 28800), n, g, false);                    // the impulse sits 0.6 s into a 1 s slice
  assert.equal(s.length, 2 * ende);
  for (let k = 1; k <= n; k++) {
    const f = (n - k) * g + 28800;
    if (f < ende) nahe(s[2 * f], ((n + 1 - k) / n) ** 2); else assert.ok(f >= ende);
  }
  let letzter = -1;
  for (let i = 0; i < ende; i++) if (s[2 * i] !== 0) letzter = i;
  assert.ok(letzter < ende, 'no sample after the riser end');
  assert.ok(letzter === (n - 5) * g + 28800 && (n - 5) * g + 28800 < ende, `the last tap is copy 5 at ${letzter}`);   // copies 1..4 land behind the word and are cut
  const dicht = echoSwell(new Float32Array(2 * 48000).fill(1), 3, 1000, false);   // 3 copies of a long constant slice sum in the overlap
  nahe(dicht[2 * 2999], 1 + (2 / 3) ** 2 + (1 / 3) ** 2, 1e-5);
});
