// proj_lautheit with je_takte (the curve) and the reason `ruht` (areas/proj/output.ts, lautheit()), against the real S2 integration
// (tests/support/output_setup.mjs) and the render stand-in in RENDER_ATTRAPPE_MISCHUNG + ZEITLICH mode (a track sounds from its first clip on).
// The project: Kick (beat 0..1), Bass (0..16), Lead (host track, frozen by the run, from beat 8). Windows of 2 bars at 4/4 are 8 beats.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aufbau } from './support/output_setup.mjs';
import { alsAntwort, kurvenFenster, ruhendeClips } from '../areas/proj/output.ts';
import { stilleAngaben } from '../areas/proj/loudness_kurve.ts';
import { protokollZeilen } from './support/protokoll.mjs';

// TMPDIR of its own: proj_lautheit_ablauf counts the djk-lautheit-* folders of the shared temp dir and would see ours while this file runs beside it
// (and this file counts its own the same way)
const EIGENES_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-verlauf-tmp-'));
process.env.TMPDIR = EIGENES_TMP;
process.on('exit', () => { try { fs.rmSync(EIGENES_TMP, { recursive: true, force: true }); } catch { /* best effort */ } });

async function ruf(f) {
  try { return { code: 200, body: await f() }; } catch (e) { return alsAntwort(e); }
}
const mitUmgebung = async (werte, f) => {
  const alt = {};
  for (const [k, v] of Object.entries(werte)) { alt[k] = process.env[k]; process.env[k] = v; }
  try { return await f(); } finally { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
const protokollDatei = (a) => path.join(a.tmp, 'render.jsonl');
const renderAufrufe = (a) => protokollZeilen(protokollDatei(a));
const ZEITLICH = (a, mehr = {}) => ({ RENDER_ATTRAPPE_MISCHUNG: '1', RENDER_ATTRAPPE_ZEITLICH: '1', RENDER_ATTRAPPE_PROTOKOLL: protokollDatei(a), ...mehr });
const tmpReste = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('djk-lautheit-')).sort();
const zeile = (r, n) => r.body.verlauf.spuren.find((s) => s.nr === n);

test('kurvenFenster: windows of N bars from von, the last one takes the rest; a bar follows the time signature', () => {
  assert.deepEqual(kurvenFenster(2, [4, 4], 0, 16), { je_takte: 2, takt_beats: 4, grenzen: [0, 8, 16] });
  assert.deepEqual(kurvenFenster(8, [4, 4], 0, 776).grenzen.slice(0, 4), [0, 32, 64, 96], '8 bars = 32 beats');
  assert.equal(kurvenFenster(8, [4, 4], 0, 776).grenzen.at(-1), 776);
  assert.deepEqual(kurvenFenster(2, [4, 4], 0, 12).grenzen, [0, 8, 12], 'a short last window');
  assert.deepEqual(kurvenFenster(2, [4, 4], 4, 20).grenzen, [4, 12, 20], 'windows start at von_beat');
  assert.deepEqual(kurvenFenster(1, [3, 4], 0, 9), { je_takte: 1, takt_beats: 3, grenzen: [0, 3, 6, 9] });
  assert.deepEqual(kurvenFenster(2, [6, 8], 0, 12), { je_takte: 2, takt_beats: 3, grenzen: [0, 6, 12] }, '6/8 is three quarter beats');
  assert.deepEqual(kurvenFenster(1, [4, 4], 0, 8).grenzen, [0, 4, 8], 'bis on a window edge adds no empty window');
  assert.equal(kurvenFenster(1, [4, 4], 0, 1024).grenzen.length - 1, 256, 'the longest range at 4/4 and one bar per window: the limit of 256 windows');
});

test('ruhendeClips: the resting clips that touch the range, and whether anything else sounds there', () => {
  const midi = (id, start, laenge, extra = {}) => ({ id, art: 'midi', start_beat: start, laenge_beats: laenge, noten: [{ beat: 0, laenge: 1, ton: 60, vel: 90 }], ...extra });
  assert.deepEqual(ruhendeClips({ clips: [midi('c1', 0, 8, { ruht: true })] }, 0, 4), { ruhend: ['c1'], stumm: [], spielt: false });
  assert.deepEqual(ruhendeClips({ clips: [midi('c1', 0, 8, { ruht: true }), midi('c2', 8, 8)] }, 0, 16), { ruhend: ['c1'], stumm: [], spielt: true });
  assert.deepEqual(ruhendeClips({ clips: [midi('c1', 0, 8, { ruht: true }), midi('c2', 8, 8)] }, 0, 8), { ruhend: ['c1'], stumm: [], spielt: false }, 'the playing clip is outside');
  assert.deepEqual(ruhendeClips({ clips: [midi('c1', 0, 8, { ruht: true }), { id: 'c3', art: 'audio', start_beat: 2, laenge_beats: 2 }] }, 0, 8),
    { ruhend: ['c1'], stumm: [], spielt: true }, 'an audio clip sounds');
  assert.deepEqual(ruhendeClips({ clips: [midi('c1', 0, 8, { ruht: true })], freeze: { von_beat: 0, frames: 48000 } }, 0, 4), { ruhend: [], stumm: [], spielt: true }, 'a freeze plays');
  assert.deepEqual(ruhendeClips({ clips: [midi('c1', 0, 8)] }, 0, 4), { ruhend: [], stumm: [], spielt: true });
  // C5-2: a muted audio clip (stumm: true) plays nothing (the translator leaves it out) and is named in stumm
  const aud = (id, extra = {}) => ({ id, art: 'audio', start_beat: 0, laenge_beats: 8, ...extra });
  assert.deepEqual(ruhendeClips({ clips: [aud('a1', { stumm: true })] }, 0, 4), { ruhend: [], stumm: ['a1'], spielt: false });
  assert.deepEqual(ruhendeClips({ clips: [aud('a1', { stumm: true }), aud('a2')] }, 0, 4), { ruhend: [], stumm: ['a1'], spielt: true }, 'a second audio clip sounds');
  assert.deepEqual(stilleAngaben(ruhendeClips({ clips: [aud('a1', { stumm: true })] }, 0, 4)), { grund: 'clip_stumm', stumme_clips: ['a1'] });
  assert.deepEqual(stilleAngaben(ruhendeClips({ clips: [aud('a1', { stumm: true }), midi('c1', 0, 8, { ruht: true })] }, 0, 4)),
    { grund: 'ruht', ruht_clips: ['c1'], stumme_clips: ['a1'] }, 'a mix: the resting reason wins, both lists stand');
  assert.deepEqual(stilleAngaben(ruhendeClips({ clips: [aud('a1')] }, 0, 4)), {}, 'nothing resting or muted: no field');
});

test('je_takte: wrong values are refused before anything is rendered', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  for (const v of [0, -1, 1.5, '8', null, 257, NaN]) {
    const r = await ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 16, je_takte: v }));
    assert.deepEqual([r.code, r.body.fehler], [400, 'argument_ungueltig'], `je_takte ${String(v)}`);
  }
  await a.aendern([{ befehl: 'taktart_setzen', taktart: [2, 4] }], 'Taktart 2/4');
  const viele = await ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 600, je_takte: 1 }));   // 300 windows of 2 beats
  assert.deepEqual([viele.code, viele.body.fehler], [400, 'argument_ungueltig']);
  assert.match(viele.body.text, /windows/);
  assert.equal(renderAufrufe(a).length, 0);
});

