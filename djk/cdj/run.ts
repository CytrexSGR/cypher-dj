// The run (plan task 20, spec 4.10): writes a stick to the state of a plan, in the fixed order, and survives being stopped anywhere.
//   1. the checks of the stick (before the first change), the lock, strays of this tool deleted;
//   2. per track in the order of the plan: audio, then the three ANLZ files, then the artwork; the manifest entry follows (written every few tracks and at
//      every end, so a stop costs at most a few tracks to redo, and a track counts as done only when its files exist at the recorded size);
//   3. exportExt.pdb, then export.pdb through a temporary name, re-read and checked before the rename; then the flush;
//   4. removal of leaving tracks: the database was rewritten first, now their files are deleted; a stop in between leaves orphans, never a row without
//      files, and the next run deletes the rest because the manifest still names them until the last step;
//   5. the final manifest, the plan hash in the marker and in the registry.
// The previous database changes only in step 3 and is replaced as a whole. The run takes names, ids and artwork ids of the plan and never computes
// them; it rebuilds each track from the source and compares the parts with the plan, so a source that changed meanwhile skips that one track
// (`plan_veraltet`) and nothing else. A refusal of one track never aborts the run; a vanished stick ends it with `stick_weg` and the old database.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { anlzDatei, artworkPfad, falte } from './names.ts';
import { baueSatz } from './source.ts';
import type { QuellenZugang } from './source.ts';
import { eintragAus } from './plan.ts';
import type { Abgelehnt, Plan } from './plan.ts';
import { istEintrag, liesManifest, schreibeManifest, TEILE } from './manifest.ts';
import type { Manifest, ManifestEintrag } from './manifest.ts';
import { CdjFehler, textVon } from './reasons.ts';
import { findeSticks, liesMarke, schreibeMarke, sperre } from './stick.ts';
import { Gehalten, TMP_MUSTER } from './files.ts';
import type { Dateien } from './files.ts';
import { liesExport } from './pdb/leser.ts';
import type { GelesenerTrack } from './pdb/leser.ts';
import { schreibeExportExtPdb, schreibeExportPdb } from './pdb/writer.ts';
import type { SchreibOptionen } from './pdb/writer.ts';
import { schreibe2ex, schreibeDat, schreibeExt } from './anlz/writer.ts';
import type { Dateityp, ListenBaum, TrackSatz } from './model.ts';
import { Register } from './assignment.ts';

const DB_HAUPT = '/PIONEER/rekordbox/export.pdb';
const DB_EXT = '/PIONEER/rekordbox/exportExt.pdb';
const MARKE = '/PIONEER/cdj-stick.json';
const SHA = /^[0-9a-f]{64}$/;
/** Manifest copies are written after this many finished tracks or this many milliseconds, whichever comes first (and at every end). */
const MANIFEST_ALLE = 25;
const MANIFEST_NACH_MS = 5000;
/** Codes that end a run; every other code of a single track is a refusal of that track. */
const LAUF_ENDET = (code: string): boolean => code.startsWith('stick_') || code === 'export_laeuft' || code === 'pdb_pruefung' || code.startsWith('plan_');

export interface LaufKontext {
  /** The seam to the studio data. */
  z: QuellenZugang;
  /** The mount or folder of the stick: used for the lock, the marker and the manifest copy. All other changes go through `Dateien`. */
  wurzel: string;
  /** The registry folder (manifest copy, last run); null for the folder mode of the command line, which keeps no manifest and no copy on the stick. */
  register: string | null;
  /** `YYYY-MM-DD` of "date added" and "analyze date" in the databases. */
  datum: string;
  /** The unit (or `pid:<n>`) that holds the lock; without it the run takes no lock (folder mode). */
  unit?: string;
  lebt?: (unit: string) => boolean;
  /** The check of the stick right before the first change: throws `kein_stick`, `stick_nur_lesen` or `stick_dateisystem`. */
  pruefeStick?: () => void;
  /** Compute missing waveforms (default true). */
  welleRechnen?: boolean;
  versatzSamples?: number;
  grenze_bytes?: number;
  /** Test seam: the writer of `export.pdb`. */
  schreibeExport?: (tracks: TrackSatz[], listen: ListenBaum, opt: SchreibOptionen) => Buffer;
  /** Test seam: the time stamp noted in the registry. */
  jetzt?: () => string;
}

