// ANLZ .DAT writer (plan task 6): section order and header facts equal the structure descriptor, PPTH, PVBR and PQTZ bytes, the optional
// sections, short and odd tracks, agreement with the Python oracle, and a negative control (a wrong section length breaks both readers).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abschnitt, pmai, ppth, pvbr } from '../anlz/kopf.ts';
import { pqtz } from '../anlz/bar.ts';
import { schreibeDat } from '../anlz/writer.ts';
import { liesAnlz } from '../anlz/leser.ts';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const ANLZ_ORAKEL = path.join(HIER, 'orakel', 'anlz_orakel.py');
const DESKRIPTOR = JSON.parse(fs.readFileSync(path.join(HIER, 'daten', 'referenz_struktur.json'), 'utf8'));
const DAT = DESKRIPTOR.anlz.dat;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-anlz-dat-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const orakel = (bytes, name = 'x.DAT') => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, bytes);
  return JSON.parse(execFileSync('python3', ['-I', ANLZ_ORAKEL, '--voll', p], { encoding: 'utf8', maxBuffer: 64 << 20 }));
};

/** Synthetic beats at an arbitrary offset: the writer applies no time base, so any times must come out unchanged. */
const beats = (n, start = 123, tempo = 12800) => {
  const schritt = Math.round(6000000 / tempo);
  return Array.from({ length: n }, (_, i) => ({ ms: start + i * schritt, nr: (i % 4) + 1, tempo_x100: tempo }));
};
/** Loud first half (all bands at 1), silence after. */
const welle = (rahmen = 3000) => {
  const werte = new Float32Array(rahmen * 3);
  const rms = new Float32Array(rahmen * 3);
  for (let i = 0; i < (rahmen >> 1) * 3; i++) { werte[i] = 1; rms[i] = 0.5; }
  return { werte, rms, rahmen };
};
const track = (extra = {}) => ({
  sha: 'a'.repeat(64), id: 1, artwork_id: 1, titel: 'T', kuenstler: null, album: null, genre: null, label: null, remixer: null, mix_name: null,
  jahr: null, kommentar: null, bpm_x100: 12800, tonart: null, dauer_s: 30, rate_hz: 44100, bits: null, bitrate_kbps: null, groesse: 1,
  dateityp: 'mp3', quelle_pfad: '/q.mp3', stick_pfad: '/Contents/Artist/Album/Title.mp3', anlz_ordner: '/PIONEER/USBANLZ/P000/00000001',
  raster: beats(60), zeitbasis_geprueft: false, cues: [], welle: welle(), cover: null, hinweise: [], ...extra,
});
const tags = (b) => liesAnlz(b).map((s) => s.tag);
const finde = (b, tag, n = 0) => liesAnlz(b).filter((s) => s.tag === tag)[n];
const woerter = (s) => { const k = Buffer.concat([Buffer.alloc(12), s.kopf]); return Array.from({ length: k.length / 4 }, (_, i) => k.readUInt32BE(i * 4)); };

test('section order is the descriptor order and PMAI carries the file length', () => {
  const b = schreibeDat(track());
  assert.deepEqual(tags(b), DAT.karten[0]);
  assert.deepEqual(tags(b), ['PMAI', 'PPTH', 'PVBR', 'PQTZ', 'PWAV', 'PWV2', 'PCOB', 'PCOB']);
  assert.equal(b.readUInt32BE(8), b.length);
  assert.equal(b.subarray(0, 4).toString('latin1'), 'PMAI');
});

test('header lengths, fixed lengths and constant header words equal the descriptor', () => {
  const b = schreibeDat(track());
  const gesehen = {};
  let off = 0;
  for (const s of liesAnlz(b)) {
    gesehen[s.tag] = (gesehen[s.tag] ?? 0) + 1;
    const d = DAT.abschnitte.find((a) => a.abschnitt === `${s.tag}#${gesehen[s.tag]}`);
    assert.ok(d, `descriptor has ${s.tag}#${gesehen[s.tag]}`);
    assert.equal(12 + s.kopf.length, d.kopf_laenge, `${d.abschnitt} header length`);
    if (typeof d.laenge === 'number') assert.equal(12 + s.kopf.length + s.nutz.length, d.laenge, `${d.abschnitt} section length`);
    const w = woerter(s);
    for (const wd of d.woerter) {
      if (wd.variabel) continue;
      assert.equal(w[wd.offset / 4], parseInt(wd.wert, 16), `${d.abschnitt} word at ${wd.offset}`);
    }
    off += s.kopf.length;
  }
  assert.ok(off > 0);
});

