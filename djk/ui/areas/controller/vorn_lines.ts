// The rows a controller drives for a card in front (the pure part): from the open project and a target text (`ins:<stage id>`, public/dock/target.js) to the
// ordered list of core rows knob 1, 2, 3 ... drive, a name for the display and the key of a saved mapping. Nothing here touches a file or the core.
// Stage 3: effect stages (`ins:`), groups (`grp:`), returns (`ret:`) and the project master (`master`); other targets answer `keine_zeilen`.
// A project track without instrument pages has the same strip as a group (`spurStreifenZeilen`, told as a track id, not as a target).
import { graphTitel } from '../../graphs.ts';
import { shortTitle } from '../../public/device_names.js';
import type { Projekt } from '../../project/model_types.ts';
import { alleInserts, makroVon } from '../../project/model_ids.ts';
import { parseZiel } from '../../public/dock/target.js';
import { insertWertParameter, gruppeGeparkt, bkSlot, BK_LIVE_SLOTS, type InsertPoolArt } from '../../project/model.ts';
import { EXTERN_KNOBS, istExtern } from '../../project/external.ts';
import { returnEigner, spitze } from '../../project/playback.ts';

/** `zeilen`: the front rows (at most 8, free ones). `alle`: every row of the kind in a fixed order, so a saved knob n is row n of any stage of that kind.
 *  `frei`: the rows of `alle` a controller may drive now (not a rack macro, not a lane). `etikett`: the name of the kind (a saved mapping's name). */
export interface ZielZeilen { ziel: string; name: string; basis: string; schluessel: string; zeilen: string[]; alle: string[]; frei: string[]; etikett: string }
export type ZielGrund = { grund: 'ziel_weg' | 'keine_zeilen' };
/** The panel of a graph (as ladePanel gives it) or null. */
export type PanelLader = (graph: string) => unknown;

const MAX_ZEILEN = 8;
const BK_ALLE = 64;   // a Baukasten stage has the knobs k1..k64
const STREIFEN_KNOEPFE = 4;   // the front knobs of the first Baukasten stage a return or the master card shows
const HALL_VORN = ['groesse', 'decay', 'highcut', 'pre'] as const;   // the Hall front of a return card (dock/karten.js)
const KIND_NAME: Readonly<Record<string, string>> = {
  komp: 'Compressor', eq: 'EQ', saett: 'Saturator', lim: 'Limiter', utility: 'Utility', gate: 'Gate', mb: 'Multiband',
  trans: 'Transient shaper', bild: 'Imager',
};
const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The sections of a panel in the order the page builds them (same rule as areas/learn/box.ts): the flattened layout.rows, then the rest in file order. */
function sektionen(panel: Record<string, unknown>): Record<string, unknown>[] {
  const sek = (Array.isArray(panel.sections) ? panel.sections : []).filter(istObjekt);
  const rows = istObjekt(panel.layout) && Array.isArray(panel.layout.rows) ? panel.layout.rows : null;
  if (!rows) return sek;
  const nachId = new Map(sek.map((s) => [s.id, s]));
  const ids = rows.flatMap((r) => (Array.isArray(r) ? r : []));
  const benannt = new Set<unknown>(ids);
  return [...ids.map((id) => nachId.get(id)).filter((s): s is Record<string, unknown> => !!s), ...sek.filter((s) => !benannt.has(s.id))];
}

/** The knob numbers of a panel in card order: the `front` list when there is one, else every knob control in section order. Empty without a usable panel. */
function knopfNummern(panelRoh: unknown): number[] {
  if (!istObjekt(panelRoh)) return [];
  const knoepfe: string[] = [];
  for (const s of sektionen(panelRoh)) {
    for (const c of Array.isArray(s.controls) ? s.controls : []) {
      const param = istObjekt(c) && c.type === 'knob' && istObjekt(c.bind) ? c.bind.param : undefined;
      if (typeof param === 'string' && /^k[1-9][0-9]*$/.test(param)) knoepfe.push(param);
    }
  }
  const front = Array.isArray(panelRoh.front) ? (panelRoh.front as unknown[]).filter((p): p is string => typeof p === 'string' && knoepfe.includes(p)) : null;
  return (front ?? knoepfe).map((p) => Number(p.slice(1)));
}