test('je_takte: one answer with the old shape plus verlauf, from the same renders as without it', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const ohne = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 16 })));
  assert.equal(ohne.code, 200, JSON.stringify(ohne.body));
  assert.equal('verlauf' in ohne.body, false, 'no curve without je_takte');
  const anzahlOhne = renderAufrufe(a).length;
  assert.equal(anzahlOhne, 4, 'three tracks and the sum');
  fs.rmSync(protokollDatei(a));
  const vorher = tmpReste();
  const r = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 16, je_takte: 1 })));   // 4 windows
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(renderAufrufe(a).length, anzahlOhne, 'four windows cost no extra render');
  // the old part is the same as without the option
  const alt = { ...ohne.body }, neu = { ...r.body }; delete neu.verlauf;
  for (const x of [alt, neu]) { assert.equal(typeof x.rechenzeit_s, 'number'); delete x.rechenzeit_s; }   // the seconds of the two runs differ by nature
  assert.deepEqual(neu, alt);
  const v = r.body.verlauf;
  assert.deepEqual([v.je_takte, v.takt_beats, v.grenzen_beat, v.takt], [1, 4, [0, 4, 8, 12, 16], [1, 2, 3, 4]]);
  for (const reihe of [v.summe, ...v.spuren]) {
    assert.equal(reihe.lufs.length, 4); assert.equal(reihe.true_peak.length, 4);
  }
  assert.deepEqual(v.spuren.map((s) => [s.nr, s.name, s.spur_id]), [[1, 'Kick', 's1'], [2, 'Bass', 's2'], [3, 'Lead', 's3']]);
  // numbers are rounded to 0.1
  for (const x of [...v.summe.lufs, ...v.summe.true_peak, ...v.spuren.flatMap((s) => [...s.lufs, ...s.true_peak])].filter((n) => n !== null)) {
    assert.equal(Math.round(x * 10) / 10, x);
  }
  // Bass sounds all along: steady at its whole-range loudness
  const bass = r.body.spuren.find((s) => s.nr === 2);
  for (const x of zeile(r, 2).lufs) assert.ok(Math.abs(x - bass.lufs_i) <= 0.3, `bass window ${x} vs total ${bass.lufs_i}`);
  // Lead sounds from beat 8: no value in the first two windows, then its whole-range loudness (the quiet half is gated out)
  const lead = r.body.spuren.find((s) => s.nr === 3);
  assert.deepEqual([zeile(r, 3).lufs[0], zeile(r, 3).lufs[1], zeile(r, 3).true_peak[0], zeile(r, 3).true_peak[1]], [null, null, null, null]);
  assert.ok(Math.abs(zeile(r, 3).lufs[3] - lead.lufs_i) <= 0.3, `lead ${zeile(r, 3).lufs[3]} vs ${lead.lufs_i}`);
  // the sum gets louder when the Lead comes in at beat 8
  assert.ok(v.summe.lufs[2] > v.summe.lufs[1] + 0.5, `${v.summe.lufs[1]} then ${v.summe.lufs[2]}`);
  // no WAV or temporary folder is left
  assert.deepEqual(tmpReste(), vorher);
});

