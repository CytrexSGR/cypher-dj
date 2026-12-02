// P3-ref T4: the reference groove analysis and the kick ranking as page-server routes (plan P3-ref-plan.md sections 2 to 4).
//   POST /analyse/referenz/groove {gruppe_id, bass_takte?, fenster_takt?, neu?}  -> werkstatt.referenz_groove on the stems of a stem group
//   POST /analyse/referenz/kicks  {referenz: {gruppe_id, fenster_takt?} | {pfad}, ordner | dateien, anzahl?} -> werkstatt.kick_rang
// The server turns the project into what the Python modules want: the stem WAV files of the group and the beat list. The beat list is
// quellSekunde of the warped Drums stem clip at every integer clip beat (beat0 = ceil(versatz_beats)), so the warp interpolation has ONE
// implementation (project/warp.ts). A bar starts at every clip beat k with k % 4 == 0; takt1_beat is the project beat of the first one.
// One run at a time (beschaeftigt), none while stems are separated (stems_laeuft). The groove result is cached under <referenzen>/groove/
// (key: stem shas, hash of beats and options, module version); a repeat call answers from the file without a child process.
// The child is started through an injectable runner (as midi.ts), the real one is `nice ionice python -m werkstatt.<modul>` on the stems CPU mask.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { erlaubteWurzeln, type Wurzel } from '../../importe.ts';
import { referenzOrdnerVorgabe } from '../../paths.ts';
import { quellSekunde } from '../../project/warp.ts';
import type { AudioClip, Projekt, Warp } from '../../project/model.ts';
import { KitFehler } from '../../project/kit_storage.ts';
import { innerhalb } from '../../sampler/kit_ordner.ts';
import { alsAntwort, leseKoerper, type ProjZugang } from './area.ts';
import { ProjFehler, type Antwort } from './session.ts';
import { STEMS_CPUS, stemsBefehl } from './stems_run.ts';

export const GROOVE_VERSION = 2;                 // part of the cache key: raise it when the Python module changes its result
export const ORDNER_DATEIEN_MAX = 2000;          // audio files of a kick search (the Python module takes at most the same)
export const ORDNER_TIEFE_MAX = 6;               // sub-folder levels below the folder that was named
const ORDNER_EINTRAEGE_MAX = 50000;              // directory entries looked at, so a huge tree cannot hold the server
const BASS_TAKTE_MAX = 8;                        // bar count of the bass notes in the answer
const ANZAHL_MAX = 20;
const ANZAHL_VORGABE = 8;
const GROOVE_FRIST_MS = 270_000;                 // child time limits, a little below the tool waits of hand_kern (5 and 15 min)
const KICKS_FRIST_MS = 870_000;
const AUDIO_ENDUNGEN = new Set(['wav', 'aif', 'aiff', 'flac', 'ogg', 'mp3', 'm4a', 'opus']);
const STEM_NAMEN = { drums: 'Drums', bass: 'Bass', other: 'Other', vocals: 'Vocals', piano: 'Piano' } as const;
type StemArt = keyof typeof STEM_NAMEN;

export interface GrooveErgebnis { rc: number | null; zeile: Record<string, unknown> | null; fehl: string }
export type GrooveLauf = (modul: 'referenz_groove' | 'kick_rang', argv: string[], zeitlimitMs: number) => Promise<GrooveErgebnis>;
export interface GrooveOptionen {
  laufe?: GrooveLauf;                            // the child; absent = the real runner (python and cwd below)
  python?: string; cwd?: string;                 // the real runner: the interpreter and djk/workshop
  stemsLaeuft?: () => boolean;                   // the heavy stem job; no run starts while it runs
  quellPfad?: (sha: string, hinweis: string) => string | null;   // the file of a clip source (the session's resolver)
  referenzOrdner?: () => string;                 // default pfade.referenzOrdnerVorgabe(); the cache lives in its sub-folder groove/
  erlaubt?: () => Wurzel[];                      // the folders a path may lie in; default erlaubteWurzeln()
  tmp?: () => string;                            // where the list and raster files of a run are made; default os.tmpdir()
}

