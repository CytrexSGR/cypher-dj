// Wave edit core, the routes (design docs/wave-editor-design.md §3.3): ops on a clip are one history step and undo gives the clip back byte for byte,
// a range becomes a clip by offset (nothing rendered) or pads of a kit with names, a file source works, /proj/aendern refuses clip_bearbeiten.
// Mock core context, a real project session, the routes served by a small http server of this file. No sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { waveBereich } from '../areas/wave/routes.ts';
import { wendeMusterAn } from '../project/pattern_clip.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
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

test('lies: frames, seconds, peak and loudness of a clip; an unknown clip and a missing decode are refused', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('GET', `/wave/lies?clip_id=${e.clip().id}`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.frames, SR);
  assert.equal(r.j.sekunden, 1);
  assert.ok(Math.abs(r.j.spitze_db - 20 * Math.log10(1 - 1 / SR)) < 0.01, String(r.j.spitze_db));
  assert.match(r.j.text, /48000 frames/);
  const weg = await e.ruf('GET', '/wave/lies?clip_id=gibt-es-nicht');
  assert.deepEqual([weg.code, weg.j.fehler], [404, 'clip_unbekannt']);
  const zwei = await e.ruf('GET', `/wave/lies?clip_id=${e.clip().id}&sha=${e.sha}`);
  assert.deepEqual([zwei.code, zwei.j.fehler], [400, 'argument_ungueltig']);
  const ohne = await e.ruf('GET', `/wave/lies?sha=${'a'.repeat(64)}`);
  assert.deepEqual([ohne.code, ohne.j.fehler], [409, 'audio_fehlt']);
});

test('vorhoer: a WAV of the range, at most 60 s', async (t) => {
  const e = await bereit(t);
  const x = await fetch(`${e.url}/wave/vorhoer?clip_id=${e.clip().id}&von=100&bis=300`);
  assert.equal(x.status, 200);
  assert.equal(x.headers.get('content-type'), 'audio/wav');
  const b = Buffer.from(await x.arrayBuffer());
  assert.equal(b.length, 58 + 200 * 8);
  assert.equal(b.toString('latin1', 0, 4), 'RIFF');
  const f = new Float32Array(b.buffer.slice(b.byteOffset + 58, b.byteOffset + b.length));
  assert.ok(Math.abs(f[0] - 100 / SR) < 1e-6);
  const zu = await e.ruf('GET', `/wave/vorhoer?clip_id=${e.clip().id}&von=300&bis=100`);
  assert.equal(zu.code, 422, JSON.stringify(zu.j));
});

test('anwenden: gain and reverse are one history step each, undo gives the clip back byte for byte', async (t) => {
  const e = await bereit(t);
  const vorher = JSON.stringify(e.clip());
  const rev0 = e.rev();
  const r = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: e.clip().id, ops: [{ op: 'gain', db: -6.0206 }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.rev, rev0 + 1, 'one history step');
  assert.equal(r.j.frames, SR);
  const c = e.clip();
  assert.equal(c.bearbeitung.original.sha256, e.sha);
  assert.equal(c.bearbeitung.ops.length, 1);
  assert.notEqual(c.quelle.sha256, e.sha, 'the clip plays the derivative now');
  const wav = lieseWav(c.quelle.pfad_hinweis);
  assert.equal(wav.length, SR * 2);
  assert.ok(Math.abs(wav[2 * 24000] - 0.5 * 0.5) < 1e-4, `sample 24000 is half of 0.5: ${wav[2 * 24000]}`);
  assert.ok(c.quelle.pfad_hinweis.includes(`${path.sep}edits${path.sep}edit-`), c.quelle.pfad_hinweis);
  // the second op appends: reverse
  const r2 = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: c.id, ops: [{ op: 'umkehren' }] });
  assert.equal(r2.code, 200, JSON.stringify(r2.j));
  assert.equal(e.clip().bearbeitung.ops.length, 2);
  // undo twice: the clip is as it was, byte for byte
  const u1 = await e.s.umkehr('undo', { rev: e.rev() }, 'andreas'), u2 = await e.s.umkehr('undo', { rev: e.rev() }, 'andreas');
  assert.equal(u1.code, 200, JSON.stringify(u1.j));
  assert.equal(u2.code, 200, JSON.stringify(u2.j));
  assert.equal(JSON.stringify(e.clip()), vorher);
});

