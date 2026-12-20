// POST /wave/riser (riser sampler, task 9): the production tool. A riser clip is rendered from a range of a clip and placed so that it ENDS on the word beat.
// A real project session behind a small http server; a test that needs hall_render skips when it is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { waveBereich } from '../areas/wave/routes.ts';
import { hallRenderPfad } from '../wave/programme.ts';
import { verbLaengeS } from '../riser/model.ts';
import { baueKatalog } from './support/catalog.mjs';
import { pruefKontext } from './support/proj_context.mjs';
import { tmpOrdner } from './support/project.mjs';
import { lieseWav } from './support/wave_ext_environment.mjs';

const ohneHall = fs.existsSync(hallRenderPfad()) ? false : 'hall_render is not built (djk/instruments/install.sh hall_render)';
const ok = { status: 3, grund: '' };
const SR = 48000;
const wort = () => {
  const f = new Float32Array(3 * SR * 2);
  for (let i = SR / 2; i < SR; i++) { const v = 0.5 * Math.sin(2 * Math.PI * 220 * i / SR) * Math.exp(-(i - SR / 2) / 20000); f[2 * i] = v; f[2 * i + 1] = v; }
  return f;
};
const f32sha = (daten) => crypto.createHash('sha256').update(Buffer.from(daten.buffer)).digest('hex');
const lies32 = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

