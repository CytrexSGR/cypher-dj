// Drum rack W1-C: the /rack routes and GET /kits/welle on the real Router with the real kit store, temp folders only (no studio, no core).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../http/router.ts';
import { json, quelleAusKopf } from '../http/transport.ts';
import { kitsBereich } from '../areas/kits/area.ts';
import { rackBereich } from '../areas/rack/area.ts';
import { zusatzKit } from '../paths.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

/** A stereo float32 "sound" file: `frames` frames, value `v`. */
const schreibeRoh = (datei, frames, v) => fs.writeFileSync(datei, Buffer.from(new Float32Array(frames * 2).fill(v).buffer));

async function stapel(t, o = {}) {
  const d = tmpOrdner(t, 'rack-r-');
  const kits = path.join(d, 'kits'), projekte = path.join(d, 'projekte'), muster = path.join(d, 'muster');
  for (const x of [kits, projekte, muster]) fs.mkdirSync(x);
  const quellen = path.join(d, 'quellen');
  fs.mkdirSync(quellen);
  const ziel = o.ziel ?? 'techno';
  if (ziel) fs.writeFileSync(path.join(muster, 'kit_ziel'), `kit:${ziel}\n`);
  const startEnv = path.join(d, 'start.env');
  if (o.startEnv !== false) fs.writeFileSync(startEnv, "ARGS=( --strudel --strudel-kit techno --foo 'a b' )\nLAUF=1\n");
  let kiAus = false;
  const log = [], gesendet = [];
  const ctx = {
    log: (z) => { log.push(z); if (process.env.RACK_DEBUG) console.error(z); }, quelle: () => 'cypher', kiGestoppt: () => kiAus,
    sende: (adresse, felder) => { gesendet.push({ adresse, felder }); return gesendet.length; },
  };
  const merk = {};
  const zugriff = o.zugriff ?? undefined;
  const router = new Router();
  router.melde(kitsBereich(ctx, { kitsOrdner: kits, projektOrdner: () => null, port: 0, projekteWurzel: () => projekte }));
  const rack = rackBereich(ctx, {
    kitsOrdner: kits, musterOrdner: () => muster, startEnv: () => startEnv, projekteWurzel: () => projekte,
    ...(zugriff ? { zugriff: () => zugriff } : {}),
    quellPfad: (sha) => (sha === 'abc' ? path.join(quellen, 'a.raw') : null),
    ausOrdner: {
      erlaubt: () => [{ name: 'quellen', pfad: fs.realpathSync(quellen) }],
      dekodiere: async (p) => {
        if (p.endsWith('kaputt.raw')) throw new Error('no audio');
        return new Float32Array(fs.readFileSync(p).buffer.slice(0));
      },
    },
  });
  router.melde(rack);
  const server = http.createServer(async (q, a) => {
    quelleAusKopf(q);
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const hole = async (pfad) => { const r = await fetch(base + pfad); return { code: r.status, j: await r.json() }; };
  const post = async (pfad, body) => {
    const r = await fetch(base + pfad, { method: 'POST', headers: { 'content-type': 'application/json', 'x-djk-quelle': 'cypher' }, body: JSON.stringify(body) });
    return { code: r.status, j: await r.json() };
  };
  const projekt = (slug, p) => { fs.mkdirSync(path.join(projekte, slug), { recursive: true }); fs.writeFileSync(path.join(projekte, slug, 'project.json'), JSON.stringify(p)); };
  const liesProjekt = (slug) => JSON.parse(fs.readFileSync(path.join(projekte, slug, 'project.json'), 'utf8'));
  return { rack, d, kits, projekte, muster, quellen, startEnv, hole, post, projekt, liesProjekt, log, gesendet, merk, setzeKiAus: (v) => { kiAus = v; } };
}
const kitJson = (ordner) => fs.readFileSync(path.join(ordner, 'kit.json'), 'utf8');
const geraet = (kit) => ({ spuren: [{ geraet: { art: 'intern', name: 'kit', kit } }] });

test('GET /rack/zustand shows the pads, the unknown names and an empty undo stack', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36, 38], frames: 480, aendere: (j) => { j.schema = 2; j.klaenge[0].halbton = -5; j.klaenge[0].start = 48; } });
  fs.writeFileSync(path.join(s.muster, 'status.json'), JSON.stringify({ unbekannt: ['rim'] }));
  const r = await s.hole('/rack/zustand?strom=1');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.strom, r.j.kit, r.j.teile, r.j.fassung, r.j.schema, r.j.unbekannt, r.j.rueckgaengig], [true, 1, 'techno', ['techno'], null, 2, ['rim'], 0]);
  assert.deepEqual(r.j.pads.map((p) => [p.note, p.name, p.variante]), [[36, 'bd', 36], [38, 'bd', 38]]);
  assert.deepEqual(r.j.pads[0].params, { halbton: -5, start_ms: 1 });
  assert.match(r.j.pads[0].welle, /^[0-9a-f]{12}$/);
});