// python -m werkstatt.<modul> <argv>: stdout ends with one JSON line (the answer), exit 2 with {"status":"fehler",...} on a refusal
export function pythonGrooveLauf(o: { python: string; cwd: string }): GrooveLauf {
  return (modul, argv, zeitlimitMs) => new Promise((ok) => {
    const { cmd, args } = stemsBefehl(STEMS_CPUS, ['nice', '-n', '19', 'ionice', '-c3', o.python, '-m', `werkstatt.${modul}`, ...argv]);
    const opt = { cwd: o.cwd, timeout: zeitlimitMs, killSignal: 'SIGKILL' as const, maxBuffer: 16 << 20, env: { ...process.env, OMP_NUM_THREADS: '2' } };
    execFile(cmd, args, opt, (e, aus, fehl) => {
      let zeile: Record<string, unknown> | null = null;
      try {
        const j: unknown = JSON.parse(aus.trim().split('\n').pop() ?? '');
        if (j && typeof j === 'object' && !Array.isArray(j)) zeile = j as Record<string, unknown>;
      } catch { /* no result line */ }
      const rc = e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : null) : 0;
      ok({ rc, zeile, fehl: e && rc === null ? `${e.message}`.slice(-400) : String(fehl).slice(-400) });
    });
  });
}

// ---------- the project side: stems of a group, beat list, bar 1 ----------

interface StemSatz { gruppeName: string; clips: Partial<Record<StemArt, AudioClip>> }

/** The audio clip of every stem track of a stem group (the tracks that output into the group, named "<clip> Drums|Bass|Other|Vocals"). */
export function stemsDerGruppe(p: Projekt, gruppeId: string): StemSatz {
  const g = (p.gruppen ?? []).find((x) => x.id === gruppeId);
  if (!g) throw new ProjFehler(404, 'gruppe_unbekannt', { gruppe_id: gruppeId });
  const clips: Partial<Record<StemArt, AudioClip>> = {};
  for (const art of Object.keys(STEM_NAMEN) as StemArt[]) {
    const spuren = p.spuren.filter((s) => s.art === 'audio' && s.ausgang?.id === g.id && s.name.endsWith(` ${STEM_NAMEN[art]}`));
    const audio = spuren.flatMap((s) => s.clips.filter((c): c is AudioClip => c.art === 'audio'));
    if (spuren.length === 1 && audio.length === 1) clips[art] = audio[0];
  }
  return { gruppeName: g.name, clips };
}

/** The beat list of a warped stem clip: stem-file seconds of the consecutive integer clip beats from ceil(versatz_beats), and the first bar line. */
export function rasterVonClip(clip: AudioClip): { beats_s: number[]; beat0: number; takt1_clip_beat: number; takt1_beat: number } {
  const w: Warp | null | undefined = clip.warp;
  if (!w || w.an !== true || !Array.isArray(w.marker) || w.marker.length < 2) throw new ProjFehler(409, 'raster_fehlt', { clip_id: clip.id });
  const k0 = Math.ceil(Math.max(w.versatz_beats, w.marker[0][1]) - 1e-6) + 0;   // + 0: no -0
  const k1 = Math.floor(w.marker[w.marker.length - 1][1] + 1e-6);
  if (k1 - k0 < 4) throw new ProjFehler(409, 'raster_fehlt', { clip_id: clip.id, text: 'the warp of the Drums stem clip holds fewer than 4 beats' });
  const beats_s: number[] = [];
  for (let k = k0; k <= k1; k++) beats_s.push(quellSekunde(w.marker, k));
  const takt1 = k0 + (((-k0) % 4) + 4) % 4;      // the first clip beat with k % 4 == 0 (clip beat 0 is a downbeat)
  return { beats_s, beat0: k0, takt1_clip_beat: takt1, takt1_beat: clip.start_beat + takt1 - w.versatz_beats };
}

