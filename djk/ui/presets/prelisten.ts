// Preset preview, render service (browser plan 6, B14): a preset becomes a throwaway project (an instrument: one track and a two-bar clip of a
// starter phrase; an effect: one audio track with a starter loop as a clip and the effect as an insert, on the listening bench a two-sided file of
// dry and wet, effect_preview.ts; the preset applied through the same plan the PRESETS page uses), rendered offline by rendereProjektDatei (nice 19) and cached as
// <cache>/<key>.wav plus a sidecar <key>.json. Renders run one at a time with at most one waiting behind them: a newer request replaces the
// waiting one (it is refused 409 ueberholt), a request for a key that is already rendering or waiting joins it. Every render is capped (limitMs)
// and killed beyond it. The finished WAV is normalised to a common loudness (RMS -18 dBFS, peak at most -1 dBFS; the gain is in the sidecar).
// The key comes from prelisten_source.ts (sound, graph file, phrase, loops.json, renderer build, version). Nothing outside the cache folder is written.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { findeGraph, graphHash } from '../graphs.ts';
import { renderProgramm } from '../paths.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { deckle } from '../project/cache_deckel.ts';
import { neuesProjekt, type Projekt } from '../project/model.ts';
import { rendereProjektDatei, RenderDateiFehler, rmsDb } from '../project/render_file.ts';
import { planeAnwendung } from './apply.ts';
import { PresetFehler } from './model.ts';
import { BANK_ID, PRESET_ID } from './preset_id.ts';
import { effektEingang, phraseFuer, rolleVon, transponiereFuer, vorhoerSchluessel, type LoopsDatei, type Phrase, type Rolle } from './prelisten_source.ts';
import { genreVon, hoerbankPhrase, istTonRolle } from './hoerbank_phrasen.ts';
import { kitNotes, kitPhrase } from './hoerbank_kit.ts';
import { hebeLautheit, normalisiereLautheit, TP_MAX_DBTP, ZIEL_LUFS, type Messe } from './hoerbank_loudness.ts';
import { EFFECT_BEATS, EFFECT_BPM, EFFECT_VERSION, LOOP_FRAMES, GUARD_FRAMES, MATERIALS, materialFor, tile, floatData, writeFloatWav, scaled, levels, matchGains, twoSided, closeSeam, SEAM_BEATS, type EffectInfo, type Material } from './effect_preview.ts';
import { messeLautheit } from '../project/loudness.ts';
import { kanonisch, sha256 } from './vocabulary.ts';
import { klangVon } from './prelisten_source.ts';
import { surgePhrase, surgeRenderer, surgeStand, SURGE_BANK_HEBUNG_DB, type SurgeRenderer } from './surge_render.ts';
import { SURGE_GERAET } from './surge_state.ts';
import type { PresetSpeicher } from './store.ts';
import type { Herkunft } from './model.ts';

export const PRESET_VORHOER_DECKEL = 200 * 1024 ** 2;
export const BANK_DECKEL = 2 * 1024 ** 3;   // the Hoerbank keeps hundreds of 3 MB phrases: its own folder and cap, so the library cache is not squeezed
const SPUR_NAME = 'preview';
// The throwaway project writes the preset id into its device and the project command check knows register ids only: a draft of the bench
// ("entwurf:") is heard as if it were a user preset of the same device and slug.
const registerId = (id: string): string => id.replace(/^entwurf:/, 'nutzer:');
const BEATS = 8;

export type VorhoerGrund = 'preset_unbekannt' | 'preset_unlesbar' | 'vorhoeren_nicht_moeglich' | 'graph_fehlt' | 'vorhoeren_stumm' | 'starter_fehlt' | 'ueberholt' | 'render_fehlt' | 'render_fehlgeschlagen';
export class PresetVorhoerFehler extends Error {
  readonly code: 404 | 409 | 422 | 503; readonly grund: VorhoerGrund; readonly text: string;
  constructor(code: PresetVorhoerFehler['code'], grund: VorhoerGrund, text: string) { super(grund); this.code = code; this.grund = grund; this.text = text; }
}

/** bpm, takte, genre, lufs_i and true_peak_dbtp are set for a Hoerbank preview (vorhoer(id, { bank: true })); effect for the bench preview of an effect */
export interface VorhoerErgebnis { schluessel: string; datei: string; aus_cache: boolean; dauer_s: number; spitze_db: number; rms_db: number; render_ms: number;
  bpm?: number; takte?: number; genre?: string; lufs_i?: number | null; true_peak_dbtp?: number | null; effect?: EffectInfo }
export interface VorhoererOptionen {
  speicher: PresetSpeicher; cacheOrdner: string; loopsDatei: string; starterWavOrdner: string; graphenOrdner: string; kitOrdner: string;
  render?: typeof rendereProjektDatei; deckel?: number; limitMs?: number; rendererVersion?: () => string; log?: (z: Record<string, unknown>) => void;
  entwuerfe?: PresetSpeicher;   // the Hoerbank's draft store: only a bank preview may name a draft (entwurf:<device>/<slug>)
  messe?: Messe; ffmpeg?: string[];   // Hoerbank previews: the loudness meter (default ffmpeg ebur128) and the ffmpeg command
  surge?: SurgeRenderer; surgeStand?: () => string;   // the offline Surge renderer and its build stamp (surge_render.ts); tests replace both
}
interface Seite { schluessel?: string; gain_db?: number; id: string; rolle: string | null; loop: string; dauer_s: number; spitze_db: number; rms_db: number; render_ms: number; erzeugt: string;
  bpm?: number; takte?: number; genre?: string; lufs_i?: number | null; true_peak_dbtp?: number | null; effect?: EffectInfo }
/** The material of a two-sided effect preview: its id, its table row, the hash of what it is made of, and the factory preset that plays it (none: a starter loop). */
interface EffectMaterial { id: string; def: Material; key: string; preset?: ReturnType<PresetSpeicher['lies']> }