test('GET /rack/zustand without any kit target is 404 kit_unbekannt; a bad stream is 400', async (t) => {
  const s = await stapel(t, { ziel: '' });
  assert.equal((await s.hole('/rack/zustand?strom=1')).j.grund, 'kit_unbekannt');
  const s2 = await stapel(t);
  schreibeKit(path.join(s2.kits, 'techno'));
  const r = await s2.hole('/rack/zustand?strom=9');
  assert.deepEqual([r.code, r.j.grund], [400, 'argument_ungueltig']);
});

test('a stream without a kit is a normal state for the page: ?leer=ok answers it without an error status', async (t) => {
  const s = await stapel(t, { ziel: '' });
  const r = await s.hole('/rack/zustand?strom=1&leer=ok');
  assert.deepEqual([r.code, r.j.ok, r.j.grund], [200, false, 'kit_unbekannt'], JSON.stringify(r.j));
  assert.match(r.j.text, /no kit target/);
  const quelle = fs.readFileSync(new URL('../public/rack/rack_api.js', import.meta.url), 'utf8');
  assert.match(quelle, /zustand: \(strom\) => frage\(`\$\{RACK_PFADE\.zustand\}\?strom=\$\{strom\}&leer=ok`\)/, 'the page asks that way');
});

// A fresh studio plays `starter+rec`: the recordings kit does not exist before the first recording. The rack of the base kit was locked until then.
test('a target whose extra kit does not exist yet shows and edits the base kit; a choice naming a missing kit is still refused', async (t) => {
  const s = await stapel(t, { ziel: 'techno+rec-x' });
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36], frames: 480 });
  const r = await s.hole('/rack/zustand?strom=1&leer=ok');
  assert.deepEqual([r.code, r.j.ok, r.j.teile, r.j.pads.map((p) => p.note)], [200, true, ['techno'], [36]], JSON.stringify(r.j));
  assert.equal((await s.post('/rack/pad_einstellen', { note: 36, halbton: -5 })).code, 200);
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'techno+nix' })).j.grund, 'kit_unbekannt');
});

// The start names the recordings kit before its first recording. A choice must not lose it: the first recorded loop would stay silent until the next start.
test('the recordings kit stays beside a chosen kit before the first recording, and a choice may name it', async (t) => {
  const recordings = zusatzKit(), s = await stapel(t, { ziel: `techno+${recordings}` });
  for (const k of ['techno', 'house']) schreibeKit(path.join(s.kits, k), { noten: [36] });
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'house' })).j.kit, `house+${recordings}`);
  assert.equal(fs.readFileSync(path.join(s.muster, 'kit_ziel'), 'utf8'), `kit:house+${recordings}\n`);
  assert.equal((await s.post('/rack/kit_waehlen', { kit: `techno+${recordings}` })).j.kit, `techno+${recordings}`);
  assert.equal((await s.post('/rack/kit_waehlen', { kit: `nix+${recordings}` })).j.grund, 'kit_unbekannt', 'the base kit has to be there');
});

test('pad_einstellen then rueckgaengig restores kit.json byte for byte', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  schreibeKit(kit, { noten: [36], frames: 480 });
  const vorher = kitJson(kit);
  const e = await s.post('/rack/pad_einstellen', { note: 36, halbton: -5 });
  assert.equal(e.code, 200, JSON.stringify(e.j));
  assert.deepEqual([e.j.note, e.j.params.halbton, e.j.schema, e.j.fassung], [36, -5, 2, null]);
  assert.notEqual(kitJson(kit), vorher);
  assert.equal((await s.hole('/rack/zustand')).j.rueckgaengig, 1);
  const u = await s.post('/rack/rueckgaengig', {});
  assert.deepEqual([u.code, u.j.verbleibend], [200, 0]);
  assert.equal(kitJson(kit), vorher);
  const nochmal = await s.post('/rack/rueckgaengig', {});
  assert.deepEqual([nochmal.code, nochmal.j.grund], [409, 'nichts_rueckgaengig']);
});

