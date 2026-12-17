// W1-H: edit one kit pad (tail cut, fade, gain) through the real /kits route and the real kit store; temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, quelleAusKopf } from '../http/transport.ts';
import { kitsBereich } from '../areas/kits/area.ts';
import { pruefeKitOrdner } from '../project/kit_storage.ts';
import { schneidePad } from '../project/kit_pad.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

async function stapel(t) {
  const d = tmpOrdner(t, 'kitpad-');
  const kits = path.join(d, 'kits'), projekte = path.join(d, 'projekte');
  fs.mkdirSync(kits); fs.mkdirSync(projekte);
  const router = new Router();
  router.melde(kitsBereich({ log: () => {}, quelle: () => 'cypher' }, { kitsOrdner: kits, projektOrdner: () => null, port: 0, projekteWurzel: () => projekte }));
  const server = http.createServer(async (q, a) => {
    quelleAusKopf(q);
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const post = async (body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/kits/pad_bearbeiten`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-djk-quelle': 'cypher' }, body: JSON.stringify(body) });
    return { code: r.status, j: await r.json() };
  };
  return { d, kits, projekte, post };
}
const lies = (ordner, datei) => { const b = fs.readFileSync(path.join(ordner, datei)); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const klang = (ordner, note) => JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8')).klaenge.find((k) => k.note === note);

test('cutting the tail shortens the pad: frames, file size, kit stays valid, old file in the bin', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'k1');
  schreibeKit(kit, { noten: [36, 37], frames: 48000 });
  const alt = klang(kit, 36).datei;
  const r = await s.post({ name: 'k1', pad: 36, ende_ms: 250 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.kopie, r.j.frames], [true, false, 12000]);
  const k = klang(kit, 36);
  assert.equal(k.frames, 12000);
  assert.notEqual(k.datei, alt);
  assert.equal(fs.statSync(path.join(kit, k.datei)).size, 12000 * 8);
  assert.equal(fs.existsSync(path.join(kit, alt)), false);
  const korb = path.join(s.kits, '.papierkorb');
  assert.equal(fs.readdirSync(korb).length, 1);
  assert.equal(fs.readdirSync(path.join(korb, fs.readdirSync(korb)[0]))[0], alt);
  assert.equal(klang(kit, 37).frames, 48000, 'the other pad is untouched');
  assert.equal((await pruefeKitOrdner(kit)).ok, true);
});

test('fade out ends on exactly 0, no click; start cut and gain apply', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'k2');
  schreibeKit(kit, { noten: [36], frames: 4800, fuell: 0.5 });
  const r = await s.post({ name: 'k2', pad: 36, start_ms: 10, ende_ms: 80, ausblenden_ms: 20, gain_db: -6.0206 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.frames, 3840 - 480);
  const f = lies(kit, klang(kit, 36).datei);
  assert.equal(f.length, r.j.frames * 2);
  assert.equal(f[f.length - 1], 0); assert.equal(f[f.length - 2], 0);
  assert.ok(Math.abs(f[0] - 0.536 * 0.5) < 1e-3, `gain applied: ${f[0]}`);
  const m = 960;  // fade frames
  for (let i = f.length / 2 - m + 1; i < f.length / 2; i++) assert.ok(Math.abs(f[i * 2]) <= Math.abs(f[(i - 1) * 2]), 'monotone to 0');
});

test('a kit that a project names is edited in place; the version the project saved is frozen first', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'benutzt');
  schreibeKit(kit, { noten: [36], frames: 1000 });
  fs.mkdirSync(path.join(s.projekte, 'p1'));
  fs.writeFileSync(path.join(s.projekte, 'p1', 'project.json'), JSON.stringify({ spuren: [{ geraet: { art: 'intern', name: 'kit', kit: 'benutzt' } }] }));
  const r = await s.post({ name: 'benutzt', pad: 36, ende_ms: 10 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.kopie, r.j.name, r.j.frames], [false, 'benutzt', 480]);
  assert.match(r.j.fassung, /^benutzt-f[0-9a-f]{6}$/);
  assert.equal(klang(kit, 36).frames, 480, 'the original is edited');
  assert.equal(klang(path.join(s.kits, r.j.fassung), 36).frames, 1000, 'the frozen version keeps the saved sound');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.projekte, 'p1', 'project.json'), 'utf8')).spuren[0].geraet.kit, r.j.fassung);
  assert.equal((await pruefeKitOrdner(path.join(s.kits, r.j.fassung))).ok, true);
  assert.ok(!fs.existsSync(path.join(s.kits, 'benutzt-2')), 'the copy rule is gone');
});

test('refusals: unknown pad, unknown kit, nothing to do, empty cut, bad numbers', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'k3'), { noten: [36], frames: 1000 });
  assert.equal((await s.post({ name: 'k3', pad: 99, ende_ms: 5 })).j.fehler, 'pad_unbekannt');
  assert.equal((await s.post({ name: 'nix', pad: 36, ende_ms: 5 })).j.fehler, 'kit_unbekannt');
  assert.equal((await s.post({ name: 'k3', pad: 36 })).j.fehler, 'argument_ungueltig');
  assert.equal((await s.post({ name: 'k3', pad: 36, start_ms: 50, ende_ms: 10 })).j.fehler, 'argument_ungueltig');
  assert.equal((await s.post({ name: 'k3', pad: 36, ende_ms: -1 })).j.fehler, 'argument_ungueltig');
  assert.equal((await s.post({ name: 'k3', pad: 36, ende_ms: 5, ausblenden_ms: 50 })).j.fehler, 'argument_ungueltig');
  assert.equal(klang(path.join(s.kits, 'k3'), 36).frames, 1000, 'nothing changed');
  assert.equal(fs.existsSync(path.join(s.kits, '.papierkorb')), false);
});

test('schneidePad: ende beyond the sound keeps it, fade of one frame is 0', () => {
  const roh = new Float32Array(20).fill(1);
  const a = schneidePad(roh, { startFrame: 0, endeFrame: 9999, ausblendFrames: 1, gain: 1 });
  assert.equal(a.length, 20); assert.equal(a[18], 0); assert.equal(a[16], 1);
});

test('trimming a schema 2 pad: ende beyond the new frames is dropped, halbton and the schema stay, a start cut moves the window', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'k4');
  schreibeKit(kit, { noten: [36], frames: 4800, aendere: (j) => { j.schema = 2; Object.assign(j.klaenge[0], { halbton: 5, ende: 4000, start: 1000, choke: 2 }); } });
  const r = await s.post({ name: 'k4', pad: 36, ende_ms: 50 });   // 2400 frames
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const j = JSON.parse(fs.readFileSync(path.join(kit, 'kit.json'), 'utf8'));
  assert.equal(j.schema, 2);
  assert.deepEqual([j.klaenge[0].halbton, j.klaenge[0].choke, j.klaenge[0].start, 'ende' in j.klaenge[0], j.klaenge[0].frames], [5, 2, 1000, false, 2400]);
  assert.equal((await pruefeKitOrdner(kit)).ok, true);
  const r2 = await s.post({ name: 'k4', pad: 36, start_ms: 10 });   // 480 frames off the start
  assert.equal(r2.code, 200, JSON.stringify(r2.j));
  const k2 = JSON.parse(fs.readFileSync(path.join(kit, 'kit.json'), 'utf8')).klaenge[0];
  assert.deepEqual([k2.start, k2.frames], [520, 1920]);
});
