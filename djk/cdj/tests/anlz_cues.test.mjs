// ANLZ cue sections (plan task 11): PCOB/PCPT and PCO2/PCP2 round trips through the Python oracle, loops, memory lists, comments, the color
// palette, empty lists against the structure descriptor, and the refusals. The oracle reads times, slots, types and loop ends; the comment and
// the color bytes after it are decoded here from the raw bytes, independently of the writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { abschnitt, pmai, PMAI_KOPF } from '../anlz/kopf.ts';
import { pcob, pco2, farbeNaechste, PALETTE } from '../anlz/cues.ts';
import { schreibeDat } from '../anlz/writer.ts';
import { liesAnlz } from '../anlz/leser.ts';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const ANLZ_ORAKEL = path.join(HIER, 'orakel', 'anlz_orakel.py');
const DESKRIPTOR = JSON.parse(fs.readFileSync(path.join(HIER, 'daten', 'referenz_struktur.json'), 'utf8'));
const EXT = DESKRIPTOR.anlz.ext.abschnitte;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-anlz-cues-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const orakel = (bytes, name = 'x.DAT') => {
  const p = path.join(tmp, name);
  fs.writeFileSync(p, bytes);
  return JSON.parse(execFileSync('python3', ['-I', ANLZ_ORAKEL, p], { encoding: 'utf8', maxBuffer: 64 << 20 }));
};
/** A file made of sections only (header plus the given sections), as the oracle expects it. */
const datei = (...teile) => {
  const rumpf = Buffer.concat(teile);
  return Buffer.concat([pmai(PMAI_KOPF + rumpf.length), rumpf]);
};
const abschnitte = (doc, tag) => doc.abschnitte.filter((a) => a.tag === tag);

const hot = (slot, ms, extra = {}) => ({ art: 'hot', slot, ms, loop_ms: null, farbe_rgb: null, farbe_id: 0, name: '', ...extra });
const memory = (ms, extra = {}) => ({ art: 'memory', slot: 0, ms, loop_ms: null, farbe_rgb: null, farbe_id: 0, name: '', ...extra });
const acht = () => Array.from({ length: 8 }, (_, i) => hot(i + 1, 1500 + i * 7321));

/** Reads the PCP2 entries of a PCO2 section from its raw bytes: the fields the oracle does not decode. */
function pcp2Eintraege(b) {
  const s = liesAnlz(datei(b)).find((x) => x.tag === 'PCO2');
  const nutz = s.nutz;
  const anzahl = s.kopf.readUInt16BE(4);
  const aus = [];
  let p = 0;
  for (let i = 0; i < anzahl; i++) {
    const laenge = nutz.readUInt32BE(p + 8);
    const lenKomm = nutz.readUInt32BE(p + 40);
    const komm = nutz.subarray(p + 44, p + 44 + lenKomm);
    const t = p + 44 + lenKomm;
    aus.push({
      laenge, lenKomm, komm: komm.length ? komm.subarray(0, -2).swap16().toString('utf16le') : '',
      abschluss: komm.length ? komm.subarray(-2).toString('hex') : '',
      code: nutz[t], rgb: [nutz[t + 1], nutz[t + 2], nutz[t + 3]], rest: nutz.subarray(t + 4, p + laenge), farbeId: nutz[p + 28],
      zaehler: nutz.readUInt16BE(p + 36), nenner: nutz.readUInt16BE(p + 38),
    });
    p += laenge;
  }
  assert.equal(p, nutz.length, 'the entries fill the section exactly');
  return aus;
}

const track = (cues) => ({
  sha: 'a'.repeat(64), id: 1, artwork_id: 1, titel: 'T', kuenstler: null, album: null, genre: null, label: null, remixer: null, mix_name: null,
  jahr: null, kommentar: null, bpm_x100: 12800, tonart: null, dauer_s: 30, rate_hz: 44100, bits: null, bitrate_kbps: null, groesse: 1,
  dateityp: 'mp3', quelle_pfad: '/q.mp3', stick_pfad: '/Contents/A/B/T.mp3', anlz_ordner: '/PIONEER/USBANLZ/P000/00000001',
  raster: null, zeitbasis_geprueft: false, cues, welle: null, cover: null, hinweise: [],
});