test('pad_einstellen: null removes a key; unknown keys and out-of-range values are refused', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36], frames: 480 });
  await s.post('/rack/pad_einstellen', { note: 36, halbton: 3, choke: 2 });
  const weg = await s.post('/rack/pad_einstellen', { note: 36, halbton: null });
  assert.deepEqual(weg.j.params, { choke: 2 });
  assert.deepEqual((await s.post('/rack/pad_einstellen', { note: 36, wuerg: 1 })).j.grund, 'parameter_unbekannt');
  const r = await s.post('/rack/pad_einstellen', { note: 36, halbton: 99 });
  assert.deepEqual([r.code, r.j.grund], [400, 'ausserhalb_bereich']);
  assert.equal((await s.post('/rack/pad_einstellen', { note: 36 })).j.grund, 'argument_ungueltig');
  assert.equal((await s.post('/rack/pad_einstellen', { note: 99, halbton: 1 })).j.grund, 'pad_unbekannt');
  assert.equal((await s.post('/rack/pad_einstellen', { note: 300, halbton: 1 })).j.grund, 'ausserhalb_bereich');
});

test('a project that names the kit: the edit freezes techno-f<sha6>, repoints the project, hides it and edits the original', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  schreibeKit(kit, { noten: [36], frames: 480 });
  s.projekt('song', geraet('techno'));
  const e = await s.post('/rack/pad_einstellen', { note: 36, halbton: 7 });
  assert.equal(e.code, 200, JSON.stringify(e.j));
  assert.match(e.j.fassung, /^techno-f[0-9a-f]{6}$/);
  assert.equal(s.liesProjekt('song').spuren[0].geraet.kit, e.j.fassung);
  const frostOrdner = path.join(s.kits, e.j.fassung);
  const frost = JSON.parse(kitJson(frostOrdner));
  assert.deepEqual([frost.fassung_von, frost.name, frost.klaenge[0].halbton], ['techno', e.j.fassung, undefined]);
  assert.equal(JSON.parse(kitJson(kit)).klaenge[0].halbton, 7);
  assert.equal(fs.statSync(path.join(frostOrdner, '36.f32')).ino, fs.statSync(path.join(kit, '36.f32')).ino, 'sound files are hard-linked');
  const liste = await s.hole('/kits');
  assert.deepEqual(liste.j.kits.map((k) => k.name), ['techno']);
  assert.equal((await s.hole('/rack/zustand')).j.fassung, null, 'no open project records the stream: the state names no frozen version');
  // the second edit finds no project that names the original: nothing new is frozen
  const z = await s.post('/rack/pad_einstellen', { note: 36, halbton: 8 });
  assert.equal(z.j.fassung, null);
  assert.deepEqual(fs.readdirSync(s.kits).filter((n) => n.startsWith('techno-f')), [e.j.fassung]);
  // the frozen version itself is never edited
  fs.writeFileSync(path.join(s.muster, 'kit_ziel'), `kit:${e.j.fassung}\n`);
  const k = await s.post('/rack/pad_einstellen', { note: 36, halbton: 1 });
  assert.deepEqual([k.code, k.j.grund], [409, 'kit_eingefroren']);
});

test('pad_setzen: a file onto a new note, a library sha onto a replaced note, undo takes it back', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  schreibeKit(kit, { noten: [36], frames: 480 });
  schreibeRoh(path.join(s.quellen, 'a.raw'), 960, 0.5);
  const vorher = kitJson(kit);
  const r = await s.post('/rack/pad_setzen', { note: 40, pfad: path.join(s.quellen, 'a.raw'), name: 'snare' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.note, r.j.name.split(':')[0], r.j.fassung], [40, 'snare', null]);
  const j = JSON.parse(kitJson(kit));
  const neu = j.klaenge.find((k) => k.note === 40);
  assert.equal(neu.frames, 960);
  assert.equal(fs.statSync(path.join(kit, neu.datei)).size, 960 * 2 * 4);
  // replace note 36 through the library
  const ersetzt = await s.post('/rack/pad_setzen', { note: 36, sha: 'abc' });
  assert.equal(ersetzt.code, 200, JSON.stringify(ersetzt.j));
  assert.equal(ersetzt.j.name, 'bd:36', 'a replaced pad keeps its name');
  assert.equal((await s.hole('/rack/zustand')).j.rueckgaengig, 2);
  assert.equal((await s.post('/rack/rueckgaengig', {})).code, 200);
  assert.equal((await s.post('/rack/rueckgaengig', {})).code, 200);
  assert.equal(kitJson(kit), vorher);
  assert.ok(fs.existsSync(path.join(kit, '36.f32')), 'the replaced sound file is back');
});

