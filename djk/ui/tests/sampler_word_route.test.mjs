// Plan P3 task 3: the cut methods pause and wort through the routes of the page server. Sources are files of a root and a library loop; the transcript is
// written by hand into <sampler>/worte/<sha16>.json (whisper never runs here). Roots, cut store and graph folder are temp folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stapel } from './support/media_library.mjs';
import { ruf } from './support/proj_stack.mjs';
import { sinusWav } from './support/sinus_wav.mjs';
import { SR, schreibeWav, sechsWoerter } from './support/sprache_audio.mjs';
import { listeSchnitte } from '../sampler/schnitt.ts';
import { sha256Datei } from '../sampler/worte.ts';

const NULLEN = 4800;   // digital silence in front of Speech.wav: the cut drops it, the transcript counts it

async function aufbau(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-wort-'));
  const d = { root, loops: path.join(root, 'loops'), module: path.join(root, 'module'), sampler: path.join(root, 'sampler'), bk: path.join(root, 'bk'), lib: path.join(root, 'lib') };
  for (const p of Object.values(d)) if (p !== root) fs.mkdirSync(p);
  fs.writeFileSync(path.join(d.sampler, 'wurzeln.json'), JSON.stringify([{ name: 'Lib', pfad: d.lib }]));
  const alt = { bk: process.env.CYPHERDJ_BK_ORDNER, sampler: process.env.CYPHERDJ_SAMPLER };
  process.env.CYPHERDJ_BK_ORDNER = d.bk;
  process.env.CYPHERDJ_SAMPLER = d.sampler;
  t.after(() => {
    for (const [k, v] of [['CYPHERDJ_BK_ORDNER', alt.bk], ['CYPHERDJ_SAMPLER', alt.sampler]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const a = sechsWoerter();
  schreibeWav(path.join(d.lib, 'Speech.wav'), a.daten, NULLEN);
  // the same speech without a transcript (other bytes: one frame of silence more)
  schreibeWav(path.join(d.lib, 'Plain.wav'), a.daten, NULLEN + 1);
  sinusWav(path.join(d.lib, 'Tone.wav'), { hz: 220, sekunden: 2, rate: 48000, kanaele: 2 });
  const s = await stapel(t, { loops: d.loops });
  s.optionen.modulOrdner = d.module;
  s.optionen.samplerOrdner = d.sampler;
  const oeffne = async (name = 'Mod', tempo = 120) => {
    const r = await ruf(s.url, 'POST', '/proj/neu', { name, werkbank: true });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    assert.equal((await ruf(s.url, 'POST', '/proj/aendern', { rev: r.j.projekt.rev, label: 'Tempo', befehle: [{ befehl: 'tempo_setzen', bpm: tempo }] })).code, 200);
  };
  const projekt = async () => (await ruf(s.url, 'GET', '/proj/aktuell')).j.projekt;
  // the transcript of Speech.wav: times of the FILE (with the leading zeros), rounded to ms like the real thing
  const schreibeWorte = (datei, a2 = a, versatz = NULLEN) => {
    const sha = sha256Datei(datei);
    const t3 = (f) => Math.round((f + versatz) / SR * 1000) / 1000;
    fs.mkdirSync(path.join(d.sampler, 'worte'), { recursive: true });
    fs.writeFileSync(path.join(d.sampler, 'worte', `${sha.slice(0, 16)}.json`), JSON.stringify({
      schema: 1, art: 'worte', quelle: { pfad: datei, sha256: sha, dauer_s: 4, sr: 48000 }, modell: 'large-v3', rechner: 'cuda/float16', sprache: 'en', sprache_p: 0.97, regel: {},
      erstellt: '2026-12-01T12:00:00Z', sekunden: 1, regionen: [],
      woerter: a2.onsets.map((von, i) => ({ wort: `w${i}`, start: t3(von), ende: t3(a2.enden[i]), p: 0.9, db: -17, zweifel: false, region: 0 })) }));
    return sha;
  };
  return { ...s, d, a, oeffne, projekt, schreibeWorte };
}

const speech = { art: 'datei', ref: 'Lib/Speech.wav' };
const imLoch = (a, g, i) => g >= a.enden[i - 1] - 240 && g <= a.onsets[i] + 240;

test('wort cut of a file: the transcript of the file (by sha256, minus the trimmed silence) decides the bounds; the cut keeps words and slice texts', async (t) => {
  const z = await aufbau(t);
  assert.equal((await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: speech, methode: 'wort', transkript: 'nein' })).j.fehler, 'keine_worte');
  assert.deepEqual(listeSchnitte({ ordner: z.d.sampler }), []);
  z.schreibeWorte(path.join(z.d.lib, 'Speech.wav'));
  const r = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: speech, methode: 'wort' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  const s = r.j.schnitt;
  assert.deepEqual([s.methode, s.einheit, s.grenzen.length], ['wort', 'wort', 7]);
  for (let i = 1; i < 6; i++) assert.ok(imLoch(z.a, s.grenzen[i], i), `bound ${i} at ${s.grenzen[i]}`);
  assert.deepEqual(s.scheiben_text, ['w0', 'w1', 'w2', 'w3', 'w4', 'w5']);
  assert.equal(s.worte.length, 6);
  assert.ok(Math.abs(s.worte[2][0] - z.a.onsets[2]) <= 100 && s.worte[2][2] === 'w2', JSON.stringify(s.worte[2]));
  const text = (await ruf(z.url, 'GET', `/sampler/schnitt?id=${s.id}&format=text`)).j.text;
  assert.match(text, /method wort  6 slices/);
  assert.match(text.split('\n')[1], /words$/);
  assert.match(text.split('\n')[3], /w1$/);
  const silbe = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: speech, methode: 'wort', einheit: 'silbe' });
  assert.deepEqual([silbe.code, silbe.j.schnitt.einheit, silbe.j.schnitt.grenzen.length], [200, 'silbe', 7]);
  assert.match((await ruf(z.url, 'GET', `/sampler/schnitt?id=${silbe.j.schnitt.id}&format=text`)).j.text, /method wort syllable  6 slices/);
});