const STUMM_DB = -70;
export const ZIEL_RMS_DB = -18, SPITZE_MAX_DB = -1, GAIN_MAX_DB = 30;
const LIMIT_MS = 20_000;
/** the plugin effects that can be heard (they have an insert); their drafts go on the bench too (hoerbank_entwuerfe.ts) */
export const EFFEKT_GERAETE = ['eq', 'komp', 'saett'];
const STARTER_FEHLT = 'the starter loops are not installed yet; run djk-starter once';
interface Plan { id: string; schluessel: string; preset: ReturnType<PresetSpeicher['lies']>; rolle: Rolle | null; loops: LoopsDatei; loop: string; herkunft: Herkunft | 'entwurf'; bank: boolean; phrase: Phrase | null; genre?: string; linear?: boolean; effect?: EffectMaterial }
export interface StarterWav { daten: Buffer; frames: number }

// A starter loop WAV as djk-starter writes it: 32-bit float, stereo, 48 kHz. Anything else (or a truncated file) is null.
export function leseStarterWav(datei: string): StarterWav | null {
  let b: Buffer;
  try { b = fs.readFileSync(datei); } catch { return null; }
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
  let fmtOk = false;
  for (let o = 12; o + 8 <= b.length;) {
    const id = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4), k = o + 8;
    if (id === 'fmt ' && k + 16 <= b.length) {
      const tag = b.readUInt16LE(k);
      fmtOk = (tag === 3 || tag === 0xfffe) && b.readUInt16LE(k + 2) === 2 && b.readUInt32LE(k + 4) === 48000 && b.readUInt16LE(k + 14) === 32;
    } else if (id === 'data') {
      if (!fmtOk || k + n > b.length || n < 8) return null;
      const daten = b.subarray(k, k + n - (n % 8));
      return { daten, frames: daten.length / 8 };
    }
    o = k + n + (n % 2);
  }
  return null;
}

// 32-bit float WAV: the chunk layout read from the head of the file, null when it is anything else or the data chunk reaches past the end
function wavDaten(b: Buffer, gesamt: number): { daten: number; n: number; kanaele: number } | null {
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
  let ok = false, kanaele = 1;
  for (let o = 12; o + 8 <= b.length;) {
    const id = b.toString('latin1', o, o + 4), n = b.readUInt32LE(o + 4), k = o + 8;
    if (id === 'fmt ' && k + 16 <= b.length) { ok = b.readUInt16LE(k) === 3 && b.readUInt16LE(k + 14) === 32; kanaele = Math.max(1, b.readUInt16LE(k + 2)); }
    else if (id === 'data') return ok && n >= 8 && k + n <= gesamt ? { daten: k, n, kanaele } : null;
    o = k + n + (n % 2);
  }
  return null;
}
// An intact cached WAV: a float WAV whose data chunk lies fully inside the file and matches the length in the sidecar (to the frame, 100 frames of rounding),
// has no NaN or infinite sample, and is not all zero when the sidecar says it was audible.
function wavHeil(datei: string, dauerS: number, hoerbar: boolean): boolean {
  try {
    const b = fs.readFileSync(datei);
    const w = wavDaten(b, b.length);
    if (!w) return false;
    if (Math.abs(w.n / (4 * w.kanaele) - dauerS * 48000) > 100) return false;
    let summe = 0;
    for (let i = 0, n = Math.floor(w.n / 4); i < n; i++) { const x = b.readFloatLE(w.daten + i * 4); if (!Number.isFinite(x)) return false; summe += Math.abs(x); }
    return !hoerbar || summe > 0;
  } catch { return false; }
}

/** Scales the 32-bit float WAV in place to RMS ZIEL_RMS_DB with the peak at most SPITZE_MAX_DB (gain capped at GAIN_MAX_DB). null when it is not such a file. */
export function normalisiere(datei: string): { gain_db: number; rms_db: number; spitze_db: number } | null {
  let b: Buffer;
  try { b = fs.readFileSync(datei); } catch { return null; }
  const w = wavDaten(b, b.length);
  if (!w) return null;
  const n = Math.floor(w.n / 4);
  let s = 0, spitze = 0;
  for (let i = 0; i < n; i++) { const x = b.readFloatLE(w.daten + i * 4); s += x * x; const a = Math.abs(x); if (a > spitze) spitze = a; }
  if (!(s > 0)) return null;
  const rms = 20 * Math.log10(Math.sqrt(s / n)), pk = 20 * Math.log10(spitze);
  const gain = Math.min(GAIN_MAX_DB, ZIEL_RMS_DB - rms, SPITZE_MAX_DB - pk);
  const f = 10 ** (gain / 20);
  for (let i = 0; i < n; i++) b.writeFloatLE(b.readFloatLE(w.daten + i * 4) * f, w.daten + i * 4);
  fs.writeFileSync(datei, b);
  const r2 = (x: number): number => Math.round(x * 100) / 100;
  return { gain_db: r2(gain), rms_db: r2(rms + gain), spitze_db: r2(pk + gain) };
}
// the Hoerbank fields of a sidecar (absent for a library preview)
const bankFelder = (s: Seite): Partial<VorhoerErgebnis> => ({ ...(s.bpm !== undefined ? { bpm: s.bpm } : {}), ...(s.takte !== undefined ? { takte: s.takte } : {}),
  ...(s.genre !== undefined ? { genre: s.genre } : {}), ...(s.lufs_i !== undefined ? { lufs_i: s.lufs_i } : {}), ...(s.true_peak_dbtp !== undefined ? { true_peak_dbtp: s.true_peak_dbtp } : {}),
  ...(s.effect !== undefined ? { effect: s.effect } : {}) });
const SCHLUESSEL_WAV = /^[0-9a-f]{64}\.wav$/;