test('pad_setzen refusals: unknown sha, unreadable file, both or neither source, path outside the roots', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36], frames: 480 });
  fs.writeFileSync(path.join(s.quellen, 'kaputt.raw'), 'x');
  assert.equal((await s.post('/rack/pad_setzen', { note: 40, sha: 'zzz' })).j.grund, 'quelle_unbekannt');
  const k = await s.post('/rack/pad_setzen', { note: 40, pfad: path.join(s.quellen, 'kaputt.raw') });
  assert.deepEqual([k.code, k.j.grund], [422, 'quelle_unlesbar']);
  assert.equal((await s.post('/rack/pad_setzen', { note: 40 })).j.grund, 'argument_ungueltig');
  assert.equal((await s.post('/rack/pad_setzen', { note: 40, sha: 'abc', pfad: '/x' })).j.grund, 'argument_ungueltig');
  const aussen = await s.post('/rack/pad_setzen', { note: 40, pfad: '/etc/passwd' });
  assert.deepEqual([aussen.code, aussen.j.grund], [403, 'pfad_verboten']);
});

test('pad_setzen on a full kit answers kit_voll; a replaced pad still works', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  const noten = Array.from({ length: 128 }, (_, i) => i);
  schreibeKit(kit, { noten, frames: 4 });
  schreibeRoh(path.join(s.quellen, 'a.raw'), 100, 0.5);
  const kitText = JSON.parse(kitJson(kit));
  kitText.klaenge = kitText.klaenge.map((k, i) => ({ ...k, name: `s${i}:0` }));
  fs.writeFileSync(path.join(kit, 'kit.json'), JSON.stringify(kitText));
  const r = await s.post('/rack/pad_setzen', { note: 128, pfad: path.join(s.quellen, 'a.raw') });
  assert.deepEqual([r.code, r.j.grund], [409, 'kit_voll']);
  assert.equal((await s.post('/rack/pad_setzen', { note: 5, pfad: path.join(s.quellen, 'a.raw') })).code, 200);
});

test('GET /kits/welle returns 64 min/max pairs by default and n on request; refusals', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  schreibeKit(kit, { noten: [36], frames: 640 });
  const f = new Float32Array(640 * 2);
  for (let i = 0; i < 640; i++) { f[i * 2] = i < 320 ? 0.5 : -0.25; f[i * 2 + 1] = f[i * 2]; }
  fs.writeFileSync(path.join(kit, '36.f32'), Buffer.from(f.buffer));
  const r = await s.hole('/kits/welle?name=techno&note=36');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.ok, r.j.name, r.j.note, r.j.n, r.j.min.length, r.j.max.length], [true, 'techno', 36, 64, 64, 64]);
  assert.deepEqual([r.j.max[0], r.j.min[0], r.j.max[63], r.j.min[63]], [0.5, 0, 0, -0.25], 'the range always contains zero');
  assert.equal((await s.hole('/kits/welle?name=techno&note=36&n=8')).j.min.length, 8);
  assert.equal((await s.hole('/kits/welle?name=techno&note=99')).j.grund, 'pad_unbekannt');
  assert.equal((await s.hole('/kits/welle?name=nix&note=36')).j.grund, 'kit_unbekannt');
  assert.equal((await s.hole('/kits/welle?name=techno&note=36&n=0')).code, 400);
  assert.equal((await s.hole('/kits/welle?name=techno&note=x')).code, 400);
});

