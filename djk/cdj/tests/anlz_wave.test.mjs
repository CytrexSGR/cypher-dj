// Detail and color waveform encoders (plan task 13): entry counts, the sweep read back through the Python oracle, band order, value ranges, the
// 100 to 150 per second resampling, PWVC, and the committed `wellen` block of the structure descriptor. Pure: no ffmpeg, no foreign reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { neuAbtasten, pwav, pwv3, pwv4, pwv5, pwv6, pwv7, pwvc } from '../anlz/wave.ts';

const HIER = path.dirname(new URL(import.meta.url).pathname);
const ANLZ_ORAKEL = path.join(HIER, 'orakel', 'anlz_orakel.py');
const DESKRIPTOR = JSON.parse(fs.readFileSync(path.join(HIER, 'daten', 'referenz_struktur.json'), 'utf8'));
const WELLEN = DESKRIPTOR.anlz.wellen;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cdj-anlz-welle-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let zaehler = 0;
/** The independent reader: header facts and the raw payload of the one section in `bytes` (the section is wrapped in a file of its own). */
const orakel = (bytes) => {
  const p = path.join(tmp, `s${zaehler++}.EXT`);
  const pmai = Buffer.alloc(28);
  pmai.write('PMAI', 0, 'latin1');
  pmai.writeUInt32BE(28, 4);
  pmai.writeUInt32BE(28 + bytes.length, 8);
  fs.writeFileSync(p, Buffer.concat([pmai, bytes]));
  const d = JSON.parse(execFileSync('python3', ['-I', ANLZ_ORAKEL, '--voll', p], { encoding: 'utf8', maxBuffer: 64 << 20 }));
  assert.equal(d.kette_endet_am_dateiende, true);
  const a = d.abschnitte[1];
  return { ...a, daten: Buffer.from(a.felder.daten_hex ?? '', 'hex') };
};

/** A synthetic welle of `n` frames at 100 per second; `f(i)` gives the peaks [low, mid, high], the rms is `rmsFaktor` of them. */
const welle = (n, f, rmsFaktor = 0.5) => {
  const werte = new Float32Array(n * 3);
  const rms = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const v = f(i); werte.set(v, i * 3); rms.set(v.map((x) => x * rmsFaktor), i * 3); }
  return { werte, rms, rahmen: n };
};
/** Low band loud in the first third, mid in the second, high in the last. */
const sweep = (n) => welle(n, (i) => [i < n / 3 ? 1 : 0, i >= n / 3 && i < (2 * n) / 3 ? 1 : 0, i >= (2 * n) / 3 ? 1 : 0]);
const pearson = (a, b) => {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return sab / Math.sqrt(saa * sbb);
};

test('descriptor: the committed wellen block holds the band order, the layouts and the maxima per byte position', () => {
  assert.deepEqual(WELLEN.baender, ['low', 'mid', 'high']);
  assert.equal(WELLEN.maxima.pwv4.length, 6);
  assert.equal(WELLEN.maxima.pwv6.length, 3);
  assert.equal(WELLEN.maxima.pwv7.length, 3);
  assert.deepEqual(WELLEN.maxima.pwv7, [127, 127, 127]);
  for (const m of Object.values(WELLEN.maxima).flat()) assert.ok(Number.isInteger(m) && m >= 0 && m <= 255);
  for (const k of ['pwv3_byte', 'pwv5_wort', 'pwv4_spalte', 'pwv7_eintrag', 'pwv6_eintrag']) assert.equal(typeof WELLEN[k], 'string');
});