test('anwenden: trim shortens the clip, the window follows the material', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: e.clip().id, ops: [{ op: 'trim', bereich: { von: 24000, bis: 48000 } }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.frames, 24000);
  const c = e.clip();
  assert.equal(c.offset_s, 0, 'the window is the whole new buffer');
  assert.ok(Math.abs(c.laenge_beats - 1) < 1e-6, `0.5 s at 120 bpm is 1 beat: ${c.laenge_beats}`);
  const wav = lieseWav(c.quelle.pfad_hinweis);
  assert.equal(wav.length / 2, 24000);
  assert.ok(Math.abs(wav[0] - 0.5) < 1e-6);
});

test('anwenden: same ops give the same file (content-named), ersetzen [] goes back to the original', async (t) => {
  const e = await bereit(t);
  const ops = [{ op: 'fade', richtung: 'aus', kurve: 'equal_power', bereich: { von: 40000, bis: 48000 } }];
  const a1 = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: e.clip().id, ops });
  assert.equal(a1.code, 200, JSON.stringify(a1.j));
  const p1 = e.clip().quelle.pfad_hinweis;
  const sha1 = e.clip().quelle.sha256;
  const a2 = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: e.clip().id, ops: [], modus: 'ersetzen' });
  assert.equal(a2.code, 200, JSON.stringify(a2.j));
  assert.equal(e.clip().quelle.sha256, e.sha);
  assert.equal(e.clip().bearbeitung, undefined, 'back to the original: no edit record');
  const r = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: e.clip().id, ops });
  assert.equal(r.code, 200);
  assert.equal(e.clip().quelle.pfad_hinweis, p1, 'same file name');
  assert.equal(e.clip().quelle.sha256, sha1);
  assert.equal(fs.readdirSync(path.join(path.dirname(p1))).filter((n) => n.endsWith('.wav')).length, 1, 'one file, not two');
});

test('anwenden: refusals (stale rev, unknown field, bad op, warped clip, stop Cypher)', async (t) => {
  const e = await bereit(t);
  const id = e.clip().id;
  const alt = await e.ruf('POST', '/wave/anwenden', { rev: e.rev() - 1, clip_id: id, ops: [{ op: 'gain', db: 1 }] });
  assert.deepEqual([alt.code, alt.j.fehler], [409, 'rev_veraltet']);
  const feld = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: id, ops: [{ op: 'gain', db: 1 }], bla: 1 });
  assert.deepEqual([feld.code, feld.j.fehler], [400, 'argument_unbekannt']);
  const schlecht = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: id, ops: [{ op: 'hall' }] });
  assert.equal(schlecht.code, 400, JSON.stringify(schlecht.j));
  const leer = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: id, ops: [] });
  assert.equal(leer.code, 400, 'an empty list is only allowed for modus ersetzen');
  e.k.ki = true;
  e.k.quelle = () => 'cypher';
  const ki = await e.ruf('POST', '/wave/anwenden', { rev: e.rev(), clip_id: id, ops: [{ op: 'gain', db: 1 }] }, { 'x-djk-quelle': 'cypher' });
  e.k.ki = false; e.k.quelle = () => 'andreas';
  assert.deepEqual([ki.code, ki.j.fehler], [409, 'ki_gestoppt']);
  assert.equal(e.clip().bearbeitung, undefined, 'nothing changed');
});

