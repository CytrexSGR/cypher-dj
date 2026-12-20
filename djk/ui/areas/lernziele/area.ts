// Learn page targets: the Bereich of the targets the page server owns (hot cue, loop, jump of a deck, Blend of a module stem, the live recorder
// `aufnahme/<aktion>`, the knobs of the drum rack `strom/<n>/rack/<key>`, the pads and settings of the riser sampler `modul/<X>/riser/...`).
// It has no routes; its `ereignis` hook takes
// `/e/seitenziel` (the core reports the press of a learned key whose target it does not run) and passes it to the forwarder.
import type { Bereich, BereichKontext } from '../../http/router.ts';
import { LernzielWeiterleitung, type LernzielOptionen } from './weiterleitung.ts';

export type LernzieleOptionen = Pick<LernzielOptionen, 'blend' | 'aufnahme' | 'rack' | 'verhalten' | 'riser' | 'riserRuheMs'>;

export interface LernzieleBereich extends Bereich { stand(): Record<string, number> }

export function lernzieleBereich(ctx: BereichKontext, opt: LernzieleOptionen = {}): LernzieleBereich {
  const weiter = new LernzielWeiterleitung({
    deck: () => ctx.deck, log: (z) => ctx.log(z), ...(opt.blend ? { blend: opt.blend } : {}), ...(opt.aufnahme ? { aufnahme: opt.aufnahme } : {}),
    ...(opt.rack ? { rack: opt.rack } : {}), ...(opt.riser ? { riser: opt.riser } : {}), ...(opt.verhalten ? { verhalten: opt.verhalten } : {}),
    ...(opt.riserRuheMs === undefined ? {} : { riserRuheMs: opt.riserRuheMs }),
  });
  return {
    name: 'lernziele',
    routen: () => [],
    stand: () => weiter.zaehler(),   // counts since start, shown as `seitenziele` in GET /lernen
    ereignis(adresse: string, f: Record<string, unknown>): void { weiter.ereignis(adresse, f); },
  };
}