test('entry counts: ceil(duration * 150) for PWV3, PWV5, PWV7; 1200 for PWV4 and PWV6; header facts equal the descriptor', () => {
  const w = sweep(3000);
  const faelle = [
    [pwv3(w, 30), 'PWV3', 1, 4500, 24, 0x00960000],
    [pwv5(w, 30), 'PWV5', 2, 4500, 24, 0x00960305],
    [pwv7(w, 30), 'PWV7', 3, 4500, 24, 0x00960000],
    [pwv4(w, 30), 'PWV4', 6, 1200, 24, 0],
    [pwv6(w, 30), 'PWV6', 3, 1200, 20, null],
  ];
  for (const [b, tag, eintragBytes, n, kopfLaenge, unbekannt] of faelle) {
    const o = orakel(b);
    assert.equal(o.tag, tag);
    assert.equal(o.kopf_laenge, kopfLaenge, tag);
    assert.equal(o.laenge, kopfLaenge + eintragBytes * n, tag);
    assert.equal(o.felder.eintrag_bytes, eintragBytes, tag);
    assert.equal(o.felder.eintraege, n, tag);
    assert.equal(o.daten.length, eintragBytes * n, tag);
    if (unbekannt !== null) assert.equal(o.kopf_woerter[5], unbekannt, tag);
  }
  // a fractional duration rounds the count up; a longer track scales it
  assert.equal(orakel(pwv3(sweep(1000), 7.3)).felder.eintraege, Math.ceil(7.3 * 150));
  assert.equal(orakel(pwv7(sweep(100), 1)).felder.eintraege, 150);
  // header words of the committed descriptor: the same constants
  const ex = (tag, wo) => DESKRIPTOR.anlz[wo].abschnitte.find((a) => a.tag === tag);
  assert.equal(ex('PWV3', 'ext').kopf_laenge, 24);
  assert.equal(ex('PWV5', 'ext').woerter.find((x) => x.offset === '0x14').wert, '0x00960305');
  assert.equal(ex('PWV4', 'ext').laenge, 24 + 6 * 1200);
  assert.equal(ex('PWV6', 'ex2').laenge, 20 + 3 * 1200);
  assert.equal(ex('PWV7', 'ex2').woerter.find((x) => x.offset === '0x14').wert, '0x00960000');
});

test('PWV5 colour: red-dominant in the low third, green in the mid third, blue in the high third; height 31 where a band peaks', () => {
  const o = orakel(pwv5(sweep(3000), 30));
  const n = o.felder.eintraege;
  const wort = (i) => o.daten.readUInt16BE(i * 2);
  const rgbh = (i) => ({ r: (wort(i) >> 13) & 7, g: (wort(i) >> 10) & 7, b: (wort(i) >> 7) & 7, h: (wort(i) >> 2) & 31, tief: wort(i) & 3 });
  for (const i of [10, 400, 1000]) assert.deepEqual(rgbh(i), { r: 7, g: 0, b: 0, h: 31, tief: 0 }, `entry ${i}`);
  for (const i of [1700, 2250, 2900]) assert.deepEqual(rgbh(i), { r: 0, g: 7, b: 0, h: 31, tief: 0 }, `entry ${i}`);
  for (const i of [3500, 4000, n - 5]) assert.deepEqual(rgbh(i), { r: 0, g: 0, b: 7, h: 31, tief: 0 }, `entry ${i}`);
  // colours are normalised per frame: a quiet mix keeps its proportions, the height carries the loudness
  const mix = rgbh0(pwv5(welle(300, () => [0.2, 0.1, 0.05]), 3));
  assert.deepEqual(mix, { r: 7, g: 4, b: 2, h: 6 });
  // silence is colourless and flat
  assert.deepEqual(rgbh0(pwv5(welle(300, () => [0, 0, 0]), 3)), { r: 0, g: 0, b: 0, h: 0 });
});
const rgbh0 = (b) => { const v = b.readUInt16BE(24); return { r: (v >> 13) & 7, g: (v >> 10) & 7, b: (v >> 7) & 7, h: (v >> 2) & 31 }; };

test('PWV5 and PWV3 carry the same height at the same index (the reference measurement)', () => {
  const w = welle(2000, (i) => [0.5 + 0.5 * Math.sin(i / 37), 0.3, 0.2 * Math.cos(i / 11) ** 2]);
  const a = orakel(pwv3(w, 20)).daten;
  const c = orakel(pwv5(w, 20)).daten;
  for (let i = 0; i < 3000; i++) assert.equal(a[i] & 31, (c.readUInt16BE(i * 2) >> 2) & 31, `entry ${i}`);
});