/** The front rows of the first Baukasten stage of a strip (at most 4), or none. */
type MitStufen = { inserts?: { art: string; slot: number; graph?: string }[] };
function ersteBkStufe(strang: MitStufen, panel: PanelLader): string[] {
  const st = (strang.inserts ?? []).find((x) => x.art === 'bk');
  if (!st) return [];
  const nr = st.graph ? knopfNummern(panel(st.graph)) : [];
  return (nr.length > 0 ? nr : [1, 2, 3, 4]).slice(0, STREIFEN_KNOEPFE).map((n) => `ins/bk/${st.slot}/k${n}`);
}

/** The key of a saved mapping on a strip card. The row list under one key must keep its shape (knob n is the same row on every card of the key), and a
 *  strip's list depends on its content: so the key carries what shapes it (the graph of the first Baukasten stage and the number of rows in front). */
function streifenSchluessel(art: string, strang: MitStufen, anzahl: number): string {
  const st = (strang.inserts ?? []).find((x) => x.art === 'bk');
  return st ? `${art}:${st.graph ?? '-'}:${anzahl}` : `${art}:${anzahl}`;
}

/** The returns a strip may send into, the rule of the playback: in a live project a return belongs to a module (its top group) and a send into another module is
 *  refused (`send_ausser_modul`); the returns of a parked module are not in the playback at all. A strip without a top group is not checked, but the parked ones
 *  are still left out. A production project has no modules: every return. `eignerId`: the group the strip sits in (a group: itself; a track: its output). */
function sendReturns(p: Projekt, eignerId: string | undefined): NonNullable<Projekt['returns']> {
  const alle = p.returns ?? [];
  if (p.live !== true) return alle;
  const top = spitze(p, eignerId);
  return alle.filter((r) => {
    const e = returnEigner(p, r);
    return e === undefined || (top === undefined ? !gruppeGeparkt(p, e) : e === top);
  });
}

/** The mixer strip of a group or a project track (one rule for both): a send per return it may send into in card order (at most 7), then the level right behind the
 *  last send (on knob 8 only with seven sends). `kind` is the core row family (`grp/<nr>/`, `spur/<nr>/`), `nr` the number of the strip (the track NUMBER, not its
 *  Baukasten slot). */
function mixerStreifen(p: Projekt, ziel: string, kind: 'grp' | 'spur', nr: number, name: string, etikett: string, eignerId: string | undefined): ZielZeilen {
  const basis = `${kind}/${nr}/`;
  const sends = [...sendReturns(p, eignerId)].sort((a, b) => a.nr - b.nr).map((r) => `${basis}send/${r.nr}`);
  const zeilen = [...sends.slice(0, MAX_ZEILEN - 1), `${basis}fader`];
  return { ziel, name, basis, schluessel: `strip:${kind}:${zeilen.length}`, zeilen, alle: zeilen, frei: zeilen, etikett };
}

/** A project track without instrument pages (an audio, stream, groove machine, kit, plugin or sampler track, a Baukasten track without a graph or a slot): the same strip
 *  as a group, on the rows spur/<nr>/send/<r> and spur/<nr>/fader. The focus stays a track id (no target), so the keys, the ring, the pad map and the CTL mark go on as
 *  before. `ziel_weg` for an id the project does not have. */
export function spurStreifenZeilen(p: Projekt | null, spurId: string): ZielZeilen | ZielGrund {
  const s = p?.spuren.find((x) => x.id === spurId);
  if (!p || !s) return { grund: 'ziel_weg' };
  return mixerStreifen(p, `spur:${s.id}`, 'spur', s.nr, `Track ${s.name}`, 'Track', s.ausgang?.id);
}

