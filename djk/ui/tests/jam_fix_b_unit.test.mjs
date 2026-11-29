// Studio jam, fixes after the review of B4 to B6: the log of a take (phase after a loop change, one line per swap) and the preview of JamWarte, without a
// server. The kern is a stand-in with a hand-made pair of beats.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { neuesProjekt } from '../project/model.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { vorlageBefehle, vorlageVon } from '../project/werkbank.ts';
import { jamLoopClip } from '../project/jam_state.ts';
import { JamAufnahme } from '../areas/proj/jam_recording.ts';
import { JamWarte } from '../areas/proj/jam_wait.ts';
import { JamLauf } from '../areas/proj/jam.ts';

const mitModul = () => fuehreListeAus({ ...neuesProjekt('M'), werkbank: { schema: 1 } }, vorlageBefehle(vorlageVon('techno-130-start'))).projekt;
// the first track of the module with `loop_beats` 16 and one note, and the project loop `loop`
function projekt(loop) {
  const p = mitModul();
  const s = p.spuren.find((x) => jamLoopClip(x));
  const c = { ...jamLoopClip(s), loop_beats: 16, laenge_beats: 16, noten: [{ id: 'n1', beat: 0, laenge: 1, ton: 40, vel: 100 }] };
  return { ...p, loop, spuren: p.spuren.map((x) => (x === s ? { ...x, clips: [c, ...x.clips.slice(1)] } : x)) };
}
function aufbau(t, ueberspringen = () => false) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-jam-fix-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const kern = { offset: 100 };
  const lage = { uhr: { beat: 100, bpm: 120 }, zielLage: () => ({ offset: kern.offset }), reglerWert: () => null };
  const a = new JamAufnahme({ lage, verteile: () => {}, log: () => {}, ueberspringen });
  const zeilen = () => fs.readFileSync(path.join(ordner, 'jam.jsonl'), 'utf8').split('\n').filter((l) => l !== '').map((l) => JSON.parse(l));
  return { a, kern, ordner, zeilen };
}

test('the phase of a stand line comes from the pair of beats of the swap, not from the start of the take', (t) => {
  const { a, kern, ordner, zeilen } = aufbau(t);
  const p4 = projekt({ an: true, von_beat: 0, bis_beat: 4 });
  const spur = p4.spuren.find((x) => jamLoopClip(x));
  assert.ok(a.beginne({ projekt_beat: 0, start_beat: 0 }, p4, ordner));
  // ten passes of the 4-beat loop later the loop is raised to 16 beats; the project beat continues (1 at kern beat 141)
  const p16 = { ...p4, loop: { an: true, von_beat: 0, bis_beat: 16 } };
  kern.offset = 140;
  // the bar line at kern beat 144 (bar 12 of the take) is project beat 4: phase 1 of the 4-bar loop (not 3, what the offset of the take start gives)
  a.schalte([{ spurId: spur.id, quelle: 'andreas' }], 12, p16);
  const z = zeilen().filter((x) => x.art === 'stand');
  assert.deepEqual(z.map((x) => [x.takt, x.stand.phase_takte]), [[12, 1]]);
});

test('the bar check skips a track that waits or is being swapped, and the swap writes the one line', (t) => {
  const bei = new Set();
  const { a, ordner, zeilen } = aufbau(t, (id) => bei.has(id));
  const p0 = projekt({ an: true, von_beat: 0, bis_beat: 16 });
  const spur = p0.spuren.find((x) => jamLoopClip(x));
  const leer = { ...p0, spuren: p0.spuren.map((x) => (x === spur ? { ...x, clips: [{ ...jamLoopClip(x), noten: [] }, ...x.clips.slice(1)] } : x)) };
  assert.ok(a.beginne({ projekt_beat: 0, start_beat: 0 }, leer, ordner));
  // the project already holds the change, the log line of the swap has not been written yet: the first /uhr of the new bar comes now
  bei.add(spur.id);
  a.beiUhr(104.1, p0);
  assert.equal(zeilen().filter((x) => x.art === 'stand').length, 0, 'no line from the bar check while the swap runs');
  a.schalte([{ spurId: spur.id, quelle: 'cypher', bezeichnung: 'x' }], 2, p0);
  bei.delete(spur.id);
  a.beiUhr(108.1, p0);   // the next bar
  const z = zeilen().filter((x) => x.art === 'stand');
  assert.deepEqual(z.map((x) => [x.takt, x.quelle, x.bezeichnung]), [[2, 'cypher', 'x']]);
});

test('JamWarte.vorschau always works on a copy', () => {
  const p = { rev: 1, wiedergabe_rev: 3 };
  const w = new JamWarte((q) => q);
  const v = w.vorschau(p);
  assert.ok(v !== p, 'nothing waits: still a copy');
  v.wiedergabe_rev = 99;
  assert.equal(p.wiedergabe_rev, 3);
});

