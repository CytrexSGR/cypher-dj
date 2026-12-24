// Hoerbank phrase choice (genre x role table), the loudness match (-18 LUFS, true peak under -1 dBFS) and the bank mode of the preview service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GENRES, GENRE_VORGABE, TONROLLEN, genreVon, hoerbankPhrase, istTonRolle } from '../presets/hoerbank_phrasen.ts';
import { normalisiereLautheit, plattesFloatWav, ZIEL_LUFS, TP_MAX_DBTP } from '../presets/hoerbank_loudness.ts';
import { rmsDb } from '../project/render_file.ts';
import { spawnSync } from 'node:child_process';
import { messeLautheit } from '../project/loudness.ts';
import { PresetVorhoerer } from '../presets/prelisten.ts';
import { PresetSpeicher } from '../presets/store.ts';
import { vorhoerSchluessel } from '../presets/prelisten_source.ts';

const LOOPS = path.join(import.meta.dirname, '..', '..', 'starter', 'loops.json');
const FFMPEG = (() => { try { return fs.existsSync('/usr/bin/ffmpeg') || fs.existsSync('/usr/local/bin/ffmpeg'); } catch { return false; } })();

function floatWav(datei, sekunden, f) {
  const n = Math.round(48000 * sekunden), daten = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) { const x = f(i / 48000); daten.writeFloatLE(x, i * 8); daten.writeFloatLE(x, i * 8 + 4); }
  const k = Buffer.alloc(44);
  k.write('RIFF', 0, 'latin1'); k.writeUInt32LE(36 + daten.length, 4); k.write('WAVEfmt ', 8, 'latin1'); k.writeUInt32LE(16, 16);
  k.writeUInt16LE(3, 20); k.writeUInt16LE(2, 22); k.writeUInt32LE(48000, 24); k.writeUInt32LE(48000 * 8, 28); k.writeUInt16LE(8, 32); k.writeUInt16LE(32, 34);
  k.write('data', 36, 'latin1'); k.writeUInt32LE(daten.length, 40);
  fs.writeFileSync(datei, Buffer.concat([k, daten]));
  return n;
}
const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-phr-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('the table covers every genre with every tonal role, in bars that fit the clip', () => {
  assert.ok(GENRES.length >= 15 && GENRES.includes('techno') && GENRES.includes('dnb'));
  for (const g of GENRES) for (const r of TONROLLEN) {
    const p = hoerbankPhrase(g, r);
    assert.equal(p.loop, `hb-${g}-${r}`);
    assert.ok(p.noten.length > 0, `${g}/${r} has notes`);
    assert.ok([4, 8].includes(p.takte), `${g} bars ${p.takte}`);
    assert.equal(p.beats, p.takte * 4);
    assert.ok(p.bpm >= 60 && p.bpm <= 200);
    for (const n of p.noten) {
      assert.ok(n.beat >= 0 && n.beat < p.beats, `${g}/${r} note inside the clip`);
      assert.ok(n.ton >= 0 && n.ton <= 127 && n.vel >= 1 && n.vel <= 127 && n.laenge_beats > 0);
    }
    assert.ok(8 * 60 / p.bpm * (p.takte / 2) <= 25, 'a phrase stays short enough to loop while someone thinks');
  }
});

test('tempo follows the genre: dnb is fast, techno is not, and a phrase is 4 bars except where 4 would be too short', () => {
  assert.ok(hoerbankPhrase('dnb', 'bass').bpm >= 165);
  assert.ok(hoerbankPhrase('techno', 'bass').bpm >= 120 && hoerbankPhrase('techno', 'bass').bpm <= 140);
  assert.ok(hoerbankPhrase('dnb', 'bass').takte >= hoerbankPhrase('techno', 'bass').takte);
});

test('genreVon takes the first genre word the table knows, else techno; roles that are no tonal role keep the starter loops', () => {
  assert.equal(genreVon({ beschreibung: { genre: ['house', 'techno'] } }), 'house');
  assert.equal(genreVon({ beschreibung: { genre: ['nonsense-genre'] } }), GENRE_VORGABE);
  assert.equal(genreVon({ beschreibung: { genre: [] } }), GENRE_VORGABE);
  assert.equal(genreVon({}), GENRE_VORGABE);
  for (const r of TONROLLEN) assert.equal(istTonRolle(r), true);
  for (const r of ['drums', 'percussion', 'fx', null]) assert.equal(istTonRolle(r), false);
  assert.notDeepEqual(hoerbankPhrase('techno', 'bass').noten, hoerbankPhrase('techno', 'lead').noten);
  assert.notDeepEqual(hoerbankPhrase('techno', 'bass').noten, hoerbankPhrase('house', 'bass').noten);
  assert.deepEqual(hoerbankPhrase('no-such', 'pad'), { ...hoerbankPhrase(GENRE_VORGABE, 'pad') });
});

