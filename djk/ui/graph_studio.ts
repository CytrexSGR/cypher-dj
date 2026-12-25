// Wave 4 (D5): the studio as a graph at three zoom levels, derived from data the page server already holds. Pure functions: the route in server.ts only
// passes the live project, the kern mirror (`stand.regler`), the graphs loaded on the console channels and a reader for the Baukasten graph files.
//   pult   the console: containers A..D, buses, send paths, master, cue; edges from `pultKanten` (contract/pult.json `kanten`), live values from the mirror
//   modul  the module of one container: tracks, groups, returns of the top group, graph slots as `platz_ids`
//   block  the Baukasten graph that sits in one slot: its nodes and edges, knob names and values
import { pultKanten, pultContainerPfad, pultBusPfad, pultSendPfad, pultPlaceIds } from '../contract/pult.ts';
import { KONSOLE_PLAETZE, knopfPraefix, plaetzeVonStrang } from './graph_slots.ts';
import { kanalVonStrom } from '../contract/streams.ts';
import fs from 'node:fs';
import path from 'node:path';
import { GRAPH_NAME, graphenOrdner } from './graphs.ts';
import { alleInserts, sucheGruppe, stromSpur, type Gruppe, type Projekt, type Spur } from './project/model.ts';

export type StudioKnoten = { id: string; art: string; name: string; platz_ids?: string[]; info?: Record<string, unknown> };
export type StudioKante = { von: string; nach: string; art: 'signal' | 'send' | 'noten'; wert?: number };
export type StudioAntwort = { ebene: 'pult' | 'modul' | 'block'; knoten: StudioKnoten[]; kanten: StudioKante[] };
export type StudioFehlerName = 'kein_liveprojekt' | 'leerer_container' | 'kein_graph' | 'unbekannter_platz' | 'argument_ungueltig';
export type StudioFehler = { code: number; fehler: StudioFehlerName; text?: string };
export const istStudioFehler = (x: StudioAntwort | StudioFehler): x is StudioFehler => 'fehler' in x;

const FEHLER_CODE: Record<StudioFehlerName, number> = { kein_liveprojekt: 409, leerer_container: 409, kein_graph: 404, unbekannter_platz: 404, argument_ungueltig: 400 };
const fehler = (f: StudioFehlerName, text?: string): StudioFehler => ({ code: FEHLER_CODE[f], fehler: f, ...(text ? { text } : {}) });

const CONTAINER_IDS: readonly string[] = pultPlaceIds;   // the place letters, the order of pult.json `container`
const SEND_AUS = -200;   // dB: a send at this value is off

// ---- pult -----------------------------------------------------------------------------------------------------------------------------------------
/** `regler` is the kern mirror (`stand.regler`, path -> value). Edges that are switched (target `ziel`, `pfl`, a send level) appear only while they are
 *  live: the active target, PFL at 1, a send above -200 dB (`wert` = dB). Unknown rows count as off, `ziel` unknown as master. */
export function studioPult(projekt: Projekt | null, regler: Record<string, number>): StudioAntwort {
  const plaetze = projekt?.live === true ? projekt.plaetze : undefined;
  const knoten: StudioKnoten[] = pultContainerPfad.map((pfad, i) => {
    const p = plaetze?.[i];
    const g = p && 'gruppe' in p ? sucheGruppe(projekt!, p.gruppe) : undefined;
    const typ = p?.typ ?? 'leer', word = typ === 'maschine' ? 'machine' : typ;   // stored values stay, the person reads English
    return { id: CONTAINER_IDS[i], art: 'container', name: typ === 'leer' ? 'empty' : g ? `${word} ${g.name}` : word, platz_ids: [pfad],
      info: { pfad, typ, ...(g ? { gruppe: g.id } : {}) } };
  });
  pultBusPfad.forEach((b, i) => knoten.push({ id: b, art: 'bus', name: `Bus ${i + 1}` }));
  pultSendPfad.forEach((f, i) => knoten.push({ id: f, art: 'fx', name: `FX ${i + 1}`, ...(i >= 2 ? { platz_ids: [f] } : {}) }));
  knoten.push({ id: 'master', art: 'master', name: 'Master', platz_ids: ['master'] }, { id: 'cue', art: 'cue', name: 'Cue' });
  const kanten: StudioKante[] = [];
  for (const k of pultKanten as readonly { von: string; nach: string; art: 'signal' | 'send'; zeile?: string; ziel?: number }[]) {
    if (k.zeile === undefined) { kanten.push({ von: k.von, nach: k.nach, art: k.art }); continue; }
    const w = regler[k.zeile];
    if (k.ziel !== undefined) { if (Math.round(w ?? 0) === k.ziel) kanten.push({ von: k.von, nach: k.nach, art: k.art }); }
    else if (k.art === 'send') { if (typeof w === 'number' && w > SEND_AUS) kanten.push({ von: k.von, nach: k.nach, art: 'send', wert: w }); }
    else if (w === 1) kanten.push({ von: k.von, nach: k.nach, art: k.art });
  }
  return { ebene: 'pult', knoten, kanten };
}

