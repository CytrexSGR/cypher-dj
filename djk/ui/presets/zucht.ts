// Breeding: new presets of an instrument graph from the ones the human kept on the listening bench. Parents are the presets with a current verdict
// "behalten"; the program preset_breed (djk/instruments/modular_dsp, src/bin/preset_breed.rs) crosses their knobs, renders every child and leaves out what is
// broken or too close to a sound that exists. The children go on the bench as drafts, so only the human's key 1 puts one into the library.
//
// Not a parent: a preset with movement of its own (its knobs are set for the moving sound), anything not heard, and a preset whose children were thrown
// out more often than kept (resting()). Presets that are no parents still count as existing sounds. A drum graph is judged on a strike per sound of its kit, not on a held note (the order says `drums`). Samplers are left out. One run
// at a time.
//
// The kept Surge presets (device `surge`, one pot whatever their role) are bred the same way under the graph name `surge`, by another program
// (surge_breed.ts, D31).
//
// Effects (effect_breed.ts: eq, komp, saett and the effect graphs) are bred too, judged against the dry signal. Most have only a handful of kept
// presets: below ELTERN_MIN one kept preset is varied instead of two being crossed, and the answer and the page say so.
import fs from 'node:fs';
import path from 'node:path';
import { graphenOrdner as standardOrdner, ladePanel, listeGraphen, reglerVonGraph, vorgabenVon, type GraphEintrag } from '../graphs.ts';
import { lasse, presetBreedPfad } from '../wave/programme.ts';
import { WaveFehler } from '../wave/model.ts';
import { PresetFehler, type Preset } from './model.ts';
import { klangHash, type HoerbankUrteile } from './hoerbank_urteile.ts';
import type { EntwurfAufnahme, EntwurfEingabe, EntwurfLager } from './hoerbank_entwuerfe.ts';
import type { PresetSpeicher } from './store.ts';
import { breedSurge, surgeBreeder, SURGE_TITLE, type SurgeBreeder, type SurgeShort } from './surge_breed.ts';
import { SURGE_GERAET } from './surge_state.ts';
import { breedEffect, istEffectPlugin, EFFECT_PLUGINS, STARTER_WAVS, type EffectBreeder, type EffectOrder, type EffectResult } from './effect_breed.ts';
import { geraetVon } from './devices.ts';

export const ELTERN_MIN = 8;      // fewer give no usable range of what is kept, and children that sound like their parents
export const ZUCHT_VORGABE = 8, ZUCHT_MAX = 24;
export const BREED_KILL_MS = 240_000;   // below the five minutes after which a client gives up; a run of 24 on a busy computer needs two
/** The program is told to answer this long before it is killed, with the children it has finished: a heavy synth does not lose its run. */
const BREED_LIMIT_MS = BREED_KILL_MS - 20_000;
const OHNE_KATEGORIE = ['host', 'sampler'];

export interface ZuchtAuftrag { graph: string; root: string | null; drums?: true; note: number; count: number; seed: number; threads: number; limit_ms: number; knobs: number[]; groups: number[][]; volume: number | null; parents: Satz[]; known: Satz[] }
interface Satz { knobs: number[]; pins?: number[][] }
// strikes: the sounds of the kit a drum run struck; timed_out: the time limit ended the run, the children are those finished by then
export interface ZuchtErgebnis { children: { a: number; b: number; near: number; pins_of: number; distance: number; lufs: number; chord_db: number; values: number[] }[]; tried: number; clean: number; min_distance: number; strikes?: number; timed_out?: boolean }
export interface ZuchtOptionen {
  speicher: PresetSpeicher; urteile: HoerbankUrteile; lager: EntwurfLager; graphenOrdner?: string;
  graphen?: () => readonly Pick<GraphEintrag, 'name' | 'art' | 'kategorie' | 'anzeige' | 'verborgen' | 'titel'>[];
  klingt?: () => boolean;                                      // a live set runs: breed on fewer cores
  laufe?: (a: ZuchtAuftrag) => Promise<ZuchtErgebnis>;         // tests replace the program
  surgeBreeder?: SurgeBreeder;                                 // tests replace the Surge program
  effectBreeder?: EffectBreeder;                               // tests replace the program for an effect order
  starterWavOrdner?: string;                                   // the starter loops as audio, material of an effect run
}
export interface ZuchtBericht { graph: string; eltern: number; probiert: number; sauber: number; entwuerfe: EntwurfAufnahme; short?: SurgeShort; weise?: 'cross' | 'vary' }
// bereit: can be bred now; fx: an effect; vary: too few kept presets to cross, one of them is varied
export interface ZuchtZeile { graph: string; titel: string; eltern: number; bereit: boolean; fx?: true; vary?: true }