test('/proj/aendern refuses clip_bearbeiten (server only)', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('POST', '/proj/aendern', { rev: e.rev(), label: 'x', befehle: [{ befehl: 'clip_bearbeiten', clip_id: e.clip().id, quelle: { sha256: e.sha, pfad_hinweis: '' }, bearbeitung: null, offset_s: 0, laenge_beats: 2 }] });
  assert.deepEqual([r.code, r.j.fehler], [403, 'nur_server'], JSON.stringify(r.j));
});

test('bereich_clip: a range becomes a clip by offset, nothing is rendered; an overlap is refused', async (t) => {
  const e = await bereit(t);
  const rev0 = e.rev();
  const r = await e.ruf('POST', '/wave/bereich_clip', { rev: e.rev(), clip_id: e.clip().id, bereich: { von: 24000, bis: 36000 }, start_beat: 4, name: 'mitte' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.rev, rev0 + 1);
  const clips = e.s.aktuell().j.projekt.spuren[0].clips;
  assert.equal(clips.length, 2);
  const neu = clips.find((c) => c.id === r.j.clip_id);
  assert.equal(neu.offset_s, 0.5);
  assert.equal(neu.start_beat, 4);
  assert.ok(Math.abs(neu.laenge_beats - 0.5) < 1e-6, `0.25 s is half a beat: ${neu.laenge_beats}`);
  assert.equal(neu.quelle.sha256, e.sha, 'the same source, no copy');
  assert.equal(neu.name, 'mitte');
  const dopp = await e.ruf('POST', '/wave/bereich_clip', { rev: e.rev(), clip_id: e.clip().id, bereich: { von: 0, bis: 48000 }, start_beat: 4.2 });
  assert.deepEqual([dopp.code, dopp.j.fehler], [409, 'ueberlappung']);
  const raus = await e.ruf('POST', '/wave/bereich_clip', { rev: e.rev(), clip_id: e.clip().id, bereich: { von: 0, bis: 48001 }, start_beat: 10 });
  assert.equal(raus.code, 422, JSON.stringify(raus.j));
});

test('bereich_clip: a file source (pfad) needs spur_id and start_beat and keeps the file as the source', async (t) => {
  const e = await bereit(t);
  const datei = path.join(e.d, 'fremd.f32');
  fs.writeFileSync(datei, Buffer.from(ton(4800, () => 0.1).buffer));
  const ohne = await e.ruf('POST', '/wave/bereich_clip', { rev: e.rev(), pfad: datei, bereich: { von: 0, bis: 2400 } });
  assert.deepEqual([ohne.code, ohne.j.fehler], [400, 'argument_ungueltig']);
  const r = await e.ruf('POST', '/wave/bereich_clip', { rev: e.rev(), pfad: datei, bereich: { von: 480, bis: 960 }, spur_id: e.spurId, start_beat: 8 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const neu = e.s.aktuell().j.projekt.spuren[0].clips.find((c) => c.id === r.j.clip_id);
  assert.equal(neu.offset_s, 0.01);
  assert.equal(neu.quelle.pfad_hinweis, fs.realpathSync(datei));
  assert.equal(neu.quelle.sha256, crypto.createHash('sha256').update(fs.readFileSync(datei)).digest('hex'));
  const aus = await e.ruf('POST', '/wave/bereich_clip', { rev: e.rev(), pfad: '/etc/passwd', bereich: { von: 0, bis: 2 }, spur_id: e.spurId, start_beat: 20 });
  assert.deepEqual([aus.code, aus.j.fehler], [403, 'pfad_ausserhalb']);
});

test('bereich_kit neu: slices become pads with names from words; a repeated word is numbered; the values are the slices', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'worte',
    scheiben: [{ von: 0, bis: 1000, name: 'stay' }, { von: 1000, bis: 3000, name: "Don't" }, { von: 3000, bis: 3500, name: 'stay' }, { von: 4000, bis: 4100 }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.klaenge.map((x) => x.name), ['stay:0', 'dont:0', 'stay:1', 't04:0']);
  const j = JSON.parse(fs.readFileSync(path.join(e.kits, 'worte', 'kit.json'), 'utf8'));
  assert.deepEqual(j.klaenge.map((x) => [x.name, x.frames]), [['stay:0', 1000], ['dont:0', 2000], ['stay:1', 500], ['t04:0', 100]]);
  const erster = lies32(path.join(e.kits, 'worte', j.klaenge[1].datei));
  assert.ok(Math.abs(erster[0] - 1000 / SR) < 1e-6, 'the second pad starts at frame 1000 of the source');
  const doppelt = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'worte', scheiben: [{ von: 0, bis: 100 }] });
  assert.equal(doppelt.code, 409, JSON.stringify(doppelt.j));
});

