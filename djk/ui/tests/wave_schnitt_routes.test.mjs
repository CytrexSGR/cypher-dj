// Wave Editor extended, the routes: markers of any audio (a speech file WITHOUT a transcript gets its words from one whisper run, Befund 17), slices from markers,
// the kit of a file in one pass with a pad per word, stutter, the waveform hull. The whisper run is a node stand-in (tests/support/worte_mock.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { projBereich } from '../areas/proj/area.ts';
import { waveBereich } from '../areas/wave/routes.ts';
import { WorteDienst } from '../sampler/worte_dienst.ts';
import { baueKatalog } from './support/catalog.mjs';
import { pruefKontext } from './support/proj_context.mjs';
import { tmpOrdner } from './support/project.mjs';

const ok = { status: 3, grund: '' };
const SR = 48000;
const SPRACHE = [['stay', 0.2, 0.6], ['inside', 0.8, 1.3], ['the', 1.5, 1.8], ['loop', 2.0, 2.6]];
const sprache = () => {
  const f = new Float32Array(3 * SR * 2);
  for (const [, von, bis] of SPRACHE) for (let i = Math.round(von * SR); i < Math.round(bis * SR); i++) { const v = 0.5 * Math.sin(2 * Math.PI * 220 * i / SR); f[2 * i] = v; f[2 * i + 1] = v; }
  return f;
};
const f32sha = (daten) => crypto.createHash('sha256').update(Buffer.from(daten.buffer)).digest('hex');
const lies32 = (p) => { const b = fs.readFileSync(p); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

/** A project with a clip of a speech-like audio (a tone per word) and the whisper stand-in in front of the transcript service. */
async function bereit(t, daten = sprache()) {
  const k = pruefKontext();
  k.regel = () => ok;
  const d = tmpOrdner(t, 'djk-wave-schnitt-');
  const sha = f32sha(daten);
  const quellDatei = path.join(d, 'quelle.wav');
  fs.writeFileSync(quellDatei, 'x');
  const katalog = baueKatalog(path.join(d, 'kat'), [{ n: 1, typ: 'sample', sha, pfad: quellDatei, dauer_s: daten.length / 2 / SR }]);
  const b = projBereich(k, { wurzel: path.join(d, 'projekte'), arbeitsordner: path.join(d, 'arr'), arrFristMs: 30, katalog });
  t.after(() => b.sitzung.schliesse());
  const kits = path.join(d, 'kits');
  fs.mkdirSync(kits);
  const prog = path.join(d, 'prog');
  fs.mkdirSync(prog);
  fs.copyFileSync(new URL('./support/worte_mock.mjs', import.meta.url), path.join(prog, 'worte_mock.mjs'));
  fs.writeFileSync(path.join(prog, 'worte.json'), JSON.stringify(SPRACHE.map(([wort, start, ende]) => ({ wort, start, ende }))));
  const starts = () => { try { return fs.readFileSync(path.join(prog, 'starts.log'), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
  const modus = (m) => fs.writeFileSync(path.join(prog, 'modus'), m);
  const worte = new WorteDienst(() => ({ python: 'python3', cwd: d, ordner: path.join(d, 'sampler'), programm: [process.execPath, path.join(prog, 'worte_mock.mjs')], fristMs: 5000, killMs: 200 }));
  t.after(() => worte.schliesse());
  const w = waveBereich(k, { zugang: b.zugang, kits, worte, erlaubt: () => [{ name: 'd', pfad: fs.realpathSync(d) }], dekodiere: async (p) => lies32(p) });
  const s = b.sitzung;
  await s.neu('W', 'andreas');
  s.ereignis('/uhr', { beat: 0, bpm: 120 });
  fs.mkdirSync(path.join(d, 'arr', 'audio'), { recursive: true });
  fs.writeFileSync(path.join(d, 'arr', 'audio', `${sha}.f32`), Buffer.from(daten.buffer));
  const rev = () => s.aktuell().j.projekt.rev;
  await s.aendern({ rev: rev(), label: 'Spur', befehle: [{ befehl: 'spur_neu', art: 'audio', name: 'a' }] }, 'andreas');
  const spurId = s.aktuell().j.projekt.spuren[0].id;
  const r = await s.aendern({ rev: rev(), label: 'Clip', befehle: [{ befehl: 'clip_neu', spur_id: spurId, art: 'audio', start_beat: 0, laenge_beats: 6, sha256: sha, name: 'rede' }] }, 'andreas');
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const clip = () => s.aktuell().j.projekt.spuren[0].clips[0];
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
  return { d, s, kits, ruf, rev, spurId, clip, starts, modus, worte, daten, sha };
}

test('marker: a speech file without a transcript gets its words from ONE whisper run, a second call reads the store', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, arten: ['wort'] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.marker.map((x) => x.text), ['stay', 'inside', 'the', 'loop']);
  assert.equal(r.j.transkript, 'neu');
  assert.equal(e.starts(), 1);
  const nochmal = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, arten: ['wort', 'pause'] });
  assert.equal(nochmal.code, 200, JSON.stringify(nochmal.j));
  assert.equal(nochmal.j.transkript, 'vorhanden');
  assert.equal(e.starts(), 1, 'the stored transcript is used, no second run');
  assert.ok(nochmal.j.marker.some((x) => x.art === 'pause'));
  const nein = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, arten: ['wort'], transkript: 'neu' });
  assert.equal(nein.code, 200);
  assert.equal(e.starts(), 2, 'transkript neu runs again');
});

