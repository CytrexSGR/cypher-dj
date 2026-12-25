// Hoerbank routes (all below /presets/hoerbank/, registered before the presets catch-all):
//   POST start      {ids?: string[], filter?: {...}|"a=b&c=d", nur_ungehoert?: bool, ausgang?: kopfhoerer|lautsprecher|auto}  -> the state
//   POST spiele | stopp | umschalten | weiter | zurueck | ende                                                         -> the state
//   POST dry        {dry?: boolean}          effects only: hear the preset dry or through the effect (without dry: the other side)    -> the state
//   POST gehe       {index, spielen?}        POST ausgang {ausgang}        POST urteil {urteil, notiz?, id?}   (id = the preset the caller sees; another current preset refuses with preset_gewechselt)        POST notiz {notiz}
//   POST zuruecknehmen {id}                  takes a verdict back (a discarded preset is listed again)
//   POST entwurf    {entwuerfe: [{name, graph, werte, beschreibung, tags?, notiz?} | {name, geraet: 'surge', datei|patch, beschreibung, ...}], ausgang?}   builds drafts (a graph with knob values, or a Surge patch levelled into its state) and queues them on the bench
//                   without touching the library; answers the state plus entwuerfe: {angelegt, doppelt, abgelehnt}. Only a "behalten" verdict keeps a draft.
//   GET  entwuerfe  the drafts on disk (rows as in GET /presets, so the page filters them alike) with their verdict and whether they are queued
//   POST zucht      {graph, anzahl?: 1..24, saat?, ausgang?, einreihen?}   breeds new sounds from the kept presets of that instrument (zucht.ts, some 10 s to two minutes) and queues them
//                   as drafts (einreihen false: only builds them, the page opens the bench itself); answers the state plus zucht: {graph, eltern, probiert, sauber, entwuerfe: {angelegt, doppelt, abgelehnt}}
//                   graph "surge": the kept Surge presets, another program, under a minute (surge_breed.ts); short? says why fewer came
//   GET  zucht      the instruments that have kept presets: {mindestens, graphen: [{graph, titel, eltern, bereit}]}
//   GET  stand                               the state (queue position, current preset, verdict, output, reason when silent)
//   GET  urteile?seit=&urteil=&mit_notiz=1&nur_aktuelle=1   all verdicts, compact
// A refusal is { ok: false, grund, fehler, text } (the route contract's error shape); a success carries the state.
import type http from 'node:http';
import type { Route } from '../http/router.ts';
import { json, koerper, KoerperZuGross } from '../http/transport.ts';
import { BANK_ID } from './preset_id.ts';
import { FrageFehler } from './register.ts';
import { PresetFehler, type Filter } from './model.ts';
import { VorhoerFehler } from '../prelisten.ts';
import { Hoerbank, HoerbankFehler, HOERBANK_TEXTE, type StartAuftrag } from './hoerbank.ts';
import { PresetVorhoerFehler } from './prelisten.ts';
import { istUrteil, klangHash, type HoerbankUrteile } from './hoerbank_urteile.ts';
import type { PresetSpeicher } from './store.ts';
import type { EntwurfLager } from './hoerbank_entwuerfe.ts';
import { ELTERN_MIN, type Zucht } from './zucht.ts';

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

