// PRODUCTION: the FIND SOUND window. It is the window of werkbank/sound_runde.js bound a second time, with what the production page has: the button sits
// in the transport bar right after ANALYZE (before the master meter), the track is the single selected track of the arrangement (ctx.einzelSpur), and
// a pick goes through ctx.aendere, so it is one undo step of the project. The routes (/proj/klang/*) are the same as in STUDIO and answer for every
// project. No copy of the window code.
import { bindeKlangRunde } from '../werkbank/sound_runde.js';

export function bindeKlangRundeProduktion(ctx) {
  const anker = ctx.$('mastermeter');
  bindeKlangRunde(ctx, {
    klasse: 'p-runde-auf tb', attribut: 'data-p',
    ort: (knopf) => {
      if (!anker?.parentElement) { ctx.$('meldung')?.after(knopf); return; }
      anker.parentElement.insertBefore(knopf, anker);   // after the ANALYZE button when its pair exists (the button sits before the meter)
    },
    wahl: () => ctx.einzelSpur?.() ?? null,
  });
}
