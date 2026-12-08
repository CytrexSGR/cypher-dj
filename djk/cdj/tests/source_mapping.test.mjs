// Field mapping of the source adapter: one case per row of the plan's table (studio row -> TrackSatz). In-memory fakes only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { baueSatz } from '../source.ts';
import { MP3_CBR, FLAC, sha, zeile, beats, zugang, kontext, welleDatei } from './source_helpers.mjs';

const bau = async (z0 = {}, o = {}) => {
  const z = zugang({ zeilen: [zeile(1, z0)], inhalt: { [sha(1)]: { beats: beats(8, 120) } }, ...o });
  const s = await baueSatz(z, sha(1), kontext({ rasterLos: 'ohne_raster' }));
  assert.equal(s.grund, undefined, JSON.stringify(s));
  return s;
};

test('titel: the catalog title; blank, whitespace or null falls back to the file name without extension', async () => {
  assert.equal((await bau({ titel: 'Real Title' })).titel, 'Real Title');
  assert.equal((await bau({ titel: '', pfad: '/lib/Some File.v2.mp3' })).titel, 'Some File.v2');
  assert.equal((await bau({ titel: '  \t ', pfad: '/lib/x.mp3' })).titel, 'x');
  assert.equal((await bau({ titel: null, pfad: '/lib/y.flac' }, { probe: FLAC })).titel, 'y');
});

test('kuenstler, genre, label and remixer: same-named fields, blank after trim becomes null', async () => {
  const a = await bau({ kuenstler: 'A', genre: 'G', label: 'L', remixer: 'R' });
  assert.deepEqual([a.kuenstler, a.genre, a.label, a.remixer], ['A', 'G', 'L', 'R']);
  const b = await bau({ kuenstler: ' ', genre: '', label: null, remixer: '\t' });
  assert.deepEqual([b.kuenstler, b.genre, b.label, b.remixer], [null, null, null, null]);
});

test('mix_name comes from mix; blank becomes null', async () => {
  assert.equal((await bau({ mix: 'Extended Mix' })).mix_name, 'Extended Mix');
  assert.equal((await bau({ mix: ' ' })).mix_name, null);
  assert.equal((await bau({ mix: null })).mix_name, null);
});

