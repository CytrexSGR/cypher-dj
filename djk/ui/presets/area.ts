// Presets (package 1.16): HTTP routes under their OWN prefix /presets (never /proj/). Registered by server.ts as a Bereich
// (PATCH-server.diff in this folder); every POST carries schutz fremdePost, so the router answers 415/403 before a handler runs.
//   GET  /presets                          list; filters ?geraet= &geraet_typ= &herkunft= &tag= &q= and by description
//                                          ?familie= &art= &unterart= &charakter= &genre= &einsatz= (comma lists) &energie=3 | 2-4 | 2- | -3
//   GET  /presets/geraete                  device catalogue (parameter names, titles, ranges) for the page
//   GET  /presets/vokabular                the closed vocabulary (version, checksum, word lists, tag counts) for the page and agents
//   POST /presets/suche                    register query {familie?, art?, ..., text?, grenze?} → {gesamt, treffer} (agent tool shape);
//                                          {genre: [one], by_role: true, grenze?} → what the studio has for that genre, per role (genre_overview.ts)
//   GET  /presets/suche/schema             the agent tool definition for that query (presets_suchen)
//   GET  /presets/register                 the register built now from the store: {register, ungueltig, doppelt}
//   GET  /presets/register/pruefen         drift of the committed register.json against the factory presets
//   GET  /presets/<herkunft>/<geraet>/<slug>   one preset with its values
//   POST /presets                          save {name, geraet, graph?, werte, stifte? (baukasten only), beschreibung, tags?, notiz?, ueberschreiben?, erwartet?} → 201 new, 200 overwritten
//                                          (1.16: a save by Cypher carries autor 'cypher'; she may overwrite, rename or delete only those, else 403)
//   POST /presets/nutzer/<geraet>/<slug>/umbenennen {name}   → {slug}
//   POST /presets/nutzer/<geraet>/<slug>/loeschen            → moved to the trash folder
//   GET  /presets/katalog                  1.16 rest: device catalogue for the browser {instrumente, effekte}
//   POST /presets/anwenden                 1.16 rest: {id, ziel, graph_laden?} → the apply plan (presets/apply.ts); changes nothing itself.
//                                          graph_laden: true lets a Baukasten instrument preset load its graph on a track or channel (D28)
//   POST /presets/von_ziel                 1.16 rest: {ziel, name, beschreibung, tags?, notiz?, ueberschreiben?} → saved like POST /presets
//                                          D30: from a running Surge (a Surge track, or erz/2 and erz/3) the host's state is saved byte for byte; the
//                                          answer adds spitze_db and lufs (measured offline) and hinweise ['pegel_spitze'] when it passes -1 dBFS
//                                          (a Surge preset applied by /presets/anwenden first gets its state file into the Surge library)
// Factory presets (herkunft werk) only read: any write on /presets/werk/... is 403 werk_schreibgeschuetzt.
// A refusal is {fehler, text} plus, for beschreibung_ungueltig and anfrage_ungueltig, details [{feld, code, wert?, erlaubt?}].
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../http/router.ts';
import { json, koerper } from '../http/transport.ts';
import { GERAETE } from './devices.ts';
import { ANZAHL } from './vocabulary.ts';
import { PresetFehler, pruefeHerkunft, type BeschreibungsFilter, type Filter } from './model.ts';
import { PresetSpeicher, type SpeicherOptionen } from './store.ts';
import { bauen, frage, frageSchema, liesRegister, pruefe, pruefeAnfrage, FrageFehler, WERK_REGISTER } from './register.ts';
import { genreOverview } from './genre_overview.ts';
import { listeKitsAlle } from '../project/kit_storage.ts';
import { PRESET_ID } from './preset_id.ts';
import { planeAnwendung, surgeWirtVon, werteVonZiel, type Ziel } from './apply.ts';
import { wirtRuf } from '../track.ts';
import { eigeneOrdner } from '../areas/proj/surge_patches.ts';
import { wirtOrdnerVorgabe } from '../paths.ts';
import { fxpAusPatch, istSurgeFxp, legeKlang, SURGE_GERAET } from './surge_state.ts';
import { messeSurge } from './surge_sichern.ts';
import path from 'node:path';
import { INSERT_ARTEN_AKTIV, type Projekt } from '../project/model.ts';
import { listeGraphen, type GraphEintrag } from '../graphs.ts';
import { austauschRouten } from './austausch_routes.ts';
import type { PresetVorhoerer } from './prelisten.ts';
import type { Element } from '../prelisten.ts';
import type { Ausgang } from '../hoerbank_output.ts';
import { Hoerbank, type BankRenderer } from './hoerbank.ts';
import { HoerbankUrteile } from './hoerbank_urteile.ts';
import { hoerbankRouten } from './hoerbank_routes.ts';
import { EntwurfLager } from './hoerbank_entwuerfe.ts';
import { benchOutputFile } from './bench_output.ts';
import { Zucht, type ZuchtOptionen } from './zucht.ts';
import type { SurgeRenderer } from './surge_render.ts';

