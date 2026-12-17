// Strudel machine W4-B: /wave/bereich_kit with a rack pad as the target ("to rack pad"): the slices of an audio file go onto consecutive pads of the
// stream's running kit, in place and live (the same writer as POST /rack/pad_setzen, one undo step each). Temp folders only, no studio, no core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { waveBereich } from '../areas/wave/routes.ts';
import { rackBereich } from '../areas/rack/area.ts';
import { schreibeKit, tmpOrdner } from './support/kit_build.mjs';

const SR = 48000;
const lies32 = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

async function stapel(t, { ki = false, ohneRack = false } = {}) {
  const d = tmpOrdner(t, 'wave-pad-');
  const kits = path.join(d, 'kits'), muster = path.join(d, 'muster'), quellen = path.join(d, 'quellen');
  for (const x of [kits, muster, quellen]) fs.mkdirSync(x);
  fs.writeFileSync(path.join(muster, 'kit_ziel'), 'kit:techno\n');
  schreibeKit(path.join(kits, 'techno'), { noten: [36, 38], frames: 480 });
  // one second of a ramp: frame i holds i / SR on both channels, so a slice is recognisable by its first value
  const rampe = new Float32Array(SR * 2);
  for (let i = 0; i < SR; i++) { rampe[2 * i] = i / SR; rampe[2 * i + 1] = i / SR; }
  const quelle = path.join(quellen, 'rampe.f32');
  fs.writeFileSync(quelle, Buffer.from(rampe.buffer));
  const gestoppt = { an: ki, quelle: 'andreas' };
  const ctx = { log: () => {}, quelle: () => gestoppt.quelle, kiGestoppt: () => gestoppt.an, sende: () => 1 };
  const rack = rackBereich(ctx, { kitsOrdner: kits, musterOrdner: () => muster, projekteWurzel: () => path.join(d, 'projekte') });
  const zugang = { offen: () => null, arbeitsordner: () => d };
  const w = waveBereich(ctx, { zugang, kits, erlaubt: () => [{ name: 'q', pfad: fs.realpathSync(quellen) }], dekodiere: async (p) => lies32(p), ...(ohneRack ? {} : { rack }) });
  const routen = w.routen();
  const srv = http.createServer((q, a) => {
    const url = new URL(q.url, 'http://x');
    const r = routen.find((x) => (x.methode === '*' || x.methode === q.method) && (typeof x.pfad === 'string' ? x.pfad === url.pathname : Array.isArray(x.pfad) ? x.pfad.includes(url.pathname) : x.pfad(url.pathname)));
    if (!r) { a.writeHead(404).end('{}'); return; }
    Promise.resolve(r.handler(q, a, url)).catch((e) => { a.writeHead(500).end(String(e)); });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.address().port}`;
  const post = async (body) => {
    const x = await fetch(`${url}/wave/bereich_kit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { code: x.status, j: await x.json() };
  };
  const kitJson = () => JSON.parse(fs.readFileSync(path.join(kits, 'techno', 'kit.json'), 'utf8'));
  return { d, kits, muster, quelle, post, kitJson, gestoppt };
}

test('a slice 0.5..0.75 of a file lands on note 40 of the running kit with the right frame count', async (t) => {
  const s = await stapel(t);
  const von = SR / 2, bis = (SR * 3) / 4;
  const r = await s.post({ quelle: { pfad: s.quelle }, scheiben: [{ von, bis, name: 'chop' }], pad: { note: 40 } });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.pads.map((p) => [p.note, p.frames]), [[40, bis - von]]);
  const k = s.kitJson().klaenge.find((x) => x.note === 40);
  assert.ok(k, 'note 40 is in kit.json');
  assert.equal(k.frames, bis - von);
  assert.match(k.name, /^chop:/);
  const roh = lies32(path.join(s.kits, 'techno', k.datei));
  assert.equal(roh.length / 2, bis - von);
  assert.ok(Math.abs(roh[0] - 0.5) < 1e-6, `the pad starts at the slice start (${roh[0]})`);
  assert.ok(Math.abs(roh[2 * 1000] - (von + 1000) / SR) < 1e-6, 'the audio is the slice, not something else');
  assert.equal(s.kitJson().klaenge.filter((x) => x.note === 36 || x.note === 38).length, 2, 'the other pads stay');
  assert.equal(fs.existsSync(path.join(s.kits, 'techno-pad')), false, 'no second kit is written: the kit is edited in place');
});