test('kit_waehlen writes kit_ziel and the ARGS line of start.env, keeps an extra kit, refuses unknown and frozen kits', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36] });
  schreibeKit(path.join(s.kits, 'house'), { noten: [36] });
  schreibeKit(path.join(s.kits, 'rec'), { noten: [36] });
  const r = await s.post('/rack/kit_waehlen', { kit: 'house' });
  assert.deepEqual([r.code, r.j.kit, r.j.strom], [200, 'house', 1], JSON.stringify(r.j));
  assert.equal(fs.readFileSync(path.join(s.muster, 'kit_ziel'), 'utf8'), 'kit:house\n');
  assert.equal(fs.readFileSync(s.startEnv, 'utf8'), "ARGS=( --strudel --strudel-kit house --foo 'a b' )\nLAUF=1\n".replace('( ', '(').replace(' )', ')'));
  await s.post('/rack/kit_waehlen', { kit: 'house+rec' });
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'techno' })).j.kit, 'techno+rec', 'a bare name keeps the extra kit');
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'rec' })).j.kit, 'rec', 'the extra kit never equals the base');
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'nix' })).j.grund, 'kit_unbekannt');
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'Bad Name' })).j.grund, 'kit_name_ungueltig');
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'house+house' })).j.grund, 'argument_ungueltig');
  schreibeKit(path.join(s.kits, 'house-f123456'), { noten: [36], aendere: (j) => { j.fassung_von = 'house'; } });
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'house-f123456' })).j.grund, 'kit_unbekannt');
});

test('kit_waehlen without a start.env still writes kit_ziel; a stream the rack does not serve is refused', async (t) => {
  const s = await stapel(t, { startEnv: false });
  schreibeKit(path.join(s.kits, 'house'), { noten: [36] });
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'house' })).code, 200);
  assert.equal(fs.readFileSync(path.join(s.muster, 'kit_ziel'), 'utf8'), 'kit:house\n');
  assert.equal((await s.post('/rack/kit_waehlen', { kit: 'house', strom: 4 })).j.grund, 'argument_ungueltig');
});

test('kit_waehlen records the stream in the open project through the access', async (t) => {
  const kommt = [];
  const zugriff = { benutzer: () => [], zeigeUm: () => [], merkeStrom: (st, k) => kommt.push([st, k]), stromKit: () => null };
  const s = await stapel(t, { zugriff });
  schreibeKit(path.join(s.kits, 'house'), { noten: [36] });
  await s.post('/rack/kit_waehlen', { kit: 'house' });
  assert.deepEqual(kommt, [[1, 'house']]);
});

test('a composite target: notes from 128 land in the extra kit; without one they are kit_voll', async (t) => {
  const s = await stapel(t, { ziel: 'techno+rec' });
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36], frames: 480 });
  schreibeKit(path.join(s.kits, 'rec'), { noten: [0], frames: 480 });
  const z = await s.hole('/rack/zustand');
  assert.deepEqual([z.j.kit, z.j.teile, z.j.pads.map((p) => p.note)], ['techno+rec', ['techno', 'rec'], [36, 128]]);
  const e = await s.post('/rack/pad_einstellen', { note: 128, halbton: 2 });
  assert.equal(e.code, 200, JSON.stringify(e.j));
  assert.equal(JSON.parse(kitJson(path.join(s.kits, 'rec'))).klaenge[0].halbton, 2);
  assert.equal(JSON.parse(kitJson(path.join(s.kits, 'techno'))).klaenge[0].halbton, undefined);
  assert.equal((await s.post('/rack/rueckgaengig', {})).code, 200);
  assert.equal(JSON.parse(kitJson(path.join(s.kits, 'rec'))).klaenge[0].halbton, undefined);
  const s2 = await stapel(t);
  schreibeKit(path.join(s2.kits, 'techno'), { noten: [36] });
  assert.equal((await s2.post('/rack/pad_einstellen', { note: 130, halbton: 2 })).j.grund, 'kit_voll');
});

test('the hand of the AI is stopped when the studio stopped it; the page keeps working', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36] });
  s.setzeKiAus(true);
  const r = await s.post('/rack/pad_einstellen', { note: 36, halbton: 1 });
  assert.deepEqual([r.code, r.j.grund], [409, 'ki_gestoppt']);
  assert.equal((await s.hole('/rack/zustand')).code, 200);
});