test('bereich_kit with ops: the ops are counted in the slice', async (t) => {
  const e = await bereit(t, ton(2000, () => 0.5));
  const r = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'laut', ops: [{ op: 'gain', db: -6.0206 }], scheiben: [{ von: 0, bis: 1000, name: 'x' }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const j = JSON.parse(fs.readFileSync(path.join(e.kits, 'laut', 'kit.json'), 'utf8'));
  const f = lies32(path.join(e.kits, 'laut', j.klaenge[0].datei));
  assert.ok(Math.abs(f[10] - 0.25) < 1e-4, String(f[10]));
});

test('bereich_kit kit: the sounds go into a copy; the original stays; a taken note is refused', async (t) => {
  const e = await bereit(t);
  const basis = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'basis', scheiben: [{ von: 0, bis: 500, name: 'kick' }, { von: 500, bis: 1000, name: 'snare' }] });
  assert.equal(basis.code, 200, JSON.stringify(basis.j));
  const vorher = fs.readFileSync(path.join(e.kits, 'basis', 'kit.json'), 'utf8');
  const r = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, kit: 'basis', scheiben: [{ von: 2000, bis: 2500, name: 'hat' }, { von: 2500, bis: 2600, name: 'kick' }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.notEqual(r.j.kit, 'basis', 'a copy');
  assert.equal(fs.readFileSync(path.join(e.kits, 'basis', 'kit.json'), 'utf8'), vorher, 'the original kit is untouched');
  const j = JSON.parse(fs.readFileSync(path.join(e.kits, r.j.kit, 'kit.json'), 'utf8'));
  assert.deepEqual(j.klaenge.map((x) => x.name), ['kick:0', 'snare:0', 'hat:0', 'kick:1']);
  assert.deepEqual(j.klaenge.map((x) => x.note), [36, 37, 38, 39]);
  const belegt = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, kit: 'basis', ton_ab: 37, scheiben: [{ von: 0, bis: 100 }] });
  assert.deepEqual([belegt.code, belegt.j.fehler], [409, 'ton_belegt']);
});

test('bereich_kit: a pad name is found by a Strudel pattern (Befund 18)', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'satz', scheiben: [{ von: 0, bis: 500, name: 'stay' }, { von: 500, bis: 900, name: 'dont' }, { von: 900, bis: 1200, name: 'stay' }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const klaenge = JSON.parse(fs.readFileSync(path.join(e.kits, 'satz', 'kit.json'), 'utf8')).klaenge.map((k) => ({ note: k.note, name: k.name }));
  const erg = musterZuEreignissen({ code: 's("stay ~ dont stay:1")', takte: 1 });
  assert.ok(erg.ok, JSON.stringify(erg));
  const spur = { id: 's1', art: 'instrument', geraet: { art: 'intern', name: 'kit', kit: 'satz' } };
  const m = wendeMusterAn(erg, spur, klaenge, 'satz', () => 0);
  assert.ok(!('grund' in m), JSON.stringify(m));
  assert.deepEqual(m.noten.map((n) => n.ton).sort((x, y) => x - y), [36, 37, 38]);
});
