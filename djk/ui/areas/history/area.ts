// Play history of the page server. Once a second it looks at the studio (audible.ts) and feeds the log (play_log.ts).
//   GET /history[?evenings=1..60]  -> { running: {name, start_ms} | null, evenings: [{date, lines, exports: [{recording, text}]}] }   open
// `recording` of an export is the REC MIX file its time marks fit (null: clock times). Read by the HISTORY tab and by the hand (mix_aufnahme history).
import fs from 'node:fs';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { audibleItems, type Item, type StudioView } from './audible.ts';
import { PlayLog, type LineMeta } from './play_log.ts';

const EVENINGS_DEFAULT = 10, EVENINGS_MAX = 60;

export interface HistoryOptions {
  file: () => string;
  view: () => StudioView;
  meta: (item: Item) => LineMeta;                // title, artist, BPM and key of a track
  recordingFile: string;                         // mitschnitt.json of the REC MIX recorder
  tickMs?: number;
}
export interface HistoryArea extends Bereich {
  tick(now?: number): void;
  schliesse(): void;
}

function runningRecording(file: string): { datei: string; start_ms: number } | null {
  try {
    const z = JSON.parse(fs.readFileSync(file, 'utf8')) as { datei?: unknown; start_ms?: unknown };
    return typeof z.datei === 'string' && typeof z.start_ms === 'number' ? { datei: z.datei, start_ms: z.start_ms } : null;
  } catch { return null; }
}

export function historyBereich(ctx: BereichKontext, o: HistoryOptions): HistoryArea {
  let log: PlayLog | null = null, failed = '';
  const theLog = (): PlayLog => (log ??= new PlayLog({ file: o.file(), log: (z) => ctx.log(z) }));
  const tick = (now = Date.now()): void => {
    try {
      if (theLog().tick(now, audibleItems(o.view()), o.meta, runningRecording(o.recordingFile))) ctx.verteile({ a: 'history', f: {} });
    } catch (e) {   // a failing look at the studio must not stop the clock; said once per cause
      const text = (e as Error).message;
      if (text !== failed) { failed = text; ctx.log({ typ: 'play_history_tick', text }); }
    }
  };
  const timer = setInterval(() => tick(), o.tickMs ?? 1000);
  timer.unref();
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/history', schutz: 'offen', handler: (_q, a, url) => {
      const asked = Number(url.searchParams.get('evenings') ?? EVENINGS_DEFAULT);
      const count = Number.isFinite(asked) ? Math.min(EVENINGS_MAX, Math.max(1, Math.trunc(asked))) : EVENINGS_DEFAULT;
      const rec = runningRecording(o.recordingFile);
      json(a, 200, { running: rec ? { name: rec.datei.split('/').pop()!.replace(/\.wav$/, ''), start_ms: rec.start_ms } : null, evenings: theLog().view(count) });
    } },
  ];
  return { name: 'history', routen, tick, schliesse: () => { clearInterval(timer); log?.save(); } };
}