/** renderer: the bench's own preview service (default: opt.vorhoerer.fuerBank()); kopfhoerer/lautsprecher: where a preview can sound; klingt: a live set runs through the master */
export interface HoerbankAnschluss { kopfhoerer: Ausgang; lautsprecher: Ausgang | null; klingt: () => boolean; renderer?: BankRenderer; voraus?: number; wache_ms?: number;
  graphenOrdner?: string;    // where drafts find their graph (default the installed device folder; tests give the repo demos)
  zucht?: Pick<ZuchtOptionen, 'laufe' | 'graphen' | 'surgeBreeder' | 'effectBreeder' | 'starterWavOrdner'>;   // tests replace the breeding programs and the instrument list
  surge?: SurgeRenderer }   // levels Surge drafts (default surge_render.ts); tests replace it

// register: the committed factory register checked by /presets/register/pruefen (default presets/register.json)
// projekt: the open project (1.16 rest, apply plan and von_ziel; absent = no project); graphen: the Baukasten graphs (default graphs.ts)
export interface PresetOptionen extends SpeicherOptionen {
  port?: number | (() => number);   // the page server's port: the owner routes answer on a loopback Host only
  vorhoerer?: PresetVorhoerer; spiele?: (e: Element, klick?: number) => Promise<unknown>; neuerKlick?: () => number;   // the preview service and the headphone previewer (austausch_routes.ts)
  hoerbank?: HoerbankAnschluss;   // the listening bench: its outputs and the live-set guard (hoerbank.ts); absent = no bench routes (the discard hiding still applies)
  speicher?: PresetSpeicher; register?: string; projekt?: () => Projekt | null; graphVon?: (kanal: string) => string | undefined; graphen?: () => readonly (KatalogGraph & { latenz?: number })[];
  kitsOrdner?: string; projektOrdner?: () => string | null;   // the installed kits of the by_role answer (default: the kit folder of paths.ts, no project)
  hardware?: () => readonly string[];   // the names of the set-up instruments with a MIDI cable: each is an instrument of the catalogue
  klaenge?: () => string;             // D30: the Surge library an applied state is put into (default the own sounds folder)
  wirtSock?: (gruppe: string) => string;   // D30: the control socket of a Surge host (bass, melodie, arr<slot>), for SAVE CURRENT
  surge?: SurgeRenderer;              // D30: measures a state saved from a running host (default surge_render.ts)
}

// What the catalogue needs of a graph: name and art, plus the role (`kategorie`) and the synthesis type (`prinzip`) when the graph has them. The type is
// optional on read: an older install without it lists its instruments under "Other" in the page.
export type KatalogGraph = Pick<GraphEintrag, 'name' | 'art' | 'kategorie'> & { prinzip?: string; stufe?: string; verborgen?: boolean; sample?: boolean; anzeige?: string; tags?: string[]; text?: string; titel?: string };
// User IR copies of the Space device (space-<6 hex>) are derived graphs: reached from the Space panel, not listed in the browser.
const ABGELEITET = /^space-/;   // room variants of Cypher Space (space-raum, space-platte, space-kammer) and copies with a user impulse response (space-<hex>)