test('je_takte: windows are cut at the bars of the time signature and a short last window is kept', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([{ befehl: 'taktart_setzen', taktart: [3, 4] }], 'Taktart 3/4');
  const r = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 2, bis_beat: 14.5, je_takte: 2 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.verlauf.grenzen_beat, [2, 8, 14, 14.5], '2 bars of 3 beats from beat 2, the last window is half a beat');
  assert.deepEqual(r.body.verlauf.takt, [1.67, 3.67, 5.67]);
  assert.equal(r.body.verlauf.summe.lufs.length, 3);
  assert.equal(r.body.verlauf.summe.lufs[2], null, 'a window shorter than one 400 ms block (0.25 s) has no loudness');
});

test('je_takte: a muted track and a silent strip are in the old lists only; the strips of the curve are the audible ones', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  await a.aendern([{ befehl: 'spur_aendern', spur_id: 's2', mute: true }], 'Bass stumm');
  const r = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 8, je_takte: 1 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.equal(r.body.spuren.find((s) => s.nr === 2).stumm, true);
  assert.deepEqual(r.body.verlauf.spuren.map((s) => s.nr), [1], 'only the Kick is in the curve');
  assert.equal(r.body.verlauf.summe.lufs.length, 2);
});

test('je_takte: a failing render aborts the run, throws the render error and leaves nothing behind', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const vorher = tmpReste();
  const f = await mitUmgebung({ RENDER_ATTRAPPE_RC: '4' }, () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 8, je_takte: 1 })));
  assert.deepEqual([f.code, f.body.fehler], [502, 'render_fehler']);
  assert.deepEqual(tmpReste(), vorher);
  assert.equal(a.s.aktuell().j.ausgabe_lauf, null);
});

// Overlap is counted, not timed: the stand-in notes how many renders are alive at once (RENDER_ATTRAPPE_GLEICHZEIT). With renderParallel 3 the three
// renders (two tracks and the sum) wait for each other (RENDER_ATTRAPPE_TREFFEN 3): they can only all start if the run really has them in flight at
// the same time, however slow the machine is. With renderParallel 1 they sleep 400 ms each and a second one must never be seen alive.
const spitzeVon = (a) => {
  const n = protokollZeilen(path.join(a.tmp, 'gleichzeitig', 'spitze.jsonl')).map((z) => z.n);
  return n.length ? Math.max(...n) : 0;
};
test('renders of one run overlap (at most renderParallel at once) and the answer keeps the order of the strips', async (t) => {
  const a = await aufbau(t, { tempo: 120, opt: { renderParallel: 3 } });
  const gleichA = { RENDER_ATTRAPPE_GLEICHZEIT: path.join(a.tmp, 'gleichzeitig') };
  const r = await mitUmgebung(ZEITLICH(a, { ...gleichA, RENDER_ATTRAPPE_TREFFEN: '3' }), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 4 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.spuren.map((s) => s.nr), [1, 2]);
  assert.equal(renderAufrufe(a).length, 3, 'two tracks and the sum');
  assert.equal(spitzeVon(a), 3, 'the three renders were alive at the same time');
  const b = await aufbau(t, { tempo: 120, opt: { renderParallel: 1 } });
  const s = await mitUmgebung(ZEITLICH(b, { RENDER_ATTRAPPE_GLEICHZEIT: path.join(b.tmp, 'gleichzeitig'), RENDER_ATTRAPPE_SCHLAF_MS: '400' }), async () => {
    const start = Date.now();
    const x = await ruf(() => b.ausgabe.lautheit({ von_beat: 0, bis_beat: 4 }));
    return { ...x, ms: Date.now() - start };
  });
  assert.equal(s.code, 200);
  assert.equal(renderAufrufe(b).length, 3);
  assert.equal(spitzeVon(b), 1, 'renderParallel 1: never two renders alive at once');
  assert.ok(s.ms >= 1200, `${s.ms} ms: three renders of 400 ms one after the other`);   // a lower bound: slowness cannot break it
  assert.deepEqual(s.body.spuren.map((x) => x.nr), [1, 2]);
});

