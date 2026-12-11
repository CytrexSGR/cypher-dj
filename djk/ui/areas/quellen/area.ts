// The routes /quellen of the page server (storage layout A4): the source folders of the owner.
//   GET  /quellen        → QuellenSicht
//   POST /quellen/dazu   {name, pfad, art, wechselplatte?, regal?} → QuellenSicht
//   POST /quellen/weg    {name} → QuellenSicht
//   POST /quellen/einlesen {name} → {laeuft, einlesen: EinleseStand}   (library plan task 3: read the tracks of a known root now)
//   GET  /quellen/einlesen → EinleseStand
// `dazu` with art 'track' also starts that scan and adds `einlesen` to its answer; the other kinds are unchanged.
// Every POST carries schutz fremdePost; the tablet port refuses the whole prefix (http/coupling.ts, folder paths stay on the studio screen).
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { QuellenFehler, type Quellen, type QuellenSicht } from '../../sources.ts';
import { OrdnerFehler, type EinleseStand, type OrdnerEinlesen } from '../../ordner_einlesen.ts';

const ARTEN = ['sample', 'oneshot', 'loop', 'track'];
const NAME_MAX = 40;
const arg = (text: string): QuellenFehler => new QuellenFehler(400, 'argument_ungueltig', text);

async function lesen(q: http.IncomingMessage): Promise<Record<string, unknown>> {
  try { return await koerper(q); } catch { throw arg('the request body must be a JSON object'); }
}
const text = (d: Record<string, unknown>, k: string): string => {
  const v = d[k];
  if (typeof v !== 'string' || v.trim() === '') throw arg(`${k}: a non-empty text is required`);
  return v;
};

/** The scan service of the page server, handed over as a function because the area is registered before the scan job exists. */
export type EinlesenDienst = Pick<OrdnerEinlesen, 'starte' | 'stand'>;
const einleseFehler = (name: string, grund: string): EinleseStand => ({ phase: 'fehler', name, neu: 0, gesamt: 0, ohne_datei: 0, auftrag: 0, ausgeschlossen: 0, grund });

export function quellenBereich(
  ctx: Pick<BereichKontext, 'log'>, quellen: Pick<Quellen, 'zeige' | 'dazu' | 'weg'>, einlesen?: () => EinlesenDienst | undefined,
): Bereich {
  const antworte = async (a: http.ServerResponse, f: () => Promise<unknown>): Promise<void> => {
    try { json(a, 200, await f()); }
    catch (e) {
      if (e instanceof OrdnerFehler) e = new QuellenFehler(e.code, e.grund, e.text);
      if (e instanceof QuellenFehler) {
        ctx.log({ typ: 'quellen_abgelehnt', grund: e.grund });
        return json(a, e.code, { fehler: e.grund, text: e.text, ...(e.detail ? { detail: e.detail } : {}) });
      }
      ctx.log({ typ: 'quellen_fehler', fehler: (e as Error)?.message ?? String(e) });
      json(a, 500, { fehler: 'quellen_fehler', text: 'internal error in the source list' });
    }
  };
  const dazu = async (q: http.IncomingMessage) => {
    const d = await lesen(q);
    const name = text(d, 'name').trim(), pfad = text(d, 'pfad').trim(), art = text(d, 'art');
    if (name.length > NAME_MAX || name.includes('/')) throw arg(`name: 1 to ${NAME_MAX} characters without a slash`);
    if (!path.isAbsolute(pfad) || pfad.includes('\0')) throw arg('pfad: an absolute folder path is required');
    if (!ARTEN.includes(art)) throw arg('art: one of sample, oneshot, loop, track');
    if (d.wechselplatte !== undefined && typeof d.wechselplatte !== 'boolean') throw arg('wechselplatte: true or false');
    if (d.regal !== undefined && typeof d.regal !== 'boolean') throw arg('regal: true or false');
    const r = await quellen.dazu({ name, pfad, art, ...(d.wechselplatte !== undefined ? { wechselplatte: d.wechselplatte as boolean } : {}), ...(d.regal !== undefined ? { regal: d.regal as boolean } : {}) });
    ctx.log({ typ: 'quelle_dazu', name, art });
    const dienst = einlesen?.();
    if (art !== 'track' || !dienst) return r;
    // The folder is added either way; a scan that cannot start is told in the scan state (the page offers a rescan), never as a failed add.
    try { await starteScan(dienst, r, name); return { ...r, einlesen: dienst.stand() }; }
    catch (e) {
      if (!(e instanceof OrdnerFehler)) throw e;
      ctx.log({ typ: 'quelle_einlesen_abgelehnt', name, grund: e.grund });
      return { ...r, einlesen: einleseFehler(name, e.grund) };
    }
  };
  // Unknown name 404, a root that is not there now (drive off, no path here) 409 `ordner_unerreichbar`,
  // then the scan service decides (409 `ordner_scan_laeuft`).
  const starteScan = async (dienst: EinlesenDienst, sicht: QuellenSicht, name: string): Promise<void> => {
    const w = sicht.wurzeln.find((x) => x.name === name);
    if (!w) throw new OrdnerFehler(404, 'unbekannt', 'no source folder has that name');
    if (!w.erreichbar || w.pfad === null) throw new OrdnerFehler(409, 'ordner_unerreichbar', 'this source folder is not reachable right now');
    await dienst.starte(name);
  };
  const dienstOderFehler = (): EinlesenDienst => {
    const dienst = einlesen?.();
    if (!dienst) throw new QuellenFehler(503, 'quellen_fehler', 'reading a source folder is not set up on this server');
    return dienst;
  };
  const einlesenStart = async (q: http.IncomingMessage) => {
    const d = await lesen(q);
    const name = text(d, 'name');
    const dienst = dienstOderFehler();
    await starteScan(dienst, await quellen.zeige(), name);
    ctx.log({ typ: 'quelle_einlesen', name });
    return { laeuft: true, einlesen: dienst.stand() };
  };
  const weg = async (q: http.IncomingMessage) => {
    const d = await lesen(q);
    const name = text(d, 'name');
    const r = await quellen.weg(name);
    ctx.log({ typ: 'quelle_weg', name });
    return r;
  };
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/quellen', schutz: 'offen', handler: (_q, a) => antworte(a, () => quellen.zeige()) },
    { methode: 'POST', pfad: '/quellen/dazu', schutz: 'fremdePost', handler: (q, a) => antworte(a, () => dazu(q)) },
    { methode: 'POST', pfad: '/quellen/weg', schutz: 'fremdePost', handler: (q, a) => antworte(a, () => weg(q)) },
    { methode: 'POST', pfad: '/quellen/einlesen', schutz: 'fremdePost', handler: (q, a) => antworte(a, () => einlesenStart(q)) },
    { methode: 'GET', pfad: '/quellen/einlesen', schutz: 'offen', handler: (_q, a) => antworte(a, async () => dienstOderFehler().stand()) },
  ];
  return { name: 'quellen', routen };
}
