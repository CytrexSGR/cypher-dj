// Where the rack keeps the kit choice of a stream (drum rack, W1-C): the file `kit_ziel` in the stream folder (the generator reads it, W1-B) and, for
// stream 1, the `--strudel-kit` of the ARGS line of start.env, so a restart of the studio starts with the chosen kit. `status.json` of the generator
// names the sound names of the pattern that the kit does not have.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../../atomar.ts';
import { rohWoerter } from '../../einstellungen/dienst.ts';

const ZIEL = /^\s*kit:([a-z0-9_-]{1,32})(?:\+([a-z0-9_-]{1,32}))?\s*$/;

const lies = (datei: string): string | null => { try { return fs.readFileSync(datei, 'utf8'); } catch { return null; } };
const json = (datei: string): Record<string, unknown> | null => {
  const t = lies(datei);
  if (t === null) return null;
  try { const j = JSON.parse(t) as unknown; return typeof j === 'object' && j !== null ? j as Record<string, unknown> : null; } catch { return null; }
};

/** The kit target of the stream (`techno+rec`): the file `kit_ziel` first, else the target the generator announced in lebt.json; null when neither says. */
export function liesZiel(muster: string): string | null {
  for (const roh of [lies(path.join(muster, 'kit_ziel')), json(path.join(muster, 'lebt.json'))?.ziel]) {
    const m = typeof roh === 'string' ? ZIEL.exec(roh) : null;
    if (m) return m[2] ? `${m[1]}+${m[2]}` : m[1];
  }
  return null;
}

/** Writes `kit_ziel` (atomically; the generator reads it at each wake). */
export function schreibeZiel(muster: string, ziel: string): void {
  schreibeAtomar(path.join(muster, 'kit_ziel'), `kit:${ziel}\n`, { endung: 'tmp', schema: 'zufall', aufraeumen: true });
}

/** The sound names of the playing pattern that the kit does not have, as the generator reports them (status.json `unbekannt`); [] when it says none. */
export function liesUnbekannte(muster: string): string[] {
  const u = json(path.join(muster, 'status.json'))?.unbekannt;
  return Array.isArray(u) ? u.filter((n): n is string => typeof n === 'string') : [];
}

/** Sets `<flag> <basis>` (`--strudel-kit`, `--strudel-kit2`, `--strudel-kit3`) in the ARGS line of start.env (added behind the arguments when absent, only for a start that has `--strudel`). The other
 *  lines and arguments stay as they are. false when there is no start.env, no ARGS line or the start had no Strudel streams. */
export function schreibeStartKit(startEnv: string, basis: string, flag = '--strudel-kit'): boolean {
  const text = lies(startEnv);
  const m = text === null ? null : /^ARGS=\((.*)\)\s*$/m.exec(text);
  if (text === null || m === null) return false;
  const w = rohWoerter(m[1]);
  if (!w.includes('--strudel')) return false;
  const i = w.findIndex((x) => x === flag || x.startsWith(`${flag}=`));
  if (i < 0) w.push(flag, basis);
  else if (w[i] === flag) w[i + 1] = basis;
  else w[i] = `${flag}=${basis}`;
  schreibeAtomar(startEnv, text.replace(m[0], () => `ARGS=(${w.join(' ')})`), { endung: 'tmp', schema: 'zufall', mkdir: false, aufraeumen: true });
  return true;
}
