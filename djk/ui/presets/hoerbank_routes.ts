// Hoerbank routes (all below /presets/hoerbank/, registered before the presets catch-all):
//   POST start      {ids?: string[], filter?: {...}|"a=b&c=d", nur_ungehoert?: bool, ausgang?: kopfhoerer|lautsprecher|auto}  -> the state
//   POST spiele | stopp | umschalten | weiter | zurueck | ende                                                         -> the state
//   POST gehe       {index, spielen?}        POST ausgang {ausgang}        POST urteil {urteil, notiz?, id?}   (id = the preset the caller sees; another current preset refuses with preset_gewechselt)        POST notiz {notiz}
//   POST zuruecknehmen {id}                  takes a verdict back (a discarded preset is listed again)
//   GET  stand                               the state (queue position, current preset, verdict, output, reason when silent)
//   GET  urteile?seit=&urteil=&mit_notiz=1&nur_aktuelle=1   all verdicts, compact
// A refusal is { ok: false, grund, fehler, text } (the route contract's error shape); a success carries the state.
import type http from 'node:http';
import type { Route } from '../http/router.ts';
import { json, koerper } from '../http/transport.ts';
import { PRESET_ID } from './preset_id.ts';
import { FrageFehler } from './register.ts';
import { PresetFehler, type Filter } from './model.ts';
import { VorhoerFehler } from '../prelisten.ts';
import { Hoerbank, HoerbankFehler, HOERBANK_TEXTE, type StartAuftrag } from './hoerbank.ts';
import { PresetVorhoerFehler } from './prelisten.ts';
import { istUrteil, klangHash, type HoerbankUrteile } from './hoerbank_urteile.ts';
import type { PresetSpeicher } from './store.ts';

type Ctx = { log: (z: Record<string, unknown>) => void; quelle: () => 'cypher' | 'andreas' };
const abgelehnt = (a: http.ServerResponse, code: number, grund: string, text: string): void => json(a, code, { ok: false, grund, fehler: grund, text });

/** A filter given as an object or as a query string, turned into the query shape the list route understands (lists comma separated). */
export function filterAlsQuery(f: unknown): URLSearchParams {
  if (typeof f === 'string') return new URLSearchParams(f);
  const s = new URLSearchParams();
  if (f === null || typeof f !== 'object' || Array.isArray(f)) return s;
  for (const [k, v] of Object.entries(f as Record<string, unknown>)) {
    if (Array.isArray(v)) s.set(k, v.join(','));
    else if (v !== null && typeof v === 'object') { const r = v as { min?: unknown; max?: unknown }; s.set(k, `${r.min ?? ''}-${r.max ?? ''}`); }
    else if (typeof v === 'string' || typeof v === 'number') s.set(k, String(v));
    else if (v === true) s.set(k, '1');
  }
  return s;
}

export interface HoerbankRoutenOptionen { bank: Hoerbank; urteile: HoerbankUrteile; speicher: PresetSpeicher; filterVon: (s: URLSearchParams) => Filter }