const starte = async (a: ZuchtAuftrag | EffectOrder): Promise<unknown> =>
  JSON.parse((await lasse('preset_breed', presetBreedPfad(), [], Buffer.from(JSON.stringify(a)), BREED_KILL_MS)).toString('utf8'));
const programm = async (a: ZuchtAuftrag): Promise<ZuchtErgebnis> => await starte(a) as ZuchtErgebnis;
const effectProgramm: EffectBreeder = async (a) => {
  try { return await starte(a) as EffectResult; } catch (e) {
    // a program from before effects reads the order as an instrument order and stops at the first field it misses
    if (e instanceof WaveFehler && e.text.includes('knobs: a list expected')) return { effect: false } as unknown as EffectResult;
    throw e;
  }
};
// an insert skips "extsc": such a compressor preset ducks itself on a channel and is no parent
const onInsert = (p: Preset): boolean => (p.werte as Record<string, unknown>).extsc !== true;

/** What a child says about its parents: the text zuechte() and effect_breed.ts give it. */
const BRED = /^Bred from (.+?)(?: and (.+?))?\.(?:\s|$)/;
/** The names of the presets that rest: at least two of their children were discarded, and more discarded than kept. */
export function resting(children: readonly { text: string; urteil: string | null }[]): Set<string> {
  const score = new Map<string, { kept: number; out: number }>();
  for (const c of children) {
    if (c.urteil !== 'behalten' && c.urteil !== 'verwerfen') continue;
    const m = BRED.exec(c.text);
    for (const name of new Set(m ? [m[1], m[2]].filter((x): x is string => x !== undefined) : [])) {
      const z = score.get(name) ?? { kept: 0, out: 0 };
      if (c.urteil === 'behalten') z.kept++; else z.out++;
      score.set(name, z);
    }
  }
  return new Set([...score].filter(([, z]) => z.out >= 2 && z.out > z.kept).map(([name]) => name));
}

// at most 20 characters, cut between words: two halves and a number stay below the 48 characters of a file name
const kurz = (s: string): string => (s.length <= 20 ? s : (/^(.{4,20})\s/.exec(s)?.[1] ?? s.slice(0, 20)).trim());
const teile = (name: string): string[] => name.split(' x ').map((s) => kurz(s.replace(/ \d+$/, '').trim())).filter(Boolean);
/** The name of a cross: the first name of each parent ("Dust x Glass 2" gives "Dust"), so that later generations stay readable; where both start alike, the other half. */
export function kreuzName(a: string, b: string): string {
  const x = teile(a), y = teile(b);
  for (const p of x) for (const q of y) if (p.toLowerCase() !== q.toLowerCase()) return `${p} x ${q}`;
  return `${x[0] ?? 'Bred'} Variation`;
}

/** The knob groups of the panel (one per section, by knob number) and its volume knob; drum panels name theirs "Master level", "Master" or OUT "Level". */
export function gruppenVon(panel: Record<string, unknown> | null | undefined, drums = false): { gruppen: number[][]; volume: number | null } {
  const gruppen: number[][] = [];
  let volume: number | null = null;
  for (const s of (Array.isArray(panel?.sections) ? panel.sections : []) as { title?: unknown; controls?: { label?: unknown; bind?: { param?: unknown } }[] }[]) {
    const g: number[] = [];
    for (const c of s.controls ?? []) {
      const nr = Number(/^k(\d+)$/.exec(String(c.bind?.param ?? ''))?.[1] ?? 0);
      if (!nr) continue;
      g.push(nr);
      const master = drums && (c.label === 'Master level' || (c.label === 'Master' && s.title === 'MASTER') || (c.label === 'Level' && s.title === 'OUT'));
      if (volume === null && (master || c.label === 'Volume' || (c.label === 'Level' && s.title === 'OUTPUT'))) volume = nr;
    }
    if (g.length) gruppen.push(g);
  }
  return { gruppen, volume };
}

export class Zucht {
  private readonly o: ZuchtOptionen;
  private laeuft = false;
  constructor(o: ZuchtOptionen) { this.o = o; }