// ---- modul ----------------------------------------------------------------------------------------------------------------------------------------
/** The module in container A..D: the top group of `plaetze` with its tracks, nested groups and the returns it owns. Strips carry their graph slots as
 *  `platz_ids`; the edges follow `ausgang` and the sends; the module's output ends in the container node. */
export function studioModul(projekt: Projekt | null, container: string): StudioAntwort | StudioFehler {
  const ci = CONTAINER_IDS.indexOf(container);
  if (ci < 0) return fehler('argument_ungueltig', `container: one of ${CONTAINER_IDS.join(', ')} expected`);
  if (!projekt?.live) return fehler('kein_liveprojekt');
  const platz = projekt.plaetze?.[ci];
  const top = platz && 'gruppe' in platz ? sucheGruppe(projekt, platz.gruppe) : undefined;
  if (!top) return fehler('leerer_container', platz?.typ === 'track' ? 'a track sits in this container: no module' : undefined);
  const gruppen: Gruppe[] = [], spuren: Spur[] = [];
  const sammle = (g: Gruppe): void => {
    gruppen.push(g);
    for (const s of projekt.spuren) if (s.ausgang?.id === g.id) spuren.push(s);
    for (const h of projekt.gruppen ?? []) if (h.ausgang?.id === g.id && !gruppen.includes(h)) sammle(h);
  };
  sammle(top);
  const returns = (projekt.returns ?? []).filter((r) => r.gruppe === top.id);
  const mitPlatz = (n: StudioKnoten, ids: string[]): StudioKnoten => (ids.length ? { ...n, platz_ids: ids } : n);
  const knoten: StudioKnoten[] = [];
  for (const g of gruppen) {
    const art = g.seq ? 'seq' : g.loopdeck ? 'loops' : g.strudel ? 'strudel' : g.modul ? 'stems' : 'gruppe';
    knoten.push(mitPlatz({ id: g.id, art: 'gruppe', name: g.name, info: { modul: art, ...(g.id === top.id ? { oben: true } : {}) } }, plaetzeVonStrang(g)));
  }
  for (const s of spuren) {
    const info: Record<string, unknown> = { spur_art: s.art, nr: s.nr, ...(s.strom !== undefined ? { strom: s.strom } : {}) };
    const geraet = s.geraet && 'name' in s.geraet ? s.geraet.name : s.geraet?.art;
    if (geraet) info.geraet = geraet;
    if (s.geraet && 'graph' in s.geraet && s.geraet.graph) info.graph = s.geraet.graph;
    knoten.push(mitPlatz({ id: s.id, art: 'spur', name: s.name, info }, plaetzeVonStrang(s, s)));
  }
  for (const r of returns) {
    knoten.push(mitPlatz({ id: r.id, art: 'return', name: r.name, info: { nr: r.nr, ...(r.strudel ? { fx: r.strudel.art } : r.loopdeck ? { fx: r.loopdeck.art } : {}) } }, plaetzeVonStrang(r)));
  }
  knoten.push({ id: container, art: 'container', name: `Container ${container}`, info: { pfad: pultContainerPfad[ci] } });
  const kanten: StudioKante[] = [];
  const ids = new Set(knoten.map((k) => k.id));
  for (const s of spuren) kanten.push({ von: s.id, nach: s.ausgang && ids.has(s.ausgang.id) ? s.ausgang.id : container, art: 'signal' });
  for (const g of gruppen) kanten.push({ von: g.id, nach: g.ausgang && ids.has(g.ausgang.id) && g.id !== top.id ? g.ausgang.id : container, art: 'signal' });
  for (const r of returns) kanten.push({ von: r.id, nach: container, art: 'signal' });
  for (const t of [...spuren, ...gruppen]) {
    for (const send of t.sends ?? []) if (ids.has(send.id) && send.db > SEND_AUS) kanten.push({ von: t.id, nach: send.id, art: 'send', wert: send.db });
  }
  return { ebene: 'modul', knoten, kanten };
}

