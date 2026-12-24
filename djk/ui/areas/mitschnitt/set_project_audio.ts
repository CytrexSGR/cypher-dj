// The audio of the loop player's cells for set to project (plan L-P7): read from the live container, copied into `audio/` of the new project, never
// referenced there. A cell is copied byte for byte; a cell with slices, order, reverse or fades is rendered through its read map (zell_map.ts); a loop
// that starts off its phase is held twice (set_project_player.ts). Everything is collected first and written once the new project exists.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { wavKopf } from '../../project/recording.ts';
import { einsammelName, loeseQuelle } from '../../project/source_path.ts';
import type { SetAudio } from '../../project/set_project_player.ts';
import { zellKarteVon, zellRendern } from '../../project/zell_map.ts';
import { leseWavF32 } from '../../sampler/wav.ts';
import type { Zelle } from '../../project/model.ts';

const RATE = 48000, MAX_BYTES = 256 * 1024 * 1024;

/** 48 kHz float32 stereo of any audio file: the project's own WAVs directly, anything else (a catalogue one-shot) through ffmpeg as the decode cache does. */
function pcm(datei: string): Float32Array | null {
  try { return leseWavF32(datei).daten; } catch { /* another format */ }
  const k = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'csv=p=0', datei], { encoding: 'utf8' });
  if (k.status !== 0) return null;
  const mono = Number(k.stdout.trim()) === 1;
  const r = spawnSync('nice', ['-n', '19', 'ffmpeg', '-v', 'error', '-i', datei, '-map', 'a:0', ...(mono ? ['-af', 'pan=stereo|c0=c0|c1=c0'] : []),
    '-f', 'f32le', '-ar', String(RATE), '-ac', '2', 'pipe:1'], { maxBuffer: MAX_BYTES });
  if (r.status !== 0 || r.stdout.length < 8) return null;
  return new Float32Array(new Uint8Array(r.stdout.subarray(0, r.stdout.length - (r.stdout.length % 8))).buffer);
}

export function setAudio(liveOrdner: string): { audio: SetAudio; schreibe(projektOrdner: string): void } {
  const dateien = new Map<string, { quelle: string } | { inhalt: Buffer }>();   // name in audio/ -> where its bytes come from
  const fertig = new Map<string, ReturnType<SetAudio>>();
  const audio: SetAudio = (z, v) => {
    const schluessel = JSON.stringify([z.sha256, v.doppelt, v.backen ? [z.art, z.beats, z.scheiben, z.rueckwaerts, z.blende] : null]);
    const da = fertig.get(schluessel);
    if (da) return da;
    const merke = (r: ReturnType<SetAudio>): ReturnType<SetAudio> => { fertig.set(schluessel, r); return r; };
    const quelle = loeseQuelle({ sha256: z.sha256, hinweis: z.pfad_hinweis, projektOrdner: liveOrdner });
    const roh = quelle === null ? null : pcm(quelle);
    if (quelle === null || roh === null) return merke({ fehlt: z.pfad_hinweis });
    if (!v.doppelt && !v.backen) {
      const name = einsammelName(quelle, z.sha256);
      dateien.set(name, { quelle });
      return merke({ sha256: z.sha256, pfad_hinweis: `audio/${name}`, frames: roh.length / 2 });
    }
    let d = roh;
    if (v.backen) {
      const frames = d.length / 2, beats = z.beats ?? frames * (z.bpm ?? 120) / 60 / RATE;
      d = zellRendern(d, zellKarteVon(z as unknown as Zelle, frames, beats), 1);
    }
    if (v.doppelt) { const zwei = new Float32Array(d.length * 2); zwei.set(d, 0); zwei.set(d, d.length); d = zwei; }
    const inhalt = Buffer.concat([wavKopf(d.length / 2), Buffer.from(d.buffer, d.byteOffset, d.byteLength)]);
    const sha256 = crypto.createHash('sha256').update(inhalt).digest('hex');
    const name = einsammelName(`${z.name}.wav`, sha256);
    dateien.set(name, { inhalt });
    return merke({ sha256, pfad_hinweis: `audio/${name}`, frames: d.length / 2 });
  };
  return {
    audio,
    schreibe(projektOrdner) {
      if (dateien.size === 0) return;
      const ordner = path.join(projektOrdner, 'audio');
      fs.mkdirSync(ordner, { recursive: true });
      for (const [name, x] of dateien) {
        const ziel = path.join(ordner, name);
        if ('quelle' in x) fs.copyFileSync(x.quelle, ziel);
        else fs.writeFileSync(ziel, x.inhalt);
      }
    },
  };
}
