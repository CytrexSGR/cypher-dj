// The building block routes (settings plan task 15, spec section 8).
//   GET  /bausteine        → { bausteine: [{ id, titel, art, zustand, ram_bytes, cpu_prozent|null, ... }], summe } (CPU = delta over 2 s)
//   POST /bausteine/<id> {an: bool} → switch the block of the page's own instance with djk-baustein
// Loopback host only, like /einstellungen. The tablet listener refuses the whole path (http/coupling.ts).
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { grundText } from '../../http/reasons.ts';
import { EinstellungFehler } from '../../einstellungen/dienst.ts';
import type { BausteinDienst } from '../../einstellungen/blocks.ts';

const PRAEFIX = '/bausteine/';

export function bausteineBereich(ctx: Pick<BereichKontext, 'log' | 'quelle'>, dienst: Pick<BausteinDienst, 'liste' | 'schalte'>, opt: { port: number | (() => number) }): Bereich {
  const port = (): number => (typeof opt.port === 'function' ? opt.port() : opt.port);
  const antwort = (a: http.ServerResponse, code: number, grund: string, detail?: string, text?: string): void => {
    json(a, code, { ok: false, grund, fehler: grund, text: text ?? grundText(grund), ...(detail ? { detail } : {}) });
  };
  const fehlertext = (e: EinstellungFehler, anStart: boolean): string | undefined => {
    if (e.grund === 'musik_laeuft') return 'music is playing: a block stops only when it is quiet';
    if (e.grund === 'braucht') return anStart ? `the block needs "${e.detail}" running first` : `"${e.detail}" is running and needs this block: switch it off first`;
    return undefined;
  };
  const gefehlt = (a: http.ServerResponse, e: unknown, anStart = false): void => {
    if (e instanceof EinstellungFehler) { ctx.log({ typ: 'bausteine_abgelehnt', grund: e.grund }); return antwort(a, e.code, e.grund, e.detail, fehlertext(e, anStart)); }
    ctx.log({ typ: 'bausteine_fehler', fehler: (e as Error)?.message ?? String(e) });
    json(a, 500, { ok: false, grund: 'bausteine_fehler', fehler: 'bausteine_fehler', text: 'the building blocks could not be read or switched' });
  };
  const hostOk = (q: http.IncomingMessage, a: http.ServerResponse): boolean => {
    const host = String(q.headers.host ?? ''), p = port();
    if (host === `127.0.0.1:${p}` || host === `localhost:${p}`) return true;
    antwort(a, 421, 'falscher_host');
    return false;
  };
  const lesen = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<void> => {
    if (!hostOk(q, a)) return;
    try { json(a, 200, await dienst.liste()); } catch (e) { gefehlt(a, e); }
  };
  const schalten = async (q: http.IncomingMessage, a: http.ServerResponse, url: URL): Promise<void> => {
    if (!hostOk(q, a)) return;
    let an = false;
    try {
      let d: Record<string, unknown>;
      try { d = await koerper(q); } catch { return antwort(a, 400, 'ungueltig', 'the body must be a JSON object'); }
      const id = decodeURIComponent(url.pathname.slice(PRAEFIX.length));
      an = d.an === true;
      const r = await dienst.schalte(id, d.an);
      ctx.log({ typ: 'baustein_geschaltet', id, an: r.an, quelle: ctx.quelle() });
      json(a, 200, r);
    } catch (e) { gefehlt(a, e, an); }
  };
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/bausteine', schutz: 'offen', handler: (q, a) => lesen(q, a) },
    { methode: 'POST', pfad: (p) => p.startsWith(PRAEFIX) && p.length > PRAEFIX.length, schutz: 'fremdePost', handler: (q, a, url) => schalten(q, a, url) },
  ];
  return { name: 'bausteine', routen };
}