// ---- block ----------------------------------------------------------------------------------------------------------------------------------------
export type BlockKontext = {
  projekt: Projekt | null;
  /** channel -> graph name as the page server holds it (`stand.graphen_geladen`; streams under their `erz/<n>` key) */
  geladen: Record<string, string>;
  /** kern mirror, path -> value */
  regler: Record<string, number>;
  /** the parsed graph file `<name>.json` of the Baukasten folder (formats baukasten/1 and /2), or null when it is missing or unreadable */
  liesGraph: (name: string) => unknown | null;
};

/** The graph name a slot holds, or null when it is empty; the `unbekannt` flag marks an id that is no slot. */
export function graphVonPlatz(id: string, k: Pick<BlockKontext, 'projekt' | 'geladen'>): { name: string | null; unbekannt?: true } {
  if (knopfPraefix(id, k.projekt) === null) return { name: null, unbekannt: true };
  if (KONSOLE_PLAETZE.some((p) => p.id === id)) return { name: k.geladen[id] || null };
  const p = k.projekt;
  let m = /^strom\/(\d+)$/.exec(id);
  if (m) {
    const n = Number(m[1]);
    const insert = p ? (stromSpur(p, n)?.inserts ?? []).find((i) => i.art === 'bk') : undefined;
    return { name: (kanalVonStrom(n) && k.geladen[kanalVonStrom(n)!]) || insert?.graph || null };
  }
  m = /^ins\/bk\/(\d+)$/.exec(id);
  if (m) return { name: (p ? alleInserts(p).find((x) => x.insert.art === 'bk' && x.insert.slot === Number(m![1]))?.insert.graph : undefined) || null };
  m = /^spur\/(\d+)\/bk$/.exec(id);
  const spur = p?.spuren.find((s) => s.nr === Number(m![1]) && s.geraet?.art === 'intern' && s.geraet.name === 'bk');
  if (!spur) return { name: null, unbekannt: true };
  return { name: (spur.geraet as { graph: string }).graph || null };
}

const NOTEN_QUELLEN = new Set(['note', 'notenwahl']);   // node kinds whose output carries notes, not audio

/** The Baukasten graph of one slot as nodes and edges. A `regler` node carries its knob number, name and the current value of the knob row. */
export function studioBlock(platz: string, k: BlockKontext): StudioAntwort | StudioFehler {
  const prae = knopfPraefix(platz, k.projekt);
  const g = graphVonPlatz(platz, k);
  if (prae === null || g.unbekannt) return fehler('unbekannter_platz', platz);
  if (!g.name) return fehler('kein_graph');
  const roh = k.liesGraph(g.name) as { knoten?: unknown; kanten?: unknown; regler_namen?: Record<string, string> } | null;
  if (!roh || typeof roh !== 'object' || !Array.isArray(roh.knoten)) return fehler('kein_graph', `${g.name}: graph file missing or unreadable`);
  const art = new Map<string, string>();
  const knoten: StudioKnoten[] = [];
  for (const n of roh.knoten as Record<string, unknown>[]) {
    if (typeof n?.id !== 'string' || typeof n.art !== 'string') continue;
    const { id, art: a, ...rest } = n as { id: string; art: string; [w: string]: unknown };
    art.set(id, a);
    const info: Record<string, unknown> = { ...rest };
    let name = id;
    if (a === 'regler' && typeof rest.nr === 'number') {
      const label = roh.regler_namen?.[String(rest.nr)];
      if (label) name = label;
      const w = prae ? k.regler[`${prae}${rest.nr}`] : undefined;   // '' = a bk track without live rows
      if (typeof w === 'number') info.wert = w;
    }
    knoten.push({ id, art: a, name, ...(Object.keys(info).length ? { info } : {}) });
  }
  const kanten: StudioKante[] = [];
  for (const e of Array.isArray(roh.kanten) ? (roh.kanten as { von?: unknown; nach?: unknown }[]) : []) {
    if (typeof e?.von !== 'string' || typeof e.nach !== 'string') continue;
    const von = e.von.split('.')[0], nach = e.nach.split('.')[0];   // "id.port" -> id
    if (!art.has(von) || !art.has(nach)) continue;
    kanten.push({ von, nach, art: NOTEN_QUELLEN.has(art.get(von)!) ? 'noten' : 'signal' });
  }
  return { ebene: 'block', knoten, kanten };
}

/** Reads the graph file `<name>.json` from the Baukasten folder (the folder `graphs.ts` uses; read only). null for a bad name, a missing or unreadable file. */
export function liesGraphDatei(name: string, ordner: string = graphenOrdner()): unknown | null {
  if (!GRAPH_NAME.test(name)) return null;
  try { return JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')); } catch { return null; }
}