/** ADR 052: a project track whose instrument is a plugin with generated pages (plugin_pages.ts): the rows `plugi/<slot>/k1..16` of its instrument host. The focus stays a
 *  track id (like `spurStreifenZeilen`). `karte` gives the key, slot and name of the plugin; null (no pages yet, not a plugin instrument): the track has its strip. */
export type PluginSpurKarte = (spurId: string) => { schluessel: string; slot: number; name: string } | null;
export function pluginSpurZeilen(p: Projekt | null, spurId: string, karte: PluginSpurKarte): ZielZeilen | null {
  const s = p?.spuren.find((x) => x.id === spurId);
  const k = s ? karte(spurId) : null;
  if (!s || !k) return null;
  const basis = `plugi/${k.slot}/k`;
  const alle = Array.from({ length: PLUG_ZEILEN }, (_, i) => `${basis}${i + 1}`);
  return { ziel: `spur:${s.id}`, name: `${k.name} · Track ${s.name}`, basis, schluessel: k.schluessel, zeilen: alle.slice(0, MAX_ZEILEN), alle, frei: alle, etikett: k.name };
}

/** A project track on a hardware instrument: its eight knobs are the live rows `spur/<slot>/bk/1..8` of its bk slot; null for every other track or without a row. */
export function externSpurZeilen(p: Projekt | null, spurId: string): ZielZeilen | null {
  const s = p?.spuren.find((x) => x.id === spurId);
  const slot = p && s && istExtern(s.geraet) ? bkSlot(p, spurId) : null;
  if (!s || !istExtern(s.geraet) || slot === null || slot > BK_LIVE_SLOTS) return null;
  const basis = `spur/${slot}/bk/`, zeilen = Array.from({ length: EXTERN_KNOBS }, (_, i) => `${basis}${i + 1}`);
  return { ziel: `spur:${s.id}`, name: `${s.geraet.device} · Track ${s.name}`, basis, schluessel: `ext:${s.geraet.device}`, zeilen, alle: zeilen, frei: zeilen, etikett: s.geraet.device };
}

/** Group, return and master cards: the strip's own front, its sends or stage knobs, then its level. */
function streifenZeilen(p: Projekt | null, ziel: string, art: 'grp' | 'ret' | 'master', id: string, panel: PanelLader): ZielZeilen | ZielGrund {
  if (!p) return { grund: 'ziel_weg' };
  if (art === 'master') {
    const vorn = ersteBkStufe((p.master ?? {}) as MitStufen, panel);
    const zeilen = [...vorn, 'pm/fader'].slice(-MAX_ZEILEN);
    return { ziel, name: 'Master', basis: 'pm/', schluessel: streifenSchluessel('strip:master', p.master as MitStufen, vorn.length), zeilen, alle: zeilen, frei: zeilen, etikett: 'Master' };
  }
  if (art === 'grp') {
    const g = (p.gruppen ?? []).find((x) => x.id === id);
    if (!g) return { grund: 'ziel_weg' };
    return mixerStreifen(p, ziel, 'grp', g.nr, `Group ${g.name}`, 'Group', g.id);
  }
  const r = (p.returns ?? []).find((x) => x.id === id);
  if (!r) return { grund: 'ziel_weg' };
  const basis = `ret/${r.nr}/`;
  const vorn = r.hall?.an !== false ? HALL_VORN.map((f) => `${basis}hall/${f}`) : ersteBkStufe(r, panel);
  const zeilen = [...vorn, `${basis}fader`];
  const schluessel = r.hall?.an !== false ? 'strip:ret:hall' : streifenSchluessel('strip:ret', r, vorn.length);
  return { ziel, name: `Return ${r.name}`, basis, schluessel, zeilen, alle: zeilen, frei: zeilen, etikett: 'Return' };
}

/** A host stage whose plugin has generated pages (plugin_pages.ts): its key, the slot of its knob rows and the name; null: no pages (the card has no rows). */
export type PluginKarte = (insertId: string) => { schluessel: string; slot: number; name: string } | null;
const PLUG_ZEILEN = 16;   // the rows plug/<slot>/k1..16 every host stage has

