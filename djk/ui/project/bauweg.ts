// Find sound part 2 task 5: build path files (project/bauwege/<name>.json), their check, the loader, and the placeholders of a station's
// project commands. A path is data: stations with 1 to 3 alternatives, each a set of graph operations, knob values and/or project commands.
// Nothing here touches a project or a file except reading the path folder; the check refuses with the path of the field.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruefeOp, wendeAn, type BkGraph, type GraphOp } from './graph_umbau.ts';
import type { Projekt, Spur } from './model_types.ts';

export type Alternative = { id: string; text: string; ops?: GraphOp[]; werte?: Record<string, number>; befehle?: Record<string, unknown>[] };
export type Station = {
  id: string; titel: string; entscheidung: string; braucht?: { stufe?: string; kick?: true }; alternativen: Alternative[];
};
export type Bauweg = {
  schema: 1; name: string; titel: string; start_graph: string; quelle: string; ausnahme?: string; stationen: Station[];
};

export const BAUWEG_ORDNER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bauwege');
const ID = /^[a-z0-9-]{1,24}$/;
const GRAPH = /^[a-z0-9_-]{1,32}$/;
const KNOPF = /^k([1-9]|[1-5][0-9]|6[0-4])$/;
const TEXT_MAX = 60, STATIONEN_MAX = 20, ALT_MAX = 3, OPS_MAX = 30, BEFEHLE_MAX = 6, TITEL_MAX = 80, LANG_MAX = 300;

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const istText = (x: unknown, max: number): x is string => typeof x === 'string' && x.trim() !== '' && x.length <= max;

function geschlossen(o: Record<string, unknown>, erlaubt: readonly string[], wo: string, fehler: string[]): void {
  for (const k of Object.keys(o)) if (!erlaubt.includes(k)) fehler.push(`${wo ? `${wo}.` : ''}${k}: unknown field`);
}

/** Every `{"$stufe": graph}` object found inside a command value; the placeholders `"$spur"` and `"$kick"` are plain strings. */
function platzhalter(x: unknown, fund: { stufe: Set<string>; kick: boolean }): void {
  if (x === '$kick') fund.kick = true;
  else if (Array.isArray(x)) for (const v of x) platzhalter(v, fund);
  else if (istObjekt(x)) {
    if ('$stufe' in x) { if (typeof x.$stufe === 'string') fund.stufe.add(x.$stufe); } else for (const v of Object.values(x)) platzhalter(v, fund);
  }
}

function pruefeAlternative(a: unknown, wo: string, st: Record<string, unknown>, fehler: string[]): void {
  if (!istObjekt(a)) { fehler.push(`${wo}: must be an object`); return; }
  geschlossen(a, ['id', 'text', 'ops', 'werte', 'befehle'], wo, fehler);
  if (typeof a.id !== 'string' || !ID.test(a.id)) fehler.push(`${wo}.id: must match ${ID} (lower-case letters, digits, "-", at most 24)`);
  if (!istText(a.text, TEXT_MAX)) fehler.push(`${wo}.text: a text of 1 to ${TEXT_MAX} characters is required`);
  const ops = a.ops, werte = a.werte, befehle = a.befehle;
  if (ops !== undefined) {
    if (!Array.isArray(ops) || ops.length > OPS_MAX) fehler.push(`${wo}.ops: a list of at most ${OPS_MAX} operations is required`);
    else ops.forEach((o, i) => { const f = pruefeOp(o); if (f) fehler.push(`${wo}.ops[${i}]: ${f}`); });
  }
  if (werte !== undefined) {
    if (!istObjekt(werte)) fehler.push(`${wo}.werte: must be an object of knob values`);
    else for (const [k, v] of Object.entries(werte)) {
      if (!KNOPF.test(k)) fehler.push(`${wo}.werte.${k}: the key must be a knob k1 to k64`);
      else if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) fehler.push(`${wo}.werte.${k}: a value from 0 to 1 is required`);
    }
  }
  const fund = { stufe: new Set<string>(), kick: false };
  if (befehle !== undefined) {
    if (!Array.isArray(befehle) || befehle.length > BEFEHLE_MAX) fehler.push(`${wo}.befehle: a list of at most ${BEFEHLE_MAX} commands is required`);
    else befehle.forEach((b, i) => {
      if (!istObjekt(b) || typeof b.befehl !== 'string' || b.befehl === '') {
        fehler.push(`${wo}.befehle[${i}]: a command object with a "befehl" name is required`);
      } else platzhalter(b, fund);
    });
  }
  const braucht = istObjekt(st.braucht) ? st.braucht : {};
  for (const g of fund.stufe) if (braucht.stufe !== g) fehler.push(`${wo}.befehle: placeholder $stufe ${g} needs braucht.stufe "${g}" on the station`);
  if (fund.kick && braucht.kick !== true) fehler.push(`${wo}.befehle: placeholder $kick needs braucht.kick on the station`);
  const leer = (v: unknown) => v === undefined || (Array.isArray(v) && v.length === 0) || (istObjekt(v) && Object.keys(v).length === 0);
  if (leer(ops) && leer(werte) && leer(befehle)) fehler.push(`${wo}: an alternative must change something (ops, werte or befehle)`);
}