test('a file without a transcript is refused keine_worte and nothing is written; a steady tone is refused keine_pausen', async (t) => {
  const z = await aufbau(t);
  z.schreibeWorte(path.join(z.d.lib, 'Speech.wav'));
  const vorher = [fs.readdirSync(z.d.sampler).sort(), fs.readdirSync(z.d.bk).sort()];
  let r = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: { art: 'datei', ref: 'Lib/Plain.wav' }, methode: 'wort', transkript: 'nein' });
  assert.deepEqual([r.code, r.j.fehler], [422, 'keine_worte']);
  assert.match(r.j.text, /no transcript for this audio: run vox transkript on the source file, or cut by pauses/);
  r = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: { art: 'datei', ref: 'Lib/Tone.wav' }, methode: 'pause' });
  assert.deepEqual([r.code, r.j.fehler], [422, 'keine_pausen']);
  assert.deepEqual([fs.readdirSync(z.d.sampler).sort(), fs.readdirSync(z.d.bk).sort()], vorher);
  // a transcript file that is not valid is not "no words"
  const sha = sha256Datei(path.join(z.d.lib, 'Plain.wav'));
  fs.writeFileSync(path.join(z.d.sampler, 'worte', `${sha.slice(0, 16)}.json`), '{ kaputt');
  r = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: { art: 'datei', ref: 'Lib/Plain.wav' }, methode: 'wort' });
  assert.deepEqual([r.code, r.j.fehler], [422, 'format_falsch']);
});