  private ordner(): string { return this.o.graphenOrdner ?? standardOrdner(); }
  private instrumente(): { name: string; titel: string; named: boolean; drums: boolean }[] {
    return (this.o.graphen?.() ?? listeGraphen(this.ordner()).graphen).filter((g) => g.art === 'instrument' && g.verborgen !== true && !OHNE_KATEGORIE.includes(g.kategorie ?? ''))
      .map((g) => ({ name: g.name, titel: g.titel ?? g.anzeige ?? g.name, named: g.titel !== undefined || g.anzeige !== undefined, drums: g.kategorie === 'drums' }));
  }
  /** Every readable preset of a device in the library (Baukasten or Surge), with whether it is a parent. */
  private bestand(geraet = 'baukasten'): { p: Preset; origin: 'werk' | 'nutzer'; urteil: string | null; elter: boolean }[] {
    const aus: { p: Preset; origin: 'werk' | 'nutzer'; urteil: string | null; elter: boolean }[] = [];
    for (const e of this.o.speicher.liste({ geraet, verworfene: true })) {
      if (e.fehler !== undefined) continue;
      try {
        const p = this.o.speicher.lies(e.herkunft, e.geraet, e.slug);
        const urteil = this.o.urteile.aktuell(`${e.herkunft}:${e.geraet}/${e.slug}`, klangHash(p))?.urteil ?? null;
        aus.push({ p, origin: e.herkunft, urteil, elter: !p.modulation && urteil === 'behalten' });
      } catch { /* a damaged file is neither a parent nor a sound */ }
    }
    return aus;
  }

  /** The parents of a run: `eltern` without the resting ones, as long as enough stay to cross (a small pot is not refused because of it). */
  private withoutResting(eltern: Preset[], alle: { p: Preset; urteil: string | null }[], graph: string): Preset[] {
    const drafts = this.o.lager.liste().filter((e) => e.fehler === undefined && (e.graph === graph || e.geraet === graph)).flatMap((e) => {
      try { const p = this.o.lager.speicher.lies('nutzer', e.geraet, e.slug) as Preset; return [{ text: p.beschreibung.text, urteil: this.o.urteile.aktuell(`entwurf:${e.geraet}/${e.slug}`, klangHash(p))?.urteil ?? null }]; }
      catch { return []; }
    });
    const rest = resting([...alle.map((x) => ({ text: x.p.beschreibung.text, urteil: x.urteil })), ...drafts]);
    const active = eltern.filter((p) => !rest.has(p.name));
    return active.length >= ELTERN_MIN ? active : eltern;
  }

  // the name on the front panel, for a graph without a display name of its own
  private titel(name: string): string { const t = ladePanel(name, this.ordner())?.panel?.title; return typeof t === 'string' && t.trim() ? t.trim().slice(0, 40) : name; }

  private effectGraphs(): { name: string; anzeige?: string; titel?: string }[] {
    return (this.o.graphen?.() ?? listeGraphen(this.ordner()).graphen).filter((g) => g.art === 'effekt' && g.verborgen !== true && !OHNE_KATEGORIE.includes(g.kategorie ?? ''));
  }

  /** The effects with kept presets. One is enough: with fewer than ELTERN_MIN it is varied instead of crossed. */
  private effects(): ZuchtZeile[] {
    const kept = new Map<string, number>(), count = (k: string): void => { kept.set(k, (kept.get(k) ?? 0) + 1); };
    for (const g of EFFECT_PLUGINS) for (const { p, elter } of this.bestand(g)) if (elter && onInsert(p)) count(g);
    for (const { p, elter } of this.bestand()) if (elter && p.graph) count(p.graph);
    const zeile = (graph: string, titel: string): ZuchtZeile => {
      const n = kept.get(graph) ?? 0;
      return { graph, titel, eltern: n, bereit: true, fx: true, ...(n < ELTERN_MIN ? { vary: true as const } : {}) };
    };
    const all = [...EFFECT_PLUGINS.filter((g) => kept.has(g)).map((g) => zeile(g, geraetVon(g)?.titel ?? g)),
      ...this.effectGraphs().filter((g) => kept.has(g.name)).map((g) => zeile(g.name, g.titel ?? g.anzeige ?? this.titel(g.name)))];
    // a host effect and a graph may carry one title: the graph name tells them apart
    const twice = new Set(all.map((z) => z.titel).filter((t, i, l) => l.indexOf(t) !== i));
    return all.map((z) => (twice.has(z.titel) ? { ...z, titel: `${z.titel} (${z.graph})` } : z)).sort((a, b) => b.eltern - a.eltern || (a.titel < b.titel ? -1 : 1));
  }