test('ruht: a track whose clips all rest reports grund ruht with the clip ids and is not rendered; one that still sounds lists them as info', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  // `ruht` is set by jam commands on a workbench module (clip_ruht); the fixture is no module, so the field is set on the open project as a project file would carry it
  const bassClip = a.offen().projekt.spuren.find((s) => s.id === 's2').clips[0];
  const bass = bassClip.id;
  bassClip.ruht = true;
  const r = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 4, je_takte: 1 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const b = r.body.spuren.find((s) => s.nr === 2);
  assert.deepEqual([b.stumm, b.grund, b.ruht_clips, b.lufs_i, b.lra, b.true_peak_dbtp, b.spitze_db], [true, 'ruht', [bass], null, null, null, -200]);
  assert.equal(r.body.spuren.find((s) => s.nr === 1).grund, undefined, 'Kick is no case of ruht');
  assert.equal('ruht_clips' in r.body.spuren.find((s) => s.nr === 1), false);
  assert.equal(renderAufrufe(a).length, 2, 'the Kick and the sum: the resting Bass is not rendered');
  assert.deepEqual(r.body.verlauf.spuren.map((s) => s.nr), [1], 'the resting track is not in the curve');
  // the same answer without the option (old callers get the reason too)
  const alt = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 4 })));
  assert.deepEqual(alt.body.spuren.find((s) => s.nr === 2).grund, 'ruht');
  // the resting reason wins over a mute: with the clip resting, nothing would sound unmuted either
  await a.aendern([{ befehl: 'spur_aendern', spur_id: 's2', mute: true }], 'Bass stumm');
  const stumm = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 4 })));
  assert.deepEqual([stumm.body.spuren.find((s) => s.nr === 2).stumm, stumm.body.spuren.find((s) => s.nr === 2).grund], [true, 'ruht']);
  // a second Bass clip that plays: the track sounds, the resting clip is named as info only
  await a.aendern([{ befehl: 'spur_aendern', spur_id: 's2', mute: false }], 'Bass an');
  await a.aendern([{ befehl: 'clip_neu', spur_id: 's2', art: 'midi', start_beat: 16, laenge_beats: 8, noten: [{ beat: 0, laenge: 1, ton: 40, vel: 100 }] }], 'zweiter Clip');
  const teil = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 24 })));
  assert.equal(teil.code, 200, JSON.stringify(teil.body));
  const t2 = teil.body.spuren.find((s) => s.nr === 2);
  assert.deepEqual([t2.stumm, t2.grund, t2.ruht_clips], [false, undefined, [bass]]);
  assert.equal(typeof t2.lufs_i, 'number');
});

test('clip_stumm: a track whose only clip is a muted audio clip answers grund clip_stumm with stumme_clips and is not rendered', async (t) => {
  const a = await aufbau(t, { tempo: 120 });
  const kick = a.offen().projekt.spuren.find((s) => s.id === 's1').clips[0];
  kick.stumm = true;
  const r = await mitUmgebung(ZEITLICH(a), () => ruf(() => a.ausgabe.lautheit({ von_beat: 0, bis_beat: 4 })));
  assert.equal(r.code, 200, JSON.stringify(r.body));
  const k = r.body.spuren.find((s) => s.nr === 1);
  assert.deepEqual([k.stumm, k.grund, k.stumme_clips, k.lufs_i, k.spitze_db], [true, 'clip_stumm', [kick.id], null, -200]);
  assert.equal('ruht_clips' in k, false);
  assert.equal(renderAufrufe(a).length, 2, 'the Bass and the sum: the track with the muted clip is not rendered');
});