/** A project at 120 BPM with one audio clip (a decaying tone at 0.5 s) on track 1 and the wave routes behind a server. */
async function bereit(t) {
  const daten = wort();
  const k = pruefKontext();
  k.regel = () => ok;
  const d = tmpOrdner(t, 'djk-wave-riser-');
  const sha = f32sha(daten);
  const quellDatei = path.join(d, 'quelle.wav');
  fs.writeFileSync(quellDatei, 'x');
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'sample', sha, pfad: quellDatei, dauer_s: 3 }]);
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30, katalog });
  t.after(() => b.sitzung.schliesse());
  const kits = path.join(d, 'kits');
  fs.mkdirSync(kits);
  const w = waveBereich(k, { zugang: b.zugang, kits, erlaubt: () => [{ name: 'd', pfad: fs.realpathSync(d) }], dekodiere: async (p) => lies32(p) });
  const s = b.sitzung;
  await s.neu('R', 'andreas');
  s.ereignis('/uhr', { beat: 0, bpm: 120 });
  fs.mkdirSync(path.join(d, 'arr', 'audio'), { recursive: true });
  fs.writeFileSync(path.join(d, 'arr', 'audio', `${sha}.f32`), Buffer.from(daten.buffer));
  const rev = () => s.aktuell().j.projekt.rev;
  await s.aendern({ rev: rev(), label: 'Spur', befehle: [{ befehl: 'spur_neu', art: 'audio', name: 'a' }] }, 'andreas');
  const spurId = s.aktuell().j.projekt.spuren[0].id;
  const r = await s.aendern({ rev: rev(), label: 'Clip', befehle: [{ befehl: 'clip_neu', spur_id: spurId, art: 'audio', start_beat: 0, laenge_beats: 6, sha256: sha, name: 'rede' }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const clips = () => s.aktuell().j.projekt.spuren[0].clips;
  const routen = [...b.routen(), ...w.routen()];
  const srv = http.createServer((q, a) => {
    const url = new URL(q.url, 'http://x');
    const r2 = routen.find((x) => (x.methode === '*' || x.methode === q.method) && (typeof x.pfad === 'string' ? x.pfad === url.pathname : Array.isArray(x.pfad) ? x.pfad.includes(url.pathname) : x.pfad(url.pathname)));
    if (!r2) { a.writeHead(404).end('{}'); return; }
    Promise.resolve(r2.handler(q, a, url)).catch((e) => { a.writeHead(500).end(String(e)); });
  });
  await new Promise((ok2) => srv.listen(0, '127.0.0.1', ok2));
  t.after(() => srv.close());
  const url = `http://127.0.0.1:${srv.address().port}`;
  const ruf = async (m, p, body) => {
    const x = await fetch(url + p, m === 'GET' ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const text = await x.text();
    return { code: x.status, j: text && x.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  };
  return { d, s, ruf, rev, clips, clip: () => clips()[0] };
}
const EIN = { art: 'verb', menge: 0.5, charakter: 'voll', bewegung: false, raster: '1/16', gefuehl: 'gerade', mix: 0.7 };
const WORT = { von: 24000, bis: 48000 };

test('riser: a Pre-Verb riser at 120 BPM ends exactly on the word beat, one undo step', { skip: ohneHall }, async (t) => {
  const e = await bereit(t);
  const rev0 = e.rev(), vorher = JSON.stringify(e.clips());
  const r = await e.ruf('POST', '/wave/riser', { rev: rev0, clip_id: e.clip().id, bereich: WORT, wort_beat: 16, einstellung: EIN });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const sek = verbLaengeS(0.5);
  assert.ok(Math.abs(r.j.laenge_beats - sek * 2) < 0.01, `L = ${sek * 2} beats, got ${r.j.laenge_beats}`);
  assert.ok(Math.abs(r.j.start_beat - (16 - 4.66)) < 0.01, `start ${r.j.start_beat}`);
  assert.ok(Math.abs(r.j.start_beat + r.j.laenge_beats - 16) < 1e-9, 'it ends on the word beat');
  assert.equal(r.j.frames, Math.round(sek * SR));
  assert.equal(r.j.rev, rev0 + 1);
  assert.match(r.j.sha256, /^[0-9a-f]{64}$/);
  assert.equal(r.j.spur_id, e.s.aktuell().j.projekt.spuren[0].id, 'default track: the one of the source clip');
  const neu = e.clips().find((c) => c.id === r.j.clip_id);
  assert.equal(neu.start_beat, r.j.start_beat);
  assert.equal(neu.laenge_beats, r.j.laenge_beats);
  const wav = lieseWav(neu.quelle.pfad_hinweis);
  assert.equal(wav.length / 2, r.j.frames);
  assert.ok(wav.some((v) => Math.abs(v) > 1e-4), 'the riser is not silent');
  const u = await e.s.umkehr('undo', { rev: e.rev() }, 'andreas');
  assert.equal(u.code, 200, JSON.stringify(u.j));
  assert.equal(JSON.stringify(e.clips()), vorher, 'undo removes the clip and nothing else');
});

test('riser: the tempo is the tempo map at the word beat', { skip: ohneHall }, async (t) => {
  const e = await bereit(t);
  const x = await e.s.aendern({ rev: e.rev(), label: 'map', befehle: [{ befehl: 'tempo_karte_setzen', eintraege: [{ beat: 8, bpm: 60 }] }] }, 'andreas');
  assert.equal(x.code, 200, JSON.stringify(x.j));
  const r = await e.ruf('POST', '/wave/riser', { rev: e.rev(), clip_id: e.clip().id, bereich: WORT, wort_beat: 16, einstellung: { ...EIN, menge: 0.25 } });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.ok(Math.abs(r.j.laenge_beats - verbLaengeS(0.25)) < 0.01, `1.24 s at 60 BPM are 1.24 beats, got ${r.j.laenge_beats}`);
  assert.ok(Math.abs(r.j.start_beat + r.j.laenge_beats - 16) < 1e-9);
});

test('riser: kein_platz_vorne when the riser would start before beat 0, nothing is written', { skip: ohneHall }, async (t) => {
  const e = await bereit(t);
  const rev0 = e.rev();
  const r = await e.ruf('POST', '/wave/riser', { rev: rev0, clip_id: e.clip().id, bereich: WORT, wort_beat: 2, einstellung: { ...EIN, menge: 1 } });
  assert.deepEqual([r.code, r.j.fehler], [422, 'kein_platz_vorne'], JSON.stringify(r.j));
  assert.equal(e.rev(), rev0);
  assert.equal(e.clips().length, 1);
});

test('riser: an overlap with a clip is 409 ueberlappung and names the clip', { skip: ohneHall }, async (t) => {
  const e = await bereit(t);
  const eins = await e.ruf('POST', '/wave/riser', { rev: e.rev(), clip_id: e.clip().id, bereich: WORT, wort_beat: 16, einstellung: EIN });
  assert.equal(eins.code, 200, JSON.stringify(eins.j));
  const zwei = await e.ruf('POST', '/wave/riser', { rev: e.rev(), clip_id: e.clip().id, bereich: WORT, wort_beat: 17, einstellung: EIN });
  assert.deepEqual([zwei.code, zwei.j.fehler], [409, 'ueberlappung'], JSON.stringify(zwei.j));
  assert.ok(zwei.j.text.includes(eins.j.clip_id), 'the text names the clip in the way');
  assert.equal(e.clips().length, 2);
});

test('riser: a range under 20 ms is 422 bereich_zu_kurz; a stale rev, an unknown key and a bad setting are refused', async (t) => {
  const e = await bereit(t);
  const kurz = await e.ruf('POST', '/wave/riser', { rev: e.rev(), clip_id: e.clip().id, bereich: { von: 24000, bis: 24500 }, wort_beat: 16, einstellung: EIN });
  assert.deepEqual([kurz.code, kurz.j.fehler], [422, 'bereich_zu_kurz'], JSON.stringify(kurz.j));
  const alt = await e.ruf('POST', '/wave/riser', { rev: e.rev() - 1, clip_id: e.clip().id, bereich: WORT, wort_beat: 16 });
  assert.deepEqual([alt.code, alt.j.fehler], [409, 'rev_veraltet'], JSON.stringify(alt.j));
  const schluessel = await e.ruf('POST', '/wave/riser', { rev: e.rev(), clip_id: e.clip().id, bereich: WORT, wort_beat: 16, quatsch: 1 });
  assert.deepEqual([schluessel.code, schluessel.j.fehler], [400, 'argument_unbekannt'], JSON.stringify(schluessel.j));
  const beat = await e.ruf('POST', '/wave/riser', { rev: e.rev(), clip_id: e.clip().id, bereich: WORT, wort_beat: -1 });
  assert.deepEqual([beat.code, beat.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(beat.j));
  const bad = await e.ruf('POST', '/wave/riser', { rev: e.rev(), clip_id: e.clip().id, bereich: WORT, wort_beat: 16, einstellung: { menge: 2 } });
  assert.deepEqual([bad.code, bad.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(bad.j));
  assert.equal(e.clips().length, 1);
});
