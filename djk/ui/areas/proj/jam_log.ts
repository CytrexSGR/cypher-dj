// Studio jam: the jam log of a module, one JSON object per line in <project folder>/jam.jsonl (plan I-L). Append-only; a broken line is skipped.
import fs from 'node:fs';
import path from 'node:path';
import type { JamStand } from '../../project/jam_state.ts';

export const JAM_DATEI = 'jam.jsonl';
export type JamQuelleAutor = 'andreas' | 'cypher';
export type Ersetzt = { quelle: JamQuelleAutor; bezeichnung?: string };

export const takeZeile = (take: number, zeit: string, tempo: number, takt_laenge: number,
  spuren: { id: string; name: string; instrument: string; stand: JamStand }[]) => ({ art: 'take', take, zeit, tempo, takt_laenge, spuren });

export const standZeile = (take: number, takt: number, spur: string, stand: JamStand, quelle: JamQuelleAutor, bezeichnung?: string, ersetzt?: Ersetzt) => ({
  art: 'stand', take, takt, spur, stand, quelle, ...(bezeichnung !== undefined ? { bezeichnung } : {}), ...(ersetzt ? { ersetzt } : {}),
});

export const szenenZeile = (take: number, takt: number, name: string) => ({ art: 'szene', take, takt, name });
export const tempoZeile = (take: number, takt: number, bpm: number) => ({ art: 'tempo', take, takt, bpm });
// I-F: one ride line (points [beat, value] of one target, beats relative to the take start) and the note that a target is not recorded
export const fahrtZeile = (take: number, spur: string, ziel: string, punkte: [number, number][], wer: JamQuelleAutor, start?: number) => ({
  art: 'fahrt', take, spur, ziel, punkte, wer, ...(start !== undefined ? { start } : {}),
});
export const fahrtAusZeile = (take: number, spur: string, ziel: string) => ({
  art: 'fahrt_aus', take, spur, ziel, grund: 'lane_vorhanden', text: 'the module track has a lane on this target; its moves are not recorded',
});
export const endeZeile = (take: number, takte: number) => ({ art: 'ende', take, takte });

// One line at the end of the file; the file is created when missing.
export function haengeAn(ordner: string, zeile: object): void {
  fs.appendFileSync(path.join(ordner, JAM_DATEI), `${JSON.stringify(zeile)}\n`);
}

// The parsed lines of the file; lines that are not a JSON object are skipped and counted. No file = no lines.
export function leseZeilen(ordner: string): { zeilen: Record<string, unknown>[]; kaputt: number } {
  let text = '';
  try { text = fs.readFileSync(path.join(ordner, JAM_DATEI), 'utf8'); } catch { return { zeilen: [], kaputt: 0 }; }
  const zeilen: Record<string, unknown>[] = [];
  let kaputt = 0;
  for (const l of text.split('\n')) {
    if (l.trim() === '') continue;
    try {
      const j = JSON.parse(l);
      if (j && typeof j === 'object' && !Array.isArray(j)) zeilen.push(j); else kaputt++;
    } catch { kaputt++; }
  }
  return { zeilen, kaputt };
}

// The number of the next take: the `take` lines already in the file plus one.
export const naechsterTake = (ordner: string): number => leseZeilen(ordner).zeilen.filter((z) => z.art === 'take').length + 1;

// The last `stand` line per track over all takes (PD12: author and label come back from here when a module is opened).
export function letzteStaende(ordner: string): Map<string, { stand: JamStand; quelle: JamQuelleAutor; bezeichnung?: string }> {
  const m = new Map<string, { stand: JamStand; quelle: JamQuelleAutor; bezeichnung?: string }>();
  for (const z of leseZeilen(ordner).zeilen) {
    if (z.art !== 'stand' || typeof z.spur !== 'string' || !z.stand || typeof z.stand !== 'object') continue;
    m.set(z.spur, {
      stand: z.stand as JamStand, quelle: z.quelle === 'cypher' ? 'cypher' : 'andreas',
      ...(typeof z.bezeichnung === 'string' ? { bezeichnung: z.bezeichnung } : {}),
    });
  }
  return m;
}
