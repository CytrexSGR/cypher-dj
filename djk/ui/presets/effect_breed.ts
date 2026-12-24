// BREED for effect presets: Cypher EQ, Cypher Comp, Cypher Saturation and the effect graphs (Cypher Hall has no preview on the bench and is
// left out). This file builds the order for preset_breed (djk/instruments/modular_dsp, src/effect_breed.rs holds the measures and the rules)
// and turns the children into drafts of the listening bench; zucht.ts decides who is a parent and holds the one-run lock.
//
// Every value of a preset is sent, so the program needs no defaults of its own: of a plugin effect the rows of the insert table that have a
// preset value (INSERT_ARTEN), of a graph every knob. The material is that of the bench preview (effect_material.json) plus one quiet take.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ladePanel, rastendeKnoepfe, reglerVonGraph, vorgabenVon } from '../graphs.ts';
import { INSERT_ARTEN, type InsertParameter } from '../project/insert_key.ts';
import { MATERIALS, type Material } from './effect_preview.ts';
import { geraetVon, paramVon } from './devices.ts';
import { PresetFehler, type Preset } from './model.ts';
import type { EntwurfAufnahme, EntwurfEingabe, EntwurfLager } from './hoerbank_entwuerfe.ts';
import type { PresetSpeicher } from './store.ts';

/** The plugin effects that can be heard on the bench. */
export const EFFECT_PLUGINS = ['eq', 'komp', 'saett'] as const;
export type EffectPlugin = (typeof EFFECT_PLUGINS)[number];
export const istEffectPlugin = (x: string): x is EffectPlugin => (EFFECT_PLUGINS as readonly string[]).includes(x);

/** Where djk-starter writes the starter loops as audio (the bench preview reads the same folder). */
export const STARTER_WAVS = path.join(os.homedir(), '.local', 'share', 'cypherdj', 'starter', 'klaenge', 'loops');

// the value of the device that sets how loud it comes out
const LEVEL: Record<EffectPlugin, string> = { eq: 'out', komp: 'makeup', saett: 'out' };
const LOG_PLUGIN = /^(freq_\d|q_\d|attack|release)$/;
// the bench materials a run measures on, and the level of the quiet one (about 20 LU under the kick)
const MATERIAL_NAMES = ['kick', 'sub', 'groove', 'pad'] as const;
const QUIET = { name: 'quiet', of: 'pad', lufs: -31 } as const;
const LEVEL_SECTIONS = ['OUT', 'OUTPUT', 'LEVEL', 'LEVELS'];

export interface EffectParam { name: string; min?: number; max?: number; log?: true; stepped?: true }
export interface EffectSetting { values: Record<string, unknown>; pins?: unknown }
export interface EffectOrder {
  count: number; seed: number; threads: number; limit_ms: number;
  effect: {
    device: EffectPlugin | 'graph'; graph?: string; root?: string | null; mode: 'cross' | 'vary'; material: Record<string, unknown>[];
    params: EffectParam[]; units: string[][]; groups: string[][]; level: string | null; parents: EffectSetting[]; known: EffectSetting[];
  };
}
/** a, b, near, pins_of: indexes into the order's parents; b is null for a variation */
export interface EffectChild { a: number; b: number | null; near: number; pins_of: number; distance: number; values: Record<string, unknown> }
export interface EffectResult { effect: true; mode: 'cross' | 'vary'; tried: number; clean: number; min_distance: number; timed_out?: boolean; children: EffectChild[] }
export type EffectBreeder = (order: EffectOrder) => Promise<EffectResult>;

interface Shape { device: EffectPlugin | 'graph'; graph?: string; root?: string | null; params: EffectParam[]; units: string[][]; groups: string[][]; level: string | null; values: (p: Preset) => Record<string, unknown> }

function pluginShape(device: EffectPlugin): Shape {
  const rows = (INSERT_ARTEN[device].parameter as readonly InsertParameter[]).filter((p) => p.geraet !== null);
  const def = geraetVon(device);
  const params: EffectParam[] = [], fallback: Record<string, unknown> = {};
  for (const row of rows) {
    const name = row.geraet as string, art = def ? paramVon(def, name)?.def : undefined;
    const stepped = row.kurve !== 'linear';
    params.push({ name, ...(stepped ? { stepped: true as const } : { min: row.min, max: row.max }), ...(LOG_PLUGIN.test(name) ? { log: true as const } : {}) });
    fallback[name] = art?.art === 'auswahl' ? art.werte[row.vorgabe] : art?.art === 'schalter' ? row.vorgabe === 1 : row.vorgabe;
  }
  const level = LEVEL[device];
  const names = params.map((p) => p.name).filter((n) => n !== level);
  // an eq band is one unit: its frequency means nothing without its type
  const units = device === 'eq'
    ? [...Array.from({ length: names.filter((n) => n.startsWith('on_')).length }, (_, i) => names.filter((n) => n.endsWith(`_${i + 1}`))), ...names.filter((n) => !/_\d+$/.test(n)).map((n) => [n])]
    : names.map((n) => [n]);
  return { device, params, units, groups: [], level, values: (p) => Object.fromEntries(params.map(({ name }) => [name, (p.werte as Record<string, unknown>)[name] ?? fallback[name]])) };
}

