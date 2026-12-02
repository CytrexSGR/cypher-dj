import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StreifenAnalysator, MONO_HZ } from '../project/sound_measurement.ts';
import { neuesProjekt } from '../project/model.ts';
import { urteil } from '../project/ear_verdict.ts';

const RATE = 48000, SEK = 16, FRAMES = RATE * SEK;   // 8 bars at 120 bpm, blocks of 2 bars
function stereo(fl, fr) {
  const a = new Float32Array(FRAMES * 2);
  for (let i = 0; i < FRAMES; i++) { a[2 * i] = fl(i); a[2 * i + 1] = fr(i); }
  return a;
}
const sin = (hz, amp, f = 1) => (i) => f * amp * Math.sin(2 * Math.PI * hz * i / RATE);
const summe = (...fs) => (i) => fs.reduce((s, f) => s + f(i), 0);
// amplitude by section: a function of the second
const huellkurve = (fs, amp) => (i) => fs(i) * amp(i / RATE);
const gate = (periode, an) => (i) => ((i / RATE) % periode) < an ? 1 : 0;
function messen(a) {
  const an = new StreifenAnalysator(a.length / 2);
  for (let o = 0; o < a.length; o += 65536) an.schiebe(a.subarray(o, Math.min(a.length, o + 65536)));
  return an.ende();
}
const mono = (f) => messen(stereo(f, f));

function note(id, beat, ton, versatz) { return { id: `n${id}`, beat, laenge: 0.2, ton, vel: 100, ...(versatz ? { versatz } : {}) }; }
function clip(noten, laenge = 32) {
  return { id: 'c1', art: 'midi', name: 'p', start_beat: 0, laenge_beats: laenge, noten };
}
function spur(id, name, noten = []) {
  return { id, nr: 1, name, farbe: '#888', art: 'instrument', fader_db: 0, pan: 0, mute: false, solo: false, clips: noten.length ? [clip(noten)] : [] };
}
function lauf(defs, mod = {}, master = null, extra = {}) {
  const p = neuesProjekt('t');
  Object.assign(p, mod);
  p.spuren = defs.map((d) => d.spur);
  return urteil({ projekt: p, von: 0, bis: 32, takteJeBlock: 2, spuren: defs.map((d) => ({ id: d.spur.id, name: d.spur.name, messung: d.m })),
    master, begrenzt: false, ...extra });
}
const art = (r, a) => r.befunde.filter((b) => b.art === a);

test('bass masking: a bass in the kick band under the kick is found, a ducked bass is not', () => {
  const kick = mono((i) => gate(0.5, 0.15)(i) * sin(60, 0.5)(i));
  const laut = mono(sin(60, 0.4));
  const leise = mono(sin(60, 0.02));
  const mit = lauf([{ spur: spur('s1', 'Kick'), m: kick }, { spur: spur('s2', 'Bass'), m: laut }]);
  const f = art(mit, 'bass_maskierung');
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].spuren.map((s) => s.name), ['Kick', 'Bass']);
  assert.match(mit.zeilen.find((z) => z.includes('bass_maskierung')), /^#\d+ (high|medium|low) \| bars 1-8 \| Kick \+ Bass \| bass_maskierung \| /);
  const ohne = lauf([{ spur: spur('s1', 'Kick'), m: kick }, { spur: spur('s2', 'Bass'), m: leise }]);
  assert.equal(art(ohne, 'bass_maskierung').length, 0);
  assert.equal(mit.gehoert, false);
  assert.match(mit.grenze, /not heard/i);
});

test('missing kick or bass track is listed as not checked, not as a finding', () => {
  const r = lauf([{ spur: spur('s1', 'Pad'), m: mono(sin(300, 0.2)) }]);
  assert.equal(art(r, 'bass_maskierung').length, 0);
  assert.ok(r.ungeprueft.some((u) => /Bass masking/.test(u)));
});

test('harshness: a mix full of 3 to 4 kHz is found, a dark mix is not', () => {
  const scharf = mono(summe(sin(100, 0.1), sin(3000, 0.25), sin(4100, 0.25)));
  const dunkel = mono(summe(sin(100, 0.3), sin(200, 0.2), sin(3000, 0.01)));
  const a = lauf([{ spur: spur('s1', 'Lead'), m: scharf }]);
  assert.equal(art(a, 'schaerfe').length, 1);
  assert.equal(art(a, 'schaerfe')[0].takt_von, 1);
  assert.equal(art(a, 'schaerfe')[0].takt_bis, 8);
  const b = lauf([{ spur: spur('s1', 'Lead'), m: dunkel }]);
  assert.equal(art(b, 'schaerfe').length, 0);
});