// ---------- the folder walk ----------

const drin = (wurzel: string, p: string): boolean => p === wurzel || p.startsWith(wurzel.endsWith('/') ? wurzel : `${wurzel}/`);
const audioName = (n: string): boolean => AUDIO_ENDUNGEN.has(path.extname(n).slice(1).toLowerCase());

/** Audio files below `ordner` (realpath, inside the roots), natural order, files of a folder before its sub-folders, depth and count capped. */
export function sucheAudio(ordner: string, wurzeln: Wurzel[]): { dateien: string[]; gekappt: boolean } {
  const dateien: string[] = [];
  const besucht = new Set<string>();
  let eintraege = 0, gekappt = false;
  const sort = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  const gehe = (dir: string, tiefe: number): void => {
    if (gekappt || besucht.has(dir)) return;
    besucht.add(dir);
    let namen: string[];
    try { namen = fs.readdirSync(dir).filter((n) => !n.startsWith('.')).sort((a, b) => sort.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)); } catch { return; }
    const unter: string[] = [];
    for (const n of namen) {
      if (gekappt) return;
      if (++eintraege > ORDNER_EINTRAEGE_MAX) { gekappt = true; return; }
      let real: string, st: fs.Stats;
      try { real = fs.realpathSync(path.join(dir, n)); st = fs.statSync(real); } catch { continue; }
      if (!wurzeln.some((w) => drin(w.pfad, real))) continue;          // a link that leaves the roots is not followed
      if (st.isDirectory()) { unter.push(real); continue; }
      if (!st.isFile() || !audioName(n)) continue;
      if (dateien.length >= ORDNER_DATEIEN_MAX) { gekappt = true; return; }
      dateien.push(real);
    }
    if (tiefe < ORDNER_TIEFE_MAX) for (const u of unter) gehe(u, tiefe + 1);
  };
  gehe(ordner, 0);
  return { dateien, gekappt };
}

const kurzHash = (...teile: string[]): string => crypto.createHash('sha256').update(teile.join('\0')).digest('hex').slice(0, 16);
const istObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { detail: text }); };
const nurFelder = (d: Record<string, unknown>, erlaubt: string[]): void => {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
};
const ganzzahl = (v: unknown, lo: number, hi: number, name: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) return ungueltig(`${name}: an integer from ${lo} to ${hi} expected`);
  return v;
};

