// Practice room, the two files next to play_history.json: the way back (practice_restore.json, there only while practising) and the tries
// (practice_log.json, the last 500).
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../../atomar.ts';
import type { Entry, Store, WayBack } from './runner.ts';

const LOG_MAX = 500;

function liesJson(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

export function restoreStore(folder: () => string): Store {
  const file = (): string => path.join(folder(), 'practice_restore.json');
  return {
    read: () => {
      const w = liesJson(file()) as WayBack | null;
      return w && Number.isFinite(w.tempo) && Array.isArray(w.places) && typeof w.rows === 'object' ? w : null;
    },
    write: (w) => schreibeAtomar(file(), JSON.stringify(w)),
    clear: () => fs.rmSync(file(), { force: true }),
  };
}

export function appendLog(folder: () => string, entry: Entry, now = Date.now()): void {
  const file = path.join(folder(), 'practice_log.json');
  const old = liesJson(file);
  const list = Array.isArray(old) ? old : [];
  schreibeAtomar(file, JSON.stringify([...list, { t: now, ...entry }].slice(-LOG_MAX)));
}