  /** The instruments that can be bred, most parents first, and those that still lack some; behind them the effects. */
  liste(): ZuchtZeile[] {
    const zahl = new Map<string, number>();
    for (const { p, elter } of this.bestand()) if (elter && p.graph) zahl.set(p.graph, (zahl.get(p.graph) ?? 0) + 1);
    const aus = this.instrumente().filter((g) => zahl.has(g.name)).map((g) => ({ graph: g.name, titel: g.named ? g.titel : this.titel(g.name), eltern: zahl.get(g.name) ?? 0, bereit: (zahl.get(g.name) ?? 0) >= ELTERN_MIN }));
    const surge = this.bestand(SURGE_GERAET).filter((x) => x.elter).length;
    if (surge > 0) aus.push({ graph: SURGE_GERAET, titel: SURGE_TITLE, eltern: surge, bereit: surge >= ELTERN_MIN });
    return [...aus.sort((a, b) => b.eltern - a.eltern || (a.titel < b.titel ? -1 : 1)), ...this.effects()];
  }

  private async effect(graph: string, anzahl: number, saat: number): Promise<ZuchtBericht> {
    const plugin = istEffectPlugin(graph);
    const alle = plugin ? this.bestand(graph) : this.bestand().filter((x) => x.p.graph === graph);
    const parent = (x: { p: Preset; elter: boolean }): boolean => x.elter && onInsert(x.p);
    const eltern = this.withoutResting(alle.filter(parent).map((x) => x.p), alle, graph);
    if (!eltern.length) throw new PresetFehler(409, 'zu_wenig_eltern', `breeding '${graph}' needs one kept preset, there is none: keep one on the listening bench first`);
    if (this.laeuft) throw new PresetFehler(409, 'zucht_laeuft', 'a breeding run is already going: wait until it is done');
    this.laeuft = true;
    try {
      const entwuerfe = this.o.lager.liste().filter((e) => e.fehler === undefined && (plugin ? e.geraet === graph : e.graph === graph))
        .flatMap((e) => { try { return [this.o.lager.speicher.lies('nutzer', e.geraet, e.slug) as Preset]; } catch { return []; } });
      const r = await breedEffect({ speicher: this.o.speicher, lager: this.o.lager, run: this.o.effectBreeder ?? effectProgramm, graphenOrdner: this.ordner(), starterWavOrdner: this.o.starterWavOrdner ?? STARTER_WAVS },
        { target: graph, parents: eltern, known: [...alle.filter((x) => !eltern.includes(x.p)).map((x) => x.p), ...entwuerfe].filter((p) => !p.modulation), vary: eltern.length < ELTERN_MIN,
          count: anzahl, seed: saat, threads: this.o.klingt?.() ? 2 : 4, limit_ms: BREED_LIMIT_MS, name: kreuzName });
      return { graph, ...r };
    } catch (e) {
      if (e instanceof WaveFehler) throw new PresetFehler(e.code, e.grund, e.text);
      throw e;
    } finally { this.laeuft = false; }
  }

  private genug(graph: string, eltern: number): void {
    if (eltern < ELTERN_MIN) throw new PresetFehler(409, 'zu_wenig_eltern', `breeding '${graph}' needs ${ELTERN_MIN} kept presets, there are ${eltern}: keep more of them on the listening bench first`);
    if (this.laeuft) throw new PresetFehler(409, 'zucht_laeuft', 'a breeding run is already going: wait until it is done');
  }

  private async surge(anzahl: number, saat: number): Promise<ZuchtBericht> {
    const alle = this.bestand(SURGE_GERAET).map((x) => ({ origin: x.origin, preset: x.p, elter: x.elter }));
    const eltern = alle.filter((x) => x.elter);
    this.genug(SURGE_GERAET, eltern.length);
    this.laeuft = true;
    try {
      const r = await breedSurge({ speicher: this.o.speicher, lager: this.o.lager, run: this.o.surgeBreeder ?? surgeBreeder, threads: this.o.klingt?.() ? 2 : 4 },
        eltern, alle.filter((x) => !x.elter), { count: anzahl, seed: saat, name: kreuzName });
      return { graph: SURGE_GERAET, ...r };
    } finally { this.laeuft = false; }
  }