/** Check of one station; every sentence starts with the path of the field (`wo` is the path of the station). */
export function pruefeStation(x: unknown, wo: string): string[] {
  const fehler: string[] = [];
  if (!istObjekt(x)) return [`${wo}: must be an object`];
  geschlossen(x, ['id', 'titel', 'entscheidung', 'braucht', 'alternativen'], wo, fehler);
  if (typeof x.id !== 'string' || !ID.test(x.id)) fehler.push(`${wo}.id: must match ${ID} (lower-case letters, digits, "-", at most 24)`);
  if (!istText(x.titel, TITEL_MAX)) fehler.push(`${wo}.titel: a text of 1 to ${TITEL_MAX} characters is required`);
  if (!istText(x.entscheidung, TITEL_MAX)) fehler.push(`${wo}.entscheidung: a text of 1 to ${TITEL_MAX} characters is required`);
  if (x.braucht !== undefined) {
    if (!istObjekt(x.braucht)) fehler.push(`${wo}.braucht: must be an object`);
    else {
      geschlossen(x.braucht, ['stufe', 'kick'], `${wo}.braucht`, fehler);
      const stufe = x.braucht.stufe;
      if (stufe !== undefined && (typeof stufe !== 'string' || !GRAPH.test(stufe))) fehler.push(`${wo}.braucht.stufe: a graph name is required`);
      if (x.braucht.kick !== undefined && x.braucht.kick !== true) fehler.push(`${wo}.braucht.kick: only true is allowed`);
      if (x.braucht.stufe === undefined && x.braucht.kick === undefined) fehler.push(`${wo}.braucht: names neither stufe nor kick`);
    }
  }
  const alt = x.alternativen;
  if (!Array.isArray(alt) || alt.length < 1 || alt.length > ALT_MAX) fehler.push(`${wo}.alternativen: 1 to ${ALT_MAX} changing alternatives are required`);
  else {
    const ids = new Set<string>();
    alt.forEach((a, i) => {
      pruefeAlternative(a, `${wo}.alternativen[${i}]`, x, fehler);
      const id = istObjekt(a) ? a.id : undefined;
      if (typeof id === 'string') { if (ids.has(id)) fehler.push(`${wo}.alternativen[${i}].id: "${id}" is used twice in the station`); ids.add(id); }
    });
  }
  return fehler;
}