test('marker: transkript nein reads only the store; hits and pauses need no transcript and no run', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, arten: ['wort'], transkript: 'nein' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.marker, []);
  const p = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, arten: ['anschlag', 'pause'], pause_ms: 100, schwelle_db: -40 });
  assert.equal(p.code, 200, JSON.stringify(p.j));
  assert.ok(p.j.marker.some((x) => x.art === 'anschlag') && p.j.marker.some((x) => x.art === 'pause'));
  assert.equal(e.starts(), 0);
});

test('marker: a busy GPU is passed on and leaves no transcript behind; bad arguments are refused', async (t) => {
  const e = await bereit(t);
  e.modus('gpu');
  const r = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, arten: ['wort'] });
  assert.deepEqual([r.code, r.j.fehler], [409, 'gpu_belegt'], JSON.stringify(r.j));
  e.modus('ok');
  const g = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, arten: ['quatsch'] });
  assert.deepEqual([g.code, g.j.fehler], [400, 'argument_ungueltig']);
  const u = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, transkript: 'vielleicht' });
  assert.equal(u.code, 400);
  const x = await e.ruf('POST', '/wave/marker', { quelle: { clip_id: e.clip().id }, arten: ['wort'] });
  assert.equal(x.code, 200, 'the failed run left nothing in the way');
});

test('bereich_kit schnitt wort: a speech file without transcript becomes a kit with a pad per word in one pass (Befund 17)', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'rede', schnitt: { art: 'wort' } });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.klaenge.map((x) => x.name), ['stay:0', 'inside:0', 'the:0', 'loop:0']);
  assert.equal(r.j.transkript, 'neu');
  assert.equal(e.starts(), 1);
  const j = JSON.parse(fs.readFileSync(path.join(e.kits, 'rede', 'kit.json'), 'utf8'));
  assert.deepEqual(j.klaenge.map((x) => x.name), ['stay:0', 'inside:0', 'the:0', 'loop:0']);
  // each pad holds the audio of its word: its first sample is where the slice starts
  const inside = lies32(path.join(e.kits, 'rede', j.klaenge[1].datei));
  assert.ok(inside.length / 2 > 0.5 * SR && inside.length / 2 < 0.9 * SR, String(inside.length / 2));
});

test('bereich_kit schnitt: no words refuses with keine_worte, pauses and a grid need no transcript, scheiben and schnitt exclude each other', async (t) => {
  const e = await bereit(t);
  const kein = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'a', schnitt: { art: 'wort', transkript: 'nein' } });
  assert.deepEqual([kein.code, kein.j.fehler], [422, 'keine_worte'], JSON.stringify(kein.j));
  const p = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'b', schnitt: { art: 'pause', pause_ms: 100, schwelle_db: -40 } });
  assert.equal(p.code, 200, JSON.stringify(p.j));
  assert.ok(p.j.klaenge.length >= 4);
  assert.match(p.j.klaenge[0].name, /^t01/);
  const g = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'c', schnitt: { art: 'raster', raster: 4 } });
  assert.equal(g.code, 200, JSON.stringify(g.j));
  assert.equal(g.j.klaenge.length, 4);
  const beide = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'd', schnitt: { art: 'raster' }, scheiben: [{ von: 0, bis: 100 }] });
  assert.equal(beide.code, 400, JSON.stringify(beide.j));
  assert.equal(e.starts(), 0);
});

