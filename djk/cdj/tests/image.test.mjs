// Covers (Task 15): the scaler of image.ts on generated files with embedded pictures, and the artwork rows and files of a folder-mode stick.
// Needs ffmpeg and ffprobe (runner); the foreign-reader checks skip when the readers are not installed. Everything is generated in temp folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cover } from '../image.ts';
import { baueFixtur, beatsVon } from './fixtur.ts';
import { laufe } from '../export_main.ts';
import { liesExport } from '../pdb/leser.ts';
import { artworkPfad } from '../names.ts';
import { kuerze, TEXT_MAX } from '../pdb/tabellen.ts';
import { CdjFehler, GRUND_TEXT } from '../reasons.ts';
import { fremdLesen, fremdVorhanden } from './fremd.mjs';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const PRUEF = path.join(HIER, '..', 'werkzeuge', 'fremd_pruefen.sh');
const vorhanden = fremdVorhanden();
const FREMD_FEHLT = !(vorhanden.rekordcrate && vorhanden.kaitai) && 'foreign readers not installed';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-bild-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const neuerOrdner = (name) => { const p = path.join(tmp, name); fs.mkdirSync(p, { recursive: true }); return p; };

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], { timeout: 60000 });
const TON = ['-f', 'lavfi', '-i', 'sine=f=220:d=1'];

// the pictures: a 500x500 PNG, a 400x400 JPEG and a 600x300 JPEG (not square)
const BILD = neuerOrdner('bilder');
ffmpeg('-f', 'lavfi', '-i', 'testsrc=s=500x500', '-frames:v', '1', path.join(BILD, 'quadrat.png'));
ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=400x400', '-frames:v', '1', '-q:v', '3', path.join(BILD, 'quadrat.jpg'));
// three bands of 200x300 (red, green, blue) side by side: the centre square of this picture is two thirds green
ffmpeg('-f', 'lavfi', '-i', 'color=c=red:s=200x300', '-f', 'lavfi', '-i', 'color=c=green:s=200x300', '-f', 'lavfi', '-i', 'color=c=blue:s=200x300',
  '-filter_complex', 'hstack=inputs=3', '-frames:v', '1', '-q:v', '3', path.join(BILD, 'breit.jpg'));

/** An audio file of the given codec arguments with `bild` attached as its cover, or without one. */
function mitBild(name, audioArgs, bild) {
  const datei = path.join(tmp, name);
  const eingaben = bild ? [...TON, '-i', bild, '-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-disposition:v:0', 'attached_pic'] : TON;
  ffmpeg(...eingaben, ...audioArgs, datei);
  return datei;
}
const MP3 = ['-c:a', 'libmp3lame', '-id3v2_version', '3'];
const FLAC = ['-c:a', 'flac'];
const M4A = ['-c:a', 'aac', '-f', 'ipod'];

/** Width, height and codec of a JPEG buffer, read back by ffprobe; also decodes it completely. */
function jpegMass(b) {
  assert.ok(b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9, 'a JPEG from SOI to EOI');
  const datei = path.join(tmp, `probe-${createHash('sha1').update(b).digest('hex')}.jpg`);
  fs.writeFileSync(datei, b);
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height,codec_name', '-of', 'json', datei], { encoding: 'utf8' }));
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', datei, '-f', 'null', '-'], { timeout: 30000 });   // exit 0: no decode error
  return `${j.streams[0].codec_name} ${j.streams[0].width}x${j.streams[0].height}`;
}
const pruefeBeide = (c) => {
  assert.ok(c, 'a cover is returned');
  assert.equal(jpegMass(c.klein), 'mjpeg 80x80');
  assert.equal(jpegMass(c.gross), 'mjpeg 240x240');
};

// the stick of the second half; built here because a top-level await between tests ends the file early under `node --test`
/** The fixture with covers on three kinds (MP3 CBR, M4A, FLAC); the other three have none. */
const fixtur = await baueFixtur(neuerOrdner('quelle'), { cover: ['mp3_cbr', 'm4a', 'flac'] });
const MIT_COVER = ['mp3_cbr', 'm4a', 'flac'];
const ZIEL = neuerOrdner('stick');
const lauf = (ziel, args, z = fixtur) => laufe(['--ordner', ziel, '--cache', path.join(tmp, 'cache'), '--datum', '2026-01-02', ...args], z);
const bericht = await lauf(ZIEL, ['--liste', fixtur.liste]);
const lies = (ziel) => liesExport(fs.readFileSync(path.join(ziel, 'PIONEER', 'rekordbox', 'export.pdb')));

// ---------------------------------------------------------------- the scaler

test('an MP3 with a 500x500 PNG gives two JPEGs of 80x80 and 240x240', async () => {
  pruefeBeide(await cover(mitBild('a.mp3', MP3, path.join(BILD, 'quadrat.png'))));
});

test('a FLAC and an M4A with covers work the same, whether the picture is a PNG or a JPEG', async () => {
  pruefeBeide(await cover(mitBild('a.flac', FLAC, path.join(BILD, 'quadrat.jpg'))));
  pruefeBeide(await cover(mitBild('a.m4a', M4A, path.join(BILD, 'quadrat.png'))));
  pruefeBeide(await cover(mitBild('b.m4a', M4A, path.join(BILD, 'quadrat.jpg'))));
});

