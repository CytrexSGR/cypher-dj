// SAVE CURRENT of a running Surge (D30) keeps the state exactly as heard, so nothing is levelled; it is only measured, the way a draft
// is levelled (the phrase of the listening bench, and the stress test), and a sound that would pass -1 dBFS says so.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Preset } from './model.ts';
import { LOOPS_DATEI, surgePhrase, surgeRenderer, type SurgeRenderer } from './surge_render.ts';
import { TP_MAX_DBTP } from './hoerbank_loudness.ts';
import type { LoopsDatei } from './prelisten_source.ts';

export interface SurgePegel { lufs: number | null; spitze_db: number; hinweise?: string[] }

/** null when it cannot be measured (no plugin, a renderer failure): saving never depends on it. */
export async function messeSurge(preset: Preset, daten: Buffer, surge: SurgeRenderer = surgeRenderer): Promise<SurgePegel | null> {
  const arbeit = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-surge-mass-'));
  try {
    const p = surgePhrase(preset, () => JSON.parse(fs.readFileSync(LOOPS_DATEI, 'utf8')) as LoopsDatei);
    const fxp = path.join(arbeit, 'state.fxp');
    fs.writeFileSync(fxp, daten);
    const r = await surge({ cmd: 'measure', fxp, out: '', bpm: p.phrase.bpm, beats: p.phrase.beats, noten: p.noten, halte: p.halte }, path.join(arbeit, 'home'));
    if (!r.ok || typeof r.spitze_db !== 'number') return null;
    return { lufs: r.lufs ?? null, spitze_db: r.spitze_db, ...(r.spitze_db > TP_MAX_DBTP ? { hinweise: ['pegel_spitze'] } : {}) };
  } catch {
    return null;
  } finally { fs.rmSync(arbeit, { recursive: true, force: true }); }
}