test('CUT AGAIN pause, wort, raster on one cut: options follow the method, words stay, the cut text shows them', async (t) => {
  const z = await aufbau(t);
  z.schreibeWorte(path.join(z.d.lib, 'Speech.wav'));
  const made = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: speech, methode: 'pause', pause_ms: 100 });
  assert.equal(made.code, 200, JSON.stringify(made.j));
  const id = made.j.schnitt.id;
  assert.deepEqual([made.j.schnitt.methode, made.j.schnitt.pause_ms, made.j.schnitt.schwelle_db, made.j.schnitt.worte], ['pause', 100, -30, undefined]);
  assert.equal(made.j.schnitt.grenzen.length, 6);
  // pause again with other options
  let r = await ruf(z.url, 'POST', '/sampler/neu_schneiden', { id, methode: 'pause', pause_ms: 50, schwelle_db: -25 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.schnitt.pause_ms, r.j.schnitt.schwelle_db, r.j.schnitt.grenzen.length], [50, -25, 7]);
  assert.match(r.j.text, /6 slices by pauses/);
  // wort: no words stored on the cut, so the transcript of the source is read
  r = await ruf(z.url, 'POST', '/sampler/neu_schneiden', { id, methode: 'wort' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  let s = r.j.schnitt;
  assert.deepEqual([s.id, s.methode, s.einheit, s.pause_ms, s.schwelle_db, s.grenzen.length, s.worte.length], [id, 'wort', 'wort', undefined, undefined, 7, 6]);
  assert.deepEqual(s.ursprung, s.grenzen);
  assert.match(r.j.text, /6 slices by words/);
  assert.match((await ruf(z.url, 'GET', `/sampler/schnitt?id=${id}&format=text`)).j.text, /w5/);
  // raster: the speech fields are gone, the words stay
  r = await ruf(z.url, 'POST', '/sampler/neu_schneiden', { id, methode: 'raster', scheiben: 8 });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  s = r.j.schnitt;
  assert.deepEqual([s.methode, s.einheit, s.scheiben_text, s.pause_ms, s.grenzen.length, s.worte.length], ['raster', undefined, undefined, undefined, 9, 6]);
  // wort again, now with the transcript of the file gone: the words of the cut are used
  fs.rmSync(path.join(z.d.sampler, 'worte'), { recursive: true });
  r = await ruf(z.url, 'POST', '/sampler/neu_schneiden', { id, methode: 'wort', einheit: 'silbe' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.deepEqual([r.j.schnitt.methode, r.j.schnitt.einheit, r.j.schnitt.grenzen.length], ['wort', 'silbe', 7]);
  assert.match(r.j.text, /6 slices by syllables/);
  assert.equal((await ruf(z.url, 'GET', `/sampler/schnitt?id=${id}`)).j.schnitt.methode, 'wort');
});

test('CUT AGAIN to wort works from the stored audio: a source that changed since is refused quelle_geaendert and the cut stays', async (t) => {
  const z = await aufbau(t);
  const datei = path.join(z.d.lib, 'Speech.wav');
  z.schreibeWorte(datei);
  const made = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: speech, methode: 'pause', pause_ms: 100 });
  assert.equal(made.code, 200, JSON.stringify(made.j));
  const id = made.j.schnitt.id;
  const vorher = fs.readFileSync(path.join(z.d.sampler, id, 'schnitt.json'), 'utf8');
  const orig = fs.readFileSync(datei);
  // the file is replaced by another one (with a transcript of its own): its words do not belong to the audio of the cut
  fs.copyFileSync(path.join(z.d.lib, 'Tone.wav'), datei);
  z.schreibeWorte(datei, z.a, 0);
  let r = await ruf(z.url, 'POST', '/sampler/neu_schneiden', { id, methode: 'wort' });
  assert.equal(r.code, 409, JSON.stringify(r.j)); assert.equal(r.j.fehler, 'quelle_geaendert');
  assert.equal(fs.readFileSync(path.join(z.d.sampler, id, 'schnitt.json'), 'utf8'), vorher, 'nothing was written');
  // the file is back as it was: the words fit again
  fs.writeFileSync(datei, orig);
  r = await ruf(z.url, 'POST', '/sampler/neu_schneiden', { id, methode: 'wort' });
  assert.equal(r.code, 200, JSON.stringify(r.j)); assert.equal(r.j.schnitt.worte.length, 6);
});

