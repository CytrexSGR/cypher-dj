// Judgement view end to end without a server: the real worker (areas/proj/sound_factory.ts) with the real analysis module reads WAV files written here
// (they stand for the rendered strips), then areas/proj/sound_verdict.ts and project/ear_verdict.ts judge them. Only the render is replaced.
// The test process must end by itself (no test-force-exit): a worker that stays alive would hang it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KlangAnalyse } from '../areas/proj/sound_analysis.ts';
import { AnalyseAuftraege } from '../areas/proj/analysis_job.ts';
import { wavKopf } from '../project/recording.ts';
import { neuesProjekt } from '../project/model.ts';

const RATE = 48000, SEK = 8;
function schreibe(dir, name, fl, fr) {
  const frames = RATE * SEK, d = Buffer.alloc(frames * 8);
  let spitze = 0;
  for (let i = 0; i < frames; i++) {
    const l = fl(i / RATE), r = fr(i / RATE);
    spitze = Math.max(spitze, Math.abs(l), Math.abs(r));
    d.writeFloatLE(l, i * 8); d.writeFloatLE(r, i * 8 + 4);
  }
  const datei = path.join(dir, name);
  fs.writeFileSync(datei, Buffer.concat([wavKopf(frames), d]));
  return { datei, frames, spitze_db: 20 * Math.log10(spitze) };
}
const sin = (hz, amp) => (s) => amp * Math.sin(2 * Math.PI * hz * s);
const spur = (id, name) => ({ id, nr: 1, name, farbe: '#888', art: 'instrument', fader_db: 0, pan: 0, mute: false, solo: false, clips: [] });

test('the real worker measures a kick, a bass and the master, and the judgement finds the shared low end and the one-sided bass', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-urteil-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const kick = schreibe(dir, 'kick.wav', sin(55, 0.3), sin(55, 0.3));
  const bass = schreibe(dir, 'bass.wav', sin(55, 0.5), () => 0);   // left only: the low end is not centred
  const master = schreibe(dir, 'master.wav', sin(55, 0.5), sin(55, 0.1));
  const p = neuesProjekt('ende');
  p.spuren = [spur('s1', 'Kick'), spur('s2', 'Bass')];
  const auftraege = new AnalyseAuftraege({});
  t.after(() => auftraege.schliesse());
  const a = {
    analyseAuftraege: auftraege,
    analyseVorpruefung: () => ({ slug: 'ende', rev: 1, von: 0, bis: 16, tempo_bpm: 120 }),
    klingendeSpuren: () => [{ id: 's1', name: 'Kick', kette: 0 }, { id: 's2', name: 'Bass', kette: 0 }],
    rendereStreifen: async (_q, _von, _bis, _ohne, nimm) => nimm({ rev: 1, slug: 'ende', tempo_bpm: 120, projekt: p,
      teile: [{ name: 'Kick', ...kick }, { name: 'Bass', ...bass }, { name: 'Master', ...master }] }),
    protokolliere: () => {},
  };
  const r = await new KlangAnalyse(a).analysiere({ urteil: true, von_beat: 0, bis_beat: 16, takte_je_block: 2 });
  assert.equal(r.gehoert, false);
  assert.equal(r.anzahl, 2);
  assert.deepEqual(r.rollen.map((x) => x.rolle), ['kick', 'bass']);
  assert.equal(r.abschnitte.length, 2);
  const arten = r.befunde.map((b) => b.art);
  assert.ok(arten.includes('bass_maskierung'), JSON.stringify(r.zeilen));
  assert.ok(arten.includes('mono_tief'), JSON.stringify(r.zeilen));
  const mono = r.befunde.find((b) => b.art === 'mono_tief');
  assert.equal(mono.spuren[0].name, 'Bass');
  assert.ok(mono.schwere >= 2 && mono.wert < 0.3, JSON.stringify(mono));
  assert.ok(r.zeilen.every((z) => /^#\d+ (high|medium|low) \| bars? /.test(z)), JSON.stringify(r.zeilen));
});
