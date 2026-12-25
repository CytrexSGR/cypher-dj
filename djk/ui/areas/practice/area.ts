// Practice room of the page server: the run (runner.ts) on the real studio (studio.ts), driven by the page, the one key and the clock.
//   GET /practice                                   -> the view (active, card, how, channels, sentence, lamp, count, level)          open
//   POST /practice {aktion: 'start'|'next'|'stop'}  -> the view after it
// Controller key: the learn target modul/practice/key (a short press starts or steps on, held for a second it leaves).
// Every change of the view goes to /strom as {a: 'practice', f}.
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { loadCards, type Card } from './cards.ts';
import { Runner } from './runner.ts';
import { appendLog, restoreStore } from './store.ts';
import { practiceStudio, type PracticeServer } from './studio.ts';

export const PRACTICE_KEY = 'modul/practice/key';

export interface PracticeOptions extends PracticeServer {
  folder: () => string;          // where the way back and the log lie
  cards?: Card[];
  tickMs?: number;
}
export interface PracticeArea extends Bereich {
  ownStrips(): string[];         // strips the practice borrows right now (the play history leaves them out)
  tick(): void;
  idle(): Promise<unknown>;
  schliesse(): void;
}

export function practiceBereich(ctx: BereichKontext, o: PracticeOptions): PracticeArea {
  const studio = practiceStudio(ctx, o);
  const runner: Runner = new Runner({ studio, cards: o.cards ?? loadCards(), store: restoreStore(o.folder), now: () => Date.now(),
    log: (e) => { try { appendLog(o.folder, e); } catch (x) { ctx.log({ typ: 'practice_log', text: (x as Error).message }); } },
    show: () => ctx.verteile({ a: 'practice', f: runner.view() }) });
  let failed = '';
  const tick = (): void => {
    try { runner.tick(); } catch (e) {   // a failing look at the studio must not stop the clock; said once per cause
      const text = (e as Error).message;
      if (text !== failed) { failed = text; ctx.log({ typ: 'practice_tick', text }); }
    }
  };
  const timer = setInterval(tick, o.tickMs ?? 100);
  timer.unref();

  const ereignis = (adresse: string, f: Record<string, unknown>): void => {
    if (adresse === '/e/regler') runner.row(String(f.pfad), Number(f.wert), Number(f.beat));
    else if (adresse === '/zustand/rec') studio.outputDelay(Number(f.ausgang_vorhalt) || 0);
    else if (adresse === '/e/seitenziel' && f.ziel === PRACTICE_KEY) void (Number(f.wert) > 0 ? runner.press() : runner.release());
    else if (adresse === '/e/neustart') void runner.leave('The studio core restarted: practice left.');
  };
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/practice', schutz: 'offen', handler: (_q, a) => json(a, 200, runner.view()) },
    { methode: 'POST', pfad: '/practice', schutz: 'fremdePost', handler: async (q, a) => {
      const { aktion } = await koerper(q);
      if (aktion !== 'start' && aktion !== 'next' && aktion !== 'stop') return json(a, 400, { fehler: 'argument_ungueltig', text: 'aktion: start, next or stop' });
      await (aktion === 'start' ? runner.start() : aktion === 'next' ? runner.next() : runner.leave());
      json(a, 200, runner.view());
    } },
  ];
  return { name: 'practice', routen, ereignis, tick, idle: () => runner.idle(), ownStrips: () => runner.ownPlaces().map((p) => studio.strip(p)),
    schliesse: () => clearInterval(timer) };
}