test('refusals of the speech methods on the routes: option keys, ranges, wort without words leaves the cut as it was', async (t) => {
  const z = await aufbau(t);
  z.schreibeWorte(path.join(z.d.lib, 'Speech.wav'));
  const plain = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: { art: 'datei', ref: 'Lib/Plain.wav' }, methode: 'pause' });
  assert.equal(plain.code, 200, JSON.stringify(plain.j));
  const id = plain.j.schnitt.id;
  const vorher = fs.readFileSync(path.join(z.d.sampler, id, 'schnitt.json'), 'utf8');
  let r = await ruf(z.url, 'POST', '/sampler/neu_schneiden', { id, methode: 'wort', transkript: 'nein' });
  assert.deepEqual([r.code, r.j.fehler], [422, 'keine_worte']);
  assert.equal(fs.readFileSync(path.join(z.d.sampler, id, 'schnitt.json'), 'utf8'), vorher);
  for (const [koerper, code, fehler] of [
    [{ id, methode: 'hand' }, 400, 'methode_unbekannt'],
    [{ id, methode: 'pause', scheiben: 8 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'wort', scheiben: 8 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'wort', pause_ms: 100 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'wort', schwelle_db: -30 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'raster', schwelle_db: -30 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'pause', einheit: 'wort' }, 400, 'argument_ungueltig'],
    [{ id, methode: 'anschlag', einheit: 'wort' }, 400, 'argument_ungueltig'],
    [{ id, methode: 'pause', empfindlichkeit: 0.5 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'pause', pause_ms: 29 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'pause', pause_ms: 1001 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'pause', schwelle_db: -5 }, 400, 'argument_ungueltig'],
    [{ id, methode: 'wort', einheit: 'satz' }, 400, 'argument_ungueltig'],
    [{ id, methode: 'pause', nix: 1 }, 400, 'argument_unbekannt'],
  ]) {
    r = await ruf(z.url, 'POST', '/sampler/neu_schneiden', koerper);
    assert.deepEqual([r.code, r.j.fehler], [code, fehler], JSON.stringify(koerper));
    assert.equal(fs.readFileSync(path.join(z.d.sampler, id, 'schnitt.json'), 'utf8'), vorher, JSON.stringify(koerper));
  }
  // the same combinations are refused on POST /sampler/spur, before anything is made (the range checks of the method need an open project there)
  await z.oeffne('Mod', 120);
  const n = listeSchnitte({ ordner: z.d.sampler }).length;
  for (const koerper of [{ methode: 'pause', scheiben: 8 }, { methode: 'wort', pause_ms: 100 }, { methode: 'raster', einheit: 'wort' }, { methode: 'pause', pause_ms: 5 }, { pause_ms: 100 }]) {
    r = await ruf(z.url, 'POST', '/sampler/spur', { quelle: speech, ...koerper });
    assert.deepEqual([r.code, r.j.fehler], [400, 'argument_ungueltig'], JSON.stringify(koerper));
  }
  assert.equal(listeSchnitte({ ordner: z.d.sampler }).length, n);
});

test('SLICE TO TRACK with pause and wort: the track holds one note per slice', async (t) => {
  const z = await aufbau(t);
  z.schreibeWorte(path.join(z.d.lib, 'Speech.wav'));
  await z.oeffne('Mod', 120);
  for (const [koerper, scheiben] of [[{ methode: 'pause' }, 5], [{ methode: 'wort' }, 6], [{ methode: 'wort', einheit: 'silbe' }, 6]]) {
    const r = await ruf(z.url, 'POST', '/sampler/spur', { quelle: speech, ...koerper });
    assert.equal(r.code, 200, JSON.stringify(r.j));
    const spur = (await z.projekt()).spuren.find((x) => x.id === r.j.spur_id);
    assert.equal(spur.clips[0].noten.length, scheiben, JSON.stringify(koerper));
  }
});