test('8 hot cues come back with slots 1..8 and the same times, in PCOB and in PCO2', () => {
  const cues = acht();
  const doc = orakel(datei(pcob(cues, 'hot'), pcob(cues, 'memory'), pco2(cues, 'hot'), pco2(cues, 'memory')));
  assert.equal(doc.kette_endet_am_dateiende, true);
  const [p1, p2] = abschnitte(doc, 'PCOB');
  assert.equal(p1.felder.art, 1);
  assert.equal(p1.felder.anzahl, 8);
  assert.equal(p1.felder.speicher, -1);
  assert.deepEqual(p1.felder.cues.map((c) => c.hot), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(p1.felder.cues.map((c) => c.zeit), cues.map((c) => c.ms));
  assert.ok(p1.felder.cues.every((c) => c.kennung === 'PCPT' && c.art === 1 && c.status === 1 && c.schleife === 0));
  assert.equal(p2.felder.art, 0);
  assert.equal(p2.felder.anzahl, 0);
  const [q1, q2] = abschnitte(doc, 'PCO2');
  assert.equal(q1.felder.art, 1);
  assert.equal(q1.felder.anzahl, 8);
  assert.deepEqual(q1.felder.cues.map((c) => c.hot), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(q1.felder.cues.map((c) => c.zeit), cues.map((c) => c.ms));
  assert.ok(q1.felder.cues.every((c) => c.kennung === 'PCP2' && c.art === 1 && c.schleife === 0));
  assert.equal(q2.felder.anzahl, 0);
});

test('the input order does not matter: hot cues are written by slot, memory cues by time', () => {
  const cues = [hot(5, 50000), memory(9000), hot(2, 2000), memory(3000), hot(8, 80000), memory(6000)];
  const doc = orakel(datei(pcob(cues, 'hot'), pcob(cues, 'memory')));
  const [h, m] = abschnitte(doc, 'PCOB');
  assert.deepEqual(h.felder.cues.map((c) => [c.hot, c.zeit]), [[2, 2000], [5, 50000], [8, 80000]]);
  assert.deepEqual(m.felder.cues.map((c) => [c.hot, c.zeit]), [[0, 3000], [0, 6000], [0, 9000]]);
});

test('a cue with loop_ms 8000 ends at ms + 8000 in PCPT and PCP2; a cue without loop_ms has no loop in either', () => {
  const cues = [hot(1, 4000, { loop_ms: 8000 }), hot(2, 20000), hot(3, 30000, { loop_ms: null }), memory(500, { loop_ms: 2000 }), memory(900)];
  const doc = orakel(datei(pcob(cues, 'hot'), pcob(cues, 'memory'), pco2(cues, 'hot'), pco2(cues, 'memory')));
  const [pH, pM] = abschnitte(doc, 'PCOB');
  const [qH, qM] = abschnitte(doc, 'PCO2');
  for (const [h, m] of [[pH, pM], [qH, qM]]) {
    assert.deepEqual(h.felder.cues.map((c) => [c.art, c.zeit, c.schleife]), [[2, 4000, 12000], [1, 20000, 0], [1, 30000, 0]]);
    assert.deepEqual(m.felder.cues.map((c) => [c.art, c.zeit, c.schleife]), [[2, 500, 2500], [1, 900, 0]]);
  }
  const e = pcp2Eintraege(pco2(cues, 'hot'));
  assert.deepEqual(e.map((x) => [x.zaehler, x.nenner]), [[0, 0], [0, 0], [0, 0]], 'loops are manual: no quantized size');
});

test('a memory cue list of 10 is written in time order and leaves the hot list empty', () => {
  const cues = Array.from({ length: 10 }, (_, i) => memory(60000 - i * 5000));
  const doc = orakel(datei(pcob(cues, 'hot'), pcob(cues, 'memory'), pco2(cues, 'hot'), pco2(cues, 'memory')));
  const [h, m] = abschnitte(doc, 'PCOB');
  assert.equal(h.felder.anzahl, 0);
  assert.equal(m.felder.anzahl, 10);
  assert.deepEqual(m.felder.cues.map((c) => c.zeit), [15000, 20000, 25000, 30000, 35000, 40000, 45000, 50000, 55000, 60000]);
  assert.ok(m.felder.cues.every((c) => c.hot === 0));
  const [qh, qm] = abschnitte(doc, 'PCO2');
  assert.equal(qh.felder.anzahl, 0);
  assert.equal(qm.felder.cues.length, 10);
  assert.ok(qm.felder.cues.every((c) => c.hot === 0));
});

test('PCPT and PCP2 entries carry the structure of the reference', () => {
  const b = pcob([hot(3, 1234)], 'hot');
  const s = liesAnlz(datei(b)).find((x) => x.tag === 'PCOB');
  assert.equal(12 + s.kopf.length, 24);
  assert.equal(12 + s.kopf.length + s.nutz.length, 24 + 56);
  const e = s.nutz;
  assert.equal(e.subarray(0, 4).toString('latin1'), 'PCPT');
  assert.equal(e.readUInt32BE(4), 28);
  assert.equal(e.readUInt32BE(8), 56);
  assert.equal(e.readUInt32BE(12), 3);
  assert.equal(e.readUInt32BE(16), 1);
  assert.equal(e.readUInt16BE(24), 0xffff);
  assert.equal(e.readUInt16BE(26), 0xffff);
  assert.equal(e.subarray(28, 32).toString('hex'), '010003e8');
  assert.ok(e.subarray(40).every((x) => x === 0));
  const x = liesAnlz(datei(pco2([hot(3, 1234)], 'hot'))).find((y) => y.tag === 'PCO2');
  assert.equal(12 + x.kopf.length, 20);
  assert.equal(x.nutz.subarray(0, 4).toString('latin1'), 'PCP2');
  assert.equal(x.nutz.readUInt32BE(4), 16);
  assert.equal(x.nutz.readUInt32BE(8), x.nutz.length);
  assert.equal(x.nutz.subarray(16, 20).toString('hex'), '010003e8');
});

test('a comment with an umlaut round-trips as UTF-16BE with a terminating zero; an empty comment has length 0', () => {
  const cues = [hot(1, 1000, { name: 'Übergang ß' }), hot(2, 2000), hot(3, 3000, { name: 'Drop 🔥' }), memory(500, { name: 'Intro' })];
  const e = pcp2Eintraege(pco2(cues, 'hot'));
  assert.equal(e[0].komm, 'Übergang ß');
  assert.equal(e[0].lenKomm, ('Übergang ß'.length + 1) * 2);
  assert.equal(e[0].abschluss, '0000');
  assert.equal(e[0].laenge, 68 + e[0].lenKomm);
  assert.equal(e[1].komm, '');
  assert.equal(e[1].lenKomm, 0);
  assert.equal(e[1].laenge, 68);
  assert.equal(e[2].komm, 'Drop 🔥', 'a character outside the BMP survives as a surrogate pair');
  assert.equal(e[2].lenKomm, ('Drop 🔥'.length + 1) * 2);
  assert.equal(pcp2Eintraege(pco2(cues, 'memory'))[0].komm, 'Intro');
  const doc = orakel(datei(pco2(cues, 'hot')));
  assert.equal(doc.kette_endet_am_dateiende, true, 'the oracle steps over comments by the entry length');
  assert.deepEqual(abschnitte(doc, 'PCO2')[0].felder.cues.map((c) => c.zeit), [1000, 2000, 3000]);
});

test('a comment is cut at 255 UTF-16 units and never ends in half a surrogate pair', () => {
  const lang = pcp2Eintraege(pco2([hot(1, 1, { name: 'x'.repeat(400) })], 'hot'))[0];
  assert.equal(lang.komm.length, 255);
  const paar = pcp2Eintraege(pco2([hot(1, 1, { name: `${'x'.repeat(254)}🔥` })], 'hot'))[0];
  assert.equal(paar.komm, 'x'.repeat(254));
  assert.equal(paar.lenKomm, 255 * 2);
});

test('colors: #ff0000 maps to the red of the palette, every palette color maps to itself', () => {
  assert.equal(PALETTE.length, 62);
  assert.deepEqual(PALETTE.map((p) => p.code), Array.from({ length: 62 }, (_, i) => i + 1));
  assert.equal(new Set(PALETTE.map((p) => p.rgb.join())).size, 62, 'no two codes share a color');
  assert.equal(farbeNaechste([255, 0, 0]), 0x29);
  assert.deepEqual(PALETTE[0x29 - 1].rgb, [0xe0, 0x28, 0x23]);
  for (const p of PALETTE) assert.equal(farbeNaechste(p.rgb), p.code, `code ${p.code}`);
  assert.equal(farbeNaechste([0, 0, 255]), 0x01, 'blue');
  assert.equal(farbeNaechste([0, 255, 0]), 0x16, 'green');
  assert.equal(farbeNaechste([300, -5, 0.4]), farbeNaechste([255, 0, 0]), 'out-of-range components are clamped');
  assert.throws(() => farbeNaechste([1, 2]), RangeError);
  assert.throws(() => farbeNaechste([1, 2, NaN]), RangeError);
});

test('PCP2 writes the color code and the RGB bytes after the comment', () => {
  const rot = PALETTE[0x29 - 1];
  const cues = [
    hot(1, 1000, { farbe_id: rot.code, farbe_rgb: null, name: 'Rot' }),                 // palette color from the code
    hot(2, 2000, { farbe_id: 0x01, farbe_rgb: [10, 20, 30] }),                           // own RGB next to the code
    hot(3, 3000, { farbe_id: 0, farbe_rgb: [255, 0, 0] }),                               // code derived from the RGB
    hot(4, 4000),                                                                         // no color at all
    memory(5000, { farbe_id: 0x15 }),
  ];
  const e = pcp2Eintraege(pco2(cues, 'hot'));
  assert.deepEqual([e[0].code, e[0].rgb], [0x29, rot.rgb]);
  assert.deepEqual([e[1].code, e[1].rgb], [0x01, [10, 20, 30]]);
  assert.deepEqual([e[2].code, e[2].rgb], [0x29, [255, 0, 0]]);
  assert.deepEqual([e[3].code, e[3].rgb], [0, [0, 0, 0]]);
  assert.ok(e.every((x) => x.farbeId === 0), 'the memory cue color table id stays 0');
  assert.ok(e.every((x) => x.rest.length === 20 && x.rest.every((v) => v === 0)));
  assert.deepEqual(pcp2Eintraege(pco2(cues, 'memory'))[0].code, 0x15);
  assert.throws(() => pco2([hot(1, 1, { farbe_id: 63 })], 'hot'), RangeError);
  assert.throws(() => pco2([hot(1, 1, { farbe_id: -1 })], 'hot'), RangeError);
});

test('zero cues give empty sections with the descriptor header lengths and words', () => {
  const lage = (tag, n) => EXT.find((a) => a.abschnitt === `${tag}#${n}`);
  const pruefe = (b, d) => {
    assert.equal(b.length, d.kopf_laenge, `${d.abschnitt} is header only`);
    assert.equal(b.readUInt32BE(4), d.kopf_laenge);
    assert.equal(b.readUInt32BE(8), b.length);
    for (const w of d.woerter) {
      if (w.variabel) continue;
      assert.equal(b.readUInt32BE(parseInt(w.offset, 16)), parseInt(w.wert, 16), `${d.abschnitt} word at ${w.offset}`);
    }
  };
  pruefe(pcob([], 'hot'), { ...lage('PCOB', 1), laenge: 24 });
  pruefe(pcob([], 'memory'), lage('PCOB', 2));
  pruefe(pco2([], 'hot'), { ...lage('PCO2', 1), laenge: 20 });
  pruefe(pco2([], 'memory'), lage('PCO2', 2));
  assert.equal(pcob([], 'hot').readUInt16BE(18), 0);
  assert.equal(pco2([], 'hot').readUInt16BE(16), 0);
  // the other list kind in the input does not leak into the list asked for
  assert.equal(pcob([memory(1)], 'hot').length, 24);
  assert.equal(pcob([hot(1, 1)], 'memory').length, 24);
});

test('times are rounded half up and clamped to the field width', () => {
  const cues = [hot(1, 1000.5), hot(2, 1000.49), hot(3, -20), hot(4, 5e12), hot(5, 100, { loop_ms: 2.5 })];
  const doc = orakel(datei(pcob(cues, 'hot')));
  assert.deepEqual(abschnitte(doc, 'PCOB')[0].felder.cues.map((c) => [c.zeit, c.schleife]),
    [[1001, 0], [1000, 0], [0, 0], [0xffffffff, 0], [100, 103]]);
});

test('refusals: a hot slot outside 1..8 or used twice, an unknown list', () => {
  assert.throws(() => pcob([hot(0, 100)], 'hot'), RangeError);
  assert.throws(() => pcob([hot(9, 100)], 'hot'), RangeError);
  assert.throws(() => pco2([hot(1.5, 100)], 'hot'), RangeError);
  assert.throws(() => pcob([hot(2, 100), hot(2, 900)], 'hot'), /twice/);
  assert.throws(() => pco2([hot(2, 100), hot(2, 900)], 'hot'), /twice/);
  assert.throws(() => pcob([], 'x'), RangeError);
  // memory cues need no slot
  assert.equal(pcob([memory(1), memory(2)], 'memory').readUInt16BE(18), 2);
});

test('schreibeDat carries the cues of a track in its two PCOB sections and keeps the section order', () => {
  const cues = [...acht(), memory(4000, { name: 'Bar one' }), memory(64000)];
  const b = schreibeDat(track(cues));
  assert.deepEqual(liesAnlz(b).map((s) => s.tag), ['PMAI', 'PPTH', 'PVBR', 'PCOB', 'PCOB']);
  assert.equal(b.readUInt32BE(8), b.length);
  const doc = orakel(b);
  assert.equal(doc.kette_endet_am_dateiende, true);
  const [h, m] = abschnitte(doc, 'PCOB');
  assert.equal(h.felder.art, 1);
  assert.deepEqual(h.felder.cues.map((c) => [c.hot, c.zeit]), cues.slice(0, 8).map((c) => [c.slot, c.ms]));
  assert.equal(m.felder.art, 0);
  assert.deepEqual(m.felder.cues.map((c) => [c.hot, c.zeit]), [[0, 4000], [0, 64000]]);
  // without cues both lists are the empty header-only form
  const leer = schreibeDat(track([]));
  assert.equal(abschnitte(orakel(leer), 'PCOB').every((a) => a.felder.anzahl === 0 && a.laenge === 24), true);
});

test('negative control: a PCPT entry length that is not 56 makes the oracle read the next entry from the wrong place', () => {
  const b = Buffer.from(pcob([hot(1, 1000), hot(2, 2000)], 'hot'));
  b.writeUInt32BE(40, 24 + 8);                   // len_entry of the first entry
  const doc = orakel(datei(b, pcob([], 'memory')));
  const cues = abschnitte(doc, 'PCOB')[0].felder.cues;
  assert.notDeepEqual(cues.map((c) => c.zeit), [1000, 2000]);
});

test('abschnitt() framing is what the cue sections are built on (a PCOB is a valid section of its own)', () => {
  const s = pcob([hot(1, 10)], 'hot');
  assert.deepEqual(s, abschnitt('PCOB', s.subarray(12, 24), s.subarray(24)));
});
