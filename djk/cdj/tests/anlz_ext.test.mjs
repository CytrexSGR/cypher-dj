// ANLZ .EXT and .2EX writers (plan task 14): section order, header lengths and constant words equal the structure descriptor, no PQT2, the file without
// a waveform, cues in both cue lists, agreement with the section functions and with the Python oracle, short and odd tracks. Pure: no ffmpeg, no
// foreign reader (the foreign readers are exercised by `erster_stick.test.mjs`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { schreibeDat, schreibeExt, schreibe2ex } from '../anlz/writer.ts';
import { liesAnlz } from '../anlz/leser.ts';
import { pcob, pco2 } from '../anlz/cues.ts';
import { ppth } from '../anlz/kopf.ts';
import { pwv3, pwv4, pwv5, pwv6, pwv7, pwvc } from '../anlz/wave.ts';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const ANLZ_ORAKEL = path.join(HIER, 'orakel', 'anlz_orakel.py');
const DESKRIPTOR = JSON.parse(fs.readFileSync(path.join(HIER, 'daten', 'referenz_struktur.json'), 'utf8'));
const EXT = DESKRIPTOR.anlz.ext;
const EX2 = DESKRIPTOR.anlz.ex2;
/** The map of the reference's `.EXT` files that have no PQT2 (the plan writes no PQT2: its payload is not understood). */
const EXT_KARTE = EXT.karten.find((k) => !k.includes('PQT2'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-anlz-ext-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let zaehler = 0;
const orakel = (bytes, endung = 'EXT') => {
  const p = path.join(tmp, `x${zaehler++}.${endung}`);
  fs.writeFileSync(p, bytes);
  return JSON.parse(execFileSync('python3', ['-I', ANLZ_ORAKEL, '--voll', p], { encoding: 'utf8', maxBuffer: 64 << 20 }));
};

const beats = (n, start = 123, tempo = 12800) => {
  const schritt = Math.round(6000000 / tempo);
  return Array.from({ length: n }, (_, i) => ({ ms: start + i * schritt, nr: (i % 4) + 1, tempo_x100: tempo }));
};
/** Loud first half, silence after: the same synthetic welle as the .DAT tests. */
const welle = (rahmen = 3000) => {
  const werte = new Float32Array(rahmen * 3);
  const rms = new Float32Array(rahmen * 3);
  for (let i = 0; i < (rahmen >> 1) * 3; i++) { werte[i] = 1; rms[i] = 0.5; }
  return { werte, rms, rahmen };
};
const hot = (slot, ms, extra = {}) => ({ art: 'hot', slot, ms, loop_ms: null, farbe_rgb: null, farbe_id: 0, name: '', ...extra });
const memory = (ms, extra = {}) => ({ art: 'memory', slot: 0, ms, loop_ms: null, farbe_rgb: null, farbe_id: 0, name: '', ...extra });
const VIELE_CUES = [
  ...Array.from({ length: 8 }, (_, i) => hot(i + 1, 1000 + i * 3000, { farbe_rgb: [255, 0, 0], farbe_id: 41, name: `Cue ${i + 1}` })),
  memory(48), memory(12048, { name: 'drop' }),
];
VIELE_CUES[1] = hot(2, 4000, { loop_ms: 2000, farbe_rgb: [0, 255, 0], farbe_id: 19, name: 'Loop' });
const track = (extra = {}) => ({
  sha: 'a'.repeat(64), id: 1, artwork_id: 1, titel: 'T', kuenstler: null, album: null, genre: null, label: null, remixer: null, mix_name: null,
  jahr: null, kommentar: null, bpm_x100: 12800, tonart: null, dauer_s: 30, rate_hz: 44100, bits: null, bitrate_kbps: null, groesse: 1,
  dateityp: 'mp3', quelle_pfad: '/q.mp3', stick_pfad: '/Contents/Artist/Album/Title.mp3', anlz_ordner: '/PIONEER/USBANLZ/P000/00000001',
  raster: beats(60), zeitbasis_geprueft: false, cues: VIELE_CUES, welle: welle(), cover: null, hinweise: [], ...extra,
});
const tags = (b) => liesAnlz(b).map((s) => s.tag);
const kopfBytes = (s) => Buffer.concat([Buffer.alloc(12), s.kopf]);
const abschnittBytes = (s) => Buffer.concat([Buffer.alloc(0), s.kopf, s.nutz]);

/**
 * Checks every section of `b` against the descriptor entries of `d`: header length, fixed length, constant words (variable words are skipped).
 * The reference's memory lists (PCOB#2, PCO2#2) are empty there, so their fixed length and count word only apply to a track without cues
 * (`leer: false` checks only their header length).
 */
function gegenDeskriptor(b, d, leer = true) {
  const gesehen = {};
  for (const s of liesAnlz(b)) {
    gesehen[s.tag] = (gesehen[s.tag] ?? 0) + 1;
    const e = d.abschnitte.find((a) => a.abschnitt === `${s.tag}#${gesehen[s.tag]}`);
    assert.ok(e, `descriptor has ${s.tag}#${gesehen[s.tag]}`);
    assert.equal(12 + s.kopf.length, e.kopf_laenge, `${e.abschnitt} header length`);
    const gedaechtLeer = /^PC(OB|O2)#2$/.test(e.abschnitt);
    if (!(gedaechtLeer && !leer) && typeof e.laenge === 'number') assert.equal(12 + s.kopf.length + s.nutz.length, e.laenge, `${e.abschnitt} section length`);
    const k = kopfBytes(s);
    for (const wd of e.woerter) {
      if (wd.variabel || (gedaechtLeer && !leer && wd.offset === '0x10')) continue;
      assert.equal(k.readUIntBE(parseInt(wd.offset, 16), wd.breite), parseInt(wd.wert, 16), `${e.abschnitt} word at ${wd.offset}`);
    }
  }
}

// ---------------------------------------------------------------- .EXT

test('.EXT: section order is the descriptor map without PQT2, PMAI carries the file length, and no PQT2 is ever written', () => {
  const b = schreibeExt(track());
  assert.deepEqual(tags(b), EXT_KARTE);
  assert.deepEqual(tags(b), ['PMAI', 'PPTH', 'PWV3', 'PCOB', 'PCOB', 'PCO2', 'PCO2', 'PWV5', 'PWV4']);
  assert.equal(b.readUInt32BE(8), b.length);
  for (const t of [track(), track({ welle: null }), track({ cues: [] }), track({ raster: null, dauer_s: 0 })]) {
    assert.ok(!tags(schreibeExt(t)).includes('PQT2'));
  }
  assert.ok(!schreibeExt(track()).includes(Buffer.from('PQT2', 'latin1')), 'the bytes carry no PQT2 tag at all');
});

test('.EXT: header lengths, fixed lengths and constant header words equal the descriptor (PQT2 entries do not apply)', () => {
  gegenDeskriptor(schreibeExt(track()), EXT, false);
  gegenDeskriptor(schreibeExt(track({ cues: [] })), EXT);
});

test('.EXT: PPTH is the stick path, the waveform sections are the encoders\' bytes, the cue sections are the cue writers\' bytes', () => {
  const t = track();
  const s = liesAnlz(schreibeExt(t));
  const roh = (x) => Buffer.concat([x.kopf, x.nutz]);
  const soll = (buf) => buf.subarray(12);                    // the encoder output without the 12 common bytes
  assert.ok(roh(s[1]).equals(soll(ppth(t.stick_pfad))));
  assert.ok(roh(s[2]).equals(soll(pwv3(t.welle, t.dauer_s))));
  assert.ok(roh(s[3]).equals(soll(pcob(t.cues, 'hot'))));
  assert.ok(roh(s[4]).equals(soll(pcob(t.cues, 'memory'))));
  assert.ok(roh(s[5]).equals(soll(pco2(t.cues, 'hot'))));
  assert.ok(roh(s[6]).equals(soll(pco2(t.cues, 'memory'))));
  assert.ok(roh(s[7]).equals(soll(pwv5(t.welle, t.dauer_s))));
  assert.ok(roh(s[8]).equals(soll(pwv4(t.welle, t.dauer_s))));
});

test('.EXT: a track without a waveform drops PWV3, PWV5 and PWV4 and keeps both cue lists', () => {
  const b = schreibeExt(track({ welle: null }));
  assert.deepEqual(tags(b), ['PMAI', 'PPTH', 'PCOB', 'PCOB', 'PCO2', 'PCO2']);
  assert.equal(b.readUInt32BE(8), b.length);
  const d = orakel(b);
  assert.equal(d.kette_endet_am_dateiende, true);
  assert.equal(d.abschnitte.find((x) => x.tag === 'PCOB').felder.anzahl, 8, 'the eight hot cues are still there');
  gegenDeskriptor(b, EXT, false);
  gegenDeskriptor(schreibeExt(track({ welle: null, cues: [] })), EXT);
});

test('.EXT: a track without cues has the empty lists of the reference (PCOB hot with 0 entries, PCOB memory 24 bytes, PCO2 memory 20 bytes)', () => {
  const b = schreibeExt(track({ cues: [] }));
  assert.deepEqual(tags(b), EXT_KARTE);
  const s = liesAnlz(b);
  assert.equal(12 + s[4].kopf.length + s[4].nutz.length, 24);
  assert.equal(12 + s[6].kopf.length + s[6].nutz.length, 20);
});

test('.EXT: both cue forms hold the eight hot cues, the loop end, the memory cues and the comments, as the oracle reads them', () => {
  const b = schreibeExt(track());
  const d = orakel(b);
  const nach = (tag, n) => d.abschnitte.filter((x) => x.tag === tag)[n].felder;
  for (const tag of ['PCOB', 'PCO2']) {
    const heiss = nach(tag, 0);
    assert.equal(heiss.anzahl, 8, `${tag} hot list`);
    assert.deepEqual(heiss.cues.map((c) => c.hot), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(heiss.cues.map((c) => c.zeit), [1000, 4000, 7000, 10000, 13000, 16000, 19000, 22000]);
    assert.deepEqual(heiss.cues.map((c) => c.schleife), [0, 6000, 0, 0, 0, 0, 0, 0], `${tag}: the loop ends at start + length`);
    assert.deepEqual(heiss.cues.map((c) => c.art), [1, 2, 1, 1, 1, 1, 1, 1], `${tag}: type 2 is the loop`);
    const mem = nach(tag, 1);
    assert.deepEqual(mem.cues.map((c) => [c.hot, c.zeit]), [[0, 48], [0, 12048]], `${tag} memory list`);
  }
  assert.deepEqual(nach('PCO2', 0).cues.map((c) => c.farbe_id), Array(8).fill(0), 'the PCP2 color id (memory table) stays 0');
  const komm = Buffer.from('Cue 3', 'utf16le').swap16().toString('hex');
  assert.ok(b.toString('hex').includes(komm), 'a comment is written UTF-16BE');
});

test('.EXT: hot cue colors are written next to the comment (palette code, then RGB)', () => {
  const s = liesAnlz(schreibeExt(track())).filter((x) => x.tag === 'PCO2')[0];
  const n = s.nutz;
  let p = 0;
  const farben = [];
  for (let i = 0; i < s.kopf.readUInt16BE(4); i++) {
    const t = p + 44 + n.readUInt32BE(p + 40);
    farben.push([n[t], n[t + 1], n[t + 2], n[t + 3]]);
    p += n.readUInt32BE(p + 8);
  }
  assert.deepEqual(farben[0], [41, 255, 0, 0]);
  assert.deepEqual(farben[1], [19, 0, 255, 0]);
  assert.equal(p, n.length, 'the entries fill the section exactly');
});

test('.EXT: the waveform sections have the entry counts of the duration: 150 per second for PWV3 and PWV5, 1200 columns for PWV4', () => {
  const t = track({ dauer_s: 20, welle: welle(2000) });
  const d = orakel(schreibeExt(t));
  const n = (tag) => d.abschnitte.find((x) => x.tag === tag).felder.eintraege;
  assert.equal(n('PWV3'), 3000);
  assert.equal(n('PWV5'), 3000);
  assert.equal(n('PWV4'), 1200);
});

test('.EXT: duration 0 and a very short track write without error and read back whole', () => {
  for (const dauer of [0, 1, 14]) {
    const b = schreibeExt(track({ dauer_s: dauer, welle: welle(dauer * 100 || 1), raster: null }));
    assert.equal(orakel(b).kette_endet_am_dateiende, true, `duration ${dauer}`);
    assert.equal(b.readUInt32BE(8), b.length);
  }
});

test('.EXT: invalid hot cue slots are refused by the cue writer, not hidden', () => {
  assert.throws(() => schreibeExt(track({ cues: [hot(9, 100)] })), RangeError);
  assert.throws(() => schreibeExt(track({ cues: [hot(1, 100), hot(1, 200)] })), RangeError);
});

// ---------------------------------------------------------------- .2EX

test('.2EX: section order PWV7, PWV6, PWVC equals the descriptor; header lengths, fixed lengths and constant words equal it', () => {
  const b = schreibe2ex(track());
  assert.deepEqual(tags(b), EX2.karten[0]);
  assert.deepEqual(tags(b), ['PMAI', 'PPTH', 'PWV7', 'PWV6', 'PWVC']);
  assert.equal(b.readUInt32BE(8), b.length);
  gegenDeskriptor(b, EX2);
});

test('.2EX: sections are the encoders\' bytes, PWVC carries the three gains, the oracle reads the whole chain', () => {
  const t = track();
  const b = schreibe2ex(t);
  const s = liesAnlz(b);
  const roh = (x) => Buffer.concat([x.kopf, x.nutz]);
  assert.ok(roh(s[1]).equals(ppth(t.stick_pfad).subarray(12)));
  assert.ok(roh(s[2]).equals(pwv7(t.welle, t.dauer_s).subarray(12)));
  assert.ok(roh(s[3]).equals(pwv6(t.welle, t.dauer_s).subarray(12)));
  assert.ok(roh(s[4]).equals(pwvc().subarray(12)));
  const d = orakel(b, '2EX');
  assert.equal(d.kette_endet_am_dateiende, true);
  assert.deepEqual(d.abschnitte.map((a) => a.tag), ['PMAI', 'PPTH', 'PWV7', 'PWV6', 'PWVC']);
  assert.deepEqual([d.abschnitte[4].felder.v1, d.abschnitte[4].felder.v2, d.abschnitte[4].felder.v3], [80, 100, 100]);
});

test('.2EX: a track without a waveform has no waveform sections and no PWVC (only PMAI and PPTH remain)', () => {
  const b = schreibe2ex(track({ welle: null }));
  assert.deepEqual(tags(b), ['PMAI', 'PPTH']);
  assert.equal(b.readUInt32BE(8), b.length);
});

test('.2EX: PWV7 has 150 entries per second of 3 bytes, PWV6 1200 entries of 3 bytes', () => {
  const t = track({ dauer_s: 20, welle: welle(2000) });
  const s = liesAnlz(schreibe2ex(t));
  assert.equal(s[2].nutz.length, 3000 * 3);
  assert.equal(s[3].nutz.length, 1200 * 3);
});

// ---------------------------------------------------------------- the three files together

test('the three files of one track agree: same PPTH, and the .DAT cue lists equal the .EXT PCOB lists byte for byte', () => {
  const t = track();
  const dat = liesAnlz(schreibeDat(t));
  const ext = liesAnlz(schreibeExt(t));
  const ex2 = liesAnlz(schreibe2ex(t));
  const ppthVon = (l) => abschnittBytes(l.find((s) => s.tag === 'PPTH'));
  assert.ok(ppthVon(dat).equals(ppthVon(ext)));
  assert.ok(ppthVon(dat).equals(ppthVon(ex2)));
  const pcobVon = (l) => l.filter((s) => s.tag === 'PCOB').map(abschnittBytes);
  assert.deepEqual(pcobVon(dat).map((x) => x.toString('hex')), pcobVon(ext).map((x) => x.toString('hex')));
});