test('the bar of a late swap counts from the beat brought forward by the age of the last /uhr', () => {
  let jetzt = 1000;
  const lage = { jetzt: () => jetzt, uhr: { beat: 3.9, bpm: 240 }, arr: { start_beat: 0, status: 2, loop_an: 0 },
    zielLage: () => ({ kBeat: 3.9, offset: 0, bpm: 240, loopVon: 0, loopBis: 16, loopAn: false, laeuft: true }) };
  const p = { ...mitModul(), loop: { an: false, von_beat: 0, bis_beat: 16 } };
  const stumm = () => { throw new Error('not used'); };
  const j = new JamLauf({ lage, offen: () => ({ slug: 'x', projekt: p }), ladenAb: stumm, aendern: stumm, ladeNeu: stumm, riegel: () => {}, seriell: (f) => f(),
    musterVorlauf: stumm, schreibeWiedergabe: stumm, umgebung: {}, verteile: () => {}, log: () => {} });
  j.ereignis('/uhr', { beat: 3.9 });
  jetzt += 100;   // 240 BPM: 0.4 beat later the kern is in bar 2, the beat of the last /uhr is still in bar 1
  assert.equal(j.taktJetzt(), 2);
});

// a project whose first track loops 8 bars (32 beats) with one note, the project loop range `bereich`
function projekt8(bereich) {
  const p = projekt(bereich);
  const s = p.spuren.find((x) => jamLoopClip(x));
  const c = { ...jamLoopClip(s), loop_beats: 32, laenge_beats: 32 };
  return { ...p, spuren: p.spuren.map((x) => (x === s ? { ...x, clips: [c, ...x.clips.slice(1)] } : x)) };
}
const durchlaufen = (a, p, bis) => { for (let n = 2; n <= bis; n++) a.beiUhr(100 + 4 * (n - 1) + 0.1, p); };

test('a loop range shorter than the clip loop: the jump back is a corrective stand line with the real phase', (t) => {
  const { a, ordner, zeilen } = aufbau(t);
  const p = projekt8({ an: true, von_beat: 0, bis_beat: 16 });   // 4 bars range, 8 bars loop
  assert.ok(a.beginne({ projekt_beat: 0, start_beat: 0 }, p, ordner));
  durchlaufen(a, p, 10);
  const z = zeilen().filter((x) => x.art === 'stand');
  // bars 1..4 phases 0..3; bar 5 jumps back to 0 (expected 4), bar 9 again; bars 6..8 and 10 follow the line before them
  assert.deepEqual(z.map((x) => [x.takt, x.stand.phase_takte, x.quelle]), [[5, 0, 'andreas'], [9, 0, 'andreas']]);
});

test('no corrective line without a range jump, also over the loop seam', (t) => {
  const { a, ordner, zeilen } = aufbau(t);
  const p = projekt8({ an: true, von_beat: 0, bis_beat: 32 });
  assert.ok(a.beginne({ projekt_beat: 0, start_beat: 0 }, p, ordner));
  durchlaufen(a, p, 20);   // two seams of the 8-bar loop; the beats carry float noise
  assert.equal(zeilen().filter((x) => x.art === 'stand').length, 0);
});

// the project loop `bereich`, a clip loop of `loopBeats` beats and the clock at `bpm`; the offset of the kern is off by `fehler(takt)` beats after the head
function jitterLauf(t, { bereich, loopBeats, bpm = 120, takte, fehler }) {
  const { a, kern, ordner, zeilen } = aufbau(t);
  const p0 = projekt(bereich), s = p0.spuren.find((x) => jamLoopClip(x));
  const c = { ...jamLoopClip(s), loop_beats: loopBeats, laenge_beats: loopBeats };
  const p = { ...p0, tempo_bpm: bpm, spuren: p0.spuren.map((x) => (x === s ? { ...x, clips: [c, ...x.clips.slice(1)] } : x)) };
  assert.ok(a.beginne({ projekt_beat: 0, start_beat: 0 }, p, ordner));
  for (let n = 2; n <= takte; n++) { kern.offset = 100 + fehler(n); a.beiUhr(100 + 4 * (n - 1) + 0.1, p); }
  return zeilen().filter((x) => x.art === 'stand');
}

test('range jump with an offset error of +-0.02 beat: the correcting lines come at bars 5, 9, 13, 17 with phase 0', (t) => {
  for (const f of [0.02, -0.02]) {
    const z = jitterLauf(t, { bereich: { an: true, von_beat: 0, bis_beat: 16 }, loopBeats: 32, takte: 20, fehler: () => f });
    assert.deepEqual(z.map((x) => [x.takt, x.stand.phase_takte]), [[5, 0], [9, 0], [13, 0], [17, 0]]);
  }
});

test('a steady fractional clip loop writes no line after the first, without a range', (t) => {
  for (const lb of [6, 3]) {
    assert.equal(jitterLauf(t, { bereich: { an: false, von_beat: 0, bis_beat: 64 }, loopBeats: lb, takte: 40, fehler: () => 0 }).length, 0);
  }
});

test('at 240 BPM an offset jitter of +-0.15 beat (37 ms) writes no line for a whole-bar loop', (t) => {
  const z = jitterLauf(t, { bereich: { an: false, von_beat: 0, bis_beat: 64 }, loopBeats: 16, bpm: 240, takte: 40, fehler: (n) => (n % 2 ? 0.15 : -0.15) });
  assert.equal(z.length, 0);
});
