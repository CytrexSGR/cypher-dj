// Wave 22 B4: the verdict logic of proj_analyse urteil and the resonance hint, each part from the numbers of the report it came from:
// (a) a break (marke abfall) is no pegel_zu_leise, (b) bogen_flach also when the drop stands out less than 3 dB against intro and outro,
// (c) mono_tief ignores a decay far under the track's level (-59 LUFS), (d) the fundamental of a played sub bass (F1, 43.7 Hz) is no resonance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StreifenAnalysator, hinweiseQuelle, resonanzVorschlag } from '../project/sound_measurement.ts';
import { ZWOELFTEL_HZ } from '../project/sound_contract.ts';
import { neuesProjekt } from '../project/model.ts';
import { urteil, ohneRoll } from '../project/ear_verdict.ts';
import { grundtoeneHz, grooveMass } from '../project/ear_notes.ts';
import { KlangAnalyse } from '../areas/proj/sound_analysis.ts';
import { aufbau } from './support/output_setup.mjs';

const RATE = 48000, SEK = 16, FRAMES = RATE * SEK;   // 8 bars at 120 bpm, blocks of 2 bars = 4 s
function stereo(fl, fr) {
  const a = new Float32Array(FRAMES * 2);
  for (let i = 0; i < FRAMES; i++) { a[2 * i] = fl(i); a[2 * i + 1] = fr(i); }
  return a;
}
const sin = (hz, amp, f = 1) => (i) => f * amp * Math.sin(2 * Math.PI * hz * i / RATE);
const summe = (...fs) => (i) => fs.reduce((s, f) => s + f(i), 0);
const huell = (fs, amp) => (i) => fs(i) * amp(i / RATE);
function messen(a) {
  const an = new StreifenAnalysator(a.length / 2);
  for (let o = 0; o < a.length; o += 65536) an.schiebe(a.subarray(o, Math.min(a.length, o + 65536)));
  return an.ende();
}
const mono = (f) => messen(stereo(f, f));
const spur = (id, name) => ({ id, nr: 1, name, farbe: '#888', art: 'instrument', fader_db: 0, pan: 0, mute: false, solo: false, clips: [] });
function lauf(defs) {
  const p = neuesProjekt('t');
  p.spuren = defs.map((d) => d.spur);
  return urteil({ projekt: p, von: 0, bis: 32, takteJeBlock: 2, spuren: defs.map((d) => ({ id: d.spur.id, name: d.spur.name, messung: d.m })), master: null, begrenzt: false });
}
const art = (r, a) => r.befunde.filter((b) => b.art === a);

test('B4a: a kick far under the hats in a section marked abfall (a break) is no pegel_zu_leise, the same gap in a steady mix still is', () => {
  // the break (4 to 8 s, bars 3-4) drops the whole mix by about 9 dB; the kick is filtered from 3 s to 9 s (a whole second more on each side, so the
  // 0.68 s analysis window does not smear the loud kick into the break) and sits 20 dB under the hats there
  const pause = (s) => s >= 4 && s < 8, kickPause = (s) => s >= 3 && s < 9;
  const kick = mono(huell(sin(60, 1), (s) => (kickPause(s) ? 0.02 : 0.4)));
  const hats = mono(huell(sin(8000, 1), (s) => (pause(s) ? 0.2 : 0.4)));
  const a = lauf([{ spur: spur('s1', 'Kick'), m: kick }, { spur: spur('s2', 'Hats'), m: hats }]);
  assert.equal(a.abschnitte[1].marke, 'abfall', JSON.stringify(a.abschnitte.map((x) => x.marke)));
  assert.equal(art(a, 'pegel_zu_leise').length, 0, a.zeilen.join('\n'));
  assert.ok(a.ungeprueft.some((u) => /abfall/.test(u) && /bars 3-4/.test(u)), JSON.stringify(a.ungeprueft));
  // no break: the kick is just too quiet all the time
  const still = lauf([{ spur: spur('s1', 'Kick'), m: mono(sin(60, 0.01)) }, { spur: spur('s2', 'Hats'), m: mono(sin(8000, 0.4)) }]);
  assert.equal(art(still, 'pegel_zu_leise').length, 1);
  assert.ok(!still.ungeprueft.some((u) => /abfall/.test(u)));
});

