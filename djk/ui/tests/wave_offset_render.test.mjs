// Befund 21 (design docs/wave-editor-design.md §2.2, §5): a clip that starts in the middle of its source. clip_neu takes offset_s, and the real offline
// render (cypherdj-render through project/render_file.ts) plays the clip from that frame. The source is a ramp (sample k = k * STEIGUNG on both channels),
// so the first output sample divided by the slope of the output names the source frame the clip starts at, whatever gain the chain applies.
// The core side alone is covered by core/tests/test_arr_clips.cpp case 2. Skipped when the render program is not built (CYPHERDJ_RENDER or core/build).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fuehreListeAus, setzeDekodiert } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { rendereProjektDatei } from '../project/render_file.ts';
import { renderProgramm } from '../paths.ts';
import { tmpOrdner } from './support/project.mjs';

const SHA = 'e'.repeat(64);
const FRAMES = 4 * 48000;          // 4 s of source
const STEIGUNG = 1 / FRAMES / 4;   // the ramp ends at 0.25: no limiter or clip stage is reached
const OFFSET_S = 0.5;              // the clip starts at source frame 24000
const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
const fehlt = !fs.existsSync(renderProgramm());

function leseWavF32(datei) {
  const b = fs.readFileSync(datei);
  let pos = 12;
  while (pos + 8 <= b.length) {
    const id = b.toString('latin1', pos, pos + 4), n = b.readUInt32LE(pos + 4);
    if (id === 'data') { const d = b.subarray(pos + 8, pos + 8 + n); return new Float32Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.length)); }
    pos += 8 + n + (n & 1);
  }
  throw new Error('no data chunk');
}

test('clip_neu takes offset_s; a warped clip refuses it; out of range is refused', () => {
  let p = lauf(neuesProjekt('T'), [{ befehl: 'spur_neu', art: 'audio', name: 'A' }]);
  p = lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 4, sha256: SHA, offset_s: OFFSET_S }]);
  assert.equal(p.spuren[0].clips[0].offset_s, OFFSET_S);
  const ohne = lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 8, laenge_beats: 4, sha256: SHA }]);
  assert.equal(ohne.spuren[0].clips[1].offset_s, 0, 'absent = 0 as before');
  assert.throws(() => lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 8, laenge_beats: 4, sha256: SHA, offset_s: -1 }]),
    (e) => e.grund === 'argument_ungueltig');
  assert.throws(() => lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 8, laenge_beats: 4, sha256: SHA, offset_s: 1,
    warp: { an: true, modus: 'beats', marker: [[0, 0], [1, 2]] } }]), (e) => e.grund === 'offset_bei_warp' || e.grund === 'argument_ungueltig');
});

test('a clip with offset_s renders from that source frame (real cypherdj-render)', { skip: fehlt ? `render program missing: ${renderProgramm()}` : false }, async (t) => {
  const d = tmpOrdner(t, 'djk-wave-offset-');
  const arbeit = path.join(d, 'arbeit');
  fs.mkdirSync(path.join(arbeit, 'audio'), { recursive: true });
  const quelle = new Float32Array(FRAMES * 2);
  for (let k = 0; k < FRAMES; k++) { quelle[2 * k] = k * STEIGUNG; quelle[2 * k + 1] = k * STEIGUNG; }
  fs.writeFileSync(path.join(arbeit, 'audio', `${SHA}.f32`), Buffer.from(quelle.buffer));
  let p = neuesProjekt('T'); p.tempo_bpm = 120;
  p = lauf(p, [{ befehl: 'spur_neu', art: 'audio', name: 'A' }]);
  p = lauf(p, [{ befehl: 'clip_neu', spur_id: 's1', art: 'audio', start_beat: 0, laenge_beats: 4, sha256: SHA, offset_s: OFFSET_S }]);
  setzeDekodiert(p, () => 'fertig');
  const r = await rendereProjektDatei({ projekt: p, ziel: path.join(d, 'o.wav'), vonBeat: 0, bisBeat: 2, arbeitsOrdner: arbeit });
  const aus = leseWavF32(r.datei);
  const links = (i) => aus[2 * i];
  // the slope of the output over a stretch well inside the clip, and the source frame its first sample stands for
  const steigung = (links(20000) - links(10000)) / 10000;
  assert.ok(steigung > 0, `the output rises (${steigung})`);
  const erster = Array.from({ length: 1000 }, (_, i) => i).find((i) => links(i) !== 0);
  assert.equal(erster, 0, 'the clip sounds from the first output frame');
  const quellFrame = links(0) / steigung;
  t.diagnostic(`offset ${OFFSET_S} s: first output sample = source frame ${quellFrame.toFixed(2)}`);
  assert.ok(Math.abs(quellFrame - OFFSET_S * 48000) < 2, `first output sample stands for source frame ${quellFrame}, expected ${OFFSET_S * 48000}`);
  // and without the offset the same render starts at source frame 0
  const p0 = structuredClone(p); p0.spuren[0].clips[0].offset_s = 0;
  const r0 = await rendereProjektDatei({ projekt: p0, ziel: path.join(d, 'o0.wav'), vonBeat: 0, bisBeat: 2, arbeitsOrdner: path.join(d, 'arbeit') });
  const aus0 = leseWavF32(r0.datei);
  assert.ok(Math.abs(aus0[2 * 1000] / steigung - 1000) < 2, `without offset frame 1000 stands for source frame ${aus0[2 * 1000] / steigung}`);
});
