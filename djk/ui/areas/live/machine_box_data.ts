// Factory boxes and starting sets as data: one JSON file per box in djk/starter/boxes/ (sets in boxes/sets/). A box names its tracks (device, preset,
// knobs, strip; a sample track also `sample`), the box strip and up to 16 patterns as machine text. `typ` 'frei' (the default) makes a free box track
// by track; 'takt16' loads a factory kit (`kit`) on the sixteen tracks and sets the knobs, strips and patterns the box names. Everything is applied
// through the project commands: preset first, then knobs, then the strips, then the patterns. The files are read on every call, so changed levels in
// them count at once. A box whose graphs, presets or sounds are not on this computer is not offered.
import fs from 'node:fs';
import path from 'node:path';
import { BefehlFehler, fuehreListeAus } from '../../project/commands.ts';
import type { Projekt } from '../../project/model.ts';
import { RB_PARAMETER } from '../../project/model_types.ts';
import { kanalPlan, type KanalZiel } from '../../project/machine_channel.ts';
import { maschinenTextBefehle } from '../../project/machine_text.ts';
import type { BefehlsKontext } from '../../project/machine_module.ts';
import { planeAnwendung } from '../../presets/apply.ts';
import { PresetSpeicher } from '../../presets/store.ts';
import { findeGraph } from '../../graphs.ts';
import { REPO } from '../../paths.ts';
import { factoryFolder, factoryKits } from '../../sampler/bar_kits.ts';
import { prepareSound, type KlangOrdner } from '../../sampler/bar_sound.ts';
import { maschineAm } from './machine_am.ts';
import type { PlatzNr } from './machine_notes.ts';

export interface BoxTrack {
  nr: number; role?: string; device?: string; preset?: string | null; knobs?: Record<string, number>; strip?: Record<string, unknown>;
  /** a sample track: a factory sound `<folder>/<file>`; with `slices` a break track */
  sample?: { factory: string; slices?: number };
}
export interface Box {
  id: string; name: string; genre?: string; bpm?: number; typ?: 'frei' | 'takt16'; kit?: string;
  tracks: BoxTrack[]; box_strip?: Record<string, unknown>; patterns: { slot: number; name?: string; text: string }[];
}
export const BOX_FOLDER = path.join(REPO, 'djk', 'starter', 'boxes');
export const SET_FOLDER = path.join(BOX_FOLDER, 'sets');
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const PRESET = /^werk:baukasten\/([a-z0-9_-]+)$/;
const FULL = ['ins_voll', 'kette_voll', 'routing_grenze'];

/** The boxes of a folder in the order of their genre and name; a file that is no box is left out. */
export function readBoxes(folder: string = BOX_FOLDER): Box[] {
  let files: string[] = [];
  try { files = fs.readdirSync(folder); } catch { return []; }
  const boxes: Box[] = [];
  for (const f of files.filter((n) => n.endsWith('.json'))) {
    try {
      const b = JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')) as Box;
      if (!ID.test(b.id) || typeof b.name !== 'string' || !Array.isArray(b.tracks) || !Array.isArray(b.patterns)) continue;
      boxes.push(b);
    } catch { /* not a box */ }
  }
  return boxes.sort((a, b) => (a.genre ?? '').localeCompare(b.genre ?? '') || (a.bpm ?? 0) - (b.bpm ?? 0) || a.name.localeCompare(b.name));
}

/** What a box needs and this computer does not have (empty: it can be loaded): graphs, presets, factory sounds, the kit. */
export function missingParts(box: Box, werk: string | undefined, o: KlangOrdner = {}): string[] {
  const missing: string[] = [];
  const store = new PresetSpeicher(werk ? { werk } : {});
  const sounds = o.werk ?? factoryFolder();
  if (box.typ === 'takt16' && !factoryKits(sounds).some((k) => k.slug === box.kit)) missing.push(`kit ${String(box.kit)}`);
  for (const t of box.tracks) {
    if (t.sample) {
      if (!fs.existsSync(path.join(sounds, t.sample.factory))) missing.push(`sound ${t.sample.factory}`);
    } else if (t.device?.startsWith('bk:') && !findeGraph(t.device.slice(3))) missing.push(`instrument ${t.device.slice(3)}`);
    const m = t.preset ? PRESET.exec(t.preset) : null;
    if (t.preset) {
      try { store.lies('werk', 'baukasten', m![1]); } catch { missing.push(`preset ${t.preset}`); }
    }
  }
  return [...new Set(missing)];
}

export interface BoxHost { kontext: BefehlsKontext; werk?: string; ordner: KlangOrdner }

// The device token of a track: its own, or the graph of its sample (cut before the write).
function deviceOf(box: Box, t: BoxTrack, h: BoxHost): string {
  if (t.sample) {
    const k = { quelle: { art: 'factory' as const, ref: t.sample.factory }, ...(t.sample.slices ? { slices: t.sample.slices } : {}) };
    return `bk:${prepareSound(k, h.ordner).graph}`;
  }
  if (typeof t.device !== 'string') throw new BefehlFehler('argument_ungueltig', `${box.name}: track ${t.nr} has no device`);
  return t.device;
}

/** The commands that fill the machine at `platz` of `p` from `box` (a free box gets its tracks, a takt16 has them), and the project after them.
 *  `leftOut`: strip values that did not fit because a pool of the studio is full. Anything else that cannot be applied refuses. */