test('B4b: a drop that stands out less than 3 dB over intro and outro is bogen_flach and the line says what was compared; a real drop is not', () => {
  // intro 0.3, build 0.12, drop 0.35, outro 0.3: the whole range moves 9 dB, so the old spread rule is silent
  const sektion = (a0, a1, a2, a3) => mono(huell(summe(sin(60, 1), sin(500, 0.7)), (s) => (s < 4 ? a0 : s < 8 ? a1 : s < 12 ? a2 : a3)));
  const flach = lauf([{ spur: spur('s1', 'Lead'), m: sektion(0.3, 0.12, 0.35, 0.3) }]);
  const f = art(flach, 'bogen_flach');
  assert.equal(f.length, 1, flach.zeilen.join('\n'));
  assert.match(f[0].text, /loudest middle section \(bars 5-6\)/);
  assert.match(f[0].text, /over the intro/);
  assert.match(f[0].text, /over the outro/);
  assert.ok(f[0].wert < 3);
  const echt = lauf([{ spur: spur('s1', 'Lead'), m: sektion(0.3, 0.12, 0.6, 0.3) }]);   // +6 dB over intro and outro
  assert.equal(art(echt, 'bogen_flach').length, 0);
  // the piece ends in its drop: the loudest section is the last one and stands out far over the intro, so no alarm
  const amEnde = lauf([{ spur: spur('s1', 'Lead'), m: sektion(0.05, 0.06, 0.07, 0.5) }]);
  assert.equal(art(amEnde, 'bogen_flach').length, 0, amEnde.zeilen.join('\n'));
});

test('B4c: mono_tief ignores a decay at -59 LUFS and still finds an out of phase low end at a normal level', () => {
  const klingt = (amp) => messen(stereo(sin(60, amp), sin(60, amp, -1)));
  const leise = lauf([{ spur: spur('s1', 'EP'), m: klingt(0.0015) }]);   // about -59 dB: the level of the report's decay
  assert.equal(art(leise, 'mono_tief').length, 0, leise.zeilen.join('\n'));
  assert.equal(art(lauf([{ spur: spur('s1', 'EP'), m: klingt(0.01) }]), 'mono_tief').length, 1);
});

// a bass fundamental of F1 (43.65 Hz, MIDI 29) over noise: the strip's mean spectrum has one peak, on the note
function prng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 * 2 - 1; }; }
function mitGrundton(hz) {
  const r1 = prng(21), r2 = prng(22), n = 4 * RATE;
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { a[i] = 0.1 * r1(); b[i] = 0.1 * r2(); }
  const rein = (() => { const x = new Float32Array(n * 2); for (let i = 0; i < n; i++) { x[2 * i] = a[i]; x[2 * i + 1] = b[i]; } const an = new StreifenAnalysator(n); an.schiebe(x); return an.ende(); })();
  const band = ZWOELFTEL_HZ.findIndex((f) => f >= hz * 0.97);
  const amp = 10 ** ((rein.spektrum.mittel_db[band] + 20) / 20);
  const x = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { const s = amp * Math.sin(2 * Math.PI * hz * i / RATE); x[2 * i] = a[i] + s; x[2 * i + 1] = b[i] + s; }
  const an = new StreifenAnalysator(n); an.schiebe(x);
  const t = an.ende();
  return { quelle: { art: 'spur', id: 's2' }, name: 'Bass', stumm: t.stumm,
    lautheit: { lufs_i: null, lufs_s_max: null, lufs_m_max: null, lra: null, true_peak_dbtp: null, spitze_db: null, rms_db: null, crest_db: null },
    stereo: t.stereo, spektrum: t.spektrum, zeitbild: t.zeitbild };
}
const F1 = 440 * 2 ** ((29 - 69) / 12);

test('B4d: the resonance hint leaves out the fundamental of a played note and keeps any other peak', () => {
  const m = mitGrundton(F1);
  const ohne = hinweiseQuelle(m).filter((h) => h.art === 'resonanz');
  assert.ok(ohne.some((h) => Math.abs(12 * Math.log2(h.hz / F1)) <= 1), `the unfiltered hint names the note: ${JSON.stringify(ohne)}`);
  assert.deepEqual(hinweiseQuelle(m, [F1]).filter((h) => h.art === 'resonanz'), []);
  assert.deepEqual(resonanzVorschlag(m, [F1]), [], 'the tame proposal leaves the note alone as well');
  assert.ok(resonanzVorschlag(m).length >= 1);
  // a note elsewhere on the keyboard does not hide this peak
  assert.ok(hinweiseQuelle(m, [F1 * 2 ** (5 / 12)]).some((h) => h.art === 'resonanz'));
});