// 1.16 rest (S3): the device catalogue of the PRODUCTION browser. Instruments always make a new track (spur_neu); effects become a
// stage at the end of a chain (insert), `aktiv` from INSERT_ARTEN_AKTIV. No grand piano device exists in the code; none is listed.
// An instrument row carries `kategorie` and `prinzip` when the graph has them (the browser groups by them, like every picker).
export function katalog(graphen: readonly KatalogGraph[], hardware: readonly string[] = []): Record<string, unknown> {
  const aktiv = (art: string): boolean => (INSERT_ARTEN_AKTIV as readonly string[]).includes(art);
  const effekt = (geraet: string, titel: string, grund: string): Record<string, unknown> =>
    ({ geraet, titel, ziel: 'insert', aktiv: aktiv(geraet), ...(aktiv(geraet) ? {} : { grund }) });
  return {
    instrumente: [{ geraet: 'rb338', titel: 'RB-338', ziel: 'spur_neu' }, { geraet: 'surge', titel: 'Surge', ziel: 'spur_neu' },
      ...hardware.map((name) => ({ geraet: 'external', titel: name, ziel: 'spur_neu' })),   // the hardware he set up (new device dialog)
      ...graphen.filter((g) => g.art === 'instrument').map((g) => ({ geraet: 'bk', titel: g.titel ?? g.name, ziel: 'spur_neu', graph: g.name,
        ...(g.kategorie ? { kategorie: g.kategorie } : {}), ...(g.prinzip ? { prinzip: g.prinzip } : {}), ...(g.stufe ? { stufe: g.stufe } : {}), ...(g.verborgen === true ? { verborgen: true } : {}),
        ...(g.sample === true ? { sample: true } : {}), ...(g.anzeige ? { anzeige: g.anzeige } : {}), ...(g.tags?.length ? { tags: g.tags } : {}), ...(g.text ? { text: g.text } : {}) }))],
    effekte: [effekt('komp', 'Compressor', 'not active yet'), effekt('eq', 'EQ', 'comes with slice 4b'), effekt('saett', 'Saturation', 'comes with slice 4b'),
      { geraet: 'hall', titel: 'Hall', ziel: 'insert', aktiv: false, grund: 'the return hall lives on returns' },
      // an effect graph is a bk stage (art bk in INSERT_ARTEN_AKTIV); its presets apply to such a stage (apply.ts bkStufenPlan)
      ...graphen.filter((g) => g.art === 'effekt' && !ABGELEITET.test(g.name)).map((g) => ({ geraet: 'bk', titel: g.titel ?? g.name, ziel: 'insert', graph: g.name, aktiv: aktiv('bk') }))
        .sort((a, b) => a.titel.localeCompare(b.titel, 'en'))],
  };
}
type Ctx = Pick<BereichKontext, 'log' | 'quelle'>;

const EINZEL = /^\/presets\/([^/]+)\/([^/]+)\/([^/]+?)(\/umbenennen|\/loeschen)?$/;

// Description filters from the query string, in the register's query shape, so the same validation (words from the vocabulary
// only, P-R6) applies to the page list and to agents. Lists are comma separated; energie is one value or a range a-b, a-, -b.
const LISTEN = ['art', 'unterart', 'charakter', 'genre', 'einsatz'] as const;
export function beschreibungsFilter(s: URLSearchParams): Record<string, unknown> {
  const a: Record<string, unknown> = {};
  const fam = s.get('familie');
  if (fam !== null && fam !== '') a.familie = fam;
  for (const k of LISTEN) { const v = s.get(k); if (v !== null && v !== '') a[k] = v.split(',').map((w) => w.trim()); }
  const e = s.get('energie');
  if (e !== null && e !== '') {
    const zahl = (x: string): number | string => (/^\d+$/.test(x) ? Number(x) : x);
    const m = /^(\d*)-(\d*)$/.exec(e);
    a.energie = m && (m[1] || m[2]) ? { ...(m[1] ? { min: zahl(m[1]) } : {}), ...(m[2] ? { max: zahl(m[2]) } : {}) } : zahl(e);
  }
  return a;
}