export interface LaufBericht {
  lauf: string;
  stick: string;
  zaehler: Record<string, number>;
  abgelehnt: Abgelehnt[];
  /** Beyond the plan's interface: the hints of every built track, as the folder mode reports them. */
  hinweise: { sha: string; code: string; text: string }[];
  ungeprueft_zeitbasis: string[];
  quelle_cues: Record<string, number>;
  /** Beyond the plan's interface: the playlists as written to the database (name and track count), for the report of folder mode. */
  listen: { name: string; tracks: number }[];
  dauer_ms: number;
  ende: 'fertig' | 'abgebrochen' | 'unterbrochen_musik' | 'stick_weg';
}

// ---- the checks of the stick -----------------------------------------------------------------------------------------------------------

/**
 * The checks right before the first change: a stick that is detected but of a file system we do not write, or mounted read-only, or one that is not
 * there any more. A folder that is not a detected stick (folder mode, tests) only has to exist and to be writable. `q` is the seam of `findeSticks`.
 */
export function pruefeStickVorSchreiben(wurzel: string, q: Parameters<typeof findeSticks>[0] = {}): void {
  let echt: string;
  try { echt = fs.realpathSync(wurzel); } catch { throw new CdjFehler('kein_stick', 'the stick is not mounted'); }
  const fund = findeSticks(q).find((f) => f.mount === echt || f.mount === wurzel);
  if (fund) {
    if ('grund' in fund.fs) throw new CdjFehler(fund.fs.grund);
    return;
  }
  try {
    if (!fs.statSync(echt).isDirectory()) throw new CdjFehler('kein_stick', 'the target is not a folder');
    fs.accessSync(echt, fs.constants.W_OK);
  } catch (e) {
    if (e instanceof CdjFehler) throw e;
    throw new CdjFehler('stick_nur_lesen', 'the folder is not writable');
  }
}

/** Re-reads a written export.pdb with our own reader; it must hold the expected track and playlist counts and no dangling reference. */
export function pruefeExport(bytes: Buffer, tracks: number, listen: number): void {
  let r: ReturnType<typeof liesExport>;
  try { r = liesExport(bytes); } catch (e) { throw new CdjFehler('pdb_pruefung', (e as Error).message); }
  if (r.tracks.length !== tracks) throw new CdjFehler('pdb_pruefung', `${r.tracks.length} track rows read back, ${tracks} written`);
  if (r.listen.length !== listen) throw new CdjFehler('pdb_pruefung', `${r.listen.length} playlist rows read back, ${listen} written`);
  if (r.hinweise.length > 0) throw new CdjFehler('pdb_pruefung', r.hinweise[0]);
}

// ---- helpers ---------------------------------------------------------------------------------------------------------------------------

/** `Contents` and `PIONEER` are ours: each is missing or a plain folder. A link or a file there is the target's problem, not a track's: `ziel_belegt`. */
function pruefeWurzelOrdner(wurzel: string): void {
  for (const n of ['Contents', 'PIONEER']) {
    let st: fs.Stats | null = null;
    try { st = fs.lstatSync(path.join(wurzel, n)); } catch { st = null; }
    if (st !== null && (st.isSymbolicLink() || !st.isDirectory())) throw new CdjFehler('ziel_belegt', `${n} is not a plain folder`);
  }
}

/** Every file of one manifest entry on the stick: audio, the three analysis files, the two pictures. */
function dateienVon(e: { stick_pfad: string; anlz_ordner: string; artwork_id: number }): string[] {
  const aus = [e.stick_pfad, anlzDatei(e.anlz_ordner, 'DAT'), anlzDatei(e.anlz_ordner, 'EXT'), anlzDatei(e.anlz_ordner, '2EX')];
  if (e.artwork_id > 0) aus.push(artworkPfad(e.artwork_id, false), artworkPfad(e.artwork_id, true));
  return aus;
}

