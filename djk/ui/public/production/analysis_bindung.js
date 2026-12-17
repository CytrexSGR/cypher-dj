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
    klasse: 'p-analyse-auf tb', attribut: 'data-p',
    ort: (knopf) => {
      if (!anker?.parentElement) { ctx.$('meldung')?.after(knopf); return; }
      // The button and the master meter wrap as one pair: a growing status text ("Analysing · 12 s") in the row above must not push the button alone
      // into the next row and back (it jumped at 1920 px with a long project name). The pair is one flex item of the transport bar.
      let paar = String(anker.parentElement.className).split(' ').includes('p-analyse-paar') ? anker.parentElement : null;
      if (!paar) { paar = document.createElement('div'); paar.className = 'p-gruppe p-analyse-paar'; anker.parentElement.insertBefore(paar, anker); paar.append(anker); }
      paar.insertBefore(knopf, anker);
    },
    quellen: produktionQuellen,
    bereich: produktionBereich,
    wahl: () => ctx.einzelSpur?.() ?? null,
    kopfBeat: () => st.kopfBeat ?? null,
    sperre: analyseSperre,
  });
}