  async zuechte(d: { graph?: unknown; anzahl?: unknown; saat?: unknown }): Promise<ZuchtBericht> {
    const graph = typeof d.graph === 'string' ? d.graph : '';
    const anzahl = d.anzahl ?? ZUCHT_VORGABE, saat = d.saat ?? Date.now() % 2 ** 32;
    if (typeof anzahl !== 'number' || !Number.isInteger(anzahl) || anzahl < 1 || anzahl > ZUCHT_MAX) throw new PresetFehler(400, 'anzahl_ungueltig', `anzahl must be a whole number from 1 to ${ZUCHT_MAX}`);
    if (typeof saat !== 'number' || !Number.isInteger(saat) || saat < 0 || saat > Number.MAX_SAFE_INTEGER) throw new PresetFehler(400, 'saat_ungueltig', 'saat must be a whole number from 0');
    if (graph === SURGE_GERAET) return this.surge(anzahl, saat);
    if (istEffectPlugin(graph) || this.effectGraphs().some((g) => g.name === graph)) return this.effect(graph, anzahl, saat);
    const regler = reglerVonGraph(graph, this.ordner()), vorgaben = vorgabenVon(graph, this.ordner());
    if (!regler || !vorgaben) throw new PresetFehler(404, 'graph_unbekannt', `the graph '${graph.slice(0, 40)}' is not installed`);
    const instrument = this.instrumente().find((g) => g.name === graph);
    if (!instrument) throw new PresetFehler(409, 'zucht_ungeeignet', `'${graph}' cannot be bred: only instruments that play notes or drums and effects that can be heard on the bench, no samplers`);
    const drums = instrument.drums;
    const alle = this.bestand().filter((x) => x.p.graph === graph);
    const eltern = this.withoutResting(alle.filter((x) => x.elter).map((x) => x.p), alle, graph);
    this.genug(graph, eltern.length);
    this.laeuft = true;
    try {
      const knobs = Object.keys(regler).map(Number).sort((a, b) => a - b);
      const satz = (p: Preset): Satz => ({ knobs: knobs.map((nr) => { const v = (p.werte as Record<string, unknown>)[`knob${nr}`]; return typeof v === 'number' ? v : vorgaben[nr - 1]; }), ...(p.stifte ? { pins: p.stifte as unknown as number[][] } : {}) });
      const { gruppen, volume } = gruppenVon(ladePanel(graph, this.ordner())?.panel, drums);
      const proben = path.join(this.ordner(), 'samples');
      const entwuerfe = this.o.lager.liste().filter((e) => e.fehler === undefined && e.graph === graph).flatMap((e) => { try { return [this.o.lager.speicher.lies('nutzer', e.geraet, e.slug) as Preset]; } catch { return []; } });
      const auftrag: ZuchtAuftrag = { graph: path.join(this.ordner(), `${graph}.json`), root: fs.existsSync(proben) ? proben : null, ...(drums ? { drums: true as const } : {}),
        note: eltern.filter((p) => p.beschreibung.art === 'bass').length > eltern.length / 2 ? 36 : 48, count: anzahl, seed: saat, threads: this.o.klingt?.() ? 2 : 4, limit_ms: BREED_LIMIT_MS,
        knobs, groups: gruppen, volume, parents: eltern.map(satz), known: [...alle.filter((x) => !eltern.includes(x.p) && !x.p.modulation).map((x) => x.p), ...entwuerfe.filter((p) => !p.modulation)].map(satz) };
      const r = await (this.o.laufe ?? programm)(auftrag);
      // an installed program from before drums ignores the word and judges a kit on one held note: its children are not believed
      if (drums && !r.strikes) throw new PresetFehler(503, 'preset_breed_alt', 'the installed preset_breed cannot breed drums yet: build it again with djk/instruments/install.sh preset_breed');
      const namen = new Set(alle.map((x) => x.p.name.toLowerCase()));
      const neu: EntwurfEingabe[] = r.children.map((k) => {
        const x = eltern[k.a], y = eltern[k.b], stifte = eltern[k.pins_of].stifte;
        const basis = kreuzName(x.name, y.name);
        let name = basis;
        for (let i = 2; namen.has(name.toLowerCase()); i++) name = `${basis} ${i}`;
        namen.add(name.toLowerCase());
        return { name, graph, werte: Object.fromEntries(knobs.map((nr, i) => [`knob${nr}`, k.values[i]])), ...(stifte ? { stifte } : {}),
          beschreibung: { ...eltern[k.near].beschreibung, text: `Bred from ${x.name} and ${y.name}.` }, tags: [graph, 'bred'], notiz: '' };
      });
      return { graph, eltern: eltern.length, probiert: r.tried, sauber: r.clean, ...(r.timed_out ? { short: 'time' as const } : {}), entwuerfe: neu.length ? this.o.lager.nimmAuf(neu) : { angelegt: [], doppelt: [], abgelehnt: [] } };
    } catch (e) {
      if (e instanceof WaveFehler) throw new PresetFehler(e.code, e.grund, e.text);
      throw e;
    } finally { this.laeuft = false; }
  }
}