// A lock held by a foreign process (409 preset_busy): retry up to 4 times after 25 ms, never block (as server.ts wiederhole)
async function wiederhole<T>(f: () => T): Promise<T> {
  for (let i = 0; ; i++) {
    try { return f(); }
    catch (e) { if (!(e instanceof PresetFehler) || e.fehler !== 'preset_busy' || i >= 4) throw e; await new Promise((ok) => setTimeout(ok, 25)); }
  }
}

// A preset by its register id "<herkunft>:<geraet>/<slug>" for the project command preset_anwenden (1.9, O28): its device and values, or null for
// an id that is malformed, names no file or names a damaged one. Never throws.
export function presetInhaltVon(speicher: PresetSpeicher, id: string): { geraet: string; werte: Record<string, unknown> } | null {   // rb338 presets only (preset_anwenden); pins are applied by presets/apply.ts
  const m = /^(werk|nutzer):([a-z0-9]+)\/([a-z0-9-]+)$/.exec(id);
  if (!m) return null;
  try { const p = speicher.lies(m[1] as 'werk' | 'nutzer', m[2], m[3]); return { geraet: p.geraet, werte: p.werte }; } catch { return null; }
}

// The own prefix: /presets and everything below it, nothing else (not /presetsx, never /proj/...)
export const istPresetPfad = (p: string): boolean => p === '/presets' || p.startsWith('/presets/');