test('PWV7: bytes in the order low, mid, high; none above 127; full scale gives 127; the thirds follow the sweep', () => {
  const o = orakel(pwv7(sweep(3000), 30));
  const d = o.daten;
  const n = o.felder.eintraege;
  assert.ok(d.every((x) => x <= 127), 'no byte above 127');
  const at = (i) => [d[i * 3], d[i * 3 + 1], d[i * 3 + 2]];
  assert.deepEqual(at(500), [127, 0, 0]);
  assert.deepEqual(at(2000), [0, 127, 0]);
  assert.deepEqual(at(n - 10), [0, 0, 127]);
  // full scale on all three bands gives 127, and an out-of-range input is clamped, not wrapped
  assert.deepEqual([...orakel(pwv7(welle(300, () => [1, 1, 1]), 3)).daten.subarray(0, 3)], [127, 127, 127]);
  assert.deepEqual([...orakel(pwv7(welle(300, () => [4, -2, 1.5]), 3)).daten.subarray(0, 3)], [127, 0, 127]);
  assert.deepEqual([...orakel(pwv7(welle(300, () => [0.5, 0.25, 0.1]), 3)).daten.subarray(0, 3)], [64, 32, 13]);
});

test('PWV6: same band order, none above 127, 1200 entries; no claim about its scale beyond that', () => {
  const o = orakel(pwv6(sweep(3000), 30));
  const d = o.daten;
  assert.ok(d.every((x) => x <= 127));
  const at = (i) => [d[i * 3], d[i * 3 + 1], d[i * 3 + 2]];
  const [l, m, h] = [at(100), at(600), at(1100)];
  assert.ok(l[0] > 0 && l[1] === 0 && l[2] === 0, `low third ${l}`);
  assert.ok(m[0] === 0 && m[1] > 0 && m[2] === 0, `mid third ${m}`);
  assert.ok(h[0] === 0 && h[1] === 0 && h[2] > 0, `high third ${h}`);
  // monotone: a louder input never gives a smaller byte
  let letzter = -1;
  for (const pegel of [0, 0.1, 0.3, 0.6, 1]) {
    const x = orakel(pwv6(welle(300, () => [pegel, 0, 0]), 3)).daten[0];
    assert.ok(x >= letzter, `level ${pegel}`);
    letzter = x;
  }
});

test('PWV4: b3, b4, b5 follow low, mid, high; b2 follows low; b0 is non-decreasing with the summed peak; b1 is its complement', () => {
  const o = orakel(pwv4(sweep(3000), 30));
  const d = o.daten;
  const spalte = (i) => [...d.subarray(i * 6, i * 6 + 6)];
  const maxima = WELLEN.maxima.pwv4;
  for (const [i, band] of [[100, 3], [600, 4], [1100, 5]]) {
    const s = spalte(i);
    assert.equal(s[band], maxima[band], `column ${i} band byte ${band}`);
    for (const k of [3, 4, 5]) if (k !== band) assert.equal(s[k], 0, `column ${i} byte ${k}`);
    assert.equal(s[2], i === 100 ? maxima[2] : 0, `b2 follows low only (column ${i})`);
  }
  // b0 against the summed band peak: a ramp of the summed peak gives a non-decreasing b0 and b1 = range - b0
  const w = welle(1200, (i) => { const x = i / 1199; return [x * 0.5, x * 0.3, x * 0.2]; });
  const r = orakel(pwv4(w, 12)).daten;
  let vorher = -1;
  for (let i = 0; i < 1200; i++) {
    assert.ok(r[i * 6] >= vorher, `b0 at ${i}`);
    vorher = r[i * 6];
    assert.ok(Math.abs(r[i * 6] + r[i * 6 + 1] - maxima[0]) <= 1, `b1 complements b0 at ${i}`);
  }
  assert.ok(r[1199 * 6] > r[0]);
  // no byte above the measured maximum of its position
  const alle = orakel(pwv4(welle(600, () => [3, 3, 3]), 6)).daten;
  for (let i = 0; i < alle.length; i++) assert.ok(alle[i] <= maxima[i % 6], `byte ${i % 6}`);
});