export class GrooveAnalyse {
  private readonly zugang: ProjZugang;
  private readonly o: GrooveOptionen;
  private readonly laufe: GrooveLauf;
  private lauf: 'groove' | 'kicks' | null = null;
  constructor(zugang: ProjZugang, o: GrooveOptionen) {
    this.zugang = zugang; this.o = o;
    this.laufe = o.laufe ?? pythonGrooveLauf({ python: o.python ?? 'python3', cwd: o.cwd ?? process.cwd() });
  }
  laeuft(): boolean { return this.lauf !== null; }
  private cacheOrdner(): string { return path.join((this.o.referenzOrdner ?? (() => referenzOrdnerVorgabe()))(), 'groove'); }
  private wurzeln(): Wurzel[] { return (this.o.erlaubt ?? erlaubteWurzeln)(); }
  private frei(): void {
    if (this.lauf) throw new ProjFehler(409, 'beschaeftigt');
    if (this.o.stemsLaeuft?.()) throw new ProjFehler(409, 'stems_laeuft');
  }
  private inner(pfad: unknown): string {
    try { return innerhalb(pfad, this.wurzeln()); } catch (e) {
      if (e instanceof KitFehler) throw new ProjFehler(e.code, e.grund);
      throw e;
    }
  }
  private offen(): NonNullable<ReturnType<ProjZugang['offen']>> {
    const o = this.zugang.offen();
    if (!o) throw new ProjFehler(409, 'kein_projekt');
    return o;
  }
  // the file of a stem clip: the session's resolver first, then the hint
  private stemDatei(c: AudioClip): string | null {
    for (const k of [this.o.quellPfad?.(c.quelle.sha256, c.quelle.pfad_hinweis), c.quelle.pfad_hinweis]) {
      if (k && path.isAbsolute(k) && fs.existsSync(k)) return k;
    }
    return null;
  }
  // the stems of a group for a run, the beat list of its Drums clip: refusals stems_fehlen and raster_fehlt
  private stemsUndRaster(p: Projekt, gruppeId: string, braucheBass: boolean): {
    dateien: Partial<Record<StemArt, string>>; shas: Partial<Record<StemArt, string>>; raster: ReturnType<typeof rasterVonClip> } {
    const { clips } = stemsDerGruppe(p, gruppeId);
    if (!clips.drums || (braucheBass && !clips.bass)) throw new ProjFehler(409, 'stems_fehlen', { gruppe_id: gruppeId,
      detail: `${braucheBass ? 'Drums and Bass' : 'Drums'} with exactly one audio clip each` });
    const dateien: Partial<Record<StemArt, string>> = {}, shas: Partial<Record<StemArt, string>> = {};
    for (const art of Object.keys(STEM_NAMEN) as StemArt[]) {
      const c = clips[art];
      if (!c) continue;
      const d = this.stemDatei(c);
      if (!d) {
        if (art === 'drums' || (art === 'bass' && braucheBass)) {
          throw new ProjFehler(409, 'stems_fehlen', { gruppe_id: gruppeId, detail: `${STEM_NAMEN[art]}: file missing` });
        }
        continue;
      }
      dateien[art] = d; shas[art] = c.quelle.sha256;
    }
    return { dateien, shas, raster: rasterVonClip(clips.drums) };
  }
  private async mitTmp<T>(f: (ordner: string) => Promise<T>): Promise<T> {
    const ordner = fs.mkdtempSync(path.join((this.o.tmp ?? (() => os.tmpdir()))(), 'djk-groove-'));
    try { return await f(ordner); } finally { fs.rmSync(ordner, { recursive: true, force: true }); }
  }
  private fehlerAus(e: GrooveErgebnis): ProjFehler {
    const z = e.zeile;
    const detail = z && z.status === 'fehler'
      ? `${String(z.grund)}: ${String(z.text)}`
      : (e.rc === null ? 'the analysis did not finish (time limit or start failure)' : `exit ${e.rc}`) + (e.fehl ? `: ${e.fehl.trim().split('\n').pop()}` : '');
    return new ProjFehler(502, 'groove_fehler', { detail });
  }