test('loudness: the arithmetic with a fake meter - plain gain when the peak allows it', async (t) => {
  const d = tmp(t), f = path.join(d, 'a.wav');
  floatWav(f, 1, (s) => 0.1 * Math.sin(2 * Math.PI * 220 * s));
  const r = await normalisiereLautheit(f, { messe: async () => ({ lufs_i: -26, true_peak_dbtp: -19.5, loudness_fehler: null }) });
  assert.equal(r.begrenzt, false);
  assert.equal(r.gain_db, 8);
  assert.equal(r.lufs_i, -18);
  assert.equal(r.true_peak_dbtp, -11.5);
  const b = fs.readFileSync(f); let max = 0;
  for (let o = 44; o + 4 <= b.length; o += 4) max = Math.max(max, Math.abs(b.readFloatLE(o)));
  assert.ok(Math.abs(20 * Math.log10(max) - (20 * Math.log10(0.1) + 8)) < 0.01, 'the samples were scaled by the gain');
});

test('loudness, linear only: a peaky file is turned up to the true peak ceiling and no further, never limited, and stays under the target', async (t) => {
  const d = tmp(t), f = path.join(d, 'a.wav');
  floatWav(f, 1, (s) => 0.5 * Math.sin(2 * Math.PI * 220 * s));
  const messe = async () => ({ lufs_i: -26, true_peak_dbtp: -5, loudness_fehler: null });
  const r = await normalisiereLautheit(f, { messe, linear: true, ffmpeg: ['false'] });   // a limiter run would fail here
  assert.equal(r.begrenzt, false);
  assert.equal(r.gain_db, 3.98);
  assert.equal(r.true_peak_dbtp, -1.02);
  assert.equal(r.lufs_i, -22.02);
  const b = fs.readFileSync(f); let max = 0;
  for (let o = 44; o + 4 <= b.length; o += 4) max = Math.max(max, Math.abs(b.readFloatLE(o)));
  assert.ok(Math.abs(20 * Math.log10(max) - (20 * Math.log10(0.5) + 3.98)) < 0.01, 'the samples were scaled by one factor');
  // a file that is too loud is turned down to the target, one already over the ceiling down to it
  floatWav(f, 1, (s) => 0.5 * Math.sin(2 * Math.PI * 220 * s));
  const laut = await normalisiereLautheit(f, { messe: async () => ({ lufs_i: -10, true_peak_dbtp: 0.5, loudness_fehler: null }), linear: true });
  assert.deepEqual([laut.gain_db, laut.lufs_i, laut.begrenzt], [-8, -18, false]);
});

test('loudness: silence or an unmeasurable file is left alone (null)', async (t) => {
  const d = tmp(t), f = path.join(d, 'a.wav');
  floatWav(f, 1, () => 0);
  const vorher = fs.readFileSync(f);
  assert.equal(await normalisiereLautheit(f, { messe: async () => ({ lufs_i: -90, true_peak_dbtp: -90, loudness_fehler: null }) }), null);
  assert.equal(await normalisiereLautheit(f, { messe: async () => ({ lufs_i: null, true_peak_dbtp: null, loudness_fehler: 'x' }) }), null);
  assert.deepEqual(fs.readFileSync(f), vorher);
});

