// The settings routes of the page server (settings plan task 7, spec section 5).
//   GET  /einstellungen              → { eintraege: EinstellungSicht[], ausstehend: { neustart_seite: id[], neustart_studio: id[] }, letztes_anwenden: {stop, start, zeit, ausgabe} | null }
//   PUT  /einstellungen/<id> {wert}  → the entry after the write ({wert: null} resets to the default)
//   POST /einstellungen/anwenden     → { seite, studio, unit? }: the restart the pending changes need
// Loopback host only (DNS rebinding), like /dateisystem/ordner. A PUT carries the protection of a POST (json only, own origin). The caller's quelle
// decides `nur_mensch` in the service (D10). The tablet listener refuses the whole path (http/coupling.ts).
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper, postAbgewiesen } from '../../http/transport.ts';
import { grundText } from '../../http/reasons.ts';
import { EinstellungFehler, type EinstellungenDienst } from '../../einstellungen/dienst.ts';

export interface EinstellungenBereichOptionen { port: number | (() => number) }

const TEXT_EIGEN: Record<string, string> = {
  unbekannt: 'there is no such setting',
  musik_laeuft: 'music is playing: apply waits until it stops',
};
const PRAEFIX = '/einstellungen/';
const KEINE_ID = new Set([`${PRAEFIX}anwenden`, `${PRAEFIX}senken`]);
// the settings page itself lives under /einstellungen/ (public/einstellungen/): its static files are not setting ids, the page server answers them
const STATISCH = /\.(html|js|css|map|ico|png|svg)$/;

export function einstellungenBereich(ctx: Pick<BereichKontext, 'log' | 'quelle'>, dienst: EinstellungenDienst, opt: EinstellungenBereichOptionen): Bereich {
  const port = (): number => (typeof opt.port === 'function' ? opt.port() : opt.port);
  const antwort = (a: http.ServerResponse, code: number, grund: string, detail?: string): void => {
    json(a, code, { ok: false, grund, fehler: grund, text: TEXT_EIGEN[grund] ?? grundText(grund), ...(detail ? { detail } : {}) });
  };
  const gefehlt = (a: http.ServerResponse, e: unknown): void => {
    if (e instanceof EinstellungFehler) { ctx.log({ typ: 'einstellungen_abgelehnt', grund: e.grund }); return antwort(a, e.code, e.grund, e.detail); }
    ctx.log({ typ: 'einstellungen_fehler', fehler: (e as Error)?.message ?? String(e) });
    json(a, 500, { ok: false, grund: 'einstellungen_fehler', fehler: 'einstellungen_fehler', text: 'the settings could not be read or written' });
  };
  // a GET sends no Origin: only a loopback name counts (DNS rebinding)
  const hostOk = (q: http.IncomingMessage, a: http.ServerResponse): boolean => {
    const host = String(q.headers.host ?? ''), p = port();
    if (host === `127.0.0.1:${p}` || host === `localhost:${p}`) return true;
    antwort(a, 421, 'falscher_host');
    return false;
  };
  const lesenRoute = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<void> => {
    if (!hostOk(q, a)) return;
    try { await dienst.aktualisiere(); json(a, 200, { eintraege: dienst.liste(), ausstehend: dienst.ausstehend(), letztes_anwenden: dienst.letztesAnwenden() }); } catch (e) { gefehlt(a, e); }
  };
  const setzeRoute = async (q: http.IncomingMessage, a: http.ServerResponse, url: URL): Promise<void> => {
    if (q.method !== 'PUT') return json(a, 405, { fehler: 'methode' });
    if (!hostOk(q, a) || postAbgewiesen(q, a, port())) return;
    try {
      let d: Record<string, unknown>;
      try { d = await koerper(q); } catch { return antwort(a, 400, 'ungueltig', 'the body must be a JSON object'); }
      if (!('wert' in d)) return antwort(a, 400, 'ungueltig', 'the body needs a "wert"');
      const id = decodeURIComponent(url.pathname.slice(PRAEFIX.length));
      const r = await dienst.setze(id, d.wert, ctx.quelle());
      ctx.log({ typ: 'einstellung_gesetzt', id, quelle: ctx.quelle() });
      json(a, 200, r);
    } catch (e) { gefehlt(a, e); }
  };
  const anwendenRoute = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<void> => {
    if (!hostOk(q, a)) return;
    try {
      const r = await dienst.anwenden();
      ctx.log({ typ: 'einstellungen_angewendet', seite: r.seite, studio: r.studio });
      json(a, 200, r);
    } catch (e) { gefehlt(a, e); }
  };
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/einstellungen', schutz: 'offen', handler: (q, a) => lesenRoute(q, a) },
    { methode: 'POST', pfad: '/einstellungen/anwenden', schutz: 'fremdePost', handler: (q, a) => anwendenRoute(q, a) },
    // PUT is not a method of the router: the route takes every method on a setting path and answers 405 for all but PUT (it does its own post protection)
    { methode: '*', pfad: (p) => p.startsWith(PRAEFIX) && p.length > PRAEFIX.length && !KEINE_ID.has(p) && !STATISCH.test(p), schutz: 'offen', offenErlaubt: true, handler: (q, a, url) => setzeRoute(q, a, url) },
  ];
  return { name: 'einstellungen', routen };
}