test('POST /rack/auswahl keeps the selected pad of the stream; GET /rack/zustand answers it (null until one is picked)', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36, 38], frames: 480 });
  assert.equal((await s.hole('/rack/zustand')).j.auswahl, null);
  const r = await s.post('/rack/auswahl', { strom: 1, note: 38 });
  assert.deepEqual([r.code, r.j], [200, { ok: true, note: 38 }]);
  assert.equal((await s.hole('/rack/zustand')).j.auswahl, 38);
  const fremd = await s.post('/rack/auswahl', { note: 99 });
  assert.deepEqual([fremd.code, fremd.j.grund], [404, 'pad_unbekannt']);
  assert.equal((await s.post('/rack/auswahl', { note: 'x' })).j.grund, 'ausserhalb_bereich');
  assert.equal((await s.post('/rack/auswahl', { strom: 9, note: 36 })).j.grund, 'argument_ungueltig');
  assert.equal((await s.hole('/rack/zustand')).j.auswahl, 38, 'a refused pick keeps the old one');
});

test('a learned CC on a rack knob edits the selected pad in kit.json, one undo step per gesture, even while the AI is stopped', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  schreibeKit(kit, { noten: [36, 38], frames: 480 });
  const vorher = kitJson(kit);
  s.setzeKiAus(true);   // the knob is Andreas' hand: the AI stop does not hold it
  assert.equal((await s.post('/rack/auswahl', { note: 38 })).code, 200, 'picking a pad is no edit');
  assert.equal(s.rack.lernen.greife('strom/1/rack/halbton', 127), true);
  s.rack.lernen.greife('strom/1/rack/halbton', 100);
  s.rack.lernen.greife('strom/1/rack/halbton', 70);
  await new Promise((ok) => setTimeout(ok, 400));
  await s.rack.lernen.leer();
  const z = (await s.hole('/rack/zustand')).j;
  assert.equal(z.pads.find((p) => p.note === 38).params.halbton, Math.round((-48 + 96 * 70 / 127) * 100) / 100, 'the last value of the gesture');
  assert.equal(z.pads.find((p) => p.note === 36).params.halbton, undefined, 'the other pad is untouched');
  assert.equal(z.rueckgaengig, 1, 'a gesture is one undo step');
  s.setzeKiAus(false);
  assert.equal((await s.post('/rack/rueckgaengig', {})).code, 200);
  assert.equal(kitJson(kit), vorher);
});

test('the pad target of the learn moves the selection the zustand answers', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36, 38, 42], frames: 480 });
  assert.equal(s.rack.lernen.greife('strom/1/rack/pad', 127), true);
  assert.equal((await s.hole('/rack/zustand')).j.auswahl, 42);
});

test('W2-E: a schema 3 key writes schema 3, a schema 2 kit stays 2 after a pitch edit, and the last schema 3 key removed goes back to 2', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  schreibeKit(kit, { noten: [36, 38], frames: 480, aendere: (j) => { j.schema = 2; j.klaenge[0].halbton = -5; } });
  const vor = kitJson(kit);
  const h = await s.post('/rack/pad_einstellen', { note: 36, halbton: 3 });
  assert.deepEqual([h.code, h.j.schema, JSON.parse(kitJson(kit)).schema], [200, 2, 2], 'a pitch edit leaves a schema 2 kit at 2');
  const e = await s.post('/rack/pad_einstellen', { note: 36, cutoff: 800, resonance: 12, ftype: 'ladder', gain: 1.5, pan: 0.2 });
  assert.equal(e.code, 200, JSON.stringify(e.j));
  assert.deepEqual([e.j.schema, e.j.params.cutoff, e.j.params.ftype, e.j.params.gain, e.j.params.pan, e.j.params.halbton], [3, 800, 'ladder', 1.5, 0.2, 3]);
  const j = JSON.parse(kitJson(kit));
  assert.deepEqual([j.schema, j.klaenge[0].cutoff, j.klaenge[0].ftype, j.klaenge[1].cutoff], [3, 800, 'ladder', undefined]);
  assert.equal((await s.hole('/rack/zustand')).j.schema, 3);
  const zwei = await s.post('/rack/pad_einstellen', { note: 38, room: 0.3 });
  assert.equal(zwei.j.schema, 3);
  await s.post('/rack/pad_einstellen', { note: 36, cutoff: null, resonance: null, ftype: null, gain: null, pan: null });
  assert.equal(JSON.parse(kitJson(kit)).schema, 3, 'pad 38 still carries room');
  const letzte = await s.post('/rack/pad_einstellen', { note: 38, room: null });
  assert.deepEqual([letzte.j.schema, JSON.parse(kitJson(kit)).schema], [2, 2]);
  assert.deepEqual(JSON.parse(kitJson(kit)).klaenge[0].halbton, 3);
  for (let i = 0; i < 5; i++) await s.post('/rack/rueckgaengig', {});
  assert.equal(kitJson(kit), vor, 'undo restores the schema 2 file byte for byte');
});

