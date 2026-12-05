// Wave 27 P2: the hint of /proj/aendern for a change that reloaded the playback while the transport ran. A reload swaps the whole playback in the core
// (inserts, returns, routing, a device change, clips and notes: `betrifft_wiedergabe` of the command run), which can be heard as a short crackle.
import { quittungOk, type Quittung } from './core_path.ts';
import type { Hinweis } from './session_helpers.ts';

/** True when the core report says the transport runs (status other than 0); no report yet counts as not running. */
export const transportLaeuft = (arr: { status: number } | null | undefined): boolean => arr != null && arr.status !== 0;

/** The hint when the transport ran at the time of the change and the core accepted the new playback (`kern.wiedergabe` of the answer); else null. */
export function wiedergabeNeuHinweis(lief: boolean, kern: unknown, rev: number): Hinweis | null {
  if (!lief) return null;
  const w = (kern as { wiedergabe?: { nr?: unknown; quittung?: Quittung } } | undefined)?.wiedergabe;
  if (typeof w?.nr !== 'number' || w.quittung === undefined || !quittungOk(w.quittung)) return null;
  return { index: 0, hinweis: 'wiedergabe_neu_geladen', wiedergabe_rev: rev,
    text: 'this change reloaded the playback while it was running: the human may hear a short crackle; '
      + `do such changes between phrases or with the transport stopped (playback revision ${rev})` };
}