export function zeilenVonZiel(p: Projekt | null, ziel: string, panel: PanelLader, plugin?: PluginKarte): ZielZeilen | ZielGrund {
  const z = parseZiel(ziel);
  if (z?.art === 'master') return streifenZeilen(p, ziel, 'master', 'master', panel);
  if (z?.art === 'grp' || z?.art === 'ret') return streifenZeilen(p, ziel, z.art, z.id, panel);
  if (z?.art !== 'ins') return { grund: 'keine_zeilen' };
  const id = z.id;
  const st = p ? alleInserts(p).find((x) => x.insert.id === id) : undefined;
  if (!st) return { grund: 'ziel_weg' };
  const { strang, insert } = st;
  const art = insert.art as string;
  const streifen = (strang as { name?: string }).name ?? (st.strangId === 'master' ? 'Master' : st.strangId);
  if (art === 'host') {   // ADR 049: a plugin stage has the rows plug/<slot>/k1..16; what they drive is the page assignment of its generated pages
    const k = plugin?.(id);
    if (!k) return { grund: 'keine_zeilen' };
    const basis = `plug/${k.slot}/k`;
    const alle = Array.from({ length: PLUG_ZEILEN }, (_, i) => `${basis}${i + 1}`);
    return { ziel, name: `${k.name} · ${streifen}`, basis, schluessel: k.schluessel, zeilen: alle.slice(0, MAX_ZEILEN), alle, frei: alle, etikett: k.name };
  }
  if (art === 'bk') {
    const nr = insert.graph ? knopfNummern(panel(insert.graph)) : [];
    const k = (nr.length > 0 ? nr : [1, 2, 3, 4, 5, 6, 7, 8]).slice(0, MAX_ZEILEN);
    const basis = `ins/bk/${insert.slot}/k`;
    const alle = Array.from({ length: BK_ALLE }, (_, i) => `${basis}${i + 1}`);
    const zeilen = k.map((n) => `${basis}${n}`);
    const etikett = insert.graph ? shortTitle(graphTitel(insert.graph)) : 'Effect';
    return { ziel, name: `${etikett} · ${streifen}`, basis, schluessel: insert.graph ?? 'bk', zeilen, alle, frei: alle, etikett };
  }
  if (!(art in KIND_NAME)) return { grund: 'keine_zeilen' };
  const felder = art === 'eq'
    ? Array.from({ length: 8 }, (_, i) => `b${i + 1}/gain`)
    : insertWertParameter(art as InsertPoolArt).filter((q) => q.kurve === 'linear').map((q) => q.name);
  const laneAn = (f: string): boolean => (strang.automation ?? []).some((l) => (l.ziel as unknown) === `insert.${insert.id}.${f}`);
  const frei = felder.filter((f) => !makroVon(strang, insert.id, f) && !laneAn(f));
  const basis = `ins/${art}/${insert.slot}/`;
  return { ziel, name: `${KIND_NAME[art]} · ${streifen}`, basis, schluessel: `stufe:${art}`, zeilen: frei.slice(0, MAX_ZEILEN).map((f) => `${basis}${f}`),
    alle: felder.map((f) => `${basis}${f}`), frei: frei.map((f) => `${basis}${f}`), etikett: KIND_NAME[art] };
}

/** The live MASTER card of the DJ/LIVE dock (not the project master): level and glue, then up to four front knobs of the effect graph on the master sum
 *  (`master/bk/<m>`, card order; none without a graph or a panel). The rows are core rows, so every one is free to drive. */
export function liveMasterZeilen(graph: string | null, panel: PanelLader): ZielZeilen {
  const nr = graph ? knopfNummern(panel(graph)) : [];
  const zeilen = ['master/pegel', 'master/kleber', ...nr.slice(0, STREIFEN_KNOEPFE).map((n) => `master/bk/${n}`)];
  return { ziel: 'master', name: 'Master', basis: 'master/bk/', schluessel: `live:master:${graph ?? '-'}:${nr.slice(0, STREIFEN_KNOEPFE).length}`, zeilen, alle: zeilen, frei: zeilen, etikett: 'Master' };
}
