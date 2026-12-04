// Phoenix task 12: the route POST /sampler/phoenix. Joined to the sampler routes by one line in area.ts.
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { SchnittFehler, type Ordner, type Quelle } from '../../sampler/schnitt.ts';
import { legePhoenix, PhoenixFehler, type Phoenix, type PhoenixLauf } from '../../sampler/phoenix.ts';
import { alsAntwort, leseKoerper } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { SamplerOptionen } from './area.ts';

const arg = (text: string): ProjFehler => new ProjFehler(400, 'argument_ungueltig', { text });

/** The answer of the route: the fields of the spec. */
export const phoenixAntwort = (p: Phoenix): Record<string, unknown> => ({
  graph: p.graph, datei: p.datei, f0_ref: p.f0_ref, f0_quelle: p.f0_quelle, dauer_s: p.dauer_s, teiltoene: p.teiltoene, lebendig_mittel: p.lebendig_mittel,
});

/** `opt.phoenix` (python, cwd, a stub `programm`, `zeitMs`) and `opt.bk` are for tests;
 *  without them the child is `python -m werkstatt.phoenix` of the workshop. */
export function phoenixRouten(ctx: BereichKontext, opt: SamplerOptionen & { phoenix?: PhoenixLauf; bk?: string }): Route[] {
  const ordner = (): Ordner & { phoenix?: PhoenixLauf } => ({
    ordner: opt.ordner, loops: opt.loops, module: opt.module,
    ...(opt.bk !== undefined ? { bk: opt.bk } : {}), ...(opt.phoenix !== undefined ? { phoenix: opt.phoenix } : {}),
  });
  const neu = async (d: Record<string, unknown>, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    for (const k of Object.keys(d)) {
      if (!['quelle', 'grund'].includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { text: `${k}: the request has no field of that name`, detail: k });
    }
    const q = d.quelle as Quelle | undefined;
    if (typeof q !== 'object' || q === null || typeof q.art !== 'string' || typeof q.ref !== 'string') throw arg('quelle: {art, ref} expected');
    if (d.grund !== undefined && typeof d.grund !== 'number') throw arg('grund: a MIDI note, a whole number, expected');
    if (quelle === 'cypher' && ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
    const p = await legePhoenix({ quelle: q, ...(d.grund !== undefined ? { grund: d.grund } : {}) }, ordner());
    return { code: 200, j: phoenixAntwort(p) };
  };
  return [{
    methode: 'POST', pfad: '/sampler/phoenix', schutz: 'fremdePost', handler: async (q, r) => {
      const quelle = ctx.quelle();                                       // read at the start of the request
      let x: Antwort;
      try { x = await neu(await leseKoerper(q), quelle); } catch (e) {
        x = e instanceof SchnittFehler
          ? { code: e.code, j: { fehler: e.grund, text: e.text, ...(e instanceof PhoenixFehler && e.detail !== undefined ? { detail: e.detail } : {}) } }
          : alsAntwort(e, ctx);
      }
      json(r, x.code, x.j);
    },
  }];
}