test('album comes from release; blank becomes null and the path then uses Singles', async () => {
  const a = await bau({ release: 'The Release' });
  assert.equal(a.album, 'The Release');
  assert.match(a.stick_pfad, /^\/Contents\/Artist\/The Release\//);
  const b = await bau({ release: '  ' });
  assert.equal(b.album, null);
  assert.match(b.stick_pfad, /^\/Contents\/Artist\/Singles\//);
});

test('jahr: the leading four digits in 1000 to 2999, anything else is null', async () => {
  const j = async (t) => (await bau({ jahr: t })).jahr;
  assert.equal(await j('2019-05-03'), 2019);
  assert.equal(await j('2019'), 2019);
  assert.equal(await j('  1999 '), 1999);
  assert.equal(await j('n/a'), null);
  assert.equal(await j(null), null);
  assert.equal(await j(''), null);
  assert.equal(await j('0999'), null);
  assert.equal(await j('3000'), null);
  assert.equal(await j('99'), null);
  assert.equal(await j('x2019'), null);
});

test('kommentar is always null', async () => {
  assert.equal((await bau({ alle: 'some words', katalognummer: 'CAT1' })).kommentar, null);
});

test('bpm_x100: round half up of bpm * 100 when positive and at most 65535, else the median of the written grid tempos, else null', async () => {
  assert.equal((await bau({ bpm: 127.995 })).bpm_x100, 12800);
  assert.equal((await bau({ bpm: 120 })).bpm_x100, 12000);
  assert.equal((await bau({ bpm: 0 })).bpm_x100, 12000, 'falls back to the median of the PQTZ tempos (120 BPM grid)');
  assert.equal((await bau({ bpm: null })).bpm_x100, 12000);
  assert.equal((await bau({ bpm: 700 })).bpm_x100, 12000, 'above the field width falls back too');
  assert.equal((await bau({ bpm: 655.35 })).bpm_x100, 65535);
  // without a grid there is nothing to take the median of
  const z = zugang({ zeilen: [zeile(1, { bpm: null })] });
  assert.equal((await baueSatz(z, sha(1), kontext({ rasterLos: 'ohne_raster' }))).bpm_x100, null);
  // the median of an even count is the half-up mean of the two middle tempos
  const tempo = [{ s: 0, viertel: 0 }, { s: 2, viertel: 4 }, { s: 6, viertel: 10 }];
  const z2 = zugang({ zeilen: [zeile(1, { bpm: null })], inhalt: { [sha(1)]: { beats: beats(8), tempo } } });
  const s = await baueSatz(z2, sha(1), kontext());
  assert.deepEqual(s.raster.map((b) => b.tempo_x100), [12000, 12000, 12000, 12000, 9000, 9000, 9000, 9000]);
  assert.equal(s.bpm_x100, 10500);
});

test('tonart passes the catalog Camelot through; null stays null', async () => {
  assert.equal((await bau({ camelot: '8A' })).tonart, '8A');
  assert.equal((await bau({ camelot: '11B' })).tonart, '11B');
  assert.equal((await bau({ camelot: null })).tonart, null);
  assert.equal((await bau({ camelot: ' ' })).tonart, null);
});

test('dauer_s is the probe duration; the catalog duration only when the probe has none (rounded half up)', async () => {
  assert.equal((await bau({ dauer_s: 99 })).dauer_s, 200);
  assert.equal((await bau({ dauer_s: 99.5 }, { probe: { ...MP3_CBR, dauer_s: 0 } })).dauer_s, 100);
  assert.equal((await bau({ dauer_s: null }, { probe: { ...MP3_CBR, dauer_s: 0 } })).dauer_s, 0);
});

test('rate_hz, bits, bitrate_kbps, dateityp and groesse come from the probe and the file', async () => {
  const a = await bau({}, { dateien: { '/lib/t1.mp3': { groesse: 12345, mtimeMs: 5 } } });
  assert.deepEqual([a.rate_hz, a.bits, a.bitrate_kbps, a.dateityp, a.groesse], [44100, null, 320, 'mp3', 12345]);
  assert.equal(a.quelle_pfad, '/lib/t1.mp3');
  const b = await bau({ pfad: '/lib/t1.flac' }, { probe: { ...FLAC, rate_hz: 48000, bits: 24 }, dateien: { '/lib/t1.flac': { groesse: 7, mtimeMs: 5 } } });
  assert.deepEqual([b.rate_hz, b.bits, b.bitrate_kbps, b.dateityp, b.groesse], [48000, 24, 900, 'flac', 7]);
  assert.match(b.stick_pfad, /\.flac$/);
});

test('the extension on the stick follows the probed kind, not the source name', async () => {
  const s = await bau({ pfad: '/lib/odd.name.bin' });
  assert.match(s.stick_pfad, /\.mp3$/);
});

test('raster and zeitbasis_geprueft come from the grid rule; welle from the cache', async () => {
  const a = await bau({}, { welle: { [sha(1)]: welleDatei([[1, 1, 1, 1, 1, 1]]) } });
  assert.equal(a.raster.length, 8);
  assert.deepEqual(a.raster[0], { ms: a.raster[0].ms, nr: 1, tempo_x100: 12000 });
  assert.equal(a.zeitbasis_geprueft, true);
  assert.equal(a.welle.rahmen, 1);
  assert.deepEqual(a.cues, []);
  assert.equal(a.cover, null);
  assert.equal(a.artwork_id, 0);
  assert.equal(a.id, 1);
  assert.equal(a.sha, sha(1));
});