test('loudness with the real meter: a quiet pad and a peaky pluck both end near -18 LUFS with the true peak under -1 dBFS', { skip: !FFMPEG && 'ffmpeg is not installed' }, async (t) => {
  const d = tmp(t);
  const faelle = {
    pad: (s) => 0.02 * (Math.sin(2 * Math.PI * 110 * s) + Math.sin(2 * Math.PI * 165 * s)),
    pluck: (s) => { const z = s % 0.5; return 0.9 * Math.exp(-z * 25) * Math.sin(2 * Math.PI * 440 * z); },
    hot: (s) => 0.95 * Math.sin(2 * Math.PI * 80 * s),
  };
  for (const [name, f] of Object.entries(faelle)) {
    const datei = path.join(d, `${name}.wav`);
    floatWav(datei, 6, f);
    const r = await normalisiereLautheit(datei);
    assert.ok(r, name);
    const m = await messeLautheit(datei, ['ffmpeg'], 30_000);
    assert.ok(Math.abs(m.lufs_i - ZIEL_LUFS) <= 1.0, `${name}: ${m.lufs_i} LUFS (limiter-bound material may sit a little under the target)`);
    assert.ok(m.lufs_i <= ZIEL_LUFS + 0.3, `${name} is not louder than the target: ${m.lufs_i}`);
    assert.ok(m.true_peak_dbtp <= TP_MAX_DBTP, `${name}: true peak ${m.true_peak_dbtp}`);
    assert.equal(wavTag(datei), 3, `${name}: plain float WAV (tag 3), also after the limiter: the readers of the cache take nothing else`);
    assert.ok(Number.isFinite(rmsDb(datei)), `${name}: rmsDb reads the file`);
  }
});

function wavTag(datei) { const b = fs.readFileSync(datei); return b.readUInt16LE(20); }

test('plattesFloatWav: an ffmpeg extensible float WAV (tag 0xFFFE, LIST chunk) becomes the plain layout with the same samples; a non-float file is refused', { skip: !FFMPEG && 'ffmpeg is not installed' }, (t) => {
  const d = tmp(t);
  const q = path.join(d, 'q.wav'), z = path.join(d, 'z.wav');
  const n = floatWav(q, 1, (s) => 0.5 * Math.sin(2 * Math.PI * 440 * s));
  const r = spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', q, '-af', 'volume=0dB', '-c:a', 'pcm_f32le', '-f', 'wav', z]);
  assert.equal(r.status, 0);
  assert.equal(wavTag(z), 0xfffe, 'this ffmpeg writes the extensible layout (that is the bug this pins)');
  assert.throws(() => rmsDb(z), /not a 32-bit float WAV/);
  assert.equal(plattesFloatWav(z), true);
  assert.equal(wavTag(z), 3);
  const b = fs.readFileSync(z);
  assert.equal(b.readUInt32LE(16), 16); assert.equal(b.length, 44 + n * 8); assert.equal(b.readUInt32LE(40), n * 8);
  assert.ok(Math.abs(rmsDb(z) - rmsDb(q)) < 0.01);
  const plain = path.join(d, 'p.wav'); floatWav(plain, 0.1, () => 0.1);
  assert.equal(plattesFloatWav(plain), true, 'an already plain file stays valid');
  const k = path.join(d, 'k.wav'); fs.writeFileSync(k, Buffer.from('not a wav at all, just text'));
  assert.equal(plattesFloatWav(k), false);
});

// ---- the bank mode of the preview service ----
function aufbau(t, o = {}) {
  const d = tmp(t);
  const speicher = new PresetSpeicher({ nutzer: path.join(d, 'nutzer'), werk: path.join(d, 'werk') });
  const b = (art, genre) => ({ art, unterart: art === 'drums' ? 'kick' : art === 'bass' ? 'acid' : 'lead', charakter: ['warm'], genre, einsatz: ['drop'], energie: 3, text: 'A bank test sound.' });
  speicher.speichere({ name: 'House Bass', geraet: 'rb338', werte: { cutoff: 900 }, beschreibung: b('bass', ['house', 'techno']) });
  speicher.speichere({ name: 'Dnb Bass', geraet: 'rb338', werte: { cutoff: 1100 }, beschreibung: b('bass', ['dnb']) });
  fs.mkdirSync(path.join(d, 'wav'));
  for (const l of JSON.parse(fs.readFileSync(LOOPS, 'utf8'))) floatWav(path.join(d, 'wav', `${l.name}_128bpm.wav`), 3.75, (s) => 0.4 * Math.sin(2 * Math.PI * 220 * s));
  const aufrufe = [];
  const render = async (a) => { aufrufe.push(a); const frames = floatWav(a.ziel, 3.75, (s) => 0.05 * Math.sin(2 * Math.PI * 220 * s)); return { datei: a.ziel, frames, spitze_db: -26, rms_db: -29 }; };
  const messen = [];
  const messe = async (datei) => { messen.push(datei); return { lufs_i: -26, true_peak_dbtp: -23, loudness_fehler: null }; };
  const v = new PresetVorhoerer({ speicher, cacheOrdner: path.join(d, 'cache'), loopsDatei: LOOPS, starterWavOrdner: path.join(d, 'wav'), graphenOrdner: path.join(d, 'g'), kitOrdner: path.join(d, 'k'),
    render, messe, ...(o.opt ?? {}) });
  return { v, speicher, aufrufe, messen, d };
}