test('a picture that is not square is cut to its centre square, never stretched', async () => {
  const c = await cover(mitBild('breit.mp3', MP3, path.join(BILD, 'breit.jpg')));
  pruefeBeide(c);
  // the middle row of the 240x240 result: a centre cut is two thirds green (160 of 240 pixels), a stretched picture would be one third
  const datei = path.join(tmp, 'breit-gross.jpg');
  fs.writeFileSync(datei, c.gross);
  const roh = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', datei, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 20 });
  let gruen = 0;
  for (let x = 0; x < 240; x++) {
    const o = (120 * 240 + x) * 3;
    if (roh[o + 1] > roh[o] + 60 && roh[o + 1] > roh[o + 2] + 60) gruen++;
  }
  assert.ok(gruen >= 150 && gruen <= 170, `${gruen} green pixels in the middle row`);
});

test('a file without a cover gives null, for every kind and for a file whose only stream is audio', async () => {
  const arten = [['n.mp3', MP3], ['n.flac', FLAC], ['n.m4a', M4A], ['n.wav', ['-c:a', 'pcm_s16le']], ['n.aif', ['-c:a', 'pcm_s16be', '-f', 'aiff']]];
  for (const [name, args] of arten) {
    assert.equal(await cover(mitBild(name, args, null)), null, name);
  }
});

/** An MP3 whose ID3v2.3 tag holds an APIC frame of text bytes labelled image/jpeg, in front of real audio. */
function mitKaputtemBild(name, audio = mitBild('kaputt-roh.mp3', MP3, null)) {
  const roh = fs.readFileSync(audio);
  const koerper = Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg\0'), Buffer.from([3]), Buffer.from('\0'),
    Buffer.from('this is not an image, only text bytes'.repeat(6))]);
  const laenge = Buffer.alloc(4);
  laenge.writeUInt32BE(koerper.length);
  const rahmen = Buffer.concat([Buffer.from('APIC'), laenge, Buffer.from([0, 0]), koerper]);
  const n = rahmen.length;
  const kopf = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, (n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f]);
  const datei = path.join(tmp, name);
  fs.writeFileSync(datei, Buffer.concat([kopf, rahmen, roh]));
  return datei;
}

test('a cover of garbage bytes throws cover_unlesbar', async () => {
  const datei = mitKaputtemBild('kaputt.mp3');
  await assert.rejects(cover(datei), (e) => e instanceof CdjFehler && e.code === 'cover_unlesbar');
  assert.ok(GRUND_TEXT.cover_unlesbar);
});

test('a path that is not a file is cover_unlesbar, not a crash', async () => {
  await assert.rejects(cover(path.join(tmp, 'gibt-es-nicht.mp3')), (e) => e instanceof CdjFehler && e.code === 'cover_unlesbar');
});

// ---------------------------------------------------------------- the stick

test('the run reports six tracks and no cover warning', () => {
  assert.equal(bericht.tracks, 6);
  assert.deepEqual(bericht.abgelehnt, []);
  assert.deepEqual(bericht.hinweise.filter((h) => h.code === 'cover_unlesbar'), []);
});

test('artwork rows exist for the tracks with a cover only, ids count up in processing order, and the files are where the rows say', () => {
  const r = lies(ZIEL);
  assert.deepEqual(r.hinweise, []);
  const mitId = r.tracks.filter((t) => t.artwork_id > 0);
  assert.equal(mitId.length, 3);
  // the playlist posts the tracks in the order 3, 1, 2, 6, 5, 4: m4a (3) gets 1, MP3 CBR (1) gets 2, FLAC (6) gets 3
  const nachArt = (art) => r.tracks.find((t) => t.titel === kuerze(fixtur.tracks.find((x) => x.art === art).titel.trim(), TEXT_MAX));
  assert.equal(nachArt('m4a').artwork_id, 1);
  assert.equal(nachArt('mp3_cbr').artwork_id, 2);
  assert.equal(nachArt('flac').artwork_id, 3);
  for (const art of ['mp3_vbr', 'wav', 'aiff']) assert.equal(nachArt(art).artwork_id, 0, art);
  assert.deepEqual([...r.artwork.keys()].sort((a, b) => a - b), [1, 2, 3]);
  for (const [id, pfad] of r.artwork) {
    assert.equal(pfad, artworkPfad(id, false));
    assert.equal(jpegMass(fs.readFileSync(path.join(ZIEL, pfad))), 'mjpeg 80x80', `a${id}.jpg`);
    assert.equal(jpegMass(fs.readFileSync(path.join(ZIEL, artworkPfad(id, true)))), 'mjpeg 240x240', `a${id}_m.jpg`);
  }
});

test('the Artwork folder holds exactly the cover files, in the folder of the id rule, and no temporary name', () => {
  const lis = (rel) => fs.readdirSync(path.join(ZIEL, rel)).sort();
  assert.deepEqual(lis('PIONEER/Artwork'), ['00001']);
  assert.deepEqual(lis('PIONEER/Artwork/00001'), ['a1.jpg', 'a1_m.jpg', 'a2.jpg', 'a2_m.jpg', 'a3.jpg', 'a3_m.jpg']);
});