  async groove(d: Record<string, unknown>): Promise<Antwort> {
    nurFelder(d, ['gruppe_id', 'bass_takte', 'fenster_takt', 'neu']);
    if (typeof d.gruppe_id !== 'string' || d.gruppe_id === '') ungueltig('gruppe_id: the id of a stems group is required');
    const bass = d.bass_takte === undefined ? 2 : ganzzahl(d.bass_takte, 0, BASS_TAKTE_MAX, 'bass_takte');
    const fenster = d.fenster_takt === undefined ? undefined : ganzzahl(d.fenster_takt, 1, 100000, 'fenster_takt');
    if (d.neu !== undefined && typeof d.neu !== 'boolean') ungueltig('neu: true or false expected');
    const o = this.offen();
    const { dateien, shas, raster } = this.stemsUndRaster(o.projekt, d.gruppe_id as string, true);
    const rasterRund = raster.beats_s.map((x) => Math.round(x * 1e6));
    const hash = kurzHash(JSON.stringify([rasterRund, raster.beat0,
      bass, fenster ?? null, shas.other ?? null, shas.vocals ?? null, shas.piano ?? null]));
    const schluessel = `${(shas.drums ?? '').slice(0, 16)}-${(shas.bass ?? '').slice(0, 16)}-${hash}-v${GROOVE_VERSION}`;
    const ordner = this.cacheOrdner();
    const voll = path.join(ordner, `${schluessel}.json`), kurzDatei = path.join(ordner, `${schluessel}.kurz.json`);
    const antwort = (kurz: Record<string, unknown>, aus_cache: boolean): Antwort =>
      ({ code: 200, j: { ...kurz, takt1_beat: raster.takt1_beat, datei: voll, aus_cache } });
    if (d.neu !== true) {
      try {
        const kurz = JSON.parse(fs.readFileSync(kurzDatei, 'utf8')) as unknown;
        if (istObj(kurz) && kurz.status === 'ok' && fs.existsSync(voll)) return antwort(kurz, true);
      } catch { /* no usable cache: run */ }
    }
    this.frei();
    this.lauf = 'groove';
    try {
      const e = await this.mitTmp(async (tmp) => {
        const rasterDatei = path.join(tmp, 'raster.json'), aus = path.join(tmp, 'groove.json');
        fs.writeFileSync(rasterDatei, JSON.stringify({ beats_s: raster.beats_s, beat0: raster.beat0 }));
        const argv: string[] = [];
        for (const art of Object.keys(STEM_NAMEN) as StemArt[]) if (dateien[art]) argv.push('--stem', `${art}=${dateien[art]}`);
        argv.push('--raster', rasterDatei, '--aus', aus, '--bass-takte', String(bass), ...(fenster !== undefined ? ['--fenster-takt', String(fenster)] : []));
        const r = await this.laufe('referenz_groove', argv, GROOVE_FRIST_MS);
        if (r.rc === 0 && r.zeile?.status === 'ok' && fs.existsSync(aus)) {
          fs.mkdirSync(ordner, { recursive: true });
          const { datei: _d, takt1_beat: _t, ...kurz } = r.zeile;       // the server adds both
          fs.copyFileSync(aus, `${voll}.tmp`); fs.renameSync(`${voll}.tmp`, voll);
          fs.writeFileSync(`${kurzDatei}.tmp`, JSON.stringify(kurz)); fs.renameSync(`${kurzDatei}.tmp`, kurzDatei);
        }
        return r;
      });
      if (e.rc !== 0 || e.zeile?.status !== 'ok') throw this.fehlerAus(e);
      const { datei: _d, takt1_beat: _t, ...kurz } = e.zeile!;
      return antwort(kurz, false);
    } finally { this.lauf = null; }
  }