interface Control { id?: string; type?: string; label?: string; bind?: { param?: unknown }; wirkt?: unknown }
interface Section { title?: string; controls?: Control[] }

const knobOf = (c: Control): number => Number(/^k(\d+)$/.exec(String(c.bind?.param ?? ''))?.[1] ?? 0);

/** The ids a `wirkt` condition of a panel names ({ist|unter|ueber: [id, ...]}, {alle: [...]}). */
function conditionIds(w: unknown): string[] {
  if (w === null || typeof w !== 'object') return [];
  return Object.entries(w as Record<string, unknown>).flatMap(([k, v]) => (k === 'alle' || k === 'eine' ? (v as unknown[]).flatMap(conditionIds) : Array.isArray(v) && typeof v[0] === 'string' ? [v[0]] : []));
}

/** The knob that sets how loud a graph comes out: "Output" or "Out" in an output section (or OUT "Level", OUTPUT "Gain"); null when it has none. */
export function levelKnob(sections: Section[]): number | null {
  for (const s of sections) {
    if (!LEVEL_SECTIONS.includes(String(s.title))) continue;
    const c = (s.controls ?? []).find((x) => x.type === 'knob' && knobOf(x) > 0 && (['Output', 'Out', 'Output level'].includes(String(x.label))
      || (x.label === 'Level' && (s.title === 'OUT' || s.title === 'OUTPUT')) || (x.label === 'Gain' && s.title === 'OUTPUT')));
    if (c) return knobOf(c);
  }
  return null;
}

function graphShape(graph: string, folder: string): Shape {
  const regler = reglerVonGraph(graph, folder), vorgaben = vorgabenVon(graph, folder);
  if (!regler || !vorgaben) throw new PresetFehler(404, 'graph_unbekannt', `the graph '${graph.slice(0, 40)}' is not installed`);
  const sections = ((ladePanel(graph, folder)?.panel?.sections ?? []) as Section[]);
  const controls = sections.flatMap((s) => s.controls ?? []).filter((c) => knobOf(c) > 0 && String(knobOf(c)) in regler);
  const knobs = Object.keys(regler).map(Number).sort((a, b) => a - b);
  const latched = rastendeKnoepfe(graph, folder);
  const stepped = new Set([...controls.filter((c) => c.type === 'selector' || c.type === 'switch').map(knobOf), ...knobs.filter((nr) => latched?.has(nr - 1))]);
  // a knob that only one stop of a selector or switch uses moves together with it
  const root = new Map<number, number>(knobs.map((n) => [n, n]));
  const find = (n: number): number => { const p = root.get(n) ?? n; return p === n ? n : find(p); };
  for (const c of controls) {
    for (const id of conditionIds(c.wirkt)) {
      const by = controls.find((x) => x.id === id);
      if (by && stepped.has(knobOf(by))) root.set(find(knobOf(c)), find(knobOf(by)));
    }
  }
  const unit = new Map<number, string[]>();
  for (const n of knobs) unit.set(find(n), [...(unit.get(find(n)) ?? []), `knob${n}`]);
  const level = levelKnob(sections);
  return { device: 'graph', graph: path.join(folder, `${graph}.json`), root: fs.existsSync(path.join(folder, 'samples')) ? path.join(folder, 'samples') : null,
    params: knobs.map((n) => ({ name: `knob${n}`, min: 0, max: 1, ...(stepped.has(n) ? { stepped: true as const } : {}) })),
    units: [...unit.values()],
    groups: sections.map((s) => (s.controls ?? []).map(knobOf).filter((n) => knobs.includes(n)).map((n) => `knob${n}`)).filter((g) => g.length > 0),
    level: level === null ? null : `knob${level}`,
    values: (p) => Object.fromEntries(knobs.map((n) => { const v = (p.werte as Record<string, unknown>)[`knob${n}`]; return [`knob${n}`, typeof v === 'number' ? v : vorgaben[n - 1]]; })) };
}