export function boxCommands(p: Projekt, platz: PlatzNr, box: Box, h: BoxHost): { befehle: Record<string, unknown>[]; projekt: Projekt; leftOut: string[] } {
  let q = p;
  const befehle: Record<string, unknown>[] = [], leftOut: string[] = [];
  const run = (list: Record<string, unknown>[]): void => {
    if (list.length === 0) return;
    q = fuehreListeAus(q, list, h.kontext).projekt;
    befehle.push(...list);
  };
  const where = (t: BoxTrack): string => `${box.name}: track ${t.nr}${t.role ? ` (${t.role})` : ''}`;
  const tracks = [...box.tracks].sort((a, b) => a.nr - b.nr);
  const e0 = maschineAm(q, platz);
  if (!e0) throw new BefehlFehler('maschine_fehlt', `place ${platz} holds no machine`);
  if (e0.m.typ === 'frei') {
    tracks.forEach((t, i) => {
      if (t.nr !== i + 1) throw new BefehlFehler('argument_ungueltig', `${where(t)}: track numbers must be 1..${tracks.length} without gaps`);
      run([{ befehl: 'maschine_spur_neu', platz, geraet: deviceOf(box, t, h) }]);
    });
  }
  const spurId = (nr: number): string => maschineAm(q, platz)!.spuren[nr - 1]?.id ?? '';
  const geraet = (id: string): Record<string, unknown> => q.spuren.find((s) => s.id === id)!.geraet as unknown as Record<string, unknown>;
  const store = new PresetSpeicher(h.werk ? { werk: h.werk } : {});
  for (const t of tracks) {
    const id = spurId(t.nr);
    if (!id) throw new BefehlFehler('argument_ungueltig', `${where(t)}: the machine has no such track`);
    const m = t.preset ? PRESET.exec(t.preset) : null;
    if (t.preset) {
      if (!m) throw new BefehlFehler('argument_ungueltig', `${where(t)}: preset ${t.preset}: werk:baukasten/<name> expected`);
      const preset = store.lies('werk', 'baukasten', m[1]);
      const plan = planeAnwendung({ id: t.preset, name: preset.name, geraet: 'baukasten', ...(preset.graph ? { graph: preset.graph } : {}), werte: preset.werte,
        ...(preset.stifte ? { stifte: preset.stifte } : {}), ...(preset.modulation ? { modulation: preset.modulation } : {}) }, { art: 'spur', spur_id: id }, q);
      if (plan.weg !== 'proj') throw new BefehlFehler('argument_ungueltig', `${where(t)}: preset ${t.preset} gives no project plan`);
      run(plan.befehle);
    }
    const knobs = { ...(t.sample?.slices ? { k1: 1 } : {}), ...(t.knobs ?? {}) };
    if (Object.keys(knobs).length > 0) {
      const d = geraet(id), rb = d.name !== 'bk';
      for (const k of Object.keys(knobs)) {
        if (rb ? !RB_PARAMETER.includes(k) : !/^k([1-9]|[1-5][0-9]|6[0-4])$/.test(k))
          throw new BefehlFehler('argument_ungueltig', `${where(t)}: knob ${k} does not exist on this instrument`);
      }
      run([{ befehl: 'spur_aendern', spur_id: id,
        geraet: { ...d, ...(rb ? { name: 'rb338' } : {}), parameter: { ...(d.parameter as Record<string, number> | undefined), ...knobs } } }]);
    }
    // the graph's `anfang` knobs (Velocity) are not turned on here: the levels of a box were set without them; its author names the knob to use it
  }
  // strips: all at once; a stage or return that does not fit is left out field by field, the rest lands
  const strip = (target: KanalZiel, values: Record<string, unknown> | undefined, name: string): void => {
    if (!values || Object.keys(values).length === 0) return;
    const tryOne = (v: Record<string, unknown>): boolean => {
      try {
        const plan = kanalPlan(q, platz, target, v, h.kontext);
        run(plan.befehle);
        for (const f of plan.abgelehnt) leftOut.push(`${name} ${f}`);
        return true;
      } catch (e) {
        if (e instanceof BefehlFehler && FULL.includes(e.grund)) return false;
        throw e;
      }
    };
    if (tryOne(values)) return;
    for (const [k, v] of Object.entries(values)) if (!tryOne({ [k]: v })) leftOut.push(`${name} ${k}`);
  };
  for (const t of tracks) strip(t.nr, t.strip, `track ${t.nr}`);
  strip('master', box.box_strip, 'master');
  for (const pat of [...box.patterns].sort((a, b) => a.slot - b.slot)) {
    const r = maschinenTextBefehle(q, platz, pat.text);
    if (!Array.isArray(r)) throw new BefehlFehler(r.grund, `${box.name}: pattern ${pat.slot}: ${r.text}`);
    run(r as Record<string, unknown>[]);
  }
  return { befehle, projekt: q, leftOut };
}

/** A workbench module project holding one box: the machine at place 1, its tempo and a loop over the first pattern. `klaenge`: the sample graphs of
 *  a takt16 (its kit, cut before). */
export function boxProject(leer: Projekt, box: Box, h: BoxHost, klaenge?: string[]): { projekt: Projekt; leftOut: string[] } {
  const typ = box.typ ?? 'frei';
  let p = fuehreListeAus(leer, [...(box.bpm ? [{ befehl: 'tempo_setzen', bpm: box.bpm }] : []),
    { befehl: 'maschine_neu', platz: 1, typ, ...(typ === 'takt16' && klaenge ? { klaenge } : {}) }], h.kontext).projekt;
  const r = boxCommands(p, 1, box, h);
  p = r.projekt;
  const z = maschineAm(p, 1)?.spuren.map((s) => s.mzellen?.[0]).find(Boolean);
  const bars = Math.max(1, Math.ceil((z?.laenge_beats ?? 4) / 4 - 1e-9));
  p = fuehreListeAus(p, [{ befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: bars * 4 }], h.kontext).projekt;
  return { projekt: p, leftOut: r.leftOut };
}
