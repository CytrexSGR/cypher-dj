// A project with one audio clip and the wave routes behind a small http server, for the tests of Wave Editor extended (same set-up as wave_routes.test.mjs).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { projBereich } from '../../areas/proj/area.ts';
import { waveBereich } from '../../areas/wave/routes.ts';
import { baueKatalog } from './catalog.mjs';
import { pruefKontext } from './proj_context.mjs';
import { tmpOrdner } from './project.mjs';

const ok = { status: 3, grund: '' };
export const SR = 48000;
export const ton = (frames, wert) => { const f = new Float32Array(frames * 2); for (let i = 0; i < frames; i++) { f[2 * i] = wert(i); f[2 * i + 1] = wert(i); } return f; };
export const f32sha = (daten) => crypto.createHash('sha256').update(Buffer.from(daten.buffer)).digest('hex');
export const lies32 = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
export const lieseWav = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset + 58, b.byteOffset + b.length)); };

/** A project with one audio track, the decoded audio of `daten` in the decode cache and a clip of it at `startBeat` (1 s = 2 beats at 120 bpm), as long as the audio. */
export async function bereit(t, daten = ton(SR, (i) => i / SR), startBeat = 0) {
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
  const r = await s.aendern({ rev: rev(), label: 'Clip', befehle: [{ befehl: 'clip_neu', spur_id: spurId, art: 'audio', start_beat: startBeat, laenge_beats: daten.length / 2 / SR * 2, sha256: sha, name: 'loop' }] }, 'andreas');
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
    const roh = Buffer.from(await x.arrayBuffer()), text = roh.toString('utf8');
    return { code: x.status, j: text && x.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, kopf: x.headers, roh };
  };
  return { k, d, b, s, w, kits, url, ruf, sha, rev, spurId, clip, daten };
}