  async kicks(d: Record<string, unknown>): Promise<Antwort> {
    nurFelder(d, ['referenz', 'ordner', 'dateien', 'anzahl']);
    const ref = d.referenz;
    if (!istObj(ref)) return ungueltig('referenz: {gruppe_id, fenster_takt?} or {pfad} is required');
    nurFelder(ref, ['gruppe_id', 'fenster_takt', 'pfad']);
    if ((ref.gruppe_id === undefined) === (ref.pfad === undefined)) ungueltig('referenz: exactly one of gruppe_id and pfad');
    if (ref.pfad !== undefined && ref.fenster_takt !== undefined) ungueltig('referenz.fenster_takt: only with gruppe_id');
    if (ref.gruppe_id !== undefined && (typeof ref.gruppe_id !== 'string' || ref.gruppe_id === '')) {
      ungueltig('referenz.gruppe_id: the id of a stems group expected');
    }
    const fenster = ref.fenster_takt === undefined ? undefined : ganzzahl(ref.fenster_takt, 1, 100000, 'referenz.fenster_takt');
    if ((d.ordner === undefined) === (d.dateien === undefined)) ungueltig('exactly one of ordner and dateien is required');
    const anzahl = d.anzahl === undefined ? ANZAHL_VORGABE : ganzzahl(d.anzahl, 1, ANZAHL_MAX, 'anzahl');
    // paths first (cheap, and a path outside the roots is refused whatever the project holds)
    let liste: string[], gekappt = false;
    if (d.ordner !== undefined) {
      const wurzel = this.inner(d.ordner);
      if (!fs.statSync(wurzel).isDirectory()) throw new ProjFehler(400, 'kein_ordner');
      ({ dateien: liste, gekappt } = sucheAudio(wurzel, this.wurzeln()));
      if (liste.length === 0) throw new ProjFehler(404, 'ordner_leer');
    } else {
      if (!Array.isArray(d.dateien) || d.dateien.length < 1 || d.dateien.length > ORDNER_DATEIEN_MAX) {
        ungueltig(`dateien: a list of 1 to ${ORDNER_DATEIEN_MAX} absolute paths expected`);
      }
      liste = (d.dateien as unknown[]).map((p) => this.inner(p));
      if (new Set(liste).size !== liste.length) ungueltig('dateien names the same file twice');
    }
    const refDatei = ref.pfad !== undefined ? this.inner(ref.pfad) : null;
    const refStem = ref.gruppe_id !== undefined ? this.stemsUndRaster(this.offen().projekt, ref.gruppe_id as string, false) : null;
    this.frei();
    this.lauf = 'kicks';
    try {
      const ordner = this.cacheOrdner();
      const kicksHash = kurzHash(JSON.stringify([
        refDatei ?? refStem!.shas.drums, refStem ? refStem.raster.beats_s.length : 0, fenster ?? null, anzahl, liste]));
      const voll = path.join(ordner, `kicks-${kicksHash}.json`);
      const e = await this.mitTmp(async (tmp) => {
        const listeDatei = path.join(tmp, 'liste.json'), aus = path.join(tmp, 'rang.json');
        fs.writeFileSync(listeDatei, JSON.stringify(liste));
        const argv: string[] = [];
        if (refDatei) argv.push('--ref-datei', refDatei);
        else {
          const rasterDatei = path.join(tmp, 'raster.json');
          fs.writeFileSync(rasterDatei, JSON.stringify({ beats_s: refStem!.raster.beats_s, beat0: refStem!.raster.beat0 }));
          argv.push('--ref-stem', refStem!.dateien.drums!, '--raster', rasterDatei, ...(fenster !== undefined ? ['--fenster-takt', String(fenster)] : []));
        }
        argv.push('--liste', listeDatei, '--aus', aus, '--anzahl', String(anzahl));
        const r = await this.laufe('kick_rang', argv, KICKS_FRIST_MS);
        if (r.rc === 0 && r.zeile?.status === 'ok' && fs.existsSync(aus)) {
          fs.mkdirSync(ordner, { recursive: true });
          fs.copyFileSync(aus, `${voll}.tmp`); fs.renameSync(`${voll}.tmp`, voll);
        }
        return r;
      });
      if (e.rc !== 0 || e.zeile?.status !== 'ok') throw this.fehlerAus(e);
      const { datei: _d, ...kurz } = e.zeile!;
      return { code: 200, j: { ...kurz, datei: voll, ...(gekappt ? { ordner_gekappt: true, dateien_gesucht: liste.length } : {}) } };
    } finally { this.lauf = null; }
  }
}

export function grooveBereich(ctx: BereichKontext, zugang: ProjZugang, o: GrooveOptionen): Bereich & { analyse: GrooveAnalyse } {
  const an = new GrooveAnalyse(zugang, o);
  const antworte = (f: (d: Record<string, unknown>) => Promise<Antwort>) => async (q: http.IncomingMessage, r: http.ServerResponse): Promise<void> => {
    let x: Antwort;
    try { x = await f(await leseKoerper(q)); } catch (e) { x = alsAntwort(e, ctx); }
    json(r, x.code, x.j);
  };
  const routen = (): Route[] => [
    { methode: 'POST', pfad: '/analyse/referenz/groove', schutz: 'fremdePost', handler: antworte((d) => an.groove(d)) },
    { methode: 'POST', pfad: '/analyse/referenz/kicks', schutz: 'fremdePost', handler: antworte((d) => an.kicks(d)) },
  ];
  return { name: 'proj-referenz-groove', analyse: an, routen };
}