export class PresetVorhoerer {
  private readonly o: VorhoererOptionen;
  private readonly render: typeof rendereProjektDatei;
  private readonly imFlug = new Map<string, Promise<VorhoerErgebnis>>();
  private laeuft = false;
  private wartend: { plan: Plan; ok: (r: VorhoerErgebnis) => void; nein: (e: unknown) => void } | null = null;
  private loopsStand: { mtime: number; size: number; loops: LoopsDatei; hash: string } | null = null;

  constructor(o: VorhoererOptionen) {
    this.o = o; this.render = o.render ?? rendereProjektDatei;
    try { fs.rmSync(path.join(o.cacheOrdner, 'arbeit'), { recursive: true, force: true }); } catch { /* work folders of an earlier run: best effort */ }
  }

  /** A second service on the same inputs with its own cache folder and cap (the Hoerbank's: renders run there, never in the library's single-flight queue). */
  fuerBank(deckel = BANK_DECKEL, entwuerfe?: PresetSpeicher): PresetVorhoerer {
    return new PresetVorhoerer({ ...this.o, cacheOrdner: path.join(this.o.cacheOrdner, 'bank'), deckel, ...(entwuerfe ? { entwuerfe } : {}) });
  }

  private log(z: Record<string, unknown>): void { try { this.o.log?.(z); } catch { /* a logger never breaks a preview */ } }
  private datei(key: string): string { return path.join(this.o.cacheOrdner, `${key}.wav`); }
  private seite(key: string): string { return path.join(this.o.cacheOrdner, `${key}.json`); }

  /** Whether presets of this device can be heard on their own at all (see plane()). */
  audible(device: string): boolean { return device === 'baukasten' || device === 'rb338' || device === SURGE_GERAET || EFFEKT_GERAETE.includes(device); }

  /** Throws the refusal a preview of this preset would get before any render (unknown, damaged, hall, graph or starter missing); changes nothing. */
  pruefe(id: string): void { this.plane(id, id.startsWith('entwurf:')); }

  /** bank: the Hoerbank preview (genre phrase of 4 or 8 bars, loudness matched in LUFS); without it the short library preview. The two have different cache keys. */
  async vorhoer(id: string, opt: { bank?: boolean } = {}): Promise<VorhoerErgebnis> {
    const plan = this.plane(id, opt.bank === true);
    const hit = this.ausCache(plan.schluessel);
    if (hit) return hit;
    const key = plan.schluessel;
    const laeuft = this.imFlug.get(key);
    if (laeuft) return laeuft;
    const p = new Promise<VorhoerErgebnis>((ok, nein) => {
      const e = { plan, ok, nein };
      if (!this.laeuft) return this.fahre(e);
      // one running and one waiting: the newest click takes the waiting place, the one it replaces is refused
      const alt = this.wartend;
      if (alt) { this.imFlug.delete(alt.plan.schluessel); alt.nein(new PresetVorhoerFehler(409, 'ueberholt', 'a newer preview replaced this one')); }
      this.wartend = e;
    });
    this.imFlug.set(key, p);
    const weg = (): void => { if (this.imFlug.get(key) === p) this.imFlug.delete(key); };
    p.then(weg, weg);
    return p;
  }

  private fahre(e: { plan: Plan; ok: (r: VorhoerErgebnis) => void; nein: (e: unknown) => void }): void {
    this.laeuft = true;
    this.rendere(e.plan).then(e.ok, e.nein).finally(() => {
      this.laeuft = false;
      const n = this.wartend; this.wartend = null;
      if (n) this.fahre(n);
    });
  }

  private rendererVersion(): string {
    if (this.o.rendererVersion) return this.o.rendererVersion();
    try { const st = fs.statSync(renderProgramm()); return `${st.size}-${Math.floor(st.mtimeMs)}`; } catch { return 'none'; }
  }

  // loops.json parsed once per file state (mtime and size), with its content hash
  private leseLoops(): { loops: LoopsDatei; hash: string } {
    const st = fs.statSync(this.o.loopsDatei);
    const c = this.loopsStand;
    if (c && c.mtime === st.mtimeMs && c.size === st.size) return c;
    const text = fs.readFileSync(this.o.loopsDatei, 'utf8');
    this.loopsStand = { mtime: st.mtimeMs, size: st.size, loops: JSON.parse(text) as LoopsDatei, hash: crypto.createHash('sha256').update(text).digest('hex') };
    return this.loopsStand;
  }

