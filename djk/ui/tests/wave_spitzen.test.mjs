// Wave Editor mini data routes: GET /wave/spitzen (min/max columns) and GET /wave/nulldurchgang (zero crossing snap), plus the pure column function.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { waveBereich } from '../areas/wave/routes.ts';
import { spaltenVon } from '../wave/spitzen.ts';
import { baueKatalog } from './support/catalog.mjs';
import { pruefKontext } from './support/proj_context.mjs';
import { tmpOrdner } from './support/project.mjs';

const ok = { status: 3, grund: '' };
const SR = 48000;
const ton = (frames, wert) => { const f = new Float32Array(frames * 2); for (let i = 0; i < frames; i++) { f[2 * i] = wert(i); f[2 * i + 1] = wert(i); } return f; };
const f32sha = (daten) => crypto.createHash('sha256').update(Buffer.from(daten.buffer)).digest('hex');
const lies32 = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const lieseWav = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset + 58, b.byteOffset + b.length)); };

/** A project with one audio track, the decoded audio of `daten` in the decode cache and a clip of it at beat 0 (1 s = 2 beats at 120 bpm). */
async function bereit(t, daten = ton(SR, (i) => i / SR)) {
  const k = pruefKontext();
  k.regel = () => ok;
  const d = tmpOrdner(t, 'djk-wave-');
  const sha = f32sha(daten);
  const quellDatei = path.join(d, 'quelle.wav');
  fs.writeFileSync(quellDatei, 'x');                              // the catalog needs an existing path; the audio itself is in the decode cache
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'sample', sha, pfad: quellDatei, dauer_s: daten.length / 2 / SR }]);
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30, katalog });
  t.after(() => b.sitzung.schliesse());
  const kits = path.join(d, 'kits');
  fs.mkdirSync(kits);
  const w = waveBereich(k, { zugang: b.zugang, kits, erlaubt: () => [{ name: 'd', pfad: fs.realpathSync(d) }], dekodiere: async (p) => lies32(p) });
  const s = b.sitzung;
  await s.neu('W', 'andreas');
  s.ereignis('/uhr', { beat: 0, bpm: 120 });
  fs.mkdirSync(path.join(d, 'arr', 'audio'), { recursive: true });
  fs.writeFileSync(path.join(d, 'arr', 'audio', `${sha}.f32`), Buffer.from(daten.buffer));
  const rev = () => s.aktuell().j.projekt.rev;
  await s.aendern({ rev: rev(), label: 'Spur', befehle: [{ befehl: 'spur_neu', art: 'audio', name: 'a' }] }, 'andreas');
  const spurId = s.aktuell().j.projekt.spuren[0].id;
  const r = await s.aendern({ rev: rev(), label: 'Clip', befehle: [{ befehl: 'clip_neu', spur_id: spurId, art: 'audio', start_beat: 0, laenge_beats: 2, sha256: sha, name: 'loop' }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const clip = () => s.aktuell().j.projekt.spuren[0].clips[0];
  // the routes of both areas behind one server
  const routen = [...b.routen(), ...w.routen()];
  const srv = http.createServer((q, a) => {
    const url = new URL(q.url, 'http://x');
    const r = routen.find((x) => (x.methode === '*' || x.methode === q.method) && (typeof x.pfad === 'string' ? x.pfad === url.pathname : Array.isArray(x.pfad) ? x.pfad.includes(url.pathname) : x.pfad(url.pathname)));
    if (!r) { a.writeHead(404).end('{}'); return; }
    Promise.resolve(r.handler(q, a, url)).catch((e) => { a.writeHead(500).end(String(e)); });
  });
  await new Promise((ok2) => srv.listen(0, '127.0.0.1', ok2));
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.address().port}`;
  const ruf = async (m, p, body, kopf = {}) => {
    const x = await fetch(url + p, m === 'GET' ? { headers: kopf } : { method: 'POST', headers: { 'content-type': 'application/json', ...kopf }, body: JSON.stringify(body ?? {}) });
    const text = await x.text();
    return { code: x.status, j: text && x.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, kopf: x.headers };
  };
  return { k, d, b, s, w, kits, url, ruf, sha, rev, spurId, clip, daten };
}

test('spaltenVon: min and max per column over both channels, a tiny range takes single frames, bad ranges and counts are refused', () => {
  const d = new Float32Array(16);                      // 8 frames: L = frame index / 10, R = -L / 2
  for (let i = 0; i < 8; i++) { d[2 * i] = i / 10; d[2 * i + 1] = -i / 20; }
  const s = spaltenVon(d, 0, 8, 2);
  assert.deepEqual(s.min, [-0.15, -0.35]);
  assert.deepEqual(s.max, [0.3, 0.7]);
  const eng = spaltenVon(d, 2, 4, 6);                  // more columns than frames: every column reads the frame it falls on
  assert.equal(eng.min.length, 6);
  assert.ok(eng.max.every((x) => x === 0.2 || x === 0.3), JSON.stringify(eng.max));
  assert.throws(() => spaltenVon(d, 0, 9, 2), (e) => e.grund === 'bereich_ausserhalb');
  assert.throws(() => spaltenVon(d, 4, 4, 2), (e) => e.grund === 'bereich_ausserhalb');
  assert.throws(() => spaltenVon(d, 0, 8, 0), (e) => e.grund === 'argument_ungueltig');
  assert.throws(() => spaltenVon(d, 0, 8, 4097), (e) => e.grund === 'argument_ungueltig');
});

test('GET /wave/spitzen: columns of a clip, the whole buffer by default; a file source and bad numbers are refused', async (t) => {
  const e = await bereit(t, ton(SR, (i) => (i < SR / 2 ? 0.5 : -0.25)));
  const r = await e.ruf('GET', `/wave/spitzen?clip_id=${e.clip().id}&n=4`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.frames, r.j.von, r.j.bis, r.j.n], [SR, 0, SR, 4]);
  assert.deepEqual(r.j.max, [0.5, 0.5, -0.25, -0.25]);
  assert.deepEqual(r.j.min, [0.5, 0.5, -0.25, -0.25]);
  const teil = await e.ruf('GET', `/wave/spitzen?clip_id=${e.clip().id}&von=${SR / 2 - 100}&bis=${SR / 2 + 100}&n=2`);
  assert.deepEqual([teil.j.min, teil.j.max], [[0.5, -0.25], [0.5, -0.25]], 'the range around the step: one column each side');
  assert.equal((await e.ruf('GET', `/wave/spitzen?clip_id=${e.clip().id}`)).j.fehler, 'argument_ungueltig', 'n is required');
  assert.equal((await e.ruf('GET', `/wave/spitzen?clip_id=${e.clip().id}&n=4&bis=${SR + 1}`)).j.fehler, 'bereich_ausserhalb');
  assert.equal((await e.ruf('GET', '/wave/spitzen?n=4')).j.fehler, 'argument_ungueltig', 'clip_id only: no file of this computer');
  assert.equal((await e.ruf('GET', `/wave/spitzen?pfad=${encodeURIComponent(path.join(e.d, 'quelle.wav'))}&n=4`)).j.fehler, 'argument_ungueltig');
  assert.equal((await e.ruf('GET', '/wave/spitzen?clip_id=nope&n=4')).j.fehler, 'clip_unbekannt');
});

test('GET /wave/nulldurchgang: every frame snaps to the zero crossing in reach, none in reach leaves it', async (t) => {
  const e = await bereit(t, ton(SR, (i) => Math.sin(2 * Math.PI * 100 * (i + 0.5) / SR)));   // 100 Hz: a crossing every 240 frames
  const r = await e.ruf('GET', `/wave/nulldurchgang?clip_id=${e.clip().id}&frames=1000,5000&radius=480`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.frames.length, 2);
  for (const [i, f] of [1000, 5000].entries()) {
    const k = r.j.frames[i];
    assert.ok(Math.abs(k - f) <= 120, `${f} -> ${k}`);
    assert.ok(Math.abs(k % 240) <= 1 || Math.abs((k % 240) - 240) <= 1, `${k} lies at a crossing`);
  }
  const stumm = await e.ruf('GET', `/wave/nulldurchgang?clip_id=${e.clip().id}&frames=${SR + 1}`);
  assert.equal(stumm.j.fehler, 'argument_ungueltig');
  assert.equal((await e.ruf('GET', `/wave/nulldurchgang?clip_id=${e.clip().id}&frames=`)).j.fehler, 'argument_ungueltig');
});
