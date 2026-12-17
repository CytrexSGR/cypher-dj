// 8E-4d T4: kit.json schema 2 per sound through the real /kits/klang_einstellen route and the real kit store; temp folders only.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json } from '../http/transport.ts';
import { kitsBereich } from '../areas/kits/area.ts';
import { pruefeKitOrdner } from '../project/kit_storage.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

async function stapel(t) {
  const d = tmpOrdner(t, 'kitklang-');
  const kits = path.join(d, 'kits'), projekte = path.join(d, 'projekte');
  fs.mkdirSync(kits); fs.mkdirSync(projekte);
  const router = new Router();
  router.melde(kitsBereich({ log: () => {}, quelle: () => 'cypher' }, { kitsOrdner: kits, projektOrdner: () => null, port: 0, projekteWurzel: () => projekte }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const post = async (body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/kits/klang_einstellen`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-djk-quelle': 'cypher' }, body: JSON.stringify(body) });
    return { code: r.status, j: await r.json() };
  };
  return { kits, projekte, post };
}
const sha = (ordner) => Object.fromEntries(fs.readdirSync(ordner).filter((n) => n.endsWith('.f32')).map((n) => [n, crypto.createHash('sha256').update(fs.readFileSync(path.join(ordner, n))).digest('hex')]));
const jsonText = (ordner) => fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8');

test('halbton 7 makes schema 2 with the field and leaves the audio files untouched; removing it restores the original byte for byte', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'k1');
  schreibeKit(kit, { noten: [36, 37], frames: 500 });
  const vorher = jsonText(kit), audio = sha(kit);
  const r = await s.post({ name: 'k1', pad: 36, halbton: 7 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.schema, r.j.kopie, r.j.klang.halbton], [2, false, 7]);
  const j = JSON.parse(jsonText(kit));
  assert.equal(j.schema, 2); assert.equal(j.klaenge[0].halbton, 7); assert.equal('halbton' in j.klaenge[1], false);
  assert.deepEqual(sha(kit), audio);
  assert.equal((await pruefeKitOrdner(kit)).ok, true);
  const w = await s.post({ name: 'k1', pad: 36, attack_ms: 3, start_ms: 1, ende_ms: 5 });
  assert.equal(w.code, 200, JSON.stringify(w.j));
  assert.deepEqual([w.j.klang.start, w.j.klang.ende], [48, 240]);
  const z = await s.post({ name: 'k1', pad: 36, halbton: null, attack_ms: null, start_ms: null, ende_ms: null });
  assert.equal(z.code, 200, JSON.stringify(z.j));
  assert.equal(z.j.schema, 1);
  assert.equal(jsonText(kit), vorher);
});

test('a kit that a project names is edited in place: kopie false, a frozen version keeps the saved schema 1 kit', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'benutzt');
  schreibeKit(kit, { noten: [36], frames: 500 });
  const vorher = jsonText(kit);
  fs.mkdirSync(path.join(s.projekte, 'p1'));
  fs.writeFileSync(path.join(s.projekte, 'p1', 'project.json'), JSON.stringify({ spuren: [{ geraet: { art: 'intern', name: 'kit', kit: 'benutzt' } }] }));
  const r = await s.post({ name: 'benutzt', pad: 36, choke: 1 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.kopie, r.j.name, r.j.schema], [false, 'benutzt', 2]);
  assert.match(r.j.fassung, /^benutzt-f[0-9a-f]{6}$/);
  assert.equal(JSON.parse(jsonText(kit)).klaenge[0].choke, 1, 'the original is edited');
  const frost = JSON.parse(jsonText(path.join(s.kits, r.j.fassung)));
  assert.deepEqual([frost.schema, frost.fassung_von, frost.klaenge[0].choke], [1, 'benutzt', undefined]);
  assert.deepEqual({ ...frost, name: 'benutzt', fassung_von: undefined }, { ...JSON.parse(vorher), fassung_von: undefined }, 'the frozen version is the saved kit apart from name and mark');
  assert.ok(!fs.existsSync(path.join(s.kits, 'benutzt-2')), 'the copy rule is gone');
});

test('refusals: tasten overlap, tasten covering a sound, values out of range, nothing to set, unknown pad', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'k3');
  schreibeKit(kit, { noten: [36, 40], frames: 500 });
  const vorher = jsonText(kit);
  const g = async (b) => { const r = await s.post({ name: 'k3', ...b }); return [r.code, r.j.fehler]; };
  assert.deepEqual(await g({ pad: 36, tasten: [36, 40] }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ pad: 36, tasten: [37, 39] }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ pad: 36, halbton: 60 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ pad: 36, ende_ms: 100000 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ pad: 36 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ pad: 99, halbton: 1 }), [404, 'pad_unbekannt']);
  assert.equal((await g({ pad: 36, tasten: [34, 38] }))[0], 200);
  const r = await s.post({ name: 'k3', pad: 40, tasten: [38, 42] });   // overlaps 36's range on 38
  assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig']);
  assert.equal(JSON.parse(jsonText(kit)).klaenge[1].tasten, undefined);
  void vorher;
});