test('a library loop: words.json (frames of loop.f32 before the versatz rotation) decides the bounds', async (t) => {
  const z = await aufbau(t);
  const a = z.a, beats = 8, frames = beats * 22500, versatz = 9000;
  const f = new Float32Array(frames * 2);
  // loop audio x sits at file frame (x + versatz) mod frames: the grid is later by `versatz`
  for (let x = 0; x < a.frames; x++) { const p = (x + versatz) % frames; f[2 * p] = a.daten[2 * x]; f[2 * p + 1] = a.daten[2 * x + 1]; }
  const ordner = path.join(z.d.loops, 'rede');
  fs.mkdirSync(ordner);
  fs.writeFileSync(path.join(ordner, 'loop.f32'), Buffer.from(f.buffer));
  fs.writeFileSync(path.join(ordner, 'loop.json'), JSON.stringify({ schema: 1, bpm: 128, beats, frames, datei: 'loop.f32', quelle: 'test', erstellt: '2026-12-01T10:00:00Z', versatz_frames: versatz }));
  let r = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: { art: 'loop', ref: 'rede' }, methode: 'wort' });
  assert.deepEqual([r.code, r.j.fehler], [422, 'keine_worte']);
  fs.writeFileSync(path.join(ordner, 'worte.json'), JSON.stringify({ schema: 1, art: 'loop_worte', quelle_sha256: 'a'.repeat(64),
    woerter: a.onsets.map((von, i) => ({ wort: `w${i}`, von: von + versatz, bis: a.enden[i] + versatz, p: 0.9, zweifel: i === 3 })) }));
  r = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: { art: 'loop', ref: 'rede' }, methode: 'wort' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.schnitt.grenzen.length, 6, 'word 3 is in doubt: one bound less');
  for (const i of [1, 2, 4]) assert.ok(r.j.schnitt.grenzen.some((g) => imLoch(a, g, i)), `a bound in the gap before word ${i}`);
  assert.deepEqual(r.j.schnitt.scheiben_text, ['w0', 'w1', 'w2', 'w4', 'w5']);
});

test('wort cut of a file WITHOUT a transcript runs ONE whisper pass and cuts at the words (Befund 17); the next cut reads the store', async (t) => {
  const z = await aufbau(t);
  const prog = path.join(z.d.root, 'prog');
  fs.mkdirSync(prog);
  fs.copyFileSync(new URL('./support/worte_mock.mjs', import.meta.url), path.join(prog, 'worte_mock.mjs'));
  // the words of the stand-in sit where the speech of the file is (times of the FILE: the leading zeros count)
  const t3 = (f) => Math.round((f + NULLEN) / SR * 1000) / 1000;
  fs.writeFileSync(path.join(prog, 'worte.json'), JSON.stringify(z.a.onsets.map((von, i) => ({ wort: `w${i}`, start: t3(von), ende: t3(z.a.enden[i]) }))));
  z.optionen.vox = { programm: [process.execPath, path.join(prog, 'worte_mock.mjs')], fristMs: 5000, killMs: 200 };
  const starts = () => { try { return fs.readFileSync(path.join(prog, 'starts.log'), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
  const plain = { art: 'datei', ref: 'Lib/Plain.wav' };
  const r = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: plain, methode: 'wort' });
  assert.equal(r.code, 200, JSON.stringify(r.j));
  assert.equal(r.j.schnitt.methode, 'wort');
  assert.equal(r.j.schnitt.grenzen.length, 7, 'the same bounds as with a hand-written transcript of these words');
  assert.equal(starts(), 1);
  const nochmal = await ruf(z.url, 'POST', '/sampler/schnitt', { quelle: plain, methode: 'wort', transkript: 'nein' });
  assert.equal(nochmal.code, 200, JSON.stringify(nochmal.j));
  assert.equal(starts(), 1, 'the stored transcript is used, no second run');
});