export function presetsBereich(ctx: Ctx, opt: PresetOptionen = {}): Bereich & { speicher: PresetSpeicher } {
  const speicher = opt.speicher ?? new PresetSpeicher(opt);
  const urteile = new HoerbankUrteile(speicher.nutzer);
  speicher.verborgen ??= urteile.verborgen;   // a preset discarded in the Hoerbank is left out of the lists (reversible: rate it again or take the verdict back)
  const registerDatei = opt.register ?? WERK_REGISTER;
  const fehler = (a: http.ServerResponse, e: unknown): void => {
    if (e instanceof PresetFehler) return json(a, e.code, { fehler: e.fehler, text: e.text, ...(e.details ? { details: e.details } : {}), ...(e.zusatz ?? {}) });
    if (e instanceof FrageFehler) return json(a, 400, { fehler: 'anfrage_ungueltig', text: e.message, details: e.fehler });
    ctx.log({ typ: 'presets_fehler', fehler: (e as Error)?.message ?? String(e) });
    json(a, 500, { fehler: 'intern', text: 'internal error in the preset store' });
  };
  const lesen = async (q: http.IncomingMessage): Promise<Record<string, unknown>> => {
    try { return await koerper(q); } catch { throw new PresetFehler(400, 'koerper_ungueltig'); }
  };
  // Path parts come URL-encoded; a part that does not decode is simply not a valid slug
  const teil = (s: string): string => { try { return decodeURIComponent(s); } catch { return '\u0000'; } };

  // The list filter of a query string, validated against the vocabulary (shared by GET /presets and the Hoerbank start); ?verworfen=1 lists discarded presets too
  const listenFilter = (s: URLSearchParams): Filter => {
    const b = beschreibungsFilter(s);
    const falsch = pruefeAnfrage(b, speicher.vok);
    if (falsch.length) throw new PresetFehler(400, 'anfrage_ungueltig', undefined, falsch);
    return { q: s.get('q') ?? undefined, tag: s.get('tag') ?? undefined, geraet: s.get('geraet') ?? undefined,
      geraet_typ: s.get('geraet_typ') ?? undefined, herkunft: s.get('herkunft') ?? undefined, verworfene: s.get('verworfen') === '1', ...(b as BeschreibungsFilter) };
  };

  // D30: SAVE CURRENT of a running Surge: the state the host holds, byte for byte (nothing is levelled: it is kept as it was heard)
  const vonSurge = async (a: http.ServerResponse, d: Record<string, unknown>, gruppe: string): Promise<void> => {
    const sock = opt.wirtSock?.(gruppe) ?? path.join(wirtOrdnerVorgabe(), `wirt-${gruppe}.sock`);
    const r = await wirtRuf(sock, { befehl: 'zustand' });
    if (!r.ok || typeof r.patch_b64 !== 'string') throw new PresetFehler(409, 'wirt');
    const daten = fxpAusPatch(Buffer.from(r.patch_b64, 'base64'), typeof d.name === 'string' ? d.name : 'preset');
    if (!istSurgeFxp(daten)) throw new PresetFehler(409, 'kein_surge');
    const s = await wiederhole(() => speicher.speichere({ name: d.name, geraet: SURGE_GERAET, werte: {}, beschreibung: d.beschreibung, tags: d.tags, notiz: d.notiz },
      { ueberschreiben: d.ueberschreiben === true, quelle: ctx.quelle(), daten }));
    ctx.log({ typ: 'preset_gespeichert', geraet: SURGE_GERAET, slug: s.slug, neu: s.neu, quelle: ctx.quelle(), von_ziel: true });
    const pegel = await messeSurge(s.preset, daten, opt.surge);
    if (!pegel) ctx.log({ typ: 'presets_fehler', fehler: 'the saved Surge state could not be measured', slug: s.slug });
    json(a, s.neu ? 201 : 200, { herkunft: 'nutzer', geraet: SURGE_GERAET, slug: s.slug, geaendert: s.preset.geaendert, ...(pegel ?? {}) });
  };

  const handler = async (q: http.IncomingMessage, a: http.ServerResponse, url: URL): Promise<void> => {
    try {
      const p = url.pathname;
      if (p === '/presets' && q.method === 'GET') return json(a, 200, speicher.liste(listenFilter(url.searchParams)).map(({ notiz: _n, ...e }) => e));
      if (p === '/presets/geraete' && q.method === 'GET') return json(a, 200, GERAETE);
      if (p === '/presets/vokabular' && q.method === 'GET') {
        const v = speicher.vok;
        return json(a, 200, { version: v.version, pruefsumme: v.pruefsumme, inhalt: v.inhalt, anzahl: ANZAHL });
      }
      if (p === '/presets/suche' && q.method === 'POST') {
        const reg = bauen(speicher).register;   // the search offers what the list shows: no discarded preset, no factory copy of the user's own file
        const da = new Map(speicher.liste().map((e) => [`${e.herkunft}:${e.geraet}/${e.slug}`, e.graph]));
        const sichtbar = reg.eintraege.filter((e) => da.has(e.id));
        const frag = await lesen(q);
        if (frag.by_role === true) {
          const falsch = pruefeAnfrage(frag, speicher.vok);
          if (falsch.length) throw new FrageFehler(falsch);
          const kits = listeKitsAlle(opt.projektOrdner?.() ?? null, opt.kitsOrdner !== undefined ? { kitsOrdner: opt.kitsOrdner } : {});
          return json(a, 200, genreOverview((frag.genre as string[])[0], sichtbar, urteile, kits, frag.grenze as number | undefined));
        }
        return json(a, 200, frage({ ...reg, eintraege: sichtbar }, frag, speicher.vok, (e) => da.get(e.id)));
      }
      if (p === '/presets/suche/schema' && q.method === 'GET') return json(a, 200, frageSchema(speicher.vok));
      if (p === '/presets/register' && q.method === 'GET') return json(a, 200, bauen(speicher));
      if (p === '/presets/register/pruefen' && q.method === 'GET') return json(a, 200, pruefe(liesRegister(registerDatei), speicher, ['werk']));
      if (p === '/presets/katalog' && q.method === 'GET') return json(a, 200, katalog(opt.graphen?.() ?? listeGraphen().graphen, opt.hardware?.() ?? []));
      if (p === '/presets/anwenden' && q.method === 'POST') {
        const d = await lesen(q);
        if (typeof d.id !== 'string' || !PRESET_ID.test(d.id)) throw new PresetFehler(400, 'preset_id_ungueltig');
        const [, herkunft, geraet, slug] = /^(werk|nutzer):([^/]+)\/(.+)$/.exec(d.id)!;
        const preset = speicher.lies(pruefeHerkunft(herkunft), geraet, slug);
        // graph_laden: true is the caller's yes to load the preset's instrument (D28); anything else keeps the refusals graph_anders / kein_graph
        // a channel target also needs to know whether the graph is an effect (a console place takes those, with or without the flag)
        const graphen = d.graph_laden === true || (d.ziel as Ziel | undefined)?.art === 'kanal' ? (opt.graphen?.() ?? listeGraphen().graphen) : [];
        const gegeben = { graphLaden: d.graph_laden === true, graphGibt: (n: string) => graphen.find((g) => g.name === n)?.art ?? null, graphLatenz: (n: string) => graphen.find((g) => g.name === n)?.latenz ?? 0,
          graphVon: opt.graphVon };
        // D30: the host loads a file, so the state goes into the Surge library first (named by preset and state, never overwritten by another)
        const klang = preset.geraet === SURGE_GERAET ? legeKlang(opt.klaenge?.() ?? eigeneOrdner(), slug, speicher.zustandVon(pruefeHerkunft(herkunft), preset)) : undefined;
        return json(a, 200, planeAnwendung({ ...preset, id: d.id, ...(klang ? { klang } : {}) }, d.ziel as Ziel, opt.projekt?.() ?? null, typeof (d.ziel as Ziel & { kanal?: string })?.kanal === 'string' ? opt.graphVon?.((d.ziel as { kanal: string }).kanal) : undefined, gegeben));
      }
      if (p === '/presets/von_ziel' && q.method === 'POST') {
        const d = await lesen(q);
        const gruppe = surgeWirtVon(d.ziel as Ziel, opt.projekt?.() ?? null, (k) => opt.graphVon?.(k));
        if (gruppe !== null) return await vonSurge(a, d, gruppe);
        const v = werteVonZiel(d.ziel as Ziel, opt.projekt?.() ?? null);
        const r = await wiederhole(() => speicher.speichere(
          { name: d.name, geraet: v.geraet, graph: v.graph, werte: v.werte, stifte: v.stifte, modulation: v.modulation, beschreibung: d.beschreibung, tags: d.tags, notiz: d.notiz },
          { ueberschreiben: d.ueberschreiben === true, quelle: ctx.quelle() }));
        ctx.log({ typ: 'preset_gespeichert', geraet: r.preset.geraet, slug: r.slug, neu: r.neu, quelle: ctx.quelle(), von_ziel: true });
        return json(a, r.neu ? 201 : 200, { herkunft: 'nutzer', geraet: r.preset.geraet, slug: r.slug, geaendert: r.preset.geaendert });
      }
      if (p === '/presets' && q.method === 'POST') {
        const d = await lesen(q);
        const r = await wiederhole(() => speicher.speichere(
          { name: d.name, geraet: d.geraet, geraet_typ: d.geraet_typ, graph: d.graph, werte: d.werte, stifte: d.stifte, modulation: d.modulation, beschreibung: d.beschreibung, tags: d.tags, notiz: d.notiz },
          { ueberschreiben: d.ueberschreiben === true, erwartet: typeof d.erwartet === 'string' ? d.erwartet : undefined, quelle: ctx.quelle() }));
        ctx.log({ typ: 'preset_gespeichert', geraet: r.preset.geraet, slug: r.slug, neu: r.neu, quelle: ctx.quelle() });
        return json(a, r.neu ? 201 : 200, { herkunft: 'nutzer', geraet: r.preset.geraet, slug: r.slug, geaendert: r.preset.geaendert });
      }
      const m = EINZEL.exec(p);
      if (!m) return json(a, 404, { fehler: 'nicht_gefunden', text: 'no such preset route' });
      const herkunft = pruefeHerkunft(teil(m[1])), geraet = teil(m[2]), slug = teil(m[3]), was = m[4] ?? '';
      if (q.method === 'GET' && was === '') {
        const { verworfen, ...preset } = speicher.lies(herkunft, geraet, slug);
        return json(a, 200, verworfen.length ? { ...preset, verworfen } : preset);
      }
      if (q.method !== 'POST' || was === '') return json(a, 405, { fehler: 'methode', text: 'method not allowed on this preset route' });
      if (herkunft === 'werk') throw new PresetFehler(403, 'werk_schreibgeschuetzt');
      if (was === '/umbenennen') {
        const d = await lesen(q);
        const r = await wiederhole(() => speicher.benenne(geraet, slug, d.name, ctx.quelle()));
        ctx.log({ typ: 'preset_umbenannt', geraet, slug, neu: r.slug, quelle: ctx.quelle() });
        // the listening bench rating moves along; a damaged ratings file must not turn a finished rename into an error
        try { urteile.benenne(`nutzer:${geraet}/${slug}`, `nutzer:${geraet}/${r.slug}`); }
        catch (e) { ctx.log({ typ: 'presets_fehler', fehler: (e as Error).message, route: p }); }
        return json(a, 200, { ok: true, herkunft, geraet, slug: r.slug });
      }
      await wiederhole(() => speicher.loesche(geraet, slug, ctx.quelle()));
      ctx.log({ typ: 'preset_geloescht', geraet, slug, quelle: ctx.quelle() });
      return json(a, 200, { ok: true });
    } catch (e) { fehler(a, e); }
  };

  const route: Route = { methode: '*', pfad: istPresetPfad, schutz: 'fremdePost', handler };
  // drafts of the bench (hoerbank_entwuerfe.ts): a hidden store beside the user presets; the bench's own preview service reads it too
  let renderer: BankRenderer | undefined;
  const lager = opt.hoerbank ? new EntwurfLager({ speicher, pruefe: (id) => renderer?.pruefe(id), ...(opt.hoerbank.graphenOrdner ? { graphenOrdner: opt.hoerbank.graphenOrdner } : {}),
    ...(opt.hoerbank.surge ? { surge: opt.hoerbank.surge } : {}) }) : undefined;
  renderer = opt.hoerbank ? (opt.hoerbank.renderer ?? opt.vorhoerer?.fuerBank(undefined, lager?.speicher)) : undefined;
  const bank = opt.hoerbank && renderer ? new Hoerbank({ speicher, urteile, renderer, entwuerfe: lager, kopfhoerer: opt.hoerbank.kopfhoerer, lautsprecher: opt.hoerbank.lautsprecher, klingt: opt.hoerbank.klingt,
    voraus: opt.hoerbank.voraus, wache_ms: opt.hoerbank.wache_ms, memory: benchOutputFile(speicher.nutzer), log: (z) => ctx.log(z) }) : null;
  const zucht = opt.hoerbank && lager ? new Zucht({ speicher, urteile, lager, klingt: opt.hoerbank.klingt, ...(opt.hoerbank.graphenOrdner ? { graphenOrdner: opt.hoerbank.graphenOrdner } : {}), ...opt.hoerbank.zucht }) : undefined;
  const bankRouten = bank ? hoerbankRouten(ctx, { bank, urteile, speicher, ...(lager ? { entwuerfe: lager } : {}), ...(zucht ? { zucht } : {}), filterVon: listenFilter }) : [];   // before the catch-all, which would answer /presets/hoerbank/... with a 404
  return { name: 'presets', routen: () => [...bankRouten, ...austauschRouten(ctx, { ...opt, speicher }), route], speicher };
}
