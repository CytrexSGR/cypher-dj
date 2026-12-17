// Strudel machine W4-B: POST /rack/pad_aus_schnitt puts slices of a stored workbench cut onto consecutive pads of the running kit (the "to rack pad" target of
// the cut dialog). The cut is written by hand into temp folders, the same way sampler_kit.test.mjs does; no studio, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, quelleAusKopf } from '../http/transport.ts';
import { rackBereich } from '../areas/rack/area.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

const lies32 = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

async function stapel(t) {
  const d = tmpOrdner(t, 'rack-sn-');
  const kits = path.join(d, 'kits'), muster = path.join(d, 'muster'), sampler = path.join(d, 'sampler'), bk = path.join(d, 'bk');
  for (const x of [kits, muster, sampler, bk]) fs.mkdirSync(x);
  fs.writeFileSync(path.join(muster, 'kit_ziel'), 'kit:techno\n');
  schreibeKit(path.join(kits, 'techno'), { noten: [36, 38], frames: 480 });
  // a cut of four slices of 4800 frames; slice k holds the value (k + 1) / 10 on both channels
  const grenzen = [0, 4800, 9600, 14400, 19200], id = 'x-0001';
  const daten = new Float32Array(19200 * 2);
  for (let k = 0; k < 4; k++) daten.fill((k + 1) / 10, 2 * grenzen[k], 2 * grenzen[k + 1]);
  fs.mkdirSync(path.join(sampler, id));
  fs.mkdirSync(path.join(bk, 'samples'));
  fs.writeFileSync(path.join(sampler, id, 'schnitt.json'), JSON.stringify({ schema: 1, id, name: 'Amen', quelle: { art: 'loop', ref: 'l' }, bpm: 128, beats: 4, frames: 19200, methode: 'raster', grenzen,
    guete: grenzen.slice(1).map(() => ({ staerke: null, raster_abstand_beats: 0 })), erstellt: '2026-11-16T10:00:00Z' }));
  fs.writeFileSync(path.join(bk, 'samples', `smp-${id}.f32`), Buffer.from(daten.buffer));
  const gestoppt = { an: false, quelle: 'andreas' };
  const ctx = { log: () => {}, quelle: () => gestoppt.quelle, kiGestoppt: () => gestoppt.an, sende: () => 1 };
  const router = new Router();
  router.melde(rackBereich(ctx, { kitsOrdner: kits, musterOrdner: () => muster, projekteWurzel: () => path.join(d, 'projekte'), schnittOrdner: () => ({ ordner: sampler, bk, kits }) }));
  const srv = http.createServer(async (q, a) => {
    quelleAusKopf(q);
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  const post = async (body) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/rack/pad_aus_schnitt`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-djk-quelle': 'andreas' }, body: JSON.stringify(body) });
    return { code: r.status, j: await r.json() };
  };
  const kitJson = () => JSON.parse(fs.readFileSync(path.join(kits, 'techno', 'kit.json'), 'utf8'));
  const pad = (note) => { const k = kitJson().klaenge.find((x) => x.note === note); return k ? { ...k, roh: lies32(path.join(kits, 'techno', k.datei)) } : null; };
  return { post, kitJson, pad, gestoppt, id };
}

test('slices 1 and 3 of a cut go onto the notes 50 and 51, in slice order, with their audio', async (t) => {
  const s = await stapel(t);
  const r = await s.post({ id: s.id, scheiben: [3, 1], note: 50 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.pads.map((p) => [p.note, p.frames]), [[50, 4800], [51, 4800]]);
  assert.ok(Math.abs(s.pad(50).roh[0] - 0.2) < 1e-6, 'slice 1 first');
  assert.ok(Math.abs(s.pad(51).roh[0] - 0.4) < 1e-6, 'slice 3 second');
  assert.equal(s.pad(36).frames, 480, 'the other pads stay');
});

test('banks name the pads; a replaced pad keeps its name without a bank', async (t) => {
  const s = await stapel(t);
  assert.equal((await s.post({ id: s.id, scheiben: [0, 2], note: 60, banken: ['kick', 'snare'] })).code, 200);
  assert.match(s.pad(60).name, /^kick:/);
  assert.match(s.pad(61).name, /^snare:/);
  assert.equal((await s.post({ id: s.id, scheiben: [1], note: 36 })).code, 200);
  assert.equal(s.pad(36).name, 'bd:36');
});

test('refusals write nothing: unknown cut, slice out of range, banks of the wrong count, bad note, unknown field, the AI stop', async (t) => {
  const s = await stapel(t);
  const falsch = [
    [{ id: 'nein', scheiben: [0], note: 50 }, 404], [{ id: s.id, scheiben: [9], note: 50 }, 400], [{ id: s.id, scheiben: [], note: 50 }, 400],
    [{ id: s.id, scheiben: [0, 1], note: 50, banken: ['a'] }, 400], [{ id: s.id, scheiben: [0], note: 300 }, 400], [{ id: s.id, scheiben: [0], note: 254, banken: undefined, extra: 1 }, 400],
    [{ id: s.id, scheiben: [0, 1], note: 255 }, 400], [{ scheiben: [0], note: 50 }, 400],
  ];
  for (const [body, code] of falsch) assert.equal((await s.post(body)).code, code, JSON.stringify(body));
  assert.equal(s.kitJson().klaenge.length, 2);
  s.gestoppt.an = true; s.gestoppt.quelle = 'cypher';
  assert.equal((await s.post({ id: s.id, scheiben: [0], note: 50 })).code, 409);
  assert.equal(s.kitJson().klaenge.length, 2);
});