test('a second run into the same stick gives the same ids and the same bytes', async () => {
  const vorher = ['export.pdb', 'exportExt.pdb'].map((n) => fs.readFileSync(path.join(ZIEL, 'PIONEER', 'rekordbox', n)));
  const ordnerBild = path.join(ZIEL, 'PIONEER', 'Artwork', '00001');
  const bilder = fs.readdirSync(ordnerBild).map((n) => [n, fs.readFileSync(path.join(ordnerBild, n))]);
  await lauf(ZIEL, ['--liste', fixtur.liste]);
  ['export.pdb', 'exportExt.pdb'].forEach((n, i) => assert.ok(fs.readFileSync(path.join(ZIEL, 'PIONEER', 'rekordbox', n)).equals(vorher[i]), n));
  for (const [n, b] of bilder) assert.ok(fs.readFileSync(path.join(ordnerBild, n)).equals(b), n);
});

test('a stick of tracks without covers has no artwork rows, no Artwork folder and artwork_id 0', async () => {
  const ziel = neuerOrdner('ohne-bilder');
  const ohne = fixtur.tracks.filter((t) => !MIT_COVER.includes(t.art)).flatMap((t) => ['--sha', t.sha]);
  const b = await lauf(ziel, ohne);
  assert.equal(b.tracks, 3);
  const r = lies(ziel);
  assert.equal(r.artwork.size, 0);
  assert.ok(r.tracks.every((t) => t.artwork_id === 0));
  assert.ok(!fs.existsSync(path.join(ziel, 'PIONEER', 'Artwork')));
});

test('a track with a broken cover is exported with the hint cover_unlesbar, without artwork row or file, and the run continues', async () => {
  const vbr = fixtur.tracks.find((t) => t.art === 'mp3_vbr');
  const kaputt = mitKaputtemBild('kaputt-stick.mp3', vbr.pfad);
  const sha = createHash('sha256').update(fs.readFileSync(kaputt)).digest('hex');
  const zeile = { ...fixtur.katalogSha(vbr.sha), sha, shas: sha, pfad: kaputt, titel: 'Broken Cover' };
  const z = {
    ...fixtur,
    katalogSha: (s) => (s === sha ? zeile : fixtur.katalogSha(s)),
    katalogMid: (m) => (sha.startsWith(m) ? [zeile] : fixtur.katalogMid(m)),
    inhalt: (s, art) => (s === sha && art === 'beats' ? { eintraege: beatsVon(16).map((b) => ({ ...b, konf: 0.9 })) } : fixtur.inhalt(s, art)),
    welleLesen: (s) => (s === sha ? null : fixtur.welleLesen(s)),
  };
  const ziel = neuerOrdner('kaputtes-bild');
  const flac = fixtur.tracks.find((t) => t.art === 'flac');
  const b = await lauf(ziel, ['--sha', sha, '--sha', flac.sha], z);
  assert.equal(b.tracks, 2);
  assert.deepEqual(b.abgelehnt, []);
  assert.deepEqual(b.hinweise.filter((h) => h.code === 'cover_unlesbar').map((h) => [h.sha, h.text]), [[sha, GRUND_TEXT.cover_unlesbar]]);
  const r = lies(ziel);
  const gebrochen = r.tracks.find((t) => t.titel === 'Broken Cover');
  assert.equal(gebrochen.artwork_id, 0);
  assert.ok(fs.statSync(path.join(ziel, gebrochen.stick_pfad)).isFile(), 'the audio is there');
  assert.deepEqual([...r.artwork.keys()], [1], 'only the FLAC has art, and its id does not depend on the broken one before it');
  assert.deepEqual(fs.readdirSync(path.join(ziel, 'PIONEER', 'Artwork', '00001')).sort(), ['a1.jpg', 'a1_m.jpg']);
});

// ---------------------------------------------------------------- foreign readers

test('foreign readers: both read every file of the stick with covers, and rekordcrate lists the artwork rows', { skip: FREMD_FEHLT }, async () => {
  const p = spawnSync('bash', [PRUEF, path.join(ZIEL, 'PIONEER')], { encoding: 'utf8' });
  assert.equal(p.status, 0, p.stdout + p.stderr);
  assert.match(p.stdout, /fremd_pruefen: \d+ files, 0 failures/);
  const aus = await fremdLesen(path.join(ZIEL, 'PIONEER', 'rekordbox', 'export.pdb'), 'pdb');
  for (const a of aus) assert.ok(a.ok, `${a.werkzeug}: ${a.fehler}`);
  const rc = aus.find((a) => a.werkzeug === 'rekordcrate');
  const text = JSON.stringify(rc.json);
  for (const id of [1, 2, 3]) assert.ok(text.includes(artworkPfad(id, false)), `rekordcrate lists ${artworkPfad(id, false)}`);
  assert.ok(!text.includes(artworkPfad(4, false)));
});