/** Deletes the temporary names of this tool below `/Contents` and `/PIONEER`; names of any other form are never touched. */
function loescheStreuner(d: Dateien): number {
  let n = 0;
  const geh = (ordner: string): void => {
    for (const e of d.liste(ordner)) {
      const p = `${ordner === '/' ? '' : ordner}/${e.name}`;
      if (e.ordner) geh(p);
      else if (TMP_MUSTER.test(e.name)) { d.loesche(p); n++; }
    }
  };
  geh('/Contents');
  geh('/PIONEER');
  return n;
}

/** Removes `ordner` and then its parents while they are empty, but never `grenze` itself or anything above it. */
function raeumeLeere(d: Dateien, ordner: string, grenze: string): void {
  let p = ordner;
  while (p.startsWith(`${grenze}/`) && d.existiert(p) && d.liste(p).length === 0) {
    d.loesche(p);
    p = path.posix.dirname(p);
  }
}

function pruefePlan(plan: Plan): void {
  const unsicher = (z: { stick_pfad: string; anlz_ordner: string; artwork_id: number; sha: string }): boolean => !istEintrag({
    ...z, groesse: 0, sha_praefix: '', titel: '', kuenstler: null, inhalt_hash: '', teile: Object.fromEntries(TEILE.map((k) => [k, ''])), id: 1,
  });
  if (!Array.isArray(plan.satz) || !Array.isArray(plan.entfernt) || !Array.isArray(plan.baum)) throw new CdjFehler('plan_veraltet', 'the plan is damaged');
  if (plan.satz.some((e) => !istEintrag(e)) || plan.entfernt.some(unsicher)) throw new CdjFehler('plan_veraltet', 'the plan holds a path outside our tree');
}

const NICHT_DA = 'the stick holds a track that the catalog does not know any more; it is kept as it is';

// ---- the run ---------------------------------------------------------------------------------------------------------------------------

/**
 * Runs `plan` on the stick behind `d`. `fortschritt` is called after every track of the plan (written, done or skipped); `abbruch` is looked at between
 * tracks: an aborted run ends without touching the database (`reason` "musik" gives `unterbrochen_musik`). Errors of the file layer end the run; a stick
 * that is gone is the report `stick_weg`, anything else is thrown after the manifest was brought up to date.
 */
export async function fuehreAus(
  plan: Plan, ctx: LaufKontext, d: Dateien, fortschritt: (e: { track: number; von: number; sha: string }) => void, abbruch: AbortSignal,
): Promise<LaufBericht> {
  const start = Date.now();
  const lauf = randomBytes(6).toString('hex');
  pruefePlan(plan);
  ctx.pruefeStick?.();
  pruefeWurzelOrdner(ctx.wurzel);
  const freigabe = ctx.unit ? sperre(ctx.wurzel, ctx.unit, ctx.lebt) : null;
  let gehalten = false;
  try {
    return await fuehre(plan, ctx, d, fortschritt, abbruch, lauf, start);
  } catch (e) {
    if (e instanceof Gehalten) gehalten = true;           // a planted stop stands for a killed process: nothing is cleaned up
    throw e;
  } finally {
    if (!gehalten) freigabe?.();
  }
}