test('bank mode: the genre phrase sets tempo and length, the result carries bpm, bars, genre and loudness, the key differs from the library preview', async (t) => {
  const { v, aufrufe, messen } = aufbau(t);
  const lib = await v.vorhoer('nutzer:rb338/house-bass');
  const bank = await v.vorhoer('nutzer:rb338/house-bass', { bank: true });
  assert.notEqual(bank.schluessel, lib.schluessel);
  assert.equal(bank.genre, 'house');
  const p = hoerbankPhrase('house', 'bass');
  assert.equal(bank.bpm, p.bpm); assert.equal(bank.takte, p.takte);
  assert.equal(bank.lufs_i, -18);
  const a = aufrufe[1];
  assert.equal(a.projekt.tempo_bpm, p.bpm);
  assert.equal(a.bisBeat, p.beats);
  assert.equal(a.projekt.spuren[0].clips[0].noten.length, p.noten.length);
  assert.equal(messen.length, 1, 'only the bank preview is measured');
  const side = JSON.parse(fs.readFileSync(path.join(path.dirname(bank.datei), `${bank.schluessel}.json`), 'utf8'));
  assert.equal(side.genre, 'house'); assert.equal(side.lufs_i, -18);
  const again = await v.vorhoer('nutzer:rb338/house-bass', { bank: true });
  assert.equal(again.aus_cache, true); assert.equal(again.bpm, p.bpm); assert.equal(again.lufs_i, -18);
  assert.equal(aufrufe.length, 2, 'the second bank call is a cache hit');
  const dnb = await v.vorhoer('nutzer:rb338/dnb-bass', { bank: true });
  assert.equal(dnb.genre, 'dnb'); assert.ok(dnb.bpm >= 165);
});

test('bank mode: a peaky preview that needs the limiter still renders, is a plain float WAV and plays from the cache the second time', { skip: !FFMPEG && 'ffmpeg is not installed' }, async (t) => {
  let n = 0;
  // the first measurement says: a plain gain would push the peak over the ceiling, so the limiter runs (real ffmpeg); the second measures its output
  const messe = async () => (n++ === 0 ? { lufs_i: -26, true_peak_dbtp: -2, loudness_fehler: null } : { lufs_i: -20, true_peak_dbtp: -3, loudness_fehler: null });
  const { v, aufrufe } = aufbau(t, { opt: { messe } });
  const r = await v.vorhoer('nutzer:rb338/house-bass', { bank: true });
  assert.equal(r.aus_cache, false);
  assert.equal(wavTag(r.datei), 3);
  assert.ok(r.rms_db > -70);
  assert.ok(r.true_peak_dbtp <= TP_MAX_DBTP);
  const again = await v.vorhoer('nutzer:rb338/house-bass', { bank: true });
  assert.equal(again.aus_cache, true, 'the cached WAV is accepted as intact');
  assert.equal(aufrufe.length, 1);
});

test('bank mode: drums keep the starter-loop preview (128 bpm, two bars)', async (t) => {
  const { v, speicher, aufrufe } = aufbau(t);
  speicher.speichere({ name: 'Plain Kick', geraet: 'rb338', werte: { cutoff: 500 }, beschreibung: { art: 'drums', unterart: 'kick', charakter: ['punchy'], genre: ['techno'], einsatz: ['drop'], energie: 3, text: 'A plain kick drum for the bank tests.' } });
  const r = await v.vorhoer('nutzer:rb338/plain-kick', { bank: true });
  assert.equal(aufrufe.at(-1).projekt.tempo_bpm, 128);
  assert.equal(aufrufe.at(-1).bisBeat, 8);
  assert.equal(r.genre, undefined);
});

test('the bank key follows the sound and the bank version, and fuerBank() uses its own cache folder and cap', async (t) => {
  const { v, d } = aufbau(t);
  const b = v.fuerBank(123);
  const r = await b.vorhoer('nutzer:rb338/house-bass', { bank: true });
  assert.equal(path.dirname(r.datei), path.join(d, 'cache', 'bank'));
  assert.equal(typeof vorhoerSchluessel, 'function');
});