export interface HoerbankRoutenOptionen { bank: Hoerbank; urteile: HoerbankUrteile; speicher: PresetSpeicher; entwuerfe?: EntwurfLager; zucht?: Zucht; filterVon: (s: URLSearchParams) => Filter }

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
  // start names every preset of the page's list and entwurf carries up to 24 whole drafts (a thousand ids are some 50 kB)
  const body = async (q: http.IncomingMessage): Promise<Record<string, unknown>> => {
    try { return await koerper(q); } catch (e) {
      if (e instanceof KoerperZuGross) throw new HoerbankFehler(413, 'koerper_zu_gross', 'the request body is larger than 1 MiB');
      throw new HoerbankFehler(400, 'koerper_ungueltig', 'the request body must be a JSON object');
    }
  };
  const post = (pfad: string, f: (d: Record<string, unknown>) => Promise<Record<string, unknown>>): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost', handler: async (q, a) => {
      try { json(a, 200, { ok: true, ...(await f(await body(q))) }); } catch (e) { melde(a, e, pfad); }
    } });

  const entwurfRouten = (lager: EntwurfLager): Route[] => [
    { ...post('/presets/hoerbank/entwurf', async (d) => {
      if (d.ausgang !== undefined && typeof d.ausgang !== 'string') throw new HoerbankFehler(400, 'ausgang_unbekannt', HOERBANK_TEXTE.ausgang_unbekannt);
      const r = await lager.nimm(d.entwuerfe);
      const ids = r.angelegt.map((x) => x.id);
      const stand = ids.length > 0 ? await bank.entwurfEinreihen(ids, d.ausgang as string | undefined) : await bank.stand();
      return { ...stand, entwuerfe: r };
    }), nurAgent: 'Absicht: the agent builds drafts and the human only rates them on the bench (the page reads them with GET /presets/hoerbank/entwuerfe)' },
    { methode: 'GET', pfad: '/presets/hoerbank/entwuerfe', schutz: 'offen', handler: (_q, a) => {
      try {
        const queue = new Set(bank.warteschlange());
        const zeilen = lager.liste().filter((e) => e.fehler === undefined).map((e) => {
          const id = `entwurf:${e.geraet}/${e.slug}`;
          let u: { urteil: string; notiz: string; wann: string } | null = null;
          try { const k = klangHash(lager.speicher.lies('nutzer', e.geraet, e.slug)); const x = urteile.aktuell(id, k); if (x) u = { urteil: x.urteil, notiz: x.notiz, wann: x.wann }; } catch { /* unreadable: no verdict */ }
          return { ...e, id, name: e.name, graph: e.graph ?? null, art: e.beschreibung?.art ?? null, unterart: e.beschreibung?.unterart ?? null, genre: e.beschreibung?.genre ?? [],
            geaendert: e.geaendert, urteil: u, eingereiht: queue.has(id) };
        });
        json(a, 200, { ok: true, anzahl: zeilen.length, ungehoert: zeilen.filter((z) => z.urteil === null).length, entwuerfe: zeilen });
      } catch (e) { melde(a, e, '/presets/hoerbank/entwuerfe'); }
    } },
  ];

  const zuchtRouten = (zucht: Zucht): Route[] => [
    post('/presets/hoerbank/zucht', async (d) => {
      if (d.ausgang !== undefined && typeof d.ausgang !== 'string') throw new HoerbankFehler(400, 'ausgang_unbekannt', HOERBANK_TEXTE.ausgang_unbekannt);
      const r = await zucht.zuechte(d);
      const ids = r.entwuerfe.angelegt.map((x) => x.id);
      const stand = ids.length > 0 && d.einreihen !== false ? await bank.entwurfEinreihen(ids, d.ausgang as string | undefined) : await bank.stand();
      ctx.log({ typ: 'zucht', graph: r.graph, eltern: r.eltern, probiert: r.probiert, neu: ids.length, quelle: ctx.quelle() });
      return { ...stand, zucht: r };
    }),
    { methode: 'GET', pfad: '/presets/hoerbank/zucht', schutz: 'offen', handler: (_q, a) => {
      try { json(a, 200, { ok: true, mindestens: ELTERN_MIN, graphen: zucht.liste() }); } catch (e) { melde(a, e, '/presets/hoerbank/zucht'); }
    } },
  ];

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
    post('/presets/hoerbank/dry', (d) => bank.dry(typeof d.dry === 'boolean' ? d.dry : undefined)),
    post('/presets/hoerbank/weiter', () => bank.weiter()),
    post('/presets/hoerbank/zurueck', () => bank.zurueck()),
    post('/presets/hoerbank/ende', () => bank.ende()),
    post('/presets/hoerbank/gehe', (d) => bank.gehe(Number(d.index), typeof d.spielen === 'boolean' ? d.spielen : undefined)),
    post('/presets/hoerbank/ausgang', (d) => bank.ausgangWechseln(String(d.ausgang ?? ''))),
    post('/presets/hoerbank/urteil', (d) => bank.urteil(String(d.urteil ?? ''), typeof d.notiz === 'string' ? d.notiz : '', typeof d.id === 'string' ? d.id : undefined)),
    post('/presets/hoerbank/notiz', (d) => bank.notiz(typeof d.notiz === 'string' ? d.notiz : '')),
    post('/presets/hoerbank/zuruecknehmen', async (d) => {
      if (typeof d.id !== 'string' || !BANK_ID.test(d.id)) throw new HoerbankFehler(400, 'id_ungueltig', 'not a preset id <werk|nutzer|entwurf>:<device>/<slug>');
      return { entfernt: urteile.loesche(d.id) };
    }),
    ...(o.entwuerfe ? entwurfRouten(o.entwuerfe) : []),
    ...(o.zucht ? zuchtRouten(o.zucht) : []),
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
        json(a, 200, { ok: true, ...urteileKompakt(urteile, speicher, o.entwuerfe, {
          ...(seit ? { seit: new Date(seit).toISOString() } : {}), ...(u ? { urteil: u as 'behalten' } : {}),
          ...(mit === '1' || mit === 'true' ? { mit_notiz: true } : mit === '0' || mit === 'false' ? { mit_notiz: false } : {}), nur_aktuelle: s.get('nur_aktuelle') === '1' }) });
      } catch (e) { melde(a, e, '/presets/hoerbank/urteile'); }
    } },
  ];
  return routen;
}

/** All verdicts, compact: { anzahl, zaehlung, urteile: [{ id, urteil, notiz?, wann, veraltet? }] } - veraltet: the preset's sound changed since the rating. */
export function urteileKompakt(urteile: HoerbankUrteile, speicher: PresetSpeicher, entwuerfe: EntwurfLager | undefined, f: { seit?: string; urteil?: 'behalten' | 'ueberarbeiten' | 'verwerfen'; mit_notiz?: boolean; nur_aktuelle?: boolean }): Record<string, unknown> {
  const klang = (id: string): string | null => {
    const m = /^(werk|nutzer|entwurf):([a-z0-9-]+)\/(.+)$/.exec(id);
    if (!m) return null;
    if (m[1] === 'entwurf' && !entwuerfe) return null;
    try { return klangHash(m[1] === 'entwurf' ? (entwuerfe as EntwurfLager).speicher.lies('nutzer', m[2], m[3]) : speicher.lies(m[1] as 'werk' | 'nutzer', m[2], m[3])); } catch { return null; }
  };
  const zeilen = urteile.alle(f, klang);
  const zaehlung: Record<string, number> = { behalten: 0, ueberarbeiten: 0, verwerfen: 0 };
  for (const z of zeilen) zaehlung[z.urteil]++;
  return { anzahl: zeilen.length, zaehlung, urteile: zeilen.map((z) => ({ id: z.id, urteil: z.urteil, ...(z.notiz ? { notiz: z.notiz } : {}), wann: z.wann, ...(z.aktuell ? {} : { veraltet: true }) })) };
}
