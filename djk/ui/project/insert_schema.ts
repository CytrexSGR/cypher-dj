// The schema of every insert kind, for the hand tool insert_info. NOT a copy: numbers (range, default, whole-number, step or switch) come from
// the generated contract table INSERT_ARTEN, the list of values from insertWertParameter (the list the validator of insert_setzen checks `werte`
// against), the kinds from INSERT_ARTEN_AKTIV, the stage counts from MAX_INS, and the labels of a step field from the page's own parameter tables.
// tests/insert_schema.test.mjs runs every kind and field through the real validator; it fails when this module and the validator part.
import { INSERT_ARTEN } from './insert_key.ts';
import { INSERT_ARTEN_AKTIV, MAX_INS, MAX_LINEAR, LINEAR_LATENZ, SCHLUESSEL_QUELLEN, insertWertParameter, type InsertPoolArt } from './model.ts';
import {
  ARTEN, HOST_ART, EQ_BAND_PARAMETER, EQ_DYN_PARAMETER, EQ_KOPF_PARAMETER, SAETT_PARAMETER, KOMP_PARAMETER, GATE_PARAMETER, LIM_PARAMETER,
  UTIL_PARAMETER, TRANS_PARAMETER, BILD_PARAMETER, BK_PARAMETER, MB_KOPF_PARAMETER, MB_BAND_PARAMETER, MB_UP_PARAMETER,
} from '../public/production/inserts.js';

export interface SchemaFeld {
  name: string; min: number; max: number; vorgabe?: number; kurve: 'schalter' | 'stufen' | 'linear';
  einheit?: string; ganz?: true; optionen?: readonly string[]; hinweis?: string;
  /** a collapsed group: the name holds `<n>` and n runs von..bis */ n?: [number, number]; vorgabe_je_n?: number[];
}
type Tabelle = readonly { name: string; optionen?: readonly string[] }[];

/** the kinds insert_setzen takes: the active pool kinds, and `host` (a foreign plugin, its own arguments) */
export const SCHEMA_ARTEN: readonly string[] = [...INSERT_ARTEN_AKTIV, 'host'];

// the page tables that carry a step field's labels (`optionen`), per kind; a field finds its row by the name behind the band prefix
const TABELLEN: Record<string, readonly Tabelle[]> = {
  komp: [KOMP_PARAMETER], eq: [EQ_BAND_PARAMETER, EQ_DYN_PARAMETER, EQ_KOPF_PARAMETER], saett: [SAETT_PARAMETER],
  lim: [LIM_PARAMETER], utility: [UTIL_PARAMETER],
  bk: [BK_PARAMETER], gate: [GATE_PARAMETER], mb: [MB_KOPF_PARAMETER, MB_BAND_PARAMETER, MB_UP_PARAMETER], trans: [TRANS_PARAMETER], bild: [BILD_PARAMETER],
};
const optionenVon = (art: string, name: string): readonly string[] | undefined => {
  const kurz = name.includes('/') ? name.slice(name.indexOf('/') + 1) : name;
  for (const t of TABELLEN[art] ?? []) {
    const z = t.find((q) => q.name === kurz || q.name === name);
    if (z?.optionen) return z.optionen;
  }
  return undefined;
};

// rules the validator applies beyond range and whole numbers (insertZahl in commands_insert.ts); the test runs each of them
const HINWEISE: Record<string, Record<string, string>> = {
  utility: { mono_unter: '0 = off, otherwise 1..500 Hz; a value between 0 and 1 is refused (1 to 19 act as 20 Hz)' },
};

/** every value of a kind that insert_setzen `werte` and insert_param_setzen `param` take, in contract order, one entry per name */
export function schemaFelder(art: string): SchemaFeld[] {
  if (!SCHEMA_ARTEN.includes(art) || art === 'host') return [];
  return insertWertParameter(art as InsertPoolArt).map((q) => {
    const optionen = q.kurve === 'stufen' ? optionenVon(art, q.name) : undefined;
    const hinweis = HINWEISE[art]?.[q.name];
    return { name: q.name, min: q.min, max: q.max, vorgabe: q.vorgabe, kurve: q.kurve, ...(q.einheit ? { einheit: q.einheit } : {}),
      ...(q.ganz ? { ganz: true as const } : {}), ...(optionen ? { optionen } : {}), ...(hinweis ? { hinweis } : {}) };
  });
}