test('several slices go onto consecutive notes from the given note; every pad is its own undo step', async (t) => {
  const s = await stapel(t);
  const r = await s.post({ quelle: { pfad: s.quelle }, scheiben: [{ von: 0, bis: 1000 }, { von: 1000, bis: 3000 }, { von: 3000, bis: 4000 }], pad: { note: 50 } });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.pads.map((p) => [p.note, p.frames]), [[50, 1000], [51, 2000], [52, 1000]]);
  assert.deepEqual(s.kitJson().klaenge.map((x) => x.note), [36, 38, 50, 51, 52]);
});

test('a pad on a taken note replaces it and keeps its name unless the slice has one', async (t) => {
  const s = await stapel(t);
  const r = await s.post({ quelle: { pfad: s.quelle }, scheiben: [{ von: 0, bis: 600 }], pad: { note: 36 } });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const k = s.kitJson().klaenge.find((x) => x.note === 36);
  assert.equal(k.frames, 600);
  assert.equal(k.name, 'bd:36', 'the replaced pad keeps its name');
});

test('exactly one target: pad together with neu or kit, or none of them, is refused', async (t) => {
  const s = await stapel(t);
  const a = await s.post({ quelle: { pfad: s.quelle }, scheiben: [{ von: 0, bis: 100 }], pad: { note: 40 }, neu: 'x' });
  assert.equal(a.code, 400, JSON.stringify(a.j));
  const b = await s.post({ quelle: { pfad: s.quelle }, scheiben: [{ von: 0, bis: 100 }] });
  assert.equal(b.code, 400, JSON.stringify(b.j));
  assert.equal(s.kitJson().klaenge.length, 2, 'nothing was written');
});

test('bad pad targets: a note out of range, a slice that runs past the notes, an unknown field, a kit the stream does not play', async (t) => {
  const s = await stapel(t);
  const q = { quelle: { pfad: s.quelle } };
  assert.equal((await s.post({ ...q, scheiben: [{ von: 0, bis: 100 }], pad: { note: 256 } })).code, 400);
  assert.equal((await s.post({ ...q, scheiben: [{ von: 0, bis: 100 }, { von: 100, bis: 200 }], pad: { note: 255 } })).code, 400, 'the second slice would need note 256');
  assert.equal((await s.post({ ...q, scheiben: [{ von: 0, bis: 100 }], pad: { note: 40, vorhaben: 1 } })).code, 400);
  const fremd = await s.post({ ...q, scheiben: [{ von: 0, bis: 100 }], pad: { note: 40, kit: 'andere' } });
  assert.equal(fremd.code, 400, JSON.stringify(fremd.j));
  assert.equal((await s.post({ ...q, scheiben: [{ von: 0, bis: 100 }], pad: { note: 130 } })).code, 409, 'the stream has no extra kit for note 130');
  assert.equal(s.kitJson().klaenge.length, 2, 'nothing was written');
});

test('a slice that runs past the file is refused before any pad is written', async (t) => {
  const s = await stapel(t);
  const r = await s.post({ quelle: { pfad: s.quelle }, scheiben: [{ von: 0, bis: 100 }, { von: 0, bis: SR + 1 }], pad: { note: 40 } });
  assert.ok(r.code >= 400 && r.code < 500, JSON.stringify(r.j));
  assert.equal(s.kitJson().klaenge.length, 2, 'the first slice was not written either');
});

test('the AI stop holds a write to a pad for Cypher, not for Andreas', async (t) => {
  const s = await stapel(t);
  s.gestoppt.an = true;
  s.gestoppt.quelle = 'cypher';
  const q = { quelle: { pfad: s.quelle }, scheiben: [{ von: 0, bis: 100 }], pad: { note: 40 } };
  const nein = await s.post(q);
  assert.equal(nein.code, 409, JSON.stringify(nein.j));
  assert.equal(s.kitJson().klaenge.length, 2, 'nothing was written');
  s.gestoppt.quelle = 'andreas';
  assert.equal((await s.post(q)).code, 200);
});

test('without a rack the pad target is refused with a plain reason', async (t) => {
  const s = await stapel(t, { ohneRack: true });
  const r = await s.post({ quelle: { pfad: s.quelle }, scheiben: [{ von: 0, bis: 100 }], pad: { note: 40 } });
  assert.equal(r.code, 503, JSON.stringify(r.j));
  assert.equal(r.j.fehler ?? r.j.grund, 'rack_nicht_verfuegbar');
});