export function hoerbankRouten(ctx: Ctx, o: HoerbankRoutenOptionen): Route[] {
  const { bank, urteile, speicher } = o;
  const melde = (a: http.ServerResponse, e: unknown, route: string): void => {
    if (e instanceof HoerbankFehler) return abgelehnt(a, e.code, e.grund, e.text);
    if (e instanceof PresetVorhoerFehler) return abgelehnt(a, e.code, e.grund, e.text);
    if (e instanceof VorhoerFehler) return abgelehnt(a, e.code, e.fehler, HOERBANK_TEXTE[e.fehler] ?? 'the preview could not play it');
    if (e instanceof PresetFehler) return abgelehnt(a, e.code, e.fehler, e.text);
    if (e instanceof FrageFehler) return abgelehnt(a, 400, 'anfrage_ungueltig', e.message);
    ctx.log({ typ: 'presets_fehler', fehler: (e as Error)?.message ?? String(e), route });
    abgelehnt(a, 500, 'intern', 'internal error in the listening bench');
  };
  const body = async (q: http.IncomingMessage): Promise<Record<string, unknown>> => {
    try { return await koerper(q); } catch { throw new HoerbankFehler(400, 'koerper_ungueltig', 'the request body must be a JSON object'); }
  };
  const post = (pfad: string, f: (d: Record<string, unknown>) => Promise<Record<string, unknown>>): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost', handler: async (q, a) => {
      try { json(a, 200, { ok: true, ...(await f(await body(q))) }); } catch (e) { melde(a, e, pfad); }
    } });

  const routen: Route[] = [
    post('/presets/hoerbank/start', async (d) => {
      const auftrag: StartAuftrag = {};
      if (d.ids !== undefined) auftrag.ids = d.ids as string[];
      if (d.filter !== undefined) auftrag.filter = o.filterVon(filterAlsQuery(d.filter));
      else if (d.ids === undefined) auftrag.filter = o.filterVon(new URLSearchParams());
      if (d.nur_ungehoert !== undefined) auftrag.nur_ungehoert = d.nur_ungehoert === true;
      if (d.ausgang !== undefined) { if (typeof d.ausgang !== 'string') throw new HoerbankFehler(400, 'ausgang_unbekannt', HOERBANK_TEXTE.ausgang_unbekannt); auftrag.ausgang = d.ausgang; }
      return bank.start(auftrag);
    }),
    { ...post('/presets/hoerbank/spiele', () => bank.spiele()), nurAgent: 'Altpfad: the page toggles playback with /presets/hoerbank/umschalten; spiele is the agents explicit form' },
    { ...post('/presets/hoerbank/stopp', () => bank.stopp()), nurAgent: 'Altpfad: the page toggles playback with /presets/hoerbank/umschalten; stopp is the agents explicit form' },
    post('/presets/hoerbank/umschalten', () => bank.umschalten()),
    post('/presets/hoerbank/weiter', () => bank.weiter()),
    post('/presets/hoerbank/zurueck', () => bank.zurueck()),
    post('/presets/hoerbank/ende', () => bank.ende()),
    post('/presets/hoerbank/gehe', (d) => bank.gehe(Number(d.index), typeof d.spielen === 'boolean' ? d.spielen : undefined)),
    post('/presets/hoerbank/ausgang', (d) => bank.ausgangWechseln(String(d.ausgang ?? ''))),
    post('/presets/hoerbank/urteil', (d) => bank.urteil(String(d.urteil ?? ''), typeof d.notiz === 'string' ? d.notiz : '', typeof d.id === 'string' ? d.id : undefined)),
    { ...post('/presets/hoerbank/notiz', (d) => bank.notiz(typeof d.notiz === 'string' ? d.notiz : '')), nurAgent: 'Altpfad: the page saves the note together with the verdict (/presets/hoerbank/urteil)' },
    post('/presets/hoerbank/zuruecknehmen', async (d) => {
      if (typeof d.id !== 'string' || !PRESET_ID.test(d.id)) throw new HoerbankFehler(400, 'id_ungueltig', 'not a preset id <werk|nutzer>:<device>/<slug>');
      return { entfernt: urteile.loesche(d.id) };
    }),
    { methode: 'GET', pfad: '/presets/hoerbank/stand', schutz: 'offen', handler: async (_q, a) => {
      try { json(a, 200, { ok: true, ...(await bank.stand()) }); } catch (e) { melde(a, e, '/presets/hoerbank/stand'); }
    } },
    { methode: 'GET', pfad: '/presets/hoerbank/urteile', schutz: 'offen', handler: (_q, a, url) => {
      try {
        const s = url.searchParams;
        const u = s.get('urteil');
        if (u !== null && u !== '' && !istUrteil(u)) throw new HoerbankFehler(400, 'urteil_ungueltig', HOERBANK_TEXTE.urteil_ungueltig);
        const seit = s.get('seit');
        if (seit !== null && seit !== '' && Number.isNaN(Date.parse(seit))) throw new HoerbankFehler(400, 'seit_ungueltig', 'seit must be an ISO date or time');
        const mit = s.get('mit_notiz');
        json(a, 200, { ok: true, ...urteileKompakt(urteile, speicher, {
          ...(seit ? { seit: new Date(seit).toISOString() } : {}), ...(u ? { urteil: u as 'behalten' } : {}),
          ...(mit === '1' || mit === 'true' ? { mit_notiz: true } : mit === '0' || mit === 'false' ? { mit_notiz: false } : {}), nur_aktuelle: s.get('nur_aktuelle') === '1' }) });
      } catch (e) { melde(a, e, '/presets/hoerbank/urteile'); }
    } },
  ];
  return routen;
}

/** All verdicts, compact: { anzahl, zaehlung, urteile: [{ id, urteil, notiz?, wann, veraltet? }] } - veraltet: the preset's sound changed since the rating. */
export function urteileKompakt(urteile: HoerbankUrteile, speicher: PresetSpeicher, f: { seit?: string; urteil?: 'behalten' | 'ueberarbeiten' | 'verwerfen'; mit_notiz?: boolean; nur_aktuelle?: boolean }): Record<string, unknown> {
  const klang = (id: string): string | null => {
    const m = /^(werk|nutzer):([a-z0-9-]+)\/(.+)$/.exec(id);
    if (!m) return null;
    try { return klangHash(speicher.lies(m[1] as 'werk' | 'nutzer', m[2], m[3])); } catch { return null; }
  };
  const zeilen = urteile.alle(f, klang);
  const zaehlung: Record<string, number> = { behalten: 0, ueberarbeiten: 0, verwerfen: 0 };
  for (const z of zeilen) zaehlung[z.urteil]++;
  return { anzahl: zeilen.length, zaehlung, urteile: zeilen.map((z) => ({ id: z.id, urteil: z.urteil, ...(z.notiz ? { notiz: z.notiz } : {}), wann: z.wann, ...(z.aktuell ? {} : { veraltet: true }) })) };
}
