// Wave edit core (design §2.4): the clip window follows the material after ops that move frames, and the derivative WAV is content-named.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fensterAbbildung } from '../wave/core.ts';
import { fensterNachErsetzen, fensterNachOps, bewegtFrames } from '../wave/apply.ts';
import { ladeAudioSha, schreibeWav, legeDekodiertAb, wavSha } from '../wave/render.ts';
import { WaveFehler } from '../wave/model.ts';
import { neuesProjekt } from '../project/model_types.ts';

const SR = 48000;
// 120 bpm: 1 s = 2 beats. A project with a clip at beat 0, 1 s long, starting 0.5 s into a 3 s source.
const projekt = () => { const p = neuesProjekt('t'); p.tempo_bpm = 120; return p; };
const clip = (offset_s, laenge_beats) => ({ id: 'c1', art: 'audio', name: 'c', start_beat: 0, laenge_beats, offset_s, gain_db: 0, fade_ein_beats: 0, fade_aus_beats: 0, quelle: { sha256: 'a'.repeat(64), pfad_hinweis: '' }, dekodiert: 'ja' });

test('fensterAbbildung: trim, loeschen, umkehren move the window, other ops leave it', () => {
  const n = 3 * SR;
  assert.deepEqual(fensterAbbildung({ op: 'trim', bereich: { von: 1000, bis: 5000 } }, n)({ von: 2000, bis: 3000 }), { von: 0, bis: 4000 });
  const l = fensterAbbildung({ op: 'loeschen', bereich: { von: 1000, bis: 2000 } }, n);
  assert.deepEqual(l({ von: 3000, bis: 4000 }), { von: 2000, bis: 3000 }, 'a window behind the cut moves down by its length');
  assert.deepEqual(l({ von: 500, bis: 2500 }), { von: 500, bis: 1500 }, 'a window over the cut closes the gap');
  assert.equal(l({ von: 1200, bis: 1800 }), null, 'a window inside the cut is gone');
  const u = fensterAbbildung({ op: 'umkehren', bereich: { von: 1000, bis: 5000 } }, n);
  assert.deepEqual(u({ von: 1500, bis: 2000 }), { von: 4000, bis: 4500 }, 'inside the range the window mirrors');
  assert.deepEqual(u({ von: 0, bis: 500 }), { von: 0, bis: 500 }, 'outside it stays');
  assert.deepEqual(fensterAbbildung({ op: 'gain', bereich: { von: 0, bis: 10 }, db: 3 }, n)({ von: 5, bis: 9 }), { von: 5, bis: 9 });
});

test('fensterNachOps: the clip fields follow (offset in seconds, length in beats at 120 bpm)', () => {
  const p = projekt(), c = clip(0.5, 2);                                   // window 24000..72000
  assert.equal(bewegtFrames([{ op: 'gain', db: 1 }]), false);
  assert.deepEqual(fensterNachOps(p, c, 3 * SR, [{ op: 'gain', db: 1 }]), { offset_s: 0.5, laenge_beats: 2 }, 'gain keeps the window');
  const g = fensterNachOps(p, c, 3 * SR, [{ op: 'loeschen', bereich: { von: 0, bis: 12000 } }]);
  assert.equal(g.offset_s, 0.25, 'a cut before the window moves it 0.25 s down');
  assert.equal(g.laenge_beats, 2);
  const t = fensterNachOps(p, c, 3 * SR, [{ op: 'trim', bereich: { von: 24000, bis: 48000 } }]);
  assert.deepEqual(t, { offset_s: 0, laenge_beats: 1 }, 'trim to half of the window: the whole new buffer, half as long');
  const r = fensterNachOps(p, c, 3 * SR, [{ op: 'umkehren', bereich: { von: 0, bis: 120000 } }]);
  assert.equal(r.offset_s, 1, 'the window 24000..72000 mirrors inside 0..120000 to 48000..96000');
  assert.throws(() => fensterNachOps(p, c, 3 * SR, [{ op: 'loeschen', bereich: { von: 20000, bis: 80000 } }]), (e) => e instanceof WaveFehler && e.grund === 'alles_weg');
});

test('fensterNachErsetzen: the window stays when the length is the same, else it is the whole buffer', () => {
  const p = projekt(), c = clip(0.5, 2);
  assert.deepEqual(fensterNachErsetzen(p, c, 100000, 100000), { offset_s: 0.5, laenge_beats: 2 });
  assert.deepEqual(fensterNachErsetzen(p, c, 100000, 48000), { offset_s: 0, laenge_beats: 2 });
});

test('schreibeWav: same samples give the same file name and bytes; ladeAudioSha reads the cache back; the sha is of the file', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-render-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const daten = new Float32Array(2000).map((_, i) => Math.sin(i / 9) * 0.5);
  const a = await schreibeWav(daten, path.join(d, 'edits')), b = await schreibeWav(daten.slice(), path.join(d, 'edits'));
  assert.equal(a.pfad, b.pfad);
  assert.equal(a.sha256, wavSha(daten));
  assert.equal(path.basename(a.pfad), `edit-${a.sha256.slice(0, 16)}.wav`);
  assert.equal(fs.statSync(a.pfad).size, 58 + 1000 * 8);
  assert.equal(fs.readdirSync(path.join(d, 'edits')).length, 1, 'one file, no leftovers');
  const wav = fs.readFileSync(a.pfad);
  assert.equal(wav.toString('latin1', 0, 4), 'RIFF');
  assert.deepEqual(new Float32Array(wav.buffer.slice(wav.byteOffset + 58, wav.byteOffset + wav.length)), daten);
  await assert.rejects(ladeAudioSha(a.sha256, d), (e) => e instanceof WaveFehler && e.grund === 'audio_fehlt');
  await legeDekodiertAb(daten, a.sha256, d);
  assert.deepEqual(await ladeAudioSha(a.sha256, d), daten);
  await assert.rejects(ladeAudioSha('xyz', d), (e) => e instanceof WaveFehler && e.grund === 'argument_ungueltig');
});