/** The test material of a run: the bench's own (a factory preset playing, or the starter loop that stands in for it) and one quiet take. */
export function effectMaterial(speicher: PresetSpeicher, folder: string, starter: string): Record<string, unknown>[] {
  const one = (name: string, def: Material): Record<string, unknown> => {
    if (def.starter) {
      const wav = path.join(starter, `${def.starter}_128bpm.wav`);
      if (!fs.existsSync(wav)) throw new PresetFehler(409, 'starter_fehlt', 'the starter loops are not installed yet; run djk-starter once');
      return { name, wav };
    }
    let p: Preset | null = null;
    try { p = speicher.lies('werk', 'baukasten', def.preset as string); } catch { /* no such factory preset here */ }
    const graph = p?.graph ? path.join(folder, `${p.graph}.json`) : null;
    if (!p || !graph || !fs.existsSync(graph)) return one(name, MATERIALS[def.instead as string]);
    const root = path.join(folder, 'samples');
    return { name, graph, root: fs.existsSync(root) ? root : null, values: p.werte, notes: def.notes, lufs: def.lufs };
  };
  return [...MATERIAL_NAMES.map((n) => one(n, MATERIALS[n])), { ...QUIET }];
}

export interface EffectRun {
  speicher: PresetSpeicher; lager: EntwurfLager; run: EffectBreeder; graphenOrdner: string; starterWavOrdner: string;
}
export interface EffectJob {
  target: string;   // 'eq', 'komp', 'saett' or the name of an effect graph
  parents: Preset[]; known: Preset[]; vary: boolean; count: number; seed: number; threads: number; limit_ms: number;
  name: (a: string, b: string) => string;   // the name of a cross
}
export interface EffectReport { eltern: number; probiert: number; sauber: number; entwuerfe: EntwurfAufnahme; weise: 'cross' | 'vary'; short?: 'time' | 'nothing_new' }

// short enough that " var 12" still fits a file name; cut between words
const short = (s: string): string => (s.length <= 36 ? s : (/^(.{8,36})\s/.exec(s)?.[1] ?? s.slice(0, 36)).trim()).replace(/ var( \d+)?$/, '');

export async function breedEffect(o: EffectRun, job: EffectJob): Promise<EffectReport> {
  const shape = istEffectPlugin(job.target) ? pluginShape(job.target) : graphShape(job.target, o.graphenOrdner);
  const setting = (p: Preset): EffectSetting => ({ values: shape.values(p), ...(p.stifte ? { pins: p.stifte } : {}) });
  const r = await o.run({ count: job.count, seed: job.seed, threads: job.threads, limit_ms: job.limit_ms, effect: {
    device: shape.device, ...(shape.graph ? { graph: shape.graph, root: shape.root } : {}), mode: job.vary ? 'vary' : 'cross',
    material: effectMaterial(o.speicher, o.graphenOrdner, o.starterWavOrdner), params: shape.params, units: shape.units, groups: shape.groups, level: shape.level,
    parents: job.parents.map(setting), known: job.known.map(setting) } });
  // an installed program from before effects does not know the order: its answer is not believed
  if (r.effect !== true) throw new PresetFehler(503, 'preset_breed_alt', 'the installed preset_breed cannot breed effects yet: build it again with djk/instruments/install.sh preset_breed');
  const taken = new Set([...job.parents, ...job.known].map((p) => p.name.toLowerCase()));
  const inputs: EntwurfEingabe[] = r.children.map((c) => {
    const x = job.parents[c.a], y = c.b === null ? null : job.parents[c.b];
    const base = y ? job.name(x.name, y.name) : `${short(x.name)} var`;
    let name = base;
    for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    taken.add(name.toLowerCase());
    const stifte = job.parents[c.pins_of].stifte;
    const text = y ? `Bred from ${x.name} and ${y.name}.` : `Variation of ${x.name}: a few controls moved, the rest as kept, not a cross.`;
    return { name, ...(shape.device === 'graph' ? { graph: job.target } : { geraet: shape.device }), werte: c.values, ...(stifte ? { stifte } : {}),
      beschreibung: { ...job.parents[c.near].beschreibung, text }, tags: [job.target, 'bred', ...(y ? [] : ['variation'])], notiz: '' };
  });
  const entwuerfe = inputs.length ? o.lager.nimmAuf(inputs) : { angelegt: [], doppelt: [], abgelehnt: [] };
  const why = r.timed_out ? 'time' as const : r.children.length < job.count ? 'nothing_new' as const : undefined;
  return { eltern: job.parents.length, probiert: r.tried, sauber: r.clean, entwuerfe, weise: job.vary ? 'vary' : 'cross', ...(why ? { short: why } : {}) };
}
