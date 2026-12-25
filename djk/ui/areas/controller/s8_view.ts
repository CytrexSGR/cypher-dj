// What the two screens of the Kontrol S8 show (screens wish 2026-12-23). The page cannot know it: only the controller bridge does
// (djk/hand_bruecke/s8_window_follow.py). The page server passes it on as the event `s8` and keeps the last one for the next window that connects.
//   POST /controller/s8/view {left: {place, view} | null, right: {place, view} | null, pressed?: 'left' | 'right'}
//        place: 1..n, view: 'place' (the screen shows that place) or 'loops' (the loop player); pressed: the side whose key was just pressed.
//        Without `pressed` it is a repeated state: the windows mark it, nothing moves.
import type http from 'node:http';
import type { Bereich, BereichKontext } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { leseKoerper } from '../proj/area.ts';
import { isPlace } from '../../../contract/pult.ts';

type Side = { place: number; view: 'place' | 'loops' } | null;
export interface S8View { left: Side; right: Side }
export interface S8ViewArea extends Bereich { view(): S8View | null }

const isSide = (s: unknown): s is Side => {
  if (s === null) return true;
  const x = s as { place?: unknown; view?: unknown } | undefined;
  return !!x && typeof x.place === 'number' && isPlace(x.place) && (x.view === 'place' || x.view === 'loops');
};

export function s8ViewArea(ctx: BereichKontext): S8ViewArea {
  let last: S8View | null = null;
  return {
    name: 's8view',
    view: () => last,
    routen: () => [{
      methode: 'POST', pfad: '/controller/s8/view', schutz: 'fremdePost',
      nurAgent: 'Brücke: the controller bridge reports what the S8 screens show; the page only gets it over /strom',
      handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
        let d: Record<string, unknown>;
        try { d = await leseKoerper(q); } catch { json(a, 400, { fehler: 'json_ungueltig', text: 'the body must be a JSON object' }); return; }
        if (!isSide(d.left) || !isSide(d.right) || (d.pressed !== undefined && d.pressed !== 'left' && d.pressed !== 'right')) {
          json(a, 400, { fehler: 'argument_ungueltig', text: 'left and right: {place, view: place | loops} or null; pressed: left or right' });
          return;
        }
        last = { left: d.left, right: d.right };
        ctx.verteile({ a: 's8', f: { ...last, ...(d.pressed ? { pressed: d.pressed } : {}) } });
        json(a, 200, { ok: true });
      },
    }],
  };
}
