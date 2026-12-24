// GET /scope/live?channels=<name,..>&since=<w>: the streaming read of the envelope ring for the live scopes (real server on the stand-in,
// ring file filled by the test).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { stapel } from './support/media_library.mjs';
import { schreibeRing } from './support/ring.mjs';
import { tabletVerboten } from '../http/coupling.ts';
import { pultContainerPfad, pultEnvelopeSlotOfName, pultEnvelopeMainSlots } from '../../contract/pult.ts';
import { SCOPE_MAX_CHANNELS, SCOPE_MAX_MS, SCOPE_STEP_MS, SCOPE_STRIDE } from '../areas/live/scope.ts';

const hol = async (url, q) => { const r = await fetch(`${url}/scope/live${q}`); return { code: r.status, j: await r.json() }; };
const row = (amp, low = 0, high = 0) => ({ sample: 0, beat: 0, quell: NaN, band: [low, 0, 0, 0, 0, high], k: 0, spitze: amp });
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const bytes = (j, name) => [...Buffer.from(j.channels[name], 'base64')];
const byte = (amp) => Math.round(255 * Math.sqrt(Math.min(1, Math.fround(amp))));   // the ring stores 32-bit floats
const MASTER = pultEnvelopeSlotOfName.master;
const PLACE = pultContainerPfad.find((n) => pultEnvelopeSlotOfName[n] >= pultEnvelopeMainSlots);   // a place strip in the extension block

test('scope route: wrong requests are refused, a missing ring is a clean empty answer', async (t) => {
  const { url, optionen } = await stapel(t);
  assert.deepEqual(await hol(url, ''), { code: 400, j: { fehler: 'channels' } });
  assert.deepEqual(await hol(url, '?channels='), { code: 400, j: { fehler: 'channels' } });
  assert.deepEqual(await hol(url, '?channels=master,master'), { code: 400, j: { fehler: 'channels' } });
  const many = Array.from({ length: SCOPE_MAX_CHANNELS + 1 }, (_, i) => `x${i}`).join(',');
  assert.deepEqual(await hol(url, `?channels=${many}`), { code: 400, j: { fehler: 'channels' } });
  assert.deepEqual(await hol(url, '?channels=nope/1'), { code: 400, j: { fehler: 'channel', channel: 'nope/1' } });
  for (const since of ['-1', 'x', '1.5', '']) assert.deepEqual(await hol(url, `?channels=master&since=${since}`), { code: 400, j: { fehler: 'since' } }, since);
  fs.rmSync(optionen.huellen, { force: true });
  assert.deepEqual(await hol(url, '?channels=master&since=500'), { code: 200, j: { empty: true, reason: 'no_ring' } });
  fs.writeFileSync(optionen.huellen, 'not a ring');
  assert.deepEqual(await hol(url, '?channels=master'), { code: 200, j: { empty: true, reason: 'no_ring' } });
});

test('scope route: whole blocks only, since continues without repeating, peak and bands keep their maximum', async (t) => {
  const { url, optionen } = await stapel(t);
  schreibeRing(optionen.huellen, { [MASTER]: rows(23, (i) => (i === 7 ? row(0.81, 0.25, 0.04) : row(0.01))) });
  const a = await hol(url, '?channels=master');
  assert.equal(a.code, 200);
  assert.equal(a.j.empty, false);
  assert.equal(a.j.step_ms, SCOPE_STEP_MS);
  assert.equal(a.j.stride, SCOPE_STRIDE);
  assert.equal(a.j.w, 20, 'the unfinished block waits for the next read');
  assert.equal(a.j.n, 20 / SCOPE_STEP_MS);
  const p = bytes(a.j, 'master');
  assert.equal(p.length, a.j.n * a.j.stride);
  const hit = p.slice(SCOPE_STRIDE, 2 * SCOPE_STRIDE);   // record 7 lies in the second block
  assert.deepEqual([hit[0], hit[1], hit[SCOPE_STRIDE - 1]], [byte(0.81), byte(0.25), byte(0.04)]);
  assert.equal(p[0], byte(0.01));
  schreibeRing(optionen.huellen, { [MASTER]: rows(12, () => row(0.5)) }, { rAb: 23, neu: false });
  const b = await hol(url, `?channels=master&since=${a.j.w}`);
  assert.deepEqual([b.j.w, b.j.n, b.j.gap, b.j.restart], [35, 3, 0, false]);
  const c = await hol(url, `?channels=master&since=${b.j.w}`);
  assert.deepEqual([c.j.w, c.j.n], [35, 0]);
});

test('scope route: a since that is too old gets the newest records and the gap, a since ahead of the ring is a restarted kern', async (t) => {
  const { url, optionen } = await stapel(t);
  const n = SCOPE_MAX_MS * 3;
  schreibeRing(optionen.huellen, { [MASTER]: rows(n, () => row(0.1)) });
  const old = await hol(url, '?channels=master&since=10');
  assert.deepEqual([old.j.w, old.j.n, old.j.gap, old.j.restart], [n, SCOPE_MAX_MS / SCOPE_STEP_MS, n - SCOPE_MAX_MS - 10, false]);
  const ahead = await hol(url, `?channels=master&since=${n + 5000}`);
  assert.deepEqual([ahead.j.w, ahead.j.n, ahead.j.restart], [n, SCOPE_MAX_MS / SCOPE_STEP_MS, true]);
});

test('scope route: a channel the running ring does not carry is named, the others still answer', async (t) => {
  const { url, optionen } = await stapel(t);
  schreibeRing(optionen.huellen, { [MASTER]: rows(20, () => row(0.5)) });   // a ring from before the extension block
  const r = await hol(url, `?channels=master,${PLACE}`);
  assert.deepEqual(r.j.missing, { [PLACE]: 'kein_ring_kanal' });
  assert.deepEqual(Object.keys(r.j.channels), ['master']);
});

test('scope route: a paired tablet may read it, a foreign host name may not', async (t) => {
  const { url } = await stapel(t);
  assert.equal(tabletVerboten('GET', '/scope/live'), false);
  assert.equal(tabletVerboten('POST', '/scope/live'), true);
  const code = await new Promise((ok, no) => {
    const u = new URL(`${url}/scope/live?channels=master`);
    http.get({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode); }).on('error', no);
  });
  assert.equal(code, 421);
});