test('PPTH is the UTF-16BE path with the terminating zero and a matching length field', () => {
  const p = '/Contents/Mädchen/Zeile.mp3';
  const s = ppth(p);
  const roh = Buffer.from(p, 'utf16le').swap16();
  assert.equal(s.subarray(0, 4).toString('latin1'), 'PPTH');
  assert.equal(s.readUInt32BE(4), 16);
  assert.equal(s.readUInt32BE(12), roh.length + 2);
  assert.equal(s.readUInt32BE(8), 16 + roh.length + 2);
  assert.deepEqual(s.subarray(16, 16 + roh.length), roh);
  assert.deepEqual([...s.subarray(s.length - 2)], [0, 0]);
  assert.equal(s.length, s.readUInt32BE(8));
  // an emoji is a surrogate pair, big-endian: D83D DE00
  const e = ppth('/a\u{1F600}.mp3');
  assert.equal(e.subarray(16 + 4, 16 + 8).toString('hex'), 'd83dde00');
  assert.equal(e.readUInt32BE(12), 8 * 2 + 2);
});

test('PVBR: header word 0, 400 zero u32, final u32 is rate times duration, 0 under 15 seconds', () => {
  const s = pvbr(44100, 408);
  assert.equal(s.length, 1620);
  assert.equal(s.readUInt32BE(4), 16);
  assert.equal(s.readUInt32BE(8), 1620);
  assert.equal(s.readUInt32BE(12), 0);
  for (let i = 0; i < 400; i++) assert.equal(s.readUInt32BE(16 + 4 * i), 0, `index entry ${i}`);
  assert.equal(s.readUInt32BE(1616), 44100 * 408);
  assert.equal(pvbr(48000, 15).readUInt32BE(1616), 48000 * 15);
  assert.equal(pvbr(44100, 14).readUInt32BE(1616), 0);
  assert.equal(pvbr(44100, 0).readUInt32BE(1616), 0);
  assert.equal(pvbr(192000, 100000).readUInt32BE(1616), 0xffffffff, 'clamped to the field width');
});

test('PQTZ: 8 bytes per beat (number, tempo x100, ms), the count field equals the beat count, times pass through unchanged', () => {
  const bs = beats(10, 77, 12345);
  const s = pqtz(bs);
  assert.equal(s.readUInt32BE(4), 24);
  assert.equal(s.readUInt32BE(8), 24 + 8 * 10);
  assert.equal(s.readUInt32BE(12), 0);
  assert.equal(s.readUInt32BE(16), 0x00080000);
  assert.equal(s.readUInt32BE(20), 10);
  bs.forEach((x, i) => {
    assert.equal(s.readUInt16BE(24 + 8 * i), x.nr);
    assert.equal(s.readUInt16BE(26 + 8 * i), 12345);
    assert.equal(s.readUInt32BE(28 + 8 * i), x.ms);
  });
  assert.equal(s.readUInt32BE(28), 77);
  assert.equal(pqtz([]).length, 24);
  assert.equal(pqtz([]).readUInt32BE(20), 0);
});

test('raster null drops PQTZ only; a raster of zero beats writes PQTZ with count 0', () => {
  const ohne = schreibeDat(track({ raster: null }));
  assert.deepEqual(tags(ohne), ['PMAI', 'PPTH', 'PVBR', 'PWAV', 'PWV2', 'PCOB', 'PCOB']);
  const leer = schreibeDat(track({ raster: [] }));
  assert.deepEqual(tags(leer), DAT.karten[0]);
  assert.equal(finde(leer, 'PQTZ').kopf.readUInt32BE(8), 0);
});

test('welle null drops PWAV and PWV2 only', () => {
  const b = schreibeDat(track({ welle: null }));
  assert.deepEqual(tags(b), ['PMAI', 'PPTH', 'PVBR', 'PQTZ', 'PCOB', 'PCOB']);
  assert.equal(b.readUInt32BE(8), b.length);
  assert.deepEqual(tags(schreibeDat(track({ welle: null, raster: null }))), ['PMAI', 'PPTH', 'PVBR', 'PCOB', 'PCOB']);
});

test('short and odd tracks write: 0 s, 3 s, a one-beat grid, no frames', () => {
  for (const extra of [
    { dauer_s: 0, raster: [], welle: null },
    { dauer_s: 3, raster: beats(5), welle: welle(300) },
    { dauer_s: 1, raster: beats(1), welle: welle(100) },
    { dauer_s: 14, raster: beats(2), welle: { werte: new Float32Array(0), rms: new Float32Array(0), rahmen: 0 } },
  ]) {
    const b = schreibeDat(track(extra));
    assert.equal(b.readUInt32BE(8), b.length);
    assert.equal(finde(b, 'PVBR').nutz.readUInt32BE(1600), 0);
    assert.equal(liesAnlz(b)[0].tag, 'PMAI');
  }
});