test('mono: an out of phase low end is found, a centred one is not', () => {
  const schief = messen(stereo(sin(60, 0.4), sin(60, 0.4, -1)));
  const mitte = mono(sin(60, 0.4));
  assert.ok(MONO_HZ === 150);
  const a = lauf([{ spur: spur('s1', 'Sub'), m: schief }]);
  const f = art(a, 'mono_tief');
  assert.equal(f.length, 1);
  assert.equal(f[0].schwere, 3);
  assert.ok(f[0].wert < 0);
  assert.equal(art(lauf([{ spur: spur('s1', 'Sub'), m: mitte }]), 'mono_tief').length, 0);
});

test('level against the role: a kick far under the hats is too quiet, a balanced pair is fine', () => {
  const leiseKick = mono(sin(60, 0.01));
  const hats = mono(sin(8000, 0.4));
  const a = lauf([{ spur: spur('s1', 'Kick'), m: leiseKick }, { spur: spur('s2', 'Hats'), m: hats }]);
  const f = art(a, 'pegel_zu_leise');
  assert.equal(f.length, 1);
  assert.equal(f[0].spuren[0].name, 'Kick');
  const b = lauf([{ spur: spur('s1', 'Kick'), m: mono(sin(60, 0.4)) }, { spur: spur('s2', 'Hats'), m: mono(sin(8000, 0.12)) }]);
  assert.equal(art(b, 'pegel_zu_leise').length + art(b, 'pegel_zu_laut').length, 0);
});

test('key clash: a bass out of the project key is found, an in-key bass is not, no key means not checked', () => {
  const m = mono(sin(80, 0.3));
  const inKey = Array.from({ length: 32 }, (_, i) => note(i, i, 36 + [0, 2, 4, 5, 7, 9, 11, 0][i % 8]));
  const falsch = Array.from({ length: 32 }, (_, i) => note(i, i, 36 + [1, 3, 6, 8, 10, 1, 3, 6][i % 8]));
  const tonart = { tonart: { grundton: 0, skala: 'major' } };
  const a = lauf([{ spur: spur('s1', 'Bass', falsch), m }], tonart);
  assert.equal(art(a, 'tonart_clash').length, 1);
  assert.equal(art(a, 'tonart_clash')[0].spuren[0].name, 'Bass');
  assert.equal(art(lauf([{ spur: spur('s1', 'Bass', inKey), m }], tonart), 'tonart_clash').length, 0);
  const keine = lauf([{ spur: spur('s1', 'Bass', falsch), m }]);
  assert.equal(art(keine, 'tonart_clash').length, 0);
  assert.ok(keine.ungeprueft.some((u) => /no key/.test(u)));
});

test('groove: scattered drum hits are found, a tight grid is not, a flat 1/16 grid is only a hint', () => {
  const m = mono(sin(60, 0.2));
  const viele = (versatz) => Array.from({ length: 32 }, (_, i) => note(i, i * 0.5 + (i % 4 === 1 ? 0.25 : 0), 36, versatz(i)));
  const lose = viele((i) => [0, 60, -50, 30, -70, 40][i % 6]);
  const stramm = viele((i) => [0, 3, -2, 1][i % 4]);
  const a = lauf([{ spur: spur('s1', 'Hats', lose), m }]);
  assert.equal(art(a, 'groove_lose').length, 1);
  assert.ok(art(a, 'groove_lose')[0].wert >= 25);
  const b = lauf([{ spur: spur('s1', 'Hats', stramm), m }]);
  assert.equal(art(b, 'groove_lose').length, 0);
});