/** Check of a whole path file; an empty list means fine. Closed fields, limits of the spec. */
export function pruefeBauweg(x: unknown): string[] {
  if (!istObjekt(x)) return ['(file): must be an object'];
  const fehler: string[] = [];
  geschlossen(x, ['schema', 'name', 'titel', 'start_graph', 'quelle', 'ausnahme', 'stationen'], '', fehler);
  if (x.schema !== 1) fehler.push('schema: must be 1');
  if (typeof x.name !== 'string' || !ID.test(x.name)) fehler.push(`name: must match ${ID}`);
  if (!istText(x.titel, TITEL_MAX)) fehler.push(`titel: a text of 1 to ${TITEL_MAX} characters is required`);
  if (typeof x.start_graph !== 'string' || !GRAPH.test(x.start_graph)) fehler.push('start_graph: a graph name is required');
  if (!istText(x.quelle, LANG_MAX)) fehler.push(`quelle: a text of 1 to ${LANG_MAX} characters is required`);
  if (x.ausnahme !== undefined && !istText(x.ausnahme, LANG_MAX)) fehler.push(`ausnahme: a text of 1 to ${LANG_MAX} characters is required`);
  const st = x.stationen;
  if (!Array.isArray(st) || st.length < 1 || st.length > STATIONEN_MAX) fehler.push(`stationen: 1 to ${STATIONEN_MAX} stations are required`);
  else {
    const ids = new Set<string>();
    st.forEach((s, i) => {
      fehler.push(...pruefeStation(s, `stationen[${i}]`));
      const id = istObjekt(s) ? s.id : undefined;
      if (typeof id === 'string') { if (ids.has(id)) fehler.push(`stationen[${i}].id: "${id}" is used twice in the path`); ids.add(id); }
    });
  }
  return fehler;
}

/** Reads and checks one path file; the answer is the path or the list of sentences, never a half-checked path. */
export function ladeBauwegPruefend(name: string, ordner = BAUWEG_ORDNER): { bauweg: Bauweg } | { fehler: string[] } {
  if (!ID.test(name)) return { fehler: [`name: "${name}" is not a path name`] };
  let roh: unknown;
  try { roh = JSON.parse(fs.readFileSync(path.join(ordner, `${name}.json`), 'utf8')); } catch (e) {
    return { fehler: [`(file): ${(e as NodeJS.ErrnoException).code === 'ENOENT' ? 'no such path file' : 'not readable JSON'}`] };
  }
  const fehler = pruefeBauweg(roh);
  if (!fehler.length && (roh as Bauweg).name !== name) fehler.push(`name: "${(roh as Bauweg).name}" differs from the file name "${name}"`);
  return fehler.length ? { fehler } : { bauweg: roh as Bauweg };
}

/** The checked path, or null when it is missing or broken (`ladeBauwegPruefend` says why). */
export function ladeBauweg(name: string, ordner = BAUWEG_ORDNER): Bauweg | null {
  const r = ladeBauwegPruefend(name, ordner);
  return 'bauweg' in r ? r.bauweg : null;
}

/** The checked paths of the folder, by name; a broken file is left out. */
export function bauwegListe(ordner = BAUWEG_ORDNER): { name: string; titel: string; stationen: number; braucht_kick: boolean }[] {
  let dateien: string[] = [];
  try { dateien = fs.readdirSync(ordner).filter((d) => d.endsWith('.json')).sort(); } catch { return []; }
  const aus: { name: string; titel: string; stationen: number; braucht_kick: boolean }[] = [];
  for (const d of dateien) {
    const w = ladeBauweg(d.slice(0, -5), ordner);
    if (w) aus.push({ name: w.name, titel: w.titel, stationen: w.stationen.length, braucht_kick: w.stationen.some((x) => x.braucht?.kick === true) });
  }
  return aus;
}

const spurVon = (p: Projekt, id: string): Spur | undefined => p.spuren.find((s) => s.id === id);

