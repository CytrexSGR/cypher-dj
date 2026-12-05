// PRODUCTION: the ANALYZE window. It is the window of werkbank/analysis.js bound a second time, with what the production page has: the button sits in
// the transport bar before the master meter, the sources are every track, group and return of the project (and MASTER, LIVE OUTPUT), the range is the
// loop range or the whole arrangement (at most 1024 beats), the playhead is the production playhead, and a proposal that is applied goes through
// ctx.aendere, so it is one undo step of the project and shows in HISTORY. No copy of the window code.
// The route (POST /proj/analyse) answers for every project, the live container included, so the only reason to switch the button off is no project.
import { bindeAnalyse } from '../werkbank/analysis.js';
import { produktionQuellen, produktionBereich } from '../werkbank/analysis_zeichnen.js';

export const ANALYSE_KEIN_PROJEKT = 'Open a project first: ANALYZE measures the open project';
export const analyseSperre = (p) => (p ? null : ANALYSE_KEIN_PROJEKT);

export function bindeAnalyseProduktion(ctx) {
  const { st } = ctx;
  const anker = ctx.$('mastermeter');
  bindeAnalyse(ctx, {
    klasse: 'p-analyse-auf', attribut: 'data-p',
    ort: (knopf) => { if (anker?.parentElement) anker.parentElement.insertBefore(knopf, anker); else ctx.$('meldung')?.after(knopf); },
    quellen: produktionQuellen,
    bereich: produktionBereich,
    wahl: () => ctx.einzelSpur?.() ?? null,
    kopfBeat: () => st.kopfBeat ?? null,
    sperre: analyseSperre,
  });
}
