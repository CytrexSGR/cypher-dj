// Rack plan W4-A: kits from folders and zips without the 16-pad cap (up to 128 notes), banks with variants and round-robin groups, appending to a running kit
// (free notes only, undo and freeze like every rack edit), and a zip of plain sound files as a kit. The decoder is injected (the files hold raw stereo float32).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, quelleAusKopf } from '../http/transport.ts';
import { kitsBereich } from '../areas/kits/area.ts';
import { pruefeKitOrdner } from '../project/kit_storage.ts';
import { macheRueckgaengig } from '../project/kit_history.ts';
import { KitFehler } from '../project/kit_storage.ts';
import { dekodiereListe, legeKitAusOrdner } from '../sampler/kit_ordner.ts';
import { schreibeKit, schreibeZip, tmpOrdner } from './support/kit_build.mjs';

const ROH = { 'x-djk-roh': '1', 'content-type': 'application/octet-stream' };
const dekodiere = async (p) => {
  const b = fs.readFileSync(p);
  if (b.length === 0 || b.length % 8) throw new Error('broken');
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};
const roh = (frames = 200, wert = 0.3) => {
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { const v = i % 2 ? wert : -wert; f[2 * i] = v; f[2 * i + 1] = v; }
  return Buffer.from(f.buffer);
};
const klang = (ordner, name, o = {}) => { fs.mkdirSync(path.dirname(path.join(ordner, name)), { recursive: true }); fs.writeFileSync(path.join(ordner, name), roh(o.frames, o.wert)); };
const lies = (ordner) => JSON.parse(fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8'));
const bank = (k) => k.name.split(':')[0];

async function stapel(t, opt = {}) {
  const d = tmpOrdner(t, 'kit-gross-');
  const quelle = path.join(d, 'quelle'), kits = path.join(d, 'kits');
  fs.mkdirSync(quelle); fs.mkdirSync(kits);
  const router = new Router();
  const log = [];
  let port = 0;
  router.melde(kitsBereich({ log: (z) => log.push(z), quelle: () => 'andreas' }, {
    kitsOrdner: kits, port: () => port, rohOrdner: path.join(d, 'roh'), projekteWurzel: () => path.join(d, 'projekte'),
    ausOrdner: { erlaubt: () => [{ name: 'd', pfad: fs.realpathSync(d) }], dekodiere },
    ...(opt.zugriff ? { zugriff: () => opt.zugriff } : {}),
  }));
  const server = http.createServer(async (q, a) => {
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    quelleAusKopf(q);
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const ruf = async (methode, pfad, o = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${pfad}`, { method: methode, headers: o.kopf, body: o.body });
    const buf = Buffer.from(await r.arrayBuffer());
    return { code: r.status, j: (r.headers.get('content-type') ?? '').includes('json') ? JSON.parse(buf.toString('utf8')) : null };
  };
  const post = (pfad, body) => ruf('POST', pfad, { kopf: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const o = { kitsOrdner: kits, erlaubt: () => [{ name: 'd', pfad: fs.realpathSync(d) }], dekodiere };
  return { d, quelle, kits, ruf, post, o, port };
}

// 12 kicks, 10 snares, 10 hats, 8 percussion sounds: 40 files in four banks
const vierzig = (quelle) => {
  for (let i = 1; i <= 12; i++) klang(quelle, `kick_${String(i).padStart(2, '0')}.wav`, { frames: 200 + i });
  for (let i = 1; i <= 10; i++) klang(quelle, `snare_${String(i).padStart(2, '0')}.wav`, { frames: 300 + i });
  for (let i = 1; i <= 10; i++) klang(quelle, `hat_${String(i).padStart(2, '0')}.wav`, { frames: 400 + i });
  for (let i = 1; i <= 8; i++) klang(quelle, `tom_${String(i).padStart(2, '0')}.wav`, { frames: 500 + i });
};

test('a folder of 40 files gives 40 pads with banks and variants, nothing is left over', async (t) => {
  const { quelle, kits, o } = await stapel(t);
  vierzig(quelle);
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'vierzig' }, o);
  assert.deepEqual([r.pads, r.uebrig], [40, []]);
  const ordner = path.join(kits, 'vierzig');
  assert.equal((await pruefeKitOrdner(ordner)).ok, true);
  const j = lies(ordner);
  assert.equal(j.klaenge.length, 40);
  assert.deepEqual(j.klaenge.map((k) => k.note), Array.from({ length: 40 }, (_, i) => 36 + i), 'notes run on from 36');
  assert.equal(j.klaenge[0].name, 'bd:0', 'pad 36 is the first kick');
  const zaehl = {};
  for (const k of j.klaenge) zaehl[bank(k)] = (zaehl[bank(k)] ?? 0) + 1;
  assert.deepEqual(zaehl, { bd: 12, sd: 10, hh: 10, perc: 8 });
  for (const b of Object.keys(zaehl)) {   // the variants of a bank are numbered without gaps
    assert.deepEqual(j.klaenge.filter((k) => bank(k) === b).map((k) => k.name), Array.from({ length: zaehl[b] }, (_, i) => `${b}:${i}`));
  }
  // one round-robin group per bank with two or more variants, the head is variant 0
  assert.equal(j.schema, 3);
  assert.equal(j.gruppen.length, 4);
  const bd = j.gruppen.find((g) => g.noten[0] === 36);
  assert.equal(bd.art, 'rr');
  assert.deepEqual(bd.noten, Array.from({ length: 12 }, (_, i) => 36 + i));
});

test('a folder of 130 files fills the 128 notes (the notes below 36 too) and lists the two that did not fit', async (t) => {
  const { quelle, kits, o } = await stapel(t);
  for (let i = 0; i < 130; i++) klang(quelle, `kick_${String(i).padStart(3, '0')}.wav`, { frames: 100 + i });
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'voll' }, o);
  assert.equal(r.pads, 128);
  assert.equal(r.uebrig.length, 2);
  const ordner = path.join(kits, 'voll');
  assert.equal((await pruefeKitOrdner(ordner)).ok, true);
  const j = lies(ordner);
  assert.deepEqual(j.klaenge.map((k) => k.note).sort((a, b) => a - b), Array.from({ length: 128 }, (_, i) => i));
  assert.equal(j.klaenge.find((k) => k.note === 36).name, 'bd:0');
  assert.equal(j.klaenge.find((k) => k.note === 0).name, 'bd:92', 'after note 127 the allocation wraps to note 0');
  for (const g of j.gruppen) assert.ok(g.noten.length >= 2 && g.noten.length <= 32, 'a group holds 2..32 notes');
});

test('recursive: sub folders count, the folder name is the class of plain file names; not recursive: only the folder itself', async (t) => {
  const { quelle, kits, o } = await stapel(t);
  klang(quelle, 'kicks/01.wav', { frames: 220 }); klang(quelle, 'kicks/02.wav', { frames: 230 });
  klang(quelle, 'snares/a/01.wav', { frames: 240 }); klang(quelle, 'snares/02.wav', { frames: 250 });
  klang(quelle, '.versteckt/kick.wav');
  await assert.rejects(legeKitAusOrdner({ pfad: quelle, name: 'flach' }, o), (e) => e.grund === 'ordner_leer');
  const r = await legeKitAusOrdner({ pfad: quelle, name: 'tief', rekursiv: true }, o);
  assert.deepEqual([r.pads, r.uebrig], [4, []]);
  const j = lies(path.join(kits, 'tief'));
  assert.deepEqual(j.klaenge.map((k) => k.name), ['bd:0', 'bd:1', 'sd:0', 'sd:1']);
});

test('append: 5 files onto a kit of 126 pads add 2, the other 3 are listed; the step is one undo', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'rack'), { noten: Array.from({ length: 126 }, (_, i) => i) });
  const vorher = fs.readFileSync(path.join(s.kits, 'rack', 'kit.json'), 'utf8');
  for (let i = 1; i <= 5; i++) klang(s.quelle, `kick_${i}.wav`, { frames: 120 + i });
  const r = await s.post('/kits/aus_ordner', { pfad: s.quelle, an: 'rack' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.name, r.j.pads, r.j.angehaengt], [true, 'rack', 128, 2]);
  assert.equal(r.j.uebrig.length, 3);
  assert.equal((await pruefeKitOrdner(path.join(s.kits, 'rack'))).ok, true);
  const j = lies(path.join(s.kits, 'rack'));
  assert.equal(j.klaenge.length, 128);
  assert.deepEqual(j.klaenge.slice(-2).map((k) => k.note), [126, 127]);
  assert.equal(j.klaenge.slice(-2).every((k) => /^bd:\d+$/.test(k.name)), true);
  assert.equal(new Set(j.klaenge.map((k) => k.name)).size, 128, 'names stay unique');
  macheRueckgaengig(path.join(s.kits, 'rack'), s.kits, 'rack');
  assert.equal(fs.readFileSync(path.join(s.kits, 'rack', 'kit.json'), 'utf8'), vorher, 'one undo gives the old kit.json back');
});

test('append: a full kit answers 409 kit_voll and stays as it was; a frozen version is refused', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'voll'), { noten: Array.from({ length: 128 }, (_, i) => i) });
  schreibeKit(path.join(s.kits, 'rack-f123abc'), { aendere: (j) => { j.fassung_von = 'rack'; } });
  klang(s.quelle, 'kick.wav');
  const vorher = fs.readFileSync(path.join(s.kits, 'voll', 'kit.json'), 'utf8');
  const r = await s.post('/kits/aus_ordner', { pfad: s.quelle, an: 'voll' });
  assert.deepEqual([r.code, r.j.grund], [409, 'kit_voll']);
  assert.equal(fs.readFileSync(path.join(s.kits, 'voll', 'kit.json'), 'utf8'), vorher);
  const f = await s.post('/kits/aus_ordner', { pfad: s.quelle, an: 'rack-f123abc' });
  assert.deepEqual([f.code, f.j.grund], [409, 'kit_eingefroren']);
  const u = await s.post('/kits/aus_ordner', { pfad: s.quelle, an: 'gibt-es-nicht' });
  assert.deepEqual([u.code, u.j.grund], [404, 'kit_unbekannt']);
});

test('append: a saved project that names the kit keeps the old version (frozen first), only free notes are used', async (t) => {
  const aufrufe = [];
  const zugriff = { benutzer: (n) => (n === 'rack' ? ['proj'] : []), zeigeUm: (alt, neu) => { aufrufe.push([alt, neu]); return ['proj']; } };
  const s = await stapel(t, { zugriff });
  schreibeKit(path.join(s.kits, 'rack'), { noten: [36, 37, 40] });
  klang(s.quelle, 'snare_a.wav', { frames: 111 }); klang(s.quelle, 'snare_b.wav', { frames: 112 });
  const r = await s.post('/kits/aus_ordner', { pfad: s.quelle, an: 'rack' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.match(r.j.fassung, /^rack-f[0-9a-f]{6}$/);
  assert.deepEqual(aufrufe, [['rack', r.j.fassung]]);
  assert.equal(lies(path.join(s.kits, r.j.fassung)).klaenge.length, 3, 'the frozen version is the kit as it was');
  const j = lies(path.join(s.kits, 'rack'));
  assert.deepEqual(j.klaenge.map((k) => k.note), [36, 37, 38, 39, 40], 'the new sounds took the free notes next to the old ones');
  assert.deepEqual(j.klaenge.filter((k) => bank(k) === 'sd').map((k) => k.name), ['sd:0', 'sd:1']);
});

test('append with a group: an explicit group list grows by the new variants, a kit without groups gets none', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'ohne'), { noten: [36, 37] });
  schreibeKit(path.join(s.kits, 'mit'), { noten: [36, 37], aendere: (j) => { j.schema = 3; j.gruppen = [{ art: 'rr', noten: [36, 37] }]; } });
  klang(s.quelle, 'kick_x.wav');
  assert.equal((await s.post('/kits/aus_ordner', { pfad: s.quelle, an: 'ohne' })).code, 200);
  assert.equal(lies(path.join(s.kits, 'ohne')).gruppen, undefined);
  assert.equal(lies(path.join(s.kits, 'ohne')).schema, 1);
  const r = await s.post('/kits/aus_ordner', { pfad: s.quelle, an: 'mit' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const j = lies(path.join(s.kits, 'mit'));
  assert.equal(j.klaenge.length, 3);
  assert.equal((await pruefeKitOrdner(path.join(s.kits, 'mit'))).ok, true);
  assert.deepEqual(j.gruppen, [{ art: 'rr', noten: [36, 37, 38] }]);
});

test('aus_dateien takes more than 16 files now, and appends with `an`', async (t) => {
  const s = await stapel(t);
  const dateien = [];
  for (let i = 0; i < 20; i++) { klang(s.quelle, `s${i}.wav`, { frames: 100 + i }); dateien.push(path.join(s.quelle, `s${i}.wav`)); }
  const r = await s.post('/kits/aus_dateien', { dateien, name: 'zwanzig' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.pads, 20);
  klang(s.quelle, 'extra.wav');
  const a = await s.post('/kits/aus_dateien', { dateien: [path.join(s.quelle, 'extra.wav')], an: 'zwanzig' });
  assert.equal(a.code, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.pads, a.j.angehaengt], [21, 1]);
  const both = await s.post('/kits/aus_dateien', { dateien, name: 'x', an: 'zwanzig' });
  assert.equal(both.code, 400);
});

test('a zip of 10 WAVs becomes a kit of 10; a zip without sounds and without kit.json is refused', async (t) => {
  const s = await stapel(t);
  const e = {};
  for (let i = 1; i <= 10; i++) e[`pack/kick_${i}.wav`] = roh(150 + i);
  e['pack/readme.txt'] = 'hello';
  const zip = schreibeZip(path.join(s.d, 'wavs.zip'), e);
  const r = await s.ruf('POST', '/kits/import?name=zehn', { kopf: ROH, body: fs.readFileSync(zip) });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.name, r.j.pads], [true, 'zehn', 10]);
  assert.equal((await pruefeKitOrdner(path.join(s.kits, 'zehn'))).ok, true);
  assert.equal(lies(path.join(s.kits, 'zehn')).klaenge.length, 10);
  assert.equal(fs.existsSync(path.join(s.d, 'roh')) ? fs.readdirSync(path.join(s.d, 'roh')).length : 0, 0, 'no temp file is left');
  // a zip without kit.json and without sound files stays what it was: not a kit
  const leer = schreibeZip(path.join(s.d, 'text.zip'), { 'a.txt': 'x' });
  const n = await s.ruf('POST', '/kits/import?name=nix', { kopf: ROH, body: fs.readFileSync(leer) });
  assert.deepEqual([n.code, n.j.grund], [400, 'kit_json_fehlt']);
  assert.equal(fs.existsSync(path.join(s.kits, 'nix')), false);
});

test('a zip of WAVs appends to a running kit with `an`', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'rack'), { noten: [36, 37] });
  const zip = schreibeZip(path.join(s.d, 'w.zip'), { 'a_kick.wav': roh(130), 'b_kick.wav': roh(131), 'c_kick.wav': roh(132) });
  const r = await s.ruf('POST', '/kits/import?an=rack', { kopf: ROH, body: fs.readFileSync(zip) });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.name, r.j.pads, r.j.angehaengt], ['rack', 5, 3]);
  assert.equal(lies(path.join(s.kits, 'rack')).klaenge.length, 5);
});

test('a kit zip cannot be appended with `an`', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'rack'), { noten: [36] });
  const zip = schreibeZip(path.join(s.d, 'k.zip'), { 'kit.json': JSON.stringify({ schema: 2, klaenge: [] }), 'a.f32': 'x' });
  const r = await s.ruf('POST', '/kits/import?an=rack', { kopf: ROH, body: fs.readFileSync(zip) });
  assert.deepEqual([r.code, r.j.fehler ?? r.j.grund], [400, 'argument_ungueltig']);
});

test('dekodiereListe stops at the byte limit before the next file is decoded', async (t) => {
  const real = tmpOrdner(t, 'kit-bytes-');
  const gesehen = [];
  const dek = async (p) => { gesehen.push(p); return new Float32Array(400).fill(0.3); };   // 200 frames = 1600 bytes
  const ueber = (mib) => new KitFehler(409, 'kit_voll', `${mib}`);
  const k = [0, 1, 2, 3].map((i) => { const pf = path.join(real, `s${i}.wav`); fs.writeFileSync(pf, roh(10)); return { name: `s${i}.wav`, pfad: pf, klasse: 'perc' }; });
  await assert.rejects(dekodiereListe(k, dek, 3000, ueber), (e) => e instanceof KitFehler && e.code === 409 && e.grund === 'kit_voll');
  assert.equal(gesehen.length, 2, 'the third file is never decoded');
  assert.equal((await dekodiereListe(k.slice(0, 1), dek, 3000, ueber)).length, 1);
});