test('energy arc: a flat project is found, one with a build and a drop is not and marks the drop', () => {
  const dichte = (amp) => huellkurve(summe(sin(60, 1), sin(500, 0.7)), amp);
  const flach = mono(dichte(() => 0.2));
  const bogen = mono(dichte((s) => (s < 4 ? 0.05 : s < 8 ? 0.1 : s < 12 ? 0.02 : 0.5)));
  const a = lauf([{ spur: spur('s1', 'Lead'), m: flach }]);
  assert.equal(art(a, 'bogen_flach').length, 1);
  assert.equal(a.abschnitte.length, 4);
  const b = lauf([{ spur: spur('s1', 'Lead'), m: bogen }]);
  assert.equal(art(b, 'bogen_flach').length, 0);
  assert.equal(b.abschnitte[3].marke, 'drop');
  assert.ok(b.abschnitte[3].schritt_db >= 4);
});

test('findings are sorted worst first and one line each', () => {
  const schief = messen(stereo(sin(60, 0.4), sin(60, 0.4, -1)));
  const a = lauf([{ spur: spur('s1', 'Sub'), m: schief }, { spur: spur('s2', 'Hats'), m: mono(sin(8000, 0.4)) }]);
  const s = a.befunde.map((b) => b.schwere);
  assert.deepEqual([...s].sort((x, y) => y - x), s);
  assert.equal(a.zeilen.length, a.befunde.length);
  for (const z of a.zeilen) assert.ok(!z.includes('\n'));
});

test('silent and missing measurements do not break the view', () => {
  const a = lauf([{ spur: spur('s1', 'Bass'), m: null }, { spur: spur('s2', 'Kick'), m: mono(() => 0) }]);
  assert.deepEqual(a.befunde, []);
  assert.equal(a.gehoert, false);
});

test('markers cut the sections and neighbouring sections with the same finding merge into one line', () => {
  const schief = messen(stereo(sin(60, 0.4), sin(60, 0.4, -1)));
  const a = lauf([{ spur: spur('s1', 'Sub'), m: schief }], { marker: [{ id: 'm1', beat: 8, name: 'build' }, { id: 'm2', beat: 24, name: 'drop' }] },
    null, { takteJeBlock: undefined });
  assert.deepEqual(a.abschnitte.map((x) => x.name), ['start', 'build', 'drop']);
  assert.equal(a.takte_je_block, null);
  const f = art(a, 'mono_tief');
  assert.equal(f.length, 1, 'three sections with the same problem are one finding');
  assert.deepEqual([f[0].takt_von, f[0].takt_bis], [1, 8]);
});

test('groove: a track that sits behind the kick is found, a perfectly flat 1/16 grid is a low hint', () => {
  const m = mono(sin(60, 0.2));
  const treffer = (v) => Array.from({ length: 32 }, (_, i) => note(i, i * 0.5, 36, v));
  const a = lauf([{ spur: spur('s1', 'Kick', treffer(0)), m }, { spur: spur('s2', 'Hats', treffer(80)), m }]);
  const f = art(a, 'groove_versetzt');
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].spuren.map((s) => s.name), ['Hats', 'Kick']);
  assert.ok(f[0].wert > 0, 'behind the kick');
  assert.match(f[0].text, /behind the kick/);
  const flach = Array.from({ length: 32 }, (_, i) => note(i, i * 0.25, 42));
  const b = lauf([{ spur: spur('s1', 'Hats', flach), m }]);
  assert.equal(art(b, 'groove_starr').length, 1);
  assert.equal(art(b, 'groove_starr')[0].schwere, 1);
});

test('the key follows the harmony lane: notes in the key of the lane are not a clash', () => {
  const m = mono(sin(80, 0.3));
  const noten = Array.from({ length: 32 }, (_, i) => note(i, i, 36 + [1, 3, 6, 8, 10, 1, 3, 6][i % 8]));   // C# minor-ish tones, out of C major
  const mod = { tonart: { grundton: 0, skala: 'major' }, harmonie: { eintraege: [{ beat: 0, grundton: 1, skala: 'major' }] } };
  const a = lauf([{ spur: spur('s1', 'Bass', noten), m }], mod);
  assert.equal(art(a, 'tonart_clash').length, 0);
  assert.equal(a.tonart, 'follows the harmony lane');
});

test('a scale stage bends the notes: the track is listed as not checked, no clash is reported', () => {
  const m = mono(sin(80, 0.3));
  const noten = Array.from({ length: 32 }, (_, i) => note(i, i, 36 + [1, 3, 6, 8, 10, 1, 3, 6][i % 8]));
  const s = spur('s1', 'Bass', noten);
  s.midi = { skala: { grundton: 0, skala: 'major' } };
  const a = lauf([{ spur: s, m }], { tonart: { grundton: 0, skala: 'major' } });
  assert.equal(art(a, 'tonart_clash').length, 0);
  assert.ok(a.ungeprueft.some((u) => /Scale or Chord stage/.test(u)));
});