  // content hash of the starter WAV an effect preview plays through (a re-recorded starter loop must not replay an old preview); 'fehlt' when it is not there
  private starterHash(loop: string): string {
    try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(this.o.starterWavOrdner, `${loop}_128bpm.wav`))).digest('hex'); } catch { return 'fehlt'; }
  }

  // Everything that can be refused before a render starts. Pure reading: preset, graph folder, starter loops.
  private plane(id: string, bank = false): Plan {
    const erlaubt = bank && this.o.entwuerfe !== undefined ? BANK_ID : PRESET_ID;   // a draft can be heard on the bench only
    const m = erlaubt.test(id) ? /^(werk|nutzer|entwurf):([a-z0-9-]+)\/(.+)$/.exec(id) : null;
    if (!m) throw new PresetVorhoerFehler(404, 'preset_unbekannt', 'no such preset');
    let preset: ReturnType<PresetSpeicher['lies']>;
    try { preset = m[1] === 'entwurf' ? (this.o.entwuerfe as PresetSpeicher).lies('nutzer', m[2], m[3]) : this.o.speicher.lies(m[1] as Herkunft, m[2], m[3]); } catch (e) {
      if (e instanceof PresetFehler && e.code === 404) throw new PresetVorhoerFehler(404, 'preset_unbekannt', 'no such preset');
      if (e instanceof PresetFehler && (e.code === 409 || e.code === 400)) {
        throw new PresetVorhoerFehler(e.fehler === 'geraet_unbekannt' ? 404 : 409, e.fehler === 'geraet_unbekannt' ? 'preset_unbekannt' : 'preset_unlesbar',
          e.fehler === 'geraet_unbekannt' ? 'no such preset' : 'the preset file is damaged and cannot be previewed');
      }
      throw e;
    }
    const nichtMoeglich = (): PresetVorhoerFehler => new PresetVorhoerFehler(422, 'vorhoeren_nicht_moeglich', 'this preset cannot be previewed');
    if (preset.geraet === SURGE_GERAET) {   // D30: rendered from the state itself, no project and no graph
      let p: ReturnType<typeof surgePhrase>;
      try { p = surgePhrase(preset, () => this.leseLoops().loops); } catch { throw new PresetVorhoerFehler(503, 'starter_fehlt', 'the starter material for previews is missing'); }
      const schluessel = vorhoerSchluessel(preset, { loop: p.phrase.loop, renderer: (this.o.surgeStand ?? surgeStand)(), ...(bank ? { modus: 'bank' as const } : {}) }, null);
      return { id, schluessel, preset, rolle: rolleVon(preset), loops: [], loop: p.phrase.loop, herkunft: m[1] as Plan['herkunft'], bank, phrase: p.phrase, ...(p.genre ? { genre: p.genre } : {}) };
    }
    let graphHashe: string | null = null;
    let effekt = preset.geraet_typ === 'effekt';
    if (preset.geraet === 'baukasten') {
      const g = typeof preset.graph === 'string' ? findeGraph(preset.graph, this.o.graphenOrdner) : null;
      if (!g) throw new PresetVorhoerFehler(422, 'graph_fehlt', `the graph '${String(preset.graph)}' of this preset is not installed`);
      effekt = g.art === 'effekt';
      graphHashe = graphHash(preset.graph as string, this.o.graphenOrdner);
    }
    if (effekt) {
      // a hall preset has no apply target (kein_ziel): only the insert devices and Baukasten effect graphs can be heard
      if (preset.geraet !== 'baukasten' && !EFFEKT_GERAETE.includes(preset.geraet)) throw nichtMoeglich();
      if (bank) {   // two-sided, on the material of its kind
        const effect = this.material(materialFor(preset));
        return { id, schluessel: vorhoerSchluessel(preset, { loop: effect.id, renderer: this.rendererVersion(), starter: effect.key, kit: this.o.kitOrdner, modus: 'bank', effect: EFFECT_VERSION }, graphHashe),
          preset, rolle: null, loops: [], loop: effect.id, herkunft: m[1] as Plan['herkunft'], bank, phrase: null, effect };
      }
      const loop = effektEingang(preset).loop;
      return { id, schluessel: vorhoerSchluessel(preset, { loop, renderer: this.rendererVersion(), starter: this.starterHash(loop), kit: this.o.kitOrdner }, graphHashe), preset, rolle: null, loops: [], loop, herkunft: m[1] as Plan['herkunft'], bank, phrase: null };
    }
    const rolle = rolleVon(preset);
    if (rolle === null || (preset.geraet !== 'rb338' && preset.geraet !== 'baukasten')) throw nichtMoeglich();
    let loops: LoopsDatei, loopsHash: string;
    try { ({ loops, hash: loopsHash } = this.leseLoops()); } catch {
      throw new PresetVorhoerFehler(503, 'starter_fehlt', 'the starter material for previews is missing');
    }
    let loop: string, phrase: Phrase | null = null, genre: string | undefined;
    const kit = bank && preset.geraet === 'baukasten' ? this.kit(preset.graph as string) : null;
    if (kit) { phrase = kitPhrase(kit); loop = phrase.loop; }   // the bench strikes every sound of a drum kit, whatever the role says
    else if (bank && istTonRolle(rolle)) { genre = genreVon(preset); phrase = hoerbankPhrase(genre, rolle); loop = phrase.loop; }   // single drum sounds, percussion and fx keep the starter-loop phrase
    else { try { loop = phraseFuer(rolle, loops).loop; } catch { throw new PresetVorhoerFehler(503, 'starter_fehlt', 'the starter material for previews is missing'); } }
    return { id, schluessel: vorhoerSchluessel(preset, { loop, transponiere: phrase ? 0 : transponiereFuer(rolle), loopsHash, renderer: this.rendererVersion(), kit: this.o.kitOrdner, ...(bank ? { modus: 'bank' as const } : {}), ...(kit ? { linear: true } : {}) }, graphHashe),
      preset, rolle, loops, loop, herkunft: m[1] as Plan['herkunft'], bank, phrase, ...(genre ? { genre } : {}), ...(kit ? { linear: true } : {}) };
  }

  // The material of an effect preview, pure reading: a factory preset whose graph is installed, else the starter loop that stands in.
  private material(id: string): EffectMaterial {
    const def = MATERIALS[id];
    if (def.starter) return { id, def, key: sha256(kanonisch({ id, starter: this.starterHash(def.starter), v: EFFECT_VERSION })) };
    let preset: ReturnType<PresetSpeicher['lies']> | null = null;
    try { preset = this.o.speicher.lies('werk', 'baukasten', def.preset as string); } catch { /* no such factory preset here */ }
    const graph = typeof preset?.graph === 'string' && findeGraph(preset.graph, this.o.graphenOrdner) ? graphHash(preset.graph, this.o.graphenOrdner) : null;
    if (!preset || !graph) return this.material(def.instead as string);
    return { id, def, preset, key: sha256(kanonisch({ id, def, klang: klangVon(preset), graph, renderer: this.rendererVersion(), v: EFFECT_VERSION })) };
  }

  // the sounds of a drum kit graph, null for every other graph
  private kit(graph: string): number[] | null {
    try { return kitNotes(JSON.parse(fs.readFileSync(path.join(this.o.graphenOrdner, `${graph}.json`), 'utf8'))); } catch { return null; }
  }

  // A cached preview plays only when the WAV has an intact header with all its data and the sidecar of this key is there; anything else is
  // dropped and rendered again.
  private ausCache(key: string): VorhoerErgebnis | null {
    const datei = this.datei(key);
    if (!fs.existsSync(datei)) return null;
    let s: Seite | null = null;
    try { s = JSON.parse(fs.readFileSync(this.seite(key), 'utf8')) as Seite; } catch { s = null; }
    if (!s || s.schluessel !== key || !(typeof s.dauer_s === 'number' && s.dauer_s > 0) || !wavHeil(datei, s.dauer_s, !(typeof s.rms_db === 'number' && s.rms_db <= STUMM_DB))) {
      this.log({ schluessel: key, cache_verworfen: true });
      fs.rmSync(datei, { force: true }); fs.rmSync(this.seite(key), { force: true });
      return null;
    }
    try { const jetzt = new Date(); fs.utimesSync(datei, jetzt, jetzt); } catch { /* recently used stays longer */ }
    return { schluessel: key, datei, aus_cache: true, dauer_s: s.dauer_s, spitze_db: s.spitze_db ?? 0, rms_db: s.rms_db ?? 0, render_ms: s.render_ms ?? 0, ...bankFelder(s) };
  }

  // The throwaway project, exactly the recipe of the plan: a track of the preset's own device, a clip of the phrase, then the apply plan of the page.
  private projekt(plan: Plan): Projekt {
    const { preset } = plan;
    if (plan.rolle === null) throw new Error('an effect preview has no phrase');
    const phrase = plan.phrase ?? phraseFuer(plan.rolle, plan.loops);
    const p0 = neuesProjekt('preview');
    p0.tempo_bpm = phrase.bpm;
    const geraet = preset.geraet === 'rb338' ? { art: 'intern', name: 'rb338', parameter: {} } : { art: 'intern', name: 'bk', graph: preset.graph, parameter: {} };
    const r1 = fuehreListeAus(p0, [{ befehl: 'spur_neu', art: 'instrument', name: SPUR_NAME, geraet }]);
    const spur = r1.projekt.spuren.find((s) => s.name === SPUR_NAME);
    if (!spur) throw new Error('preview track was not created');
    const r2 = fuehreListeAus(r1.projekt, [{ befehl: 'clip_neu', spur_id: spur.id, art: 'midi', start_beat: 0, laenge_beats: phrase.beats,
      noten: phrase.noten.map((n) => ({ beat: n.beat, laenge: n.laenge_beats, ton: n.ton, vel: n.vel })) }]);
    const anwenden = planeAnwendung({ id: registerId(plan.id), name: preset.name, geraet: preset.geraet, ...(preset.graph ? { graph: preset.graph } : {}), werte: preset.werte,
      ...(preset.stifte ? { stifte: preset.stifte } : {}), ...(preset.modulation ? { modulation: preset.modulation } : {}) }, { art: 'spur', spur_id: spur.id }, r2.projekt);
    if (anwenden.weg !== 'proj') throw new Error('the apply plan of a track is not a project edit');
    if (anwenden.uebersprungen.length) this.log({ id: plan.id, uebersprungen: anwenden.uebersprungen });
    return fuehreListeAus(r2.projekt, anwenden.befehle).projekt;
  }

  // An effect: one audio track whose clip is the material (raw data written as <arbeit>/audio/<sha>.f32, the decoded-cache layout), the preset
  // applied as a new insert of that track by the same plan the PRESETS page uses. dry: the same track without the insert.
  private effektProjekt(plan: Plan, wav: StarterWav, arbeit: string, o: { beats?: number; dry?: boolean } = {}): Projekt {
    const { preset } = plan;
    const sha = crypto.createHash('sha256').update(wav.daten).digest('hex');
    fs.mkdirSync(path.join(arbeit, 'audio'), { recursive: true });
    fs.writeFileSync(path.join(arbeit, 'audio', `${sha}.f32`), wav.daten);
    const p0 = neuesProjekt('preview');
    p0.tempo_bpm = 128;
    const r1 = fuehreListeAus(p0, [{ befehl: 'spur_neu', art: 'audio', name: SPUR_NAME }]);
    const spur = r1.projekt.spuren.find((s) => s.name === SPUR_NAME);
    if (!spur) throw new Error('preview track was not created');
    const laenge = Math.min(o.beats ?? BEATS, wav.frames * 128 / (48000 * 60));
    const r2 = fuehreListeAus(r1.projekt, [{ befehl: 'clip_neu', spur_id: spur.id, art: 'audio', start_beat: 0, laenge_beats: laenge, sha256: sha, name: plan.loop }]);
    let fertig = r2.projekt;
    if (!o.dry) {
      const anwenden = planeAnwendung({ id: registerId(plan.id), name: preset.name, geraet: preset.geraet, ...(preset.graph ? { graph: preset.graph } : {}), werte: preset.werte,
        ...(preset.stifte ? { stifte: preset.stifte } : {}) }, { art: 'insert_neu', strang_id: spur.id }, r2.projekt);
      if (anwenden.weg !== 'proj') throw new Error('the apply plan of an insert is not a project edit');
      if (anwenden.uebersprungen.length) this.log({ id: plan.id, uebersprungen: anwenden.uebersprungen });
      fertig = fuehreListeAus(r2.projekt, anwenden.befehle).projekt;
    }
    // the file is already in place, so the clip counts as decoded (the translation plays only clips marked 'fertig')
    for (const s of fertig.spuren) for (const c of s.clips) if (c.art === 'audio') c.dekodiert = 'fertig';
    return fertig;
  }

  private async rendere(plan: Plan): Promise<VorhoerErgebnis> {
    const key = plan.schluessel;
    const cache = this.o.cacheOrdner;
    const arbeit = path.join(cache, 'arbeit', key);
    const ziel = path.join(arbeit, 'out.wav');
    const doppelt = this.ausCache(key);     // a joiner that waited in the queue behind the same key
    if (doppelt) return doppelt;
    if (plan.preset.geraet === SURGE_GERAET) return this.rendereSurge(plan);
    if (plan.effect) return this.rendereEffect(plan, plan.effect);
    try {
      const wav = plan.rolle === null ? leseStarterWav(path.join(this.o.starterWavOrdner, `${plan.loop}_128bpm.wav`)) : null;
      if (plan.rolle === null && !wav) throw new PresetVorhoerFehler(409, 'starter_fehlt', STARTER_FEHLT);
      fs.rmSync(arbeit, { recursive: true, force: true });
      fs.mkdirSync(arbeit, { recursive: true });
      let projekt: Projekt;
      try { projekt = wav ? this.effektProjekt(plan, wav, arbeit) : this.projekt(plan); } catch (e) {
        if (e instanceof PresetFehler && (e.fehler === 'kein_ziel' || e.fehler === 'geraet_passt_nicht')) {
          throw new PresetVorhoerFehler(422, 'vorhoeren_nicht_moeglich', 'this preset cannot be previewed');
        }
        throw e;
      }
      const t0 = Date.now();
      const limit = this.o.limitMs ?? LIMIT_MS;
      const ab = new AbortController();
      const uhr = setTimeout(() => ab.abort(), limit);
      let r: Awaited<ReturnType<typeof rendereProjektDatei>>;
      try {
        r = await this.render({ projekt, ziel, vonBeat: 0, bisBeat: plan.phrase?.beats ?? BEATS, arbeitsOrdner: arbeit, timeoutMs: limit, abbruch: ab.signal,
          env: { CYPHERDJ_BK_ORDNER: this.o.graphenOrdner, CYPHERDJ_KIT_ORDNER: this.o.kitOrdner } });
      } finally { clearTimeout(uhr); }
      const renderMs = Date.now() - t0;
      if (!(r.rms_db > STUMM_DB)) throw new PresetVorhoerFehler(422, 'vorhoeren_stumm', 'the preview rendered silent; check the preset volume and try again');
      // a Hoerbank preview is matched in LUFS with the true peak under the ceiling (hoerbank_loudness.ts); where that cannot be measured the RMS rule below stands in
      const l = plan.bank ? await normalisiereLautheit(r.datei, { ...(this.o.messe ? { messe: this.o.messe } : {}), ...(this.o.ffmpeg ? { ffmpeg: this.o.ffmpeg } : {}), ...(plan.linear ? { linear: true } : {}) }) : null;
      if (plan.bank && !l) this.log({ id: plan.id, lautheit_nicht_gemessen: true });
      const n = l ? null : normalisiere(r.datei);
      const spitze = l?.true_peak_dbtp ?? n?.spitze_db ?? r.spitze_db, rms = n?.rms_db ?? (l ? rmsDb(r.datei) : r.rms_db);
      const seite: Seite = { schluessel: key, id: plan.id, rolle: plan.rolle, loop: plan.loop, dauer_s: Math.round(r.frames / 48) / 1000, spitze_db: spitze, rms_db: rms,
        gain_db: l?.gain_db ?? n?.gain_db ?? 0, render_ms: renderMs, erzeugt: new Date().toISOString(),
        ...(plan.bank ? { bpm: plan.phrase?.bpm ?? 128, takte: plan.phrase?.takte ?? 2, ...(plan.genre ? { genre: plan.genre } : {}), lufs_i: l?.lufs_i ?? null, true_peak_dbtp: l?.true_peak_dbtp ?? null } : {}) };
      const seiteTmp = path.join(arbeit, 'seite.json');
      fs.writeFileSync(seiteTmp, JSON.stringify(seite));
      fs.renameSync(seiteTmp, this.seite(key));
      fs.renameSync(r.datei, this.datei(key));
      this.log({ id: plan.id, schluessel: key, render_ms: renderMs });
      this.deckeln(key);
      return { schluessel: key, datei: this.datei(key), aus_cache: false, dauer_s: seite.dauer_s, spitze_db: spitze, rms_db: rms, render_ms: renderMs, ...bankFelder(seite) };
    } catch (e) {
      return this.renderRefusal(plan.id, e);
    } finally {
      fs.rmSync(arbeit, { recursive: true, force: true });
    }
  }

  // what a failed render answers
  private renderRefusal(id: string, e: unknown): never {
    if (e instanceof PresetVorhoerFehler) throw e;
    if (e instanceof RenderDateiFehler) {
      if (e.grund === 'render_fehlt') throw new PresetVorhoerFehler(503, 'render_fehlt', 'the offline renderer is not installed on this machine');
      if (e.grund === 'projekt_ungueltig') this.log({ id, fehler: `preview project refused: ${e.message}` });
      else this.log({ id, fehler: e.message });
      throw new PresetVorhoerFehler(503, 'render_fehlgeschlagen', 'the preview could not be rendered');
    }
    this.log({ id, fehler: (e as Error).message });
    throw new PresetVorhoerFehler(503, 'render_fehlgeschlagen', 'the preview could not be rendered');
  }

  // One offline render of a preview project, `beats` long, as raw stereo float samples.
  private async renderSamples(projekt: Projekt, beats: number, dir: string): Promise<Buffer> {
    fs.mkdirSync(dir, { recursive: true });
    const limit = this.o.limitMs ?? 2 * LIMIT_MS;   // an effect hears 32 beats, and a heavy graph costs more than an instrument
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), limit);
    try {
      const r = await this.render({ projekt, ziel: path.join(dir, 'out.wav'), vonBeat: 0, bisBeat: beats, arbeitsOrdner: dir, timeoutMs: limit, abbruch: abort.signal,
        env: { CYPHERDJ_BK_ORDNER: this.o.graphenOrdner, CYPHERDJ_KIT_ORDNER: this.o.kitOrdner } });
      const samples = floatData(r.datei);
      if (!samples) throw new Error('the render is not a float stereo WAV');
      return samples;
    } finally { clearTimeout(timer); }
  }

  private meter(): Messe { return this.o.messe ?? ((d) => messeLautheit(d, this.o.ffmpeg ?? ['ffmpeg'], 30_000)); }

  // A file beside the renders that several presets share (material, dry side). Older ones of the same material go when a new one is written.
  private cached(name: string, id: string, suffix: '.f32' | '.dry'): Buffer | null {
    const dir = path.join(this.o.cacheOrdner, 'material');
    try { const samples = fs.readFileSync(path.join(dir, name)); if (samples.length === LOOP_FRAMES * 8) return samples; } catch { /* not there yet */ }
    fs.mkdirSync(dir, { recursive: true });
    for (const n of fs.readdirSync(dir)) if (n.startsWith(`${id}-`) && n.endsWith(suffix)) fs.rmSync(path.join(dir, n), { force: true });
    return null;
  }
  private keep(name: string, samples: Buffer): void {
    const file = path.join(this.o.cacheOrdner, 'material', name);
    fs.writeFileSync(`${file}.tmp`, samples);
    fs.renameSync(`${file}.tmp`, file);
  }

  // The material as one loop of EFFECT_BEATS: a starter loop as it is, or a factory preset playing its phrase, brought to its level.
  private async materialSamples(m: EffectMaterial, work: string): Promise<Buffer> {
    if (!m.preset) {
      const wav = leseStarterWav(path.join(this.o.starterWavOrdner, `${m.def.starter}_128bpm.wav`));
      if (!wav) throw new PresetVorhoerFehler(409, 'starter_fehlt', STARTER_FEHLT);
      return tile(wav.daten, LOOP_FRAMES);
    }
    const name = `${m.id}-${m.key.slice(0, 16)}.f32`;
    const kept = this.cached(name, m.id, '.f32');
    if (kept) return kept;
    const phrase: Phrase = { loop: m.id, bpm: EFFECT_BPM, takte: EFFECT_BEATS / 4, beats: EFFECT_BEATS, noten: (m.def.notes ?? []).map(([beat, ton, length]) => ({ beat, ton, laenge_beats: length, vel: 102 })) };
    const projekt = this.projekt({ id: `werk:baukasten/${m.def.preset}`, schluessel: '', preset: m.preset, rolle: 'keys', loops: [], loop: m.id, herkunft: 'werk', bank: true, phrase });
    const samples = Buffer.alloc(LOOP_FRAMES * 8);
    (await this.renderSamples(projekt, EFFECT_BEATS, path.join(work, 'material'))).copy(samples);
    const [level] = await levels([samples], path.join(work, 'material.wav'), this.meter());
    if (!(level.lufs > STUMM_DB)) throw new PresetVorhoerFehler(422, 'vorhoeren_stumm', 'the preview material rendered silent');
    const levelled = scaled(samples, (m.def.lufs as number) - level.lufs);
    this.keep(name, levelled);
    return levelled;
  }

  // The bench preview of an effect (effect_preview.ts): the material twice through the track (and one beat more, which closes the loop seam), without
  // and with the insert, the second turn of each side matched in loudness and written into one file. The dry side is the same for every preset on a
  // material and is kept.
  private async rendereEffect(plan: Plan, m: EffectMaterial): Promise<VorhoerErgebnis> {
    const key = plan.schluessel, work = path.join(this.o.cacheOrdner, 'arbeit', key);
    try {
      fs.rmSync(work, { recursive: true, force: true });
      fs.mkdirSync(work, { recursive: true });
      const t0 = Date.now();
      const loop = await this.materialSamples(m, work);
      const beats = 2 * EFFECT_BEATS + SEAM_BEATS, tail = loop.subarray(0, (SEAM_BEATS * 60 * 48000 / EFFECT_BPM) * 8);
      const input = { daten: Buffer.concat([loop, loop, tail]), frames: 2 * LOOP_FRAMES + tail.length / 8 };
      const renderSide = async (dry: boolean): Promise<Buffer> => {
        const dir = path.join(work, dry ? 'dry' : 'wet');
        fs.mkdirSync(dir, { recursive: true });
        let projekt: Projekt;
        try { projekt = this.effektProjekt(plan, input, dir, { beats, dry }); } catch (e) {
          if (e instanceof PresetFehler && (e.fehler === 'kein_ziel' || e.fehler === 'geraet_passt_nicht')) throw new PresetVorhoerFehler(422, 'vorhoeren_nicht_moeglich', 'this preset cannot be previewed');
          throw e;
        }
        const samples = await this.renderSamples(projekt, beats, dir), second = Buffer.alloc(LOOP_FRAMES * 8);
        samples.copy(second, 0, LOOP_FRAMES * 8);
        return closeSeam(second, samples.subarray(2 * LOOP_FRAMES * 8));
      };
      const dryName = `${m.id}-${m.key.slice(0, 16)}-${sha256(this.rendererVersion()).slice(0, 12)}.dry`;
      let dry = this.cached(dryName, m.id, '.dry');
      if (!dry) { dry = await renderSide(true); this.keep(dryName, dry); }
      const wet = await renderSide(false);
      const [d, w] = await levels([dry, wet], path.join(work, 'side.wav'), this.meter());
      if (!(w.lufs > STUMM_DB)) throw new PresetVorhoerFehler(422, 'vorhoeren_stumm', 'the preview rendered silent; check the preset and try again');
      const g = matchGains(d, w, ZIEL_LUFS, TP_MAX_DBTP);
      const target = path.join(work, 'ab.wav');
      writeFloatWav(target, twoSided(scaled(dry, g.dry_db), scaled(wet, g.wet_db)));
      const r2 = (x: number): number => Math.round(x * 100) / 100;
      const effect: EffectInfo = { material: m.id, title: m.def.title, loop_s: LOOP_FRAMES / 48000, wet_s: (LOOP_FRAMES + GUARD_FRAMES) / 48000,
        vs_dry_lu: r2(w.lufs - d.lufs), vs_dry_peak_db: r2(w.peak_db - d.peak_db) };
      const peak = r2(Math.max(d.peak_db + g.dry_db, w.peak_db + g.wet_db)), rms = rmsDb(target), renderMs = Date.now() - t0;
      const sidecar: Seite = { schluessel: key, id: plan.id, rolle: null, loop: m.id, dauer_s: Math.round((2 * (LOOP_FRAMES + GUARD_FRAMES)) / 48) / 1000,
        spitze_db: peak, rms_db: rms, gain_db: r2(g.wet_db), render_ms: renderMs, erzeugt: new Date().toISOString(),
        bpm: EFFECT_BPM, takte: EFFECT_BEATS / 4, lufs_i: r2(d.lufs + g.dry_db), true_peak_dbtp: peak, effect };
      const sidecarTmp = path.join(work, 'seite.json');
      fs.writeFileSync(sidecarTmp, JSON.stringify(sidecar));
      fs.renameSync(sidecarTmp, this.seite(key));
      fs.renameSync(target, this.datei(key));
      this.log({ id: plan.id, schluessel: key, render_ms: renderMs, material: m.id });
      this.deckeln(key);
      return { schluessel: key, datei: this.datei(key), aus_cache: false, dauer_s: sidecar.dauer_s, spitze_db: peak, rms_db: rms, render_ms: renderMs, ...bankFelder(sidecar) };
    } catch (e) {
      return this.renderRefusal(plan.id, e);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  // A Surge preset: the offline renderer plays its state itself; on top comes only the one lift every Surge preview gets (surge_render.ts)
  private async rendereSurge(plan: Plan): Promise<VorhoerErgebnis> {
    const key = plan.schluessel, cache = this.o.cacheOrdner, arbeit = path.join(cache, 'arbeit', key);
    const fxp = path.join(arbeit, 'state.fxp'), ziel = path.join(arbeit, 'out.wav');
    const phrase = plan.phrase as Phrase;
    try {
      fs.rmSync(arbeit, { recursive: true, force: true });
      fs.mkdirSync(arbeit, { recursive: true });
      const [quelle, herkunft] = plan.herkunft === 'entwurf' ? [this.o.entwuerfe as PresetSpeicher, 'nutzer' as const] : [this.o.speicher, plan.herkunft];
      try { fs.writeFileSync(fxp, quelle.zustandVon(herkunft, plan.preset)); }
      catch (e) { if (e instanceof PresetFehler) throw new PresetVorhoerFehler(409, 'preset_unlesbar', 'the Surge state of this preset is missing or damaged'); throw e; }
      const t0 = Date.now();
      const r = await (this.o.surge ?? surgeRenderer)({ cmd: 'render', fxp, out: ziel, bpm: phrase.bpm, beats: phrase.beats, loops: 2, halte: 48,
        noten: phrase.noten.map((n) => [n.beat, n.ton, n.laenge_beats, n.vel]) }, path.join(cache, 'surge-home'));
      if (!r.ok) {
        this.log({ id: plan.id, fehler: r.text });
        if (r.grund === 'surge_fehlt') throw new PresetVorhoerFehler(503, 'render_fehlt', 'Surge XT for previews is not installed on this machine');
        if (r.grund === 'zustand_ungueltig') throw new PresetVorhoerFehler(409, 'preset_unlesbar', 'Surge cannot read the state of this preset');
        if (r.grund === 'stumm') throw new PresetVorhoerFehler(422, 'vorhoeren_stumm', 'the preview rendered silent');
        throw new PresetVorhoerFehler(503, 'render_fehlgeschlagen', 'the preview could not be rendered');
      }
      const renderMs = Date.now() - t0;
      if (!(rmsDb(ziel) > STUMM_DB)) throw new PresetVorhoerFehler(422, 'vorhoeren_stumm', 'the preview rendered silent');
      const l = await hebeLautheit(ziel, SURGE_BANK_HEBUNG_DB, { ...(this.o.messe ? { messe: this.o.messe } : {}), ...(this.o.ffmpeg ? { ffmpeg: this.o.ffmpeg } : {}) });
      if (!l) throw new PresetVorhoerFehler(503, 'render_fehlgeschlagen', 'the preview could not be rendered');
      const seite: Seite = { schluessel: key, id: plan.id, rolle: plan.rolle ?? 'keys', loop: plan.loop, dauer_s: Math.round((fs.statSync(ziel).size - 44) / 8 / 48) / 1000,
        spitze_db: l.true_peak_dbtp ?? l.spitze_db, rms_db: rmsDb(ziel), gain_db: l.gain_db, render_ms: renderMs, erzeugt: new Date().toISOString(),
        ...(plan.bank ? { bpm: phrase.bpm, takte: phrase.takte, ...(plan.genre ? { genre: plan.genre } : {}), lufs_i: l.lufs_i, true_peak_dbtp: l.true_peak_dbtp } : {}) };
      const seiteTmp = path.join(arbeit, 'seite.json');
      fs.writeFileSync(seiteTmp, JSON.stringify(seite));
      fs.renameSync(seiteTmp, this.seite(key));
      fs.renameSync(ziel, this.datei(key));
      this.log({ id: plan.id, schluessel: key, render_ms: renderMs });
      this.deckeln(key);
      return { schluessel: key, datei: this.datei(key), aus_cache: false, dauer_s: seite.dauer_s, spitze_db: seite.spitze_db, rms_db: seite.rms_db, render_ms: renderMs, ...bankFelder(seite) };
    } catch (e) {
      if (e instanceof PresetVorhoerFehler) throw e;
      this.log({ id: plan.id, fehler: (e as Error).message });
      throw new PresetVorhoerFehler(503, 'render_fehlgeschlagen', 'the preview could not be rendered');
    } finally {
      fs.rmSync(arbeit, { recursive: true, force: true });
    }
  }

  private deckeln(behalte: string): void {
    const d = deckle({ ordner: this.o.cacheOrdner, muster: SCHLUESSEL_WAV, deckel: this.o.deckel ?? PRESET_VORHOER_DECKEL, geschuetzt: (n) => n === `${behalte}.wav` });
    for (const n of d.geloescht) fs.rmSync(this.seite(n.slice(0, -4)), { force: true });
  }
}
