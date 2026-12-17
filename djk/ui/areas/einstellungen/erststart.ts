// The routes of the guided first start (settings plan task 12, spec section 7). Own area file, registered before the settings routes.
//   GET  /einstellungen/erststart               → { zeigen, testinstanz, heim }   (read only: no marker is written)
//   POST /einstellungen/erststart/abschluss     → 202 { laeuft }   starts djk-starter then djk-doctor in the background
//   GET  /einstellungen/erststart/stand         → the progress of that run
//   POST /einstellungen/erststart/ueberspringen → { ok }   writes the marker
// Loopback host only (DNS rebinding), like the settings routes; the tablet listener refuses the whole /einstellungen/ path (http/coupling.ts).
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { ErststartFehler, type ErststartDienst } from '../../einstellungen/erststart.ts';

export function erststartBereich(ctx: Pick<BereichKontext, 'log'>, dienst: ErststartDienst, opt: { port: number | (() => number) }): Bereich {
  const port = (): number => (typeof opt.port === 'function' ? opt.port() : opt.port);
  const hostOk = (q: http.IncomingMessage, a: http.ServerResponse): boolean => {
    const host = String(q.headers.host ?? ''), p = port();
    if (host === `127.0.0.1:${p}` || host === `localhost:${p}`) return true;
    json(a, 421, { ok: false, grund: 'falscher_host', fehler: 'falscher_host', text: 'this page answers on the loopback name only' });
    return false;
  };
  const sicher = async (a: http.ServerResponse, f: () => Promise<void> | void): Promise<void> => {
    try { await f(); } catch (e) {
      if (e instanceof ErststartFehler) { ctx.log({ typ: 'erststart_abgelehnt', grund: e.grund }); return json(a, e.code, { ok: false, grund: e.grund, fehler: e.grund, text: e.message }); }
      ctx.log({ typ: 'erststart_fehler', fehler: (e as Error)?.message ?? String(e) });
      json(a, 500, { ok: false, grund: 'erststart_fehler', fehler: 'erststart_fehler', text: 'the first start state could not be read or written' });
    }
  };
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/einstellungen/erststart', schutz: 'offen', handler: (q, a) => { if (hostOk(q, a)) return sicher(a, async () => json(a, 200, await dienst.pruefe())); } },
    { methode: 'GET', pfad: '/einstellungen/erststart/stand', schutz: 'offen', handler: (q, a) => { if (hostOk(q, a)) return sicher(a, () => json(a, 200, dienst.stand())); } },
    { methode: 'POST', pfad: '/einstellungen/erststart/abschluss', schutz: 'fremdePost', handler: (q, a) => {
      if (!hostOk(q, a)) return;
      return sicher(a, () => { dienst.starte(); ctx.log({ typ: 'erststart_abschluss' }); json(a, 202, { ok: true, laeuft: true }); });
    } },
    { methode: 'POST', pfad: '/einstellungen/erststart/ueberspringen', schutz: 'fremdePost', handler: (q, a) => {
      if (!hostOk(q, a)) return;
      return sicher(a, () => { dienst.ueberspringen(); ctx.log({ typ: 'erststart_uebersprungen' }); json(a, 200, { ok: true }); });
    } },
  ];
  return { name: 'einstellungen_erststart', routen };
}