test('roles come from device and name, a drum name is not a bass', async () => {
  const { rolleVon } = await import('../project/ear_roles.ts');
  const r = (name, geraet) => rolleVon({ name, geraet });
  assert.equal(r('Kick', undefined), 'kick');
  assert.equal(r('808 Drums', undefined), 'drums');
  assert.equal(r('Sub Bass', undefined), 'bass');
  assert.equal(r('Closed Hat', undefined), 'hats');
  assert.equal(r('Lead 1', undefined), 'lead');
  assert.equal(r('Track 7', undefined), 'other');
  assert.equal(r('Track 8', { art: 'wirt', name: 'surge', slot: 1, patch: 'Basses/Sub 1' }), 'bass');
  assert.equal(r('Track 9', { art: 'intern', name: 'rb338', parameter: {} }), 'bass');
  assert.equal(r('Track 10', { art: 'intern', name: 'kit', kit: 'techno' }), 'drums');
  // the slice device of a break cut plays drums; its notes are slice indices, not pitches
  assert.equal(r('Amen Break', { art: 'intern', name: 'bk', graph: 'smp-ab12cd' }), 'drums');
});

test('a break cut slice track is not checked against the key', async () => {
  const { rolleVon } = await import('../project/ear_roles.ts');
  const { tonPruefbar } = await import('../project/ear_notes.ts');
  const s = spur('s1', 'Amen Break', treffer(16, 0.5, 5));
  s.geraet = { art: 'intern', name: 'bk', graph: 'smp-ab12cd' };
  assert.equal(tonPruefbar(s, rolleVon(s)), false);
  s.geraet = { art: 'intern', name: 'bk', graph: 'acid-bass' };
  assert.equal(tonPruefbar(s, rolleVon({ ...s, name: 'Acid Bass' })), true);
});

test('the finding list is capped and says how many were left out', () => {
  const m = messen(stereo(sin(60, 0.4), sin(60, 0.4, -1)));
  const defs = Array.from({ length: 5 }, (_, i) => ({ spur: spur(`s${i}`, `Sub ${i}`), m }));
  const a = lauf(defs, {}, null, { max: 3 });
  assert.equal(a.befunde.length, 3);
  assert.equal(a.zeilen.length, 3);
  assert.ok(a.weitere >= 2);
});

// ---- the notes are read the way the project plays them ----
const mitClip = (s, extra) => { s.clips = [{ ...s.clips[0], ...extra }]; return s; };
const treffer = (n, schritt, ton = 42) => Array.from({ length: n }, (_, i) => note(i, i * schritt, ton));

test('groove: triplet hats and 1/32 rolls are not scatter around the 1/16 grid', () => {
  const m = mono(sin(8000, 0.2));
  for (const schritt of [1 / 3, 0.125]) {
    const a = lauf([{ spur: spur('s1', 'Hats', treffer(Math.round(32 / schritt), schritt)), m }]);
    assert.equal(art(a, 'groove_lose').length, 0, `step ${schritt}`);
    assert.equal(art(a, 'groove_starr').length, 0, `step ${schritt}: not a 1/16 grid, so no 1/16 hint`);
  }
  // 16ths in one bar, triplets in the next
  const gemischt = [];
  for (let bar = 0; bar < 8; bar++) for (let k = 0; k < (bar % 2 ? 12 : 16); k++) gemischt.push(note(gemischt.length, bar * 4 + k * (bar % 2 ? 1 / 3 : 0.25), 42));
  assert.equal(art(lauf([{ spur: spur('s1', 'Hats', gemischt), m }]), 'groove_lose').length, 0);
});

test('groove: hits written loosely off the grid are still found', () => {
  let z = 12345;
  const zufall = () => { z = (z * 1103515245 + 12345) % 2147483648; return z / 2147483648; };
  const lose = Array.from({ length: 128 }, (_, i) => note(i, i * 0.25 + (zufall() - 0.5) * 0.18, 42));
  const a = lauf([{ spur: spur('s1', 'Hats', lose), m: mono(sin(8000, 0.2)) }]);
  assert.equal(art(a, 'groove_lose').length, 1);
});