test('the oracle decodes our file to the same fields', () => {
  const t = track({ stick_pfad: '/Contents/Käse/Ü.mp3', dauer_s: 200, rate_hz: 48000 });
  const b = schreibeDat(t);
  const o = orakel(b);
  assert.equal(o.kette_endet_am_dateiende, true);
  assert.equal(o.datei_laenge, b.length);
  assert.deepEqual(o.abschnitte.map((a) => a.tag), DAT.karten[0]);
  const von = (tag, n = 0) => o.abschnitte.filter((a) => a.tag === tag)[n].felder;
  assert.equal(von('PMAI').datei_laenge, b.length);
  assert.equal(von('PPTH').pfad, t.stick_pfad);
  assert.equal(von('PPTH').abschluss, '0000');
  assert.equal(von('PVBR').letzter, 48000 * 200);
  assert.equal(von('PVBR').eintraege.length, 400);
  assert.deepEqual(von('PQTZ').beats, t.raster.map((x) => [x.nr, x.tempo_x100, x.ms]));
  assert.equal(von('PQTZ').anzahl, 60);
  assert.equal(von('PWAV').daten_laenge, 400);
  assert.equal(von('PWV2').daten_laenge, 100);
  assert.equal(von('PWAV').daten_hex, finde(b, 'PWAV').nutz.toString('hex'));
  assert.equal(von('PWV2').daten_hex, finde(b, 'PWV2').nutz.toString('hex'));
  assert.equal(von('PCOB', 0).art, 1);
  assert.equal(von('PCOB', 1).art, 0);
  assert.equal(von('PCOB', 0).anzahl, 0);
  assert.equal(von('PCOB', 0).speicher, -1);
});

test('negative control: a wrong section length breaks our reader and the oracle', () => {
  const b = Buffer.from(schreibeDat(track()));
  const q = liesAnlz(b);
  let off = 0;
  for (const s of q) {
    if (s.tag === 'PQTZ') break;
    off += s.tag === 'PMAI' ? 28 : 12 + s.kopf.length + s.nutz.length;
  }
  assert.equal(b.subarray(off, off + 4).toString('latin1'), 'PQTZ');
  b.writeUInt32BE(b.readUInt32BE(off + 8) - 8, off + 8);
  assert.throws(() => liesAnlz(b), RangeError);
  const o = orakel(b, 'kaputt.DAT');
  assert.equal(o.kette_endet_am_dateiende, false);
});

test('liesAnlz is strict: truncated file, wrong PMAI size, section past the end, header longer than the section', () => {
  const b = schreibeDat(track());
  assert.throws(() => liesAnlz(b.subarray(0, b.length - 1)), RangeError);
  const falsch = Buffer.from(b);
  falsch.writeUInt32BE(b.length + 4, 8);
  assert.throws(() => liesAnlz(falsch), RangeError);
  const lang = Buffer.from(b);
  lang.writeUInt32BE(0x7fffffff, 28 + 8);
  assert.throws(() => liesAnlz(lang), RangeError);
  const kopf = Buffer.from(b);
  kopf.writeUInt32BE(9999, 28 + 4);
  assert.throws(() => liesAnlz(kopf), RangeError);
  assert.throws(() => liesAnlz(Buffer.alloc(0)), RangeError);
});

test('abschnitt builds tag, header length, section length, header words and payload; liesAnlz returns them again', () => {
  const s = abschnitt('PQTZ', Buffer.from([0, 0, 0, 7]), Buffer.from([1, 2, 3]));
  assert.equal(s.length, 12 + 4 + 3);
  assert.equal(s.readUInt32BE(4), 16);
  assert.equal(s.readUInt32BE(8), 19);
  const gesamt = Buffer.concat([pmai(28 + s.length), s]);
  const r = liesAnlz(gesamt);
  assert.deepEqual(r.map((x) => x.tag), ['PMAI', 'PQTZ']);
  assert.deepEqual([...r[1].kopf], [0, 0, 0, 7]);
  assert.deepEqual([...r[1].nutz], [1, 2, 3]);
  assert.throws(() => abschnitt('TOOLONG', Buffer.alloc(0), Buffer.alloc(0)), RangeError);
  const p = pmai(1234);
  assert.equal(p.length, 28);
  assert.equal(p.readUInt32BE(4), 28);
  assert.equal(p.readUInt32BE(8), 1234);
  assert.equal(p.readUInt32BE(12), 1);
  assert.equal(p.readUInt32BE(16), 0x00010000);
  assert.equal(p.readUInt32BE(20), 0x00010000);
  assert.equal(p.readUInt32BE(24), 0);
});