/** The sentence of `station_braucht` when the track or the request lacks what the station needs; null when it has it. */
export function brauchtFehlt(st: Station, o: { spur: Pick<Spur, 'id' | 'name' | 'inserts'>; kick?: string }): string | null {
  const stufe = st.braucht?.stufe;
  if (stufe !== undefined && !(o.spur.inserts ?? []).some((i) => i.art === 'bk' && i.graph === stufe)) {
    return `Station "${st.titel}" works on a ${stufe} stage, but track ${o.spur.name} has none; pick the station that adds it first.`;
  }
  if (st.braucht?.kick && !o.kick) return `Station "${st.titel}" needs a kick track; name it with kick_id.`;
  return null;
}

class Fehlt extends Error {}

/** Resolves the placeholders of a station's commands against the open project. A command `insert_setzen` without `pos` goes to the end of the
 *  track's chain (behind the stages the earlier commands of the list add). The input is not changed. */
export function setzeEin(befehle: readonly Record<string, unknown>[],
  o: { spur: string; kick?: string; projekt: Projekt }): { befehle: Record<string, unknown>[] } | { fehler: 'station_braucht'; text: string } {
  const spur = spurVon(o.projekt, o.spur);
  const ersetze = (x: unknown): unknown => {
    if (x === '$spur') return o.spur;
    if (x === '$kick') {
      if (!o.kick) throw new Fehlt('This station needs a kick track; name it with kick_id.');
      return o.kick;
    }
    if (Array.isArray(x)) return x.map(ersetze);
    if (istObjekt(x)) {
      if ('$stufe' in x) {
        const g = String(x.$stufe);
        const stufen = (spur?.inserts ?? []).filter((i) => i.art === 'bk' && i.graph === g);
        if (!stufen.length) {
          throw new Fehlt(`This station works on a ${g} stage, but track ${spur?.name ?? o.spur} has none; pick the station that adds it first.`);
        }
        return stufen[stufen.length - 1]!.id;
      }
      return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, ersetze(v)]));
    }
    return x;
  };
  try {
    let neu = 0;
    const aus = befehle.map((b) => {
      const r = ersetze(b) as Record<string, unknown>;
      if (r.befehl === 'insert_setzen' && r.strang_id === o.spur && r.pos === undefined) r.pos = (spur?.inserts?.length ?? 0) + neu;
      if (r.befehl === 'insert_setzen' && r.strang_id === o.spur && r.ersetzen !== true) neu++;
      return r;
    });
    return { befehle: aus };
  } catch (e) {
    if (e instanceof Fehlt) return { fehler: 'station_braucht', text: e.message };
    throw e;
  }
}

/** The dry run of a path on the graph of the track (nothing is written): the stations still to do, each with its graph operations tried on a copy.
 *  A station passes when one of its alternatives that carry operations applies (or none carries any). An alternative that fails on the track's graph
 *  is tried again on the graph the earlier stations leave (their first applicable alternative), as a path may build on its own additions.
 *  Answers the sentence of `bauweg_passt_nicht` for the first station that cannot apply, or null. */
export function bauwegPasst(w: Pick<Bauweg, 'titel' | 'stationen'>,
  o: { graph: BkGraph; graphName: string; spurName: string; offen: ReadonlySet<string> }): string | null {
  let kette = o.graph;
  for (const st of w.stationen) {
    if (!o.offen.has(st.id)) continue;
    const mitOps = st.alternativen.filter((a) => a.ops?.length);
    if (!mitOps.length) continue;
    let erstes: BkGraph | null = null, grund = '', passt = false;
    for (const a of mitOps) {
      for (const basis of [o.graph, kette]) {
        const r = wendeAn(basis, a.ops as GraphOp[]);
        if ('fehler' in r) { if (!grund) grund = `operation ${r.op + 1} of "${a.text}": ${r.fehler}`; continue; }
        passt = true;
        erstes ??= r.graph;
        break;
      }
    }
    if (!passt) {
      return `Build path "${w.titel}" does not fit track ${o.spurName}: its graph ${o.graphName} cannot take station "${st.titel}" (${grund}).`;
    }
    if (erstes) kette = erstes;
  }
  return null;
}