test('bereich_kit schnitt with edited markers: the page moved a marker, renamed one and added one by hand', async (t) => {
  const e = await bereit(t);
  const marker = [{ art: 'hand', frame: 0, text: 'one' }, { art: 'hand', frame: 30000 }, { art: 'hand', frame: 90000, text: 'two' }];
  const r = await e.ruf('POST', '/wave/bereich_kit', { quelle: { clip_id: e.clip().id }, neu: 'hand', schnitt: { art: 'hand', marker } });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.klaenge.map((x) => [x.name, x.frames]), [['one:0', 30000], ['t02:0', 60000], ['two:0', 3 * SR - 90000]]);
  assert.equal(e.starts(), 0);
});

test('scheiben: the slices of markers or a grid without audio; markers are checked', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('POST', '/wave/scheiben', { frames: 100000, art: 'wort', marker: [{ art: 'wort', frame: 1000, text: 'a' }, { art: 'wort', frame: 5000, text: 'b' }] });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.scheiben, [{ von: 1000, bis: 5000, name: 'a' }, { von: 5000, bis: 100000, name: 'b' }]);
  const g = await e.ruf('POST', '/wave/scheiben', { frames: 8000, art: 'raster', raster: 4 });
  assert.deepEqual(g.j.scheiben.map((x) => x.bis - x.von), [2000, 2000, 2000, 2000]);
  const schlecht = await e.ruf('POST', '/wave/scheiben', { frames: 8000, art: 'wort', marker: [{ art: 'wort', frame: -1 }] });
  assert.deepEqual([schlecht.code, schlecht.j.fehler], [400, 'argument_ungueltig']);
});

test('stotter: a rendered clip of n repeats is placed behind the source and the source stays', async (t) => {
  const e = await bereit(t);
  const vorher = e.clip();
  const r = await e.ruf('POST', '/wave/stotter', { rev: e.rev(), clip_id: vorher.id, bereich: { von: 0, bis: 12000 }, wiederholungen: 4, notenwert: '1/16', start_beat: 8 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.laenge_beats, 1);
  assert.equal(r.j.frames, 4 * 6000);
  const clips = e.s.aktuell().j.projekt.spuren[0].clips;
  assert.equal(clips.length, 2);
  assert.equal(clips[0].sha256, vorher.sha256);
  const neu = clips.find((c) => c.id === r.j.clip_id);
  assert.equal(neu.start_beat, 8);
  const ueber = await e.ruf('POST', '/wave/stotter', { rev: e.rev(), clip_id: vorher.id, wiederholungen: 4, start_beat: 0.5 });
  assert.equal(ueber.code, 409, JSON.stringify(ueber.j));
  const eins = await e.ruf('POST', '/wave/stotter', { rev: e.rev(), clip_id: vorher.id, wiederholungen: 1, start_beat: 20 });
  assert.equal(eins.code, 400, JSON.stringify(eins.j));
});

test('stotter: the note length follows the tempo map at the start beat, not the base tempo', async (t) => {
  const e = await bereit(t);
  const x = await e.s.aendern({ rev: e.rev(), label: 'map', befehle: [{ befehl: 'tempo_karte_setzen', eintraege: [{ beat: 10, bpm: 60 }] }] }, 'andreas');
  assert.equal(x.code, 200, JSON.stringify(x.j));
  const r = await e.ruf('POST', '/wave/stotter', { rev: e.rev(), clip_id: e.clip().id, bereich: { von: 0, bis: 12000 }, wiederholungen: 4, notenwert: '1/16', start_beat: 12 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.frames, 4 * 12000, 'a 1/16 at 60 BPM is 12000 frames');
  assert.equal(r.j.laenge_beats, 1, 'four 1/16 are one beat of the project grid');
  assert.match(r.j.text, /at 60 BPM/);
});

test('huelle: min and max per column of a clip, bounded', async (t) => {
  const e = await bereit(t);
  const r = await e.ruf('GET', `/wave/huelle?clip_id=${e.clip().id}&spalten=30`);
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.min.length, 30);
  assert.equal(r.j.max.length, 30);
  assert.ok(Math.max(...r.j.max) > 0.4 && Math.min(...r.j.min) < -0.4);
  assert.ok(r.j.max[29] === 0 && r.j.min[29] === 0, 'silent at the end');
  const zu = await e.ruf('GET', `/wave/huelle?clip_id=${e.clip().id}&spalten=999999`);
  assert.equal(zu.code, 400);
});