// b1/freq ... b8/freq -> one entry `b<n>/freq` with n 1..8 when the members share everything but the default; differing defaults are listed in order
function falte(felder: SchemaFeld[]): SchemaFeld[] {
  const vorlage = (f: SchemaFeld): { schluessel: string; n: number } | null => {
    const m = /^(\D*)(\d+)(\D*)$/.exec(f.name);
    return m ? { schluessel: `${m[1]}<n>${m[3]}`, n: Number(m[2]) } : null;
  };
  const gleich = (a: SchemaFeld, b: SchemaFeld): boolean => JSON.stringify({ ...a, name: '', vorgabe: 0 }) === JSON.stringify({ ...b, name: '', vorgabe: 0 });
  const gruppen = new Map<string, SchemaFeld[]>();
  for (const f of felder) { const v = vorlage(f); if (v) gruppen.set(v.schluessel, [...(gruppen.get(v.schluessel) ?? []), f]); }
  const faltbar = new Set<string>();
  for (const [k, g] of gruppen) {
    if (g.length >= 3 && g.every((f, i) => vorlage(f)!.n === i + 1 && gleich(f, g[0] as SchemaFeld))) faltbar.add(k);
  }
  const aus: SchemaFeld[] = [];
  const fertig = new Set<string>();
  for (const f of felder) {
    const v = vorlage(f);
    if (!v || !faltbar.has(v.schluessel)) { aus.push(f); continue; }
    if (fertig.has(v.schluessel)) continue;
    fertig.add(v.schluessel);
    const g = gruppen.get(v.schluessel) as SchemaFeld[];
    const { vorgabe: _v, ...rest } = g[0] as SchemaFeld;
    const gleichVorgabe = g.every((x) => x.vorgabe === g[0]!.vorgabe);
    const vorgaben = gleichVorgabe ? { vorgabe: g[0]!.vorgabe } : { vorgabe_je_n: g.map((x) => x.vorgabe as number) };
    aus.push({ ...rest, name: v.schluessel, n: [1, g.length], ...vorgaben });
  }
  return aus;
}

/** one line per kind: what to ask for next is insertSchema(art) */
export function insertArtenListe(): { art: string; name: string; latenz_samples: number; max_stufen: number; felder_zahl: number }[] {
  return SCHEMA_ARTEN.map((art) => ({ art, name: ((ARTEN as Record<string, { name: string }>)[art] ?? HOST_ART).name,
    latenz_samples: INSERT_ARTEN[art as InsertPoolArt].latenz, max_stufen: MAX_INS[art] as number, felder_zahl: schemaFelder(art).length }));
}

/** the schema of one kind; null for a name insert_setzen does not take. `voll`: every value on its own line instead of repeating groups folded. */
export function insertSchema(art: unknown, opt: { voll?: boolean } = {}): Record<string, unknown> & { felder: SchemaFeld[] } | null {
  if (typeof art !== 'string' || !SCHEMA_ARTEN.includes(art)) return null;
  const kopf = insertArtenListe().find((k) => k.art === art)!;
  const felder = schemaFelder(art);
  const sc = INSERT_ARTEN[art as InsertPoolArt].parameter.find((q) => q.name === 'sc');
  return {
    art, name: kopf.name, latenz_samples: kopf.latenz_samples, max_stufen: kopf.max_stufen, felder_zahl: felder.length,
    felder: opt.voll === true ? felder : falte(felder),
    ...(sc ? { schluessel: { sc: { min: sc.min, max: sc.max, vorgabe: sc.vorgabe },
      key: { quelle: [...SCHLUESSEL_QUELLEN], nr: 'number', punkt: ['pre', 'post'],
        hinweis: 'a stage has sc or key, never both; key null removes it' } } } : {}),
    // not a value of the stage: a property, set with insert_param_setzen param linear (or insert_setzen linear true)
    ...(art === 'eq' ? { linear: { param: 'linear', wert: [0, 1], vorgabe: 0, latenz_samples: LINEAR_LATENZ, max_stufen: MAX_LINEAR,
      hinweis: 'wert 1 = linear phase in the offline render only (FIR 4096 taps, latency 2048 samples = 42.7 ms at 48 kHz, which the render '
        + 'compensates; the export file has no shift). '
        + 'While playing the stage is the normal EQ with the same bands and adds no latency (a LINEAR stage is a static EQ in both modes: the'
        + ' dynamic bands d<n>/* and the key are off while playing and in the render); '
        + 'an export that runs in real time (a plugin stage in the project) keeps the normal EQ; the render accuracy below about 60 Hz is '
        + 'limited by the 11.7 Hz bin spacing; '
        + 'a 17th linear stage is linear_voll, too much render delay on one place is pdc_zu_lang (both are limits of the render)' } } : {}),
    ...(art === 'bk' ? { graph: { noetig: true, art: 'effekt',
      hinweis: 'name of an effect graph (graphen with art effekt); werte are its knobs, 0..1' } } : {}),
    ...(art === 'host' ? { plugin_noetig: true,
      hinweis: 'a foreign effect plugin: insert_setzen takes plugin {format vst3|lv2, pfad, uid}, '
        + 'its values live in the plugin and not in the project' } : {}),
  };
}