test('envelope correlation of each decoded band with the input is above 0.9 (PWV7, PWV4 b3..b5); PWV6 only monotone', () => {
  const n = 6000;
  const huellen = [(t) => 0.5 + 0.5 * Math.sin(t / 150), (t) => 0.5 + 0.5 * Math.sin(t / 90 + 1), (t) => 0.5 + 0.5 * Math.sin(t / 230 + 2)];
  const w = welle(n, (i) => huellen.map((h) => h(i)));
  const o7 = orakel(pwv7(w, 60));
  for (let band = 0; band < 3; band++) {
    const dekodiert = [], eingang = [];
    for (let i = 0; i < o7.felder.eintraege; i++) { dekodiert.push(o7.daten[i * 3 + band]); eingang.push(huellen[band](Math.floor((i * 100) / 150))); }
    assert.ok(pearson(dekodiert, eingang) > 0.9, `PWV7 band ${band}: ${pearson(dekodiert, eingang)}`);
  }
  const o4 = orakel(pwv4(w, 60));
  for (let band = 0; band < 3; band++) {
    const dekodiert = [], eingang = [];
    for (let i = 0; i < 1200; i++) {
      dekodiert.push(o4.daten[i * 6 + 3 + band]);
      eingang.push(Math.max(...Array.from({ length: 5 }, (_, j) => huellen[band](i * 5 + j))));
    }
    assert.ok(pearson(dekodiert, eingang) > 0.9, `PWV4 band ${band}: ${pearson(dekodiert, eingang)}`);
  }
  const o6 = orakel(pwv6(w, 60));
  let steigend = 0, gesamt = 0;
  for (let i = 1; i < 1200; i++) {                // PWV6 follows the input's direction of change in most columns (a scale, not a shape claim)
    const dw = o6.daten[i * 3] - o6.daten[(i - 1) * 3];
    const di = huellen[0](i * 5) - huellen[0](i * 5 - 5);
    if (dw !== 0 && di !== 0) { gesamt++; if (Math.sign(dw) === Math.sign(di)) steigend++; }
  }
  assert.ok(steigend / gesamt > 0.9);
});

test('an impulse at 10 s appears in PWV3 at entry 1500 +- 1 and keeps its peak through the 100 to 150 resampling', () => {
  const w = welle(3000, (i) => (i === 1000 ? [0.5, 0, 0] : [0, 0, 0]));
  const d = orakel(pwv3(w, 30)).daten;
  const treffer = [...d].map((x, i) => [x & 31, i]).filter(([h]) => h > 0);
  assert.ok(treffer.length >= 1 && treffer.length <= 2, `entries ${JSON.stringify(treffer)}`);
  for (const [h, i] of treffer) { assert.equal(h, Math.round(31 * 0.5)); assert.ok(Math.abs(i - 1500) <= 1, `entry ${i}`); }
  // the same through PWV7 and PWV5
  const d7 = orakel(pwv7(w, 30)).daten;
  assert.ok([...d7].some((x) => x === 64));
  const d5 = orakel(pwv5(w, 30)).daten;
  assert.ok(d5.length === 9000 && [...Array(4500).keys()].some((i) => ((d5.readUInt16BE(i * 2) >> 2) & 31) === 16));
});

test('whiteness: round(7 * rmsMax / peakMax) over the window; a window whose peak is 0 has whiteness 0', () => {
  const mit = (peak, rmsFaktor) => orakel(pwv3(welle(300, () => peak, rmsFaktor), 3)).daten[0];
  assert.equal(mit([1, 0, 0], 0.5) >> 5, 4);
  assert.equal(mit([1, 0, 0], 1) >> 5, 7);
  assert.equal(mit([1, 0, 0], 0) >> 5, 0);
  assert.equal(mit([0.5, 0.25, 0.1], 0.2) >> 5, Math.round((7 * 0.1) / 0.5));
  // a window with rms but no peak is flat and colourless
  assert.equal(mit([0, 0, 0], 1), 0);
  const w = welle(300, () => [0, 0, 0]);
  w.rms.fill(0.4);
  assert.equal(orakel(pwv3(w, 3)).daten[0], 0);
  // PWV3 is the PWAV rule at 150 per second: the same packing for the same window
  const gleich = welle(400, () => [0.6, 0.2, 0.1], 0.7);
  assert.equal(orakel(pwv3(gleich, 4)).daten[0], pwav(gleich, 4)[20]);
});