test('W2-E: a schema 1 kit gets schema 3 from a schema 3 key alone, and an undo returns it to schema 1 byte for byte', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  schreibeKit(kit, { noten: [36], frames: 480 });
  const vor = kitJson(kit);
  const e = await s.post('/rack/pad_einstellen', { note: 36, distort: 2 });
  assert.deepEqual([e.code, e.j.schema, JSON.parse(kitJson(kit)).schema], [200, 3, 3], JSON.stringify(e.j));
  await s.post('/rack/rueckgaengig', {});
  assert.equal(kitJson(kit), vor);
});

test('W2-E: schema 3 values are checked: out of range, wrong type, a loop without halten, an empty loop', async (t) => {
  const s = await stapel(t);
  const kit = path.join(s.kits, 'techno');
  schreibeKit(kit, { noten: [36], frames: 480 });
  const vor = kitJson(kit);
  const g = async (body) => { const r = await s.post('/rack/pad_einstellen', { note: 36, ...body }); return [r.code, r.j.grund]; };
  assert.deepEqual(await g({ cutoff: 5 }), [400, 'ausserhalb_bereich']);
  assert.deepEqual(await g({ gain: 9 }), [400, 'ausserhalb_bereich']);
  assert.deepEqual(await g({ lpenv: -17 }), [400, 'ausserhalb_bereich']);
  assert.deepEqual(await g({ ftype: 'steep' }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ ftype: 1 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ loop: 1 }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ cutoff: 'high' }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ loop: true }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ loop: true, halten: true, loop_begin: 0.7, loop_end: 0.2 }), [400, 'argument_ungueltig']);
  assert.equal(kitJson(kit), vor, 'a refused edit leaves kit.json alone');
  assert.deepEqual(await g({ loop: true, halten: true, loop_begin: 0.2, loop_end: 0.7 }), [200, undefined]);
  assert.deepEqual((await s.post('/rack/pad_einstellen', { note: 36, wuerg: 1 })).j.grund, 'parameter_unbekannt');
});

test('W2-E: POST /rack/anspielen sends /erz/pad through the core with the velocity as a fraction', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36, 38], frames: 480 });
  const r = await s.post('/rack/anspielen', { note: 36 });
  assert.deepEqual([r.code, r.j], [200, { ok: true }]);
  assert.deepEqual(s.gesendet.at(-1), { adresse: '/erz/pad', felder: { strom: 1, note: 36, velocity: 100 / 127 } });
  await s.post('/rack/anspielen', { strom: 1, note: 38, vel: 127 });
  assert.deepEqual(s.gesendet.at(-1).felder, { strom: 1, note: 38, velocity: 1 });
  assert.equal(s.gesendet.length, 2);
});

test('W2-E: anspielen refuses an unknown pad, a bad velocity, a bad note and the AI stop, and sends nothing then', async (t) => {
  const s = await stapel(t);
  schreibeKit(path.join(s.kits, 'techno'), { noten: [36], frames: 480 });
  const g = async (body) => { const r = await s.post('/rack/anspielen', body); return [r.code, r.j.grund]; };
  assert.deepEqual(await g({ note: 37 }), [404, 'pad_unbekannt']);
  assert.deepEqual(await g({ note: 300 }), [400, 'ausserhalb_bereich']);
  assert.deepEqual(await g({ note: 36, vel: 0 }), [400, 'ausserhalb_bereich']);
  assert.deepEqual(await g({ note: 36, vel: 200 }), [400, 'ausserhalb_bereich']);
  assert.deepEqual(await g({ note: 36, vel: 'laut' }), [400, 'argument_ungueltig']);
  assert.deepEqual(await g({ strom: 9, note: 36 }), [400, 'argument_ungueltig']);
  s.setzeKiAus(true);
  assert.deepEqual(await g({ note: 36 }), [409, 'ki_gestoppt']);
  assert.equal(s.gesendet.length, 0);
});