test('B4d: grundtoeneHz lists the played pitches, none for a kit track', () => {
  const clip = { id: 'c', art: 'midi', start_beat: 0, laenge_beats: 16, noten: [{ id: 'a', beat: 0, laenge: 1, ton: 29, vel: 100 }, { id: 'b', beat: 4, laenge: 1, ton: 29, vel: 100 },
    { id: 'c', beat: 12, laenge: 1, ton: 41, vel: 100 }] };
  const hz = grundtoeneHz({ clips: [clip] }, 0, 8);
  assert.equal(hz.length, 1);
  assert.ok(Math.abs(hz[0] - 43.654) < 0.01);
  assert.equal(grundtoeneHz({ clips: [clip] }, 0, 16).length, 2);
  assert.deepEqual(grundtoeneHz({ clips: [clip], geraet: { art: 'intern', name: 'kit' } }, 0, 16), []);
});

test('B4d: proj_analyse hands the notes of the analysed track to the hint (the bass of the test project plays MIDI 36, 65.4 Hz)', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const gesehen = [];
  const k = new KlangAnalyse(a.ausgabe, {
    analysiere: async (d) => ({ quelle: { stumm: false, spitze_db: -6, rms_db: -9, crest_db: 3, stereo: mitGrundton(F1).stereo, spektrum: mitGrundton(F1).spektrum,
      zeitbild: mitGrundton(F1).zeitbild, spaltenTerz: new Float32Array(30), spalten: 1, frames: d.frames[0] } }),
    hinweise: { quelle: (m, g) => { gesehen.push(g); return []; }, ueberdeckung: () => [] } });
  const prev = process.env.RENDER_ATTRAPPE_MISCHUNG;
  process.env.RENDER_ATTRAPPE_MISCHUNG = '1';
  try { await k.analysiere({ von_beat: 0, bis_beat: 8, quelle: { art: 'spur', id: 's2' } }); }
  finally { if (prev === undefined) delete process.env.RENDER_ATTRAPPE_MISCHUNG; else process.env.RENDER_ATTRAPPE_MISCHUNG = prev; }
  assert.equal(gesehen.length, 1);
  assert.equal(gesehen[0].length, 1);
  assert.ok(Math.abs(gesehen[0][0] - 65.406) < 0.01, JSON.stringify(gesehen));
});

test('B7 K9: a deliberate clap roll is no groove_lose, the call says the roll was left out; loose hits next to it are still found', () => {
  // the probe: a roll (a run that speeds up) read as 27.1 ms scatter around the 1/16 grid. Here: backbeat hits on the grid at every second beat plus four
  // rolls of 15 hits that speed up from 0.17 to 0.05 beat apart (each starts 0.2 beat after a backbeat hit and ends well before the next one)
  const note = (id, beat) => ({ id: `n${id}`, beat, laenge: 0.1, ton: 39, vel: 100 });
  const stramm = Array.from({ length: 8 }, (_, i) => 16 + i * 2);
  const roll = [];
  for (const start of [16.2, 18.2, 20.2, 22.2]) {
    let b = start;
    for (let k = 0; k < 15; k++) { roll.push(b); b += 0.17 - (0.12 * k) / 14; }
  }
  const mitClip = (beats) => ({ ...spur('s1', 'Hats'), clips: [{ id: 'c1', art: 'midi', name: 'p', start_beat: 0, laenge_beats: 32, noten: beats.map((b, i) => note(i, b)) }] });
  const m = mono(sin(8000, 0.2));
  const roh = grooveMass([...stramm, ...roll].map((b) => ({ beat: b, raster: b, laenge: 0.1, ton: 39 })), 120);
  assert.ok(roh.streuung_ms >= 25, `measured without the recognition: ${roh.streuung_ms} ms, over the threshold of 25`);
  const mit = lauf([{ spur: mitClip([...stramm, ...roll]), m }]);
  assert.equal(art(mit, 'groove_lose').length, 0, JSON.stringify(art(mit, 'groove_lose')));
  assert.ok(mit.ungeprueft.some((u) => /Hats: 60 hits in rolls/.test(u) && /no grid/.test(u)), mit.ungeprueft.join(' | '));
  const r = ohneRoll([...stramm, ...roll].map((beat) => ({ beat })));
  assert.deepEqual([r.roll, r.rest.length], [60, 8]);
  // loose hits that are no roll (gaps over 0.18 beat) stay a finding and need no roll line
  const wackel = Array.from({ length: 64 }, (_, i) => i * 0.5 + (((i * 7) % 11) - 5) * 0.04 + 0.1).filter((b) => b > 0 && b < 32);
  const w = lauf([{ spur: mitClip(wackel), m }]);
  assert.equal(art(w, 'groove_lose').length, 1);
  assert.ok(!w.ungeprueft.some((u) => /in rolls/.test(u)));
});