async function fuehre(
  plan: Plan, ctx: LaufKontext, d: Dateien, fortschritt: (e: { track: number; von: number; sha: string }) => void, abbruch: AbortSignal,
  lauf: string, start: number,
): Promise<LaufBericht> {
  const abgelehnt: Abgelehnt[] = [...plan.abgelehnt];
  const hinweise: LaufBericht['hinweise'] = [];
  const ungeprueft: string[] = [];
  const quelleCues: Record<string, number> = {};
  let listen: { name: string; tracks: number }[] = [];
  const zaehler: Record<string, number> = { neu: plan.neu.length, geaendert: plan.geaendert.length, gleich: plan.gleich, entfernt: 0, geschrieben: 0,
    uebersprungen: 0, tracks: 0 };
  const bericht = (ende: LaufBericht['ende']): LaufBericht => ({ lauf, stick: plan.stick, zaehler, abgelehnt, hinweise, ungeprueft_zeitbasis: ungeprueft,
    quelle_cues: quelleCues, listen, dauer_ms: Date.now() - start, ende });

  loescheStreuner(d);

  // the manifest as it stands (registry copy, stick copy or rebuilt from the stick), keyed by track id
  const alt: Manifest | null = ctx.register === null ? null : liesManifest(ctx.register, plan.stick, ctx.wurzel);
  const aktuell = new Map<number, ManifestEintrag>((alt?.tracks ?? []).map((e) => [e.id, e]));
  const kopieSchreiben = (): void => {
    if (ctx.register === null) return;
    const tracks: ManifestEintrag[] = [];
    const gesehen = new Set<number>();
    for (const e of plan.satz) { const x = aktuell.get(e.id); if (x) { tracks.push(x); gesehen.add(e.id); } }
    for (const [id, x] of aktuell) if (!gesehen.has(id)) tracks.push(x);          // entries the plan does not name (tracks that leave, until deleted)
    schreibeManifest(ctx.register, { version: 1, stick: plan.stick, herkunft: 'register', tracks }, ctx.wurzel);
  };
  /** The rows of the database on the stick as it is now (the previous run's), by track id; read once, empty when it is missing or unreadable. */
  let alteZeilen: Map<number, GelesenerTrack> | null = null;
  const alteZeile = (id: number): GelesenerTrack | undefined => {
    if (alteZeilen === null) {
      alteZeilen = new Map();
      try { for (const r of liesExport(d.lies(DB_HAUPT)).tracks) alteZeilen.set(r.id, r); } catch { /* no readable database: no old rows */ }
    }
    return alteZeilen.get(id);
  };

  let seitKopie = 0;
  let letzteKopie = Date.now();
  const stickDa = (): boolean => { try { return d.existiert(MARKE); } catch { return false; } };

  try {
    const dbTracks: TrackSatz[] = [];
    const n = plan.satz.length;
    for (let i = 0; i < n; i++) {
      if (abbruch.aborted) {
        kopieSchreiben();
        return bericht(abbruch.reason === 'musik' ? 'unterbrochen_musik' : 'abgebrochen');
      }
      const e = plan.satz[i];
      const modell = await spur(e);
      if (modell !== null) dbTracks.push(modell);
      fortschritt({ track: i + 1, von: n, sha: e.sha });
      if (seitKopie >= MANIFEST_ALLE || Date.now() - letzteKopie > MANIFEST_NACH_MS) {
        kopieSchreiben();
        seitKopie = 0;
        letzteKopie = Date.now();
      }
    }
    if (abbruch.aborted) {
      kopieSchreiben();
      return bericht(abbruch.reason === 'musik' ? 'unterbrochen_musik' : 'abgebrochen');
    }
    kopieSchreiben();

    // the databases: exportExt.pdb, then export.pdb after its re-read check; the old files stay until the rename
    const ids = new Set(dbTracks.map((t) => t.id));
    const baum: ListenBaum = plan.baum.map((k) => ({ ...k, tracks: k.tracks.filter((id) => ids.has(id)) }));
    const opt = { datum: ctx.datum };
    d.schreibe(DB_EXT, schreibeExportExtPdb());
    const haupt = (ctx.schreibeExport ?? schreibeExportPdb)(dbTracks, baum, opt);
    d.schreibe(DB_HAUPT, haupt, (gelesen) => pruefeExport(gelesen, dbTracks.length, baum.length));
    d.sync();
    zaehler.tracks = dbTracks.length;
    listen = baum.map((k) => ({ name: k.name, tracks: k.tracks.length }));

    // removal: the database no longer names these tracks, so their files are orphans from here on
    const behalten = new Set<string>();
    for (const e of plan.satz) for (const p of dateienVon(e)) behalten.add(falte(p));
    for (const z of plan.entfernt) {
      for (const p of dateienVon(z)) if (!behalten.has(falte(p))) d.loesche(p);
      raeumeLeere(d, path.posix.dirname(z.stick_pfad), '/Contents');
      raeumeLeere(d, z.anlz_ordner, '/PIONEER/USBANLZ');
      if (z.artwork_id > 0) raeumeLeere(d, path.posix.dirname(artworkPfad(z.artwork_id, false)), '/PIONEER/Artwork');
      aktuell.delete(z.id);
      zaehler.entfernt++;
    }
    kopieSchreiben();
    markeUndRegister();
    return bericht('fertig');
  } catch (err) {
    if (err instanceof Gehalten) throw err;
    if (!(err instanceof CdjFehler) && !stickDa()) {
      try { kopieSchreiben(); } catch { /* the stick is gone: the registry copy was the best effort */ }
      return bericht('stick_weg');
    }
    try { kopieSchreiben(); } catch { /* the original error is the one to report */ }
    throw err;
  }

  /** Marker plan hash and the registry's last run, after everything else (spec 4.10 step 3). */
  function markeUndRegister(): void {
    if (ctx.register === null) return;
    const marke = liesMarke(ctx.wurzel);
    if (marke !== null) schreibeMarke(ctx.wurzel, { ...marke, plan_hash: plan.id });
    try { new Register(ctx.register).vermerkeLauf(plan.stick, ctx.jetzt ? ctx.jetzt() : new Date().toISOString(), plan.id); } catch (e) {
      if (!(e instanceof CdjFehler) || e.code !== 'stick_unbenannt') throw e;
    }
  }

  /**
   * A track that is on the stick and was not rewritten in this run: its row must describe the files that are there, not the new source. The file
   * properties come from the old row; the row is kept only when the audio file still has the size of that row and the analysis files exist.
   * Otherwise the track has no row (its files are orphans; the manifest still holds the old entry, so the next plan renews it).
   */
  function behalten(t: TrackSatz, vorher: ManifestEintrag): TrackSatz | null {
    const z = alteZeile(vorher.id);
    if (z === undefined || z.dateityp === null || z.stick_pfad !== vorher.stick_pfad || t.stick_pfad !== vorher.stick_pfad
      || t.anlz_ordner !== vorher.anlz_ordner || d.groesse(vorher.stick_pfad) !== z.groesse
      || !d.existiert(anlzDatei(vorher.anlz_ordner, 'DAT')) || !d.existiert(anlzDatei(vorher.anlz_ordner, 'EXT'))) return null;
    t.groesse = z.groesse; t.dateityp = z.dateityp; t.dauer_s = z.dauer_s; t.rate_hz = z.rate_hz; t.bits = z.bits; t.bitrate_kbps = z.bitrate_kbps;
    t.artwork_id = z.artwork_id;
    t.welle = null; t.cover = null;
    return t;
  }

  /**
   * A track the run refuses but that stays on the stick (it is still in the plan): its row comes from the old database and the manifest, under
   * the same conditions as above. Null when the files no longer match.
   */
  function ausZeile(vorher: ManifestEintrag): TrackSatz | null {
    const z = alteZeile(vorher.id);
    if (z === undefined) return null;
    return behalten({
      sha: vorher.sha, id: vorher.id, artwork_id: z.artwork_id, titel: z.titel, kuenstler: z.kuenstler, album: z.album, genre: z.genre,
      label: z.label, remixer: z.remixer, mix_name: z.mix_name, jahr: z.jahr, kommentar: z.kommentar, bpm_x100: z.bpm_x100, tonart: z.tonart,
      dauer_s: z.dauer_s, rate_hz: z.rate_hz, bits: z.bits, bitrate_kbps: z.bitrate_kbps, groesse: z.groesse, dateityp: z.dateityp as Dateityp,
      quelle_pfad: '', stick_pfad: vorher.stick_pfad, anlz_ordner: vorher.anlz_ordner, raster: null, zeitbasis_geprueft: false, cues: [],
      welle: null, cover: null, hinweise: [],
    }, vorher);
  }

  /** One track of the plan. Returns its model for the database, or null when it has no row (refused, or unknown). */
  async function spur(e: ManifestEintrag): Promise<TrackSatz | null> {
    const vorher = aktuell.get(e.id);
    if (e.sha === '' || !SHA.test(e.sha)) {
      abgelehnt.push({ sha: '', posten: e.stick_pfad, grund: 'plan_veraltet', text: NICHT_DA });
      zaehler.uebersprungen++;
      return vorher === undefined ? null : ausZeile(vorher);
    }
    const fertig = vorher !== undefined && vorher.sha === e.sha && vorher.inhalt_hash === e.inhalt_hash
      && d.groesse(e.stick_pfad) === e.groesse && d.existiert(anlzDatei(e.anlz_ordner, 'DAT')) && d.existiert(anlzDatei(e.anlz_ordner, 'EXT'))
      && (e.artwork_id === 0 || (d.existiert(artworkPfad(e.artwork_id, false)) && d.existiert(artworkPfad(e.artwork_id, true))));
    const t = await baueSatz(ctx.z, e.sha, {
      id: e.id, belegtePfade: new Set(), belegteOrdner: new Map(), rasterLos: plan.optionen.rasterLos, grenze_bytes: ctx.grenze_bytes,
      vorgabe: { stick_pfad: e.stick_pfad, anlz_ordner: e.anlz_ordner, artwork_id: e.artwork_id },
    }, { welleRechnen: !fertig && ctx.welleRechnen !== false, coverRechnen: !fertig, memoryAbleiten: plan.optionen.memoryAbleiten,
      versatzSamples: ctx.versatzSamples });
    if (abbruch.aborted) return null;   // a waveform cut off by the stop reads as missing: the track is not done, the next run computes it
    if ('grund' in t) {
      abgelehnt.push({ sha: e.sha, posten: null, grund: t.grund, text: t.text });
      zaehler.uebersprungen++;
      return vorher === undefined ? null : ausZeile(vorher);
    }
    for (const code of t.hinweise) hinweise.push({ sha: t.sha, code, text: textVon(code) });
    if (t.hinweise.includes('zeitbasis_ungeprueft')) ungeprueft.push(t.sha);
    const quelle = t.hinweise.includes('deck_cues_naeherung') ? 'deck' : t.cues.some((c) => c.art === 'hot') ? 'cue_datei' : 'keine';
    quelleCues[quelle] = (quelleCues[quelle] ?? 0) + 1;

    if (fertig) {
      t.artwork_id = e.artwork_id;
      aktuell.set(e.id, e);
      return t;
    }
    // a source that changed after planning: not written; a track that is on the stick already keeps its files and, where they still match, its row
    const jetzt = eintragAus(t, ctx.z, t.cover !== null, plan.optionen.memoryAbleiten, e.artwork_id);
    if (!TEILE.every((k) => jetzt.teile[k] === e.teile[k]) || jetzt.groesse !== e.groesse) {
      abgelehnt.push({ sha: e.sha, posten: null, grund: 'plan_veraltet', text: textVon('plan_veraltet') });
      zaehler.uebersprungen++;
      return vorher === undefined ? null : behalten(t, vorher);
    }
    try {
      d.kopiere(t.quelle_pfad, t.stick_pfad);
      const groesse = d.groesse(t.stick_pfad);
      if (groesse !== t.groesse) throw new CdjFehler('track_ohne_datei', `the copy has ${groesse} bytes, the source ${t.groesse}`);
      d.schreibe(anlzDatei(t.anlz_ordner, 'DAT'), schreibeDat(t));
      d.schreibe(anlzDatei(t.anlz_ordner, 'EXT'), schreibeExt(t));
      if (t.welle) d.schreibe(anlzDatei(t.anlz_ordner, '2EX'), schreibe2ex(t));        // without a waveform the .2EX would hold nothing
      if (t.cover) {
        d.schreibe(artworkPfad(e.artwork_id, false), t.cover.klein);
        d.schreibe(artworkPfad(e.artwork_id, true), t.cover.gross);
      }
    } catch (err) {
      if (!(err instanceof CdjFehler) || LAUF_ENDET(err.code)) throw err;
      abgelehnt.push({ sha: e.sha, posten: null, grund: err.code, text: err.detail && err.code === 'track_ohne_datei' ? err.detail : textVon(err.code) });
      zaehler.uebersprungen++;
      return vorher === undefined ? null : behalten(t, vorher);
    }
    t.welle = null; t.cover = null;                         // the waveform and the pictures are on the stick; the model keeps only the id
    t.artwork_id = e.artwork_id;
    aktuell.set(e.id, e);
    zaehler.geschrieben++;
    seitKopie++;
    return t;
  }
}