test('neuAbtasten: maximum over every overlapping source frame, no interpolation; upsampling repeats, downsampling keeps peaks', () => {
  const einKanal = (xs) => ({ werte: Float32Array.from(xs.flatMap((x) => [x, 0, 0])), rms: new Float32Array(xs.length * 3), rahmen: xs.length });
  const kanal0 = (arr) => [...arr].filter((_, i) => i % 3 === 0);
  // 100 -> 150: column i covers frames [2i/3, 2(i+1)/3)
  assert.deepEqual(kanal0(neuAbtasten(einKanal([1, 2, 3]), 150)), [1, 2, 2, 3, 3]);
  assert.deepEqual(kanal0(neuAbtasten(einKanal([1, 2, 3, 4]), 150)), [1, 2, 2, 3, 4, 4]);
  // 100 -> 50: two frames per column, the larger wins
  assert.deepEqual(kanal0(neuAbtasten(einKanal([1, 9, 3, 2]), 50)), [9, 3]);
  // identity at 100, and the other two channels stay in their lanes
  const w = welle(5, (i) => [i, 10 + i, 20 + i]);
  assert.deepEqual([...neuAbtasten(w, 100)], [...w.werte]);
  assert.equal(neuAbtasten(w, 150).length, 8 * 3);
  // empty input
  assert.equal(neuAbtasten({ werte: new Float32Array(0), rms: new Float32Array(0), rahmen: 0 }, 150).length, 0);
});

test('frames beyond the duration (decoder padding) are not encoded; an unknown duration (0) keeps all frames; counts follow the duration', () => {
  const w = welle(1000, (i) => (i >= 500 ? [1, 1, 1] : [0, 0, 0]));       // 10 s of frames, loud from 5 s on
  const d = orakel(pwv7(w, 5)).daten;                                       // duration 5 s: 750 entries, all of them the quiet half
  assert.equal(d.length, 750 * 3);
  assert.ok(d.every((x) => x === 0));
  // the previews cover only the frames up to duration + 1 s (600 here), so the loud half starts at column 1000 of 1200
  const p4 = orakel(pwv4(w, 5)).daten;
  assert.equal(p4[900 * 6 + 3], 0);
  assert.equal(p4[1100 * 6 + 3], WELLEN.maxima.pwv4[3]);
  const alle = orakel(pwv7(w, 0));
  assert.equal(alle.felder.eintraege, 1500);
  // a duration longer than the frames: the missing tail is zero, the count still follows the duration
  const kurz = orakel(pwv7(welle(100, () => [1, 1, 1]), 4));
  assert.equal(kurz.felder.eintraege, 600);
  assert.ok(kurz.daten.subarray(300 * 3).every((x) => x === 0));
});

test('an empty welle writes flat sections of the full preview width and empty detail sections', () => {
  const leer = { werte: new Float32Array(0), rms: new Float32Array(0), rahmen: 0 };
  const p6 = pwv6(leer, 0);
  assert.ok(p6.subarray(p6.readUInt32BE(4)).length === 1200 * 3 && p6.subarray(p6.readUInt32BE(4)).every((x) => x === 0));
  const p4 = pwv4(leer, 0).subarray(24);
  assert.equal(p4.length, 1200 * 6);
  const stille = [0, WELLEN.maxima.pwv4[1], 0, 0, 0, 0];
  for (let i = 0; i < 1200; i++) assert.deepEqual([...p4.subarray(i * 6, i * 6 + 6)], stille, 'silence: b1 is the complement of b0');
  assert.equal(orakel(pwv3(leer, 0)).felder.eintraege, 0);
  assert.equal(orakel(pwv7(leer, 2)).felder.eintraege, 300);
});

test('pwvc: the descriptor\'s most frequent triple after a reserved u16, 20 bytes', () => {
  const b = pwvc();
  assert.equal(b.length, 20);
  const o = orakel(b);
  assert.equal(o.tag, 'PWVC');
  assert.equal(o.kopf_laenge, 14);
  assert.equal(o.laenge, 20);
  assert.equal(o.felder.wort_12, 0);
  assert.deepEqual([o.felder.v1, o.felder.v2, o.felder.v3], DESKRIPTOR.anlz.pwvc_haeufigstes_tripel);
  const ex2 = DESKRIPTOR.anlz.ex2.abschnitte.find((a) => a.tag === 'PWVC');
  assert.equal(ex2.laenge, 20);
  assert.equal(ex2.kopf_laenge, 14);
});

test('the constants of wave.ts equal the committed descriptor (maxima of PWV4, the PWVC triple)', async () => {
  const m = await import('../anlz/wave.ts');
  assert.deepEqual([...m.PWV4_MAX], WELLEN.maxima.pwv4);
  assert.deepEqual([...m.PWVC_TRIPEL], DESKRIPTOR.anlz.pwvc_haeufigstes_tripel);
});