test('groove: a row with swing is no mechanical grid and no scatter, a straight row still is the hint', () => {
  const m = mono(sin(8000, 0.2));
  const sechzehntel = treffer(128, 0.25);
  const swing = lauf([{ spur: mitClip(spur('s1', 'Hats', sechzehntel), { zeilen: { 42: { swing: 50 } } }), m }]);
  assert.equal(art(swing, 'groove_starr').length, 0);
  assert.equal(art(swing, 'groove_lose').length, 0);
  assert.equal(art(lauf([{ spur: spur('s1', 'Hats', sechzehntel), m }]), 'groove_starr').length, 1);
});

test('groove: chance, a row length and a repeat decide what plays, not the note list', () => {
  const m = mono(sin(8000, 0.2));
  // 128 notes with chance 0 never sound
  const still = treffer(128, 0.25).map((n) => ({ ...n, chance: 0 }));
  const a = lauf([{ spur: spur('s1', 'Hats', still), m }]);
  assert.equal(art(a, 'groove_starr').length, 0);
  // notes behind the row length are silent: only 4 steps play, 28 loose notes behind them do not count
  const lose = [...treffer(4, 0.25), ...Array.from({ length: 60 }, (_, i) => note(100 + i, 1 + i * 0.37, 42))];
  const b = lauf([{ spur: mitClip(spur('s1', 'Hats', lose), { zeilen: { 42: { schritte: 4 } } }), m }]);
  assert.equal(art(b, 'groove_lose').length, 0);
  // wdh splits a note into hits that sit on the 1/32 grid
  const roll = treffer(32, 1).map((n) => ({ ...n, laenge: 1, wdh: 8 }));
  assert.equal(art(lauf([{ spur: spur('s1', 'Hats', roll), m }]), 'groove_lose').length, 0);
});

test('groove: a muted or silent drum track gets no finding and a muted track is not measured', () => {
  const lose = Array.from({ length: 32 }, (_, i) => note(i, i * 0.5, 42, [0, 60, -50, 30, -70, 40][i % 6]));
  const stumm = spur('s1', 'Hats', lose);
  stumm.mute = true;
  assert.equal(lauf([{ spur: stumm, m: null }]).befunde.length, 0);
  assert.equal(art(lauf([{ spur: spur('s1', 'Hats', lose), m: mono(() => 0) }]), 'groove_lose').length, 0);
  assert.equal(art(lauf([{ spur: spur('s1', 'Hats', lose), m: mono(sin(8000, 0.2)) }]), 'groove_lose').length, 1);
});

test('key clash: notes that never sound are not checked, a few foreign notes stay under the threshold', () => {
  const m = mono(sin(80, 0.3));
  const tonart = { tonart: { grundton: 0, skala: 'major' } };
  const fremdTon = (i) => 36 + [1, 3, 6, 8, 10, 1, 3, 6][i % 8];
  const stille = Array.from({ length: 32 }, (_, i) => ({ ...note(i, i, fremdTon(i)), chance: 0 }));
  assert.equal(art(lauf([{ spur: spur('s1', 'Bass', stille), m }], tonart), 'tonart_clash').length, 0);
  const hinterZeile = Array.from({ length: 32 }, (_, i) => note(i, 4 + i * 0.5, 37));
  const z = mitClip(spur('s1', 'Bass', [note(100, 0, 36), note(101, 1, 38), ...hinterZeile]), { zeilen: { 37: { schritte: 4 } } });
  assert.equal(art(lauf([{ spur: z, m }], tonart), 'tonart_clash').length, 0);
  // 1 foreign note of 32 (3 percent of the note time) is under the 15 percent threshold, 8 of 32 (25 percent) is over it
  const wenig = Array.from({ length: 32 }, (_, i) => note(i, i * 0.25, i === 5 ? 37 : 36));
  assert.equal(art(lauf([{ spur: spur('s1', 'Bass', wenig), m }], tonart), 'tonart_clash').length, 0);
  const viel = Array.from({ length: 32 }, (_, i) => note(i, i * 0.25, i % 4 === 1 ? 37 : 36));
  assert.equal(art(lauf([{ spur: spur('s1', 'Bass', viel), m }], tonart), 'tonart_clash').length, 1);
});
