// The plan of a run (plan task 19, spec 4.10, 5.2): what has to change on a stick so that it holds the assignment. Built from the source adapter and the
// manifest alone: it reads no audio samples, no waveform and no stick file, so it is cheap and repeatable; the plan file is the only thing the run
// reads, and the run never recomputes a name or an id. Names, ids, artwork ids and analysis folders of tracks in the manifest are kept for good; a
// new track gets the lowest free id and a name that no entry of the manifest holds, also not one that is about to leave.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CdjFehler, textVon } from './reasons.ts';
import { aufloesen, baueSatz, vergibArtwork } from './source.ts';
import type { QuellenZugang } from './source.ts';
import { anlzOrdner, falte } from './names.ts';
import { baueBaum } from './baum.ts';
import { vergleiche, schluessel } from './diff.ts';
import { hashVon, kanonisch, pruefeStickId } from './manifest.ts';
import type { Manifest, ManifestEintrag } from './manifest.ts';
import type { Zuordnung } from './assignment.ts';
import type { ListenBaum, TrackSatz } from './model.ts';

export { kanonisch } from './manifest.ts';

export interface PlanZeile {
  sha: string; id: number; artwork_id: number; titel: string; kuenstler: string | null; stick_pfad: string; anlz_ordner: string; groesse: number;
}
export interface Abgelehnt { sha: string; posten: string | null; grund: string; text: string }
export interface Plan {
  id: string;
  stick: string;
  neu: PlanZeile[];
  geaendert: (PlanZeile & { warum: string[] })[];
  entfernt: PlanZeile[];
  gleich: number;
  /** A track the source refused (`sha`), or a posting that does not resolve (`posten`, `sha` empty). */
  abgelehnt: Abgelehnt[];
  bytes: { neu: number; frei_danach: number };
  hinweise: Record<string, number>;
  /** The target state of every kept and new track, in the order of the wish; with mirroring off, tracks that stay on the stick follow. */
  satz: ManifestEintrag[];
  baum: ListenBaum;
  optionen: Zuordnung['optionen'];
}
export interface PlanKontext {
  stickId: string;
  /** The stick's mount or folder when present; the plan itself reads nothing from it (the manifest was read by the caller). */
  wurzel: string | null;
  z: QuellenZugang;
  wunsch: Zuordnung;
  manifest: Manifest;
  stick: { frei: number; grenze_bytes: number };
  versatzSamples?: number;
}

const MIB = 1024 * 1024;
/**
 * The most tracks a stick is planned with: the size the export was tested at (tests/gross.test.mjs), the order of magnitude of the reference library.
 * It is not a device limit: players take more, but nothing above this size has been read back with both foreign readers.
 */
export const MAX_TRACKS = 2500;
const PUFFER_MIN = 64 * MIB;
const PUFFER_ANTEIL = 0.05;
const SHA = /^[0-9a-f]{64}$/;
const ANLZ_VORSPANN = 'PIONEER/USBANLZ/';

// ---- size estimates (the exact sizes exist only after the run; the plan must refuse a full stick before anything is written) ------------------------

/** The three ANLZ files of a track: a fixed part, the waveform sections (about 1 KiB per second of audio over .EXT and .2EX), grid and cues. */
function anlzSchaetzung(t: TrackSatz): number {
  return 32 * 1024 + Math.ceil(1100 * t.dauer_s) + 8 * (t.raster?.length ?? 0) + 160 * t.cues.length;
}
/** Both databases: tables with their pages, about 2 KiB per track row with its strings and index, 100 bytes per list posting. */
function datenbankSchaetzung(tracks: number, eintraege: number): number {
  return 400 * 1024 + 2048 * tracks + 100 * eintraege;
}

// ---- the plan id and the plan file ---------------------------------------------------------------------------------------------------------

/** The sha256 of the canonical JSON of the plan without its `id` and without `bytes.frei_danach` (the free space changes without a change of plan). */
export function planId(p: Plan): string {
  const ohne = { ...p, id: undefined, bytes: { neu: p.bytes.neu } };
  return createHash('sha256').update(kanonisch(ohne), 'utf8').digest('hex');
}

const planDatei = (registerOrdner: string, stickId: string): string => path.join(registerOrdner, 'plaene', `${stickId}.json`);

/** One plan per stick, `<register>/plaene/<stick id>.json`, through a temporary name and a rename; a new plan replaces the old one. */
export function schreibePlan(registerOrdner: string, plan: Plan): void {
  pruefeStickId(plan.stick);
  const ordner = path.join(registerOrdner, 'plaene');
  fs.mkdirSync(ordner, { recursive: true });
  const ziel = planDatei(registerOrdner, plan.stick);
  const tmp = `${ziel}.${process.pid}.${Date.now().toString(36)}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o644);
  try {
    try { fs.writeSync(fd, `${JSON.stringify(plan, null, 1)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, ziel);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the original error is the one to report */ }
    throw e;
  }
}

/** The plan of a stick, or null when there is none or the file is damaged, edited (its id no longer matches its content) or of another stick. */
export function liesPlan(registerOrdner: string, stickId: string): Plan | null {
  pruefeStickId(stickId);
  let j: Plan;
  try {
    const st = fs.lstatSync(planDatei(registerOrdner, stickId));
    if (!st.isFile() || st.size > 256 * MIB) return null;
    j = JSON.parse(fs.readFileSync(planDatei(registerOrdner, stickId), 'utf8')) as Plan;
  } catch { return null; }
  if (j === null || typeof j !== 'object' || j.stick !== stickId || typeof j.id !== 'string' || !SHA.test(j.id)) return null;
  if (!Array.isArray(j.satz) || !Array.isArray(j.neu) || !Array.isArray(j.geaendert) || !Array.isArray(j.entfernt) || !Array.isArray(j.baum)) return null;
  if (typeof j.bytes !== 'object' || j.bytes === null || typeof j.bytes.neu !== 'number') return null;
  return planId(j) === j.id ? j : null;
}

// ---- building the plan ---------------------------------------------------------------------------------------------------------------------

const zeileVon = (e: ManifestEintrag): PlanZeile => ({ sha: e.sha, id: e.id, artwork_id: e.artwork_id, titel: e.titel, kuenstler: e.kuenstler,
  stick_pfad: e.stick_pfad, anlz_ordner: e.anlz_ordner, groesse: e.groesse });

/** Every analysis folder a sha may have been given (its windows in order), so that an entry read back from a stick can be matched to a track. */
function ordnerFenster(sha: string): string[] {
  const belegt = new Map<string, string>();
  const aus: string[] = [];
  for (;;) {
    let o: string;
    try { o = anlzOrdner(sha, belegt); } catch { return aus; }
    aus.push(o);
    belegt.set(o.slice(`/${ANLZ_VORSPANN}`.length), '#');
  }
}

/**
 * An entry without a sha (rebuilt from a stick) is claimed by the wanted track whose analysis folder it holds and whose file has the size it states.
 * The entry stays of uncertain state, so the track is rewritten under the names and ids the stick already has.
 */
function beanspruche(eintraege: ManifestEintrag[], gewollt: string[], z: QuellenZugang): ManifestEintrag[] {
  const unsicher = new Map<string, ManifestEintrag>();
  for (const e of eintraege) if (e.sha === '') unsicher.set(e.anlz_ordner, e);
  if (unsicher.size === 0) return eintraege;
  const bekannt = new Set(eintraege.map((e) => e.sha).filter((s) => s !== ''));
  for (const sha of gewollt) {
    if (bekannt.has(sha) || !SHA.test(sha)) continue;
    const pfad = z.katalogSha(sha)?.pfad;
    const info = pfad ? z.datei(pfad) : null;
    if (!info) continue;
    for (const ordner of ordnerFenster(sha)) {
      const e = unsicher.get(ordner);
      if (e === undefined || e.sha !== '' || e.groesse !== info.groesse) continue;
      e.sha = sha; e.sha_praefix = sha.slice(0, 16);
      bekannt.add(sha);
      break;
    }
  }
  return eintraege;
}

/**
 * The manifest entry of a built track: the hashes of its five parts and the paths and ids it keeps. Cover and waveform hash the source key
 * (`groesse|mtimeMs`) of the audio file, never the bytes, so the plan reads no audio; the run builds the same entry again to see whether a source
 * changed after planning.
 */
export function eintragAus(t: TrackSatz, z: QuellenZugang, hatCover: boolean, memoryAbleiten: boolean, artworkId: number): ManifestEintrag {
  const info = z.datei(t.quelle_pfad);
  const quellSchluessel = info ? `${info.groesse}|${info.mtimeMs}` : '';
  const teile = {
    tags: hashVon({ titel: t.titel, kuenstler: t.kuenstler, album: t.album, genre: t.genre, label: t.label, remixer: t.remixer, mix_name: t.mix_name,
      jahr: t.jahr, kommentar: t.kommentar, bpm_x100: t.bpm_x100, tonart: t.tonart, dauer_s: t.dauer_s, rate_hz: t.rate_hz, bits: t.bits,
      bitrate_kbps: t.bitrate_kbps, groesse: t.groesse, dateityp: t.dateityp }),
    cues: hashVon(t.cues),
    raster: hashVon({ raster: t.raster, geprueft: t.zeitbasis_geprueft }),
    cover: hashVon({ quelle: quellSchluessel, cover: hatCover }),
    welle: hashVon({ quelle: quellSchluessel }),
  };
  return { sha: t.sha, id: t.id, artwork_id: artworkId, stick_pfad: t.stick_pfad, anlz_ordner: t.anlz_ordner, groesse: t.groesse,
    sha_praefix: t.sha.slice(0, 16), titel: t.titel, kuenstler: t.kuenstler, teile, inhalt_hash: hashVon({ teile, memoryAbleiten }) };
}

const zuViele = (n: number): CdjFehler => new CdjFehler('zu_viele_tracks',
  `${n} tracks would be on the stick, the export is tested up to ${MAX_TRACKS}; assign fewer tracks`);

const lehnAb = (sha: string, posten: string | null, grund: string, text = textVon(grund)): Abgelehnt => ({ sha, posten, grund, text });

/**
 * Plans one stick. Every wanted track is built as the run would build it, except that no waveform is read or computed (its part of the manifest is the
 * source's size and time) and the cover pictures are dropped as soon as their size and presence are known. Throws `stick_voll` when the new files, the
 * databases and the buffer (the larger of 5 percent and 64 MiB) do not fit the free space; removals are not credited (they come after the databases).
 */
export async function planen(ctx: PlanKontext): Promise<Plan> {
  pruefeStickId(ctx.stickId);
  const opt = ctx.wunsch.optionen;
  // the waveform is neither read nor computed while planning; its absence is no hint here
  const z: QuellenZugang = { ...ctx.z, welleLesen: () => null };
  const aufgeloest = aufloesen(ctx.z, { saetze: ctx.wunsch.saetze, listen: ctx.wunsch.listen, shas: ctx.wunsch.shas });
  if (aufgeloest.shas.length > MAX_TRACKS) throw zuViele(aufgeloest.shas.length);       // before any track is built
  const abgelehnt: Abgelehnt[] = aufgeloest.fehler.map((f) => (SHA.test(f.posten) ? lehnAb(f.posten, null, f.grund) : lehnAb('', f.posten, f.grund)));
  const hinweise: Record<string, number> = {};
  const zaehle = (code: string): void => { hinweise[code] = (hinweise[code] ?? 0) + 1; };

  const ist: ManifestEintrag[] = beanspruche(ctx.manifest.tracks.map((e) => ({ ...e, teile: { ...e.teile } })), aufgeloest.shas, ctx.z);
  const istNachSha = new Map(ist.filter((e) => e.sha !== '').map((e) => [e.sha, e]));
  const benutzteIds = new Set(ist.map((e) => e.id));
  const artwork = new Map<string, number>();                                // never reused: also the ids of tracks that leave stay taken
  for (const e of ist) if (e.artwork_id > 0) artwork.set(schluessel(e), e.artwork_id);
  const belegtePfade = new Set(ist.map((e) => falte(e.stick_pfad)));
  const belegteOrdner = new Map(ist.map((e) => [e.anlz_ordner.slice(`/${ANLZ_VORSPANN}`.length), e.sha === '' ? `#${e.id}` : e.sha]));
  const naechsteId = (): number => { let n = 1; while (benutzteIds.has(n)) n++; return n; };

  const soll: ManifestEintrag[] = [];
  const mehr = new Map<string, { anlz: number; cover: number }>();   // size estimates per sha, for the capacity check
  const idVon = new Map<string, number>();
  for (const sha of aufgeloest.shas) {
    const alt = istNachSha.get(sha);
    const id = alt ? alt.id : naechsteId();
    const t = await baueSatz(z, sha, {
      id, belegtePfade, belegteOrdner, rasterLos: opt.rasterLos, grenze_bytes: ctx.stick.grenze_bytes,
      vorgabe: alt ? { stick_pfad: alt.stick_pfad, anlz_ordner: alt.anlz_ordner, artwork_id: alt.artwork_id } : undefined,
    }, { welleRechnen: false, coverRechnen: true, memoryAbleiten: opt.memoryAbleiten, versatzSamples: ctx.versatzSamples });
    if ('grund' in t) {
      abgelehnt.push(lehnAb(sha, null, t.grund, t.text));
      if (t.grund === 'kein_raster') zaehle('kein_raster');
      if (!opt.spiegeln && alt) idVon.set(sha, alt.id);                     // it stays on the stick: it keeps its playlist place
      continue;
    }
    benutzteIds.add(id);
    idVon.set(sha, id);
    const hatCover = t.cover !== null;
    const coverBytes = t.cover ? t.cover.klein.length + t.cover.gross.length : 0;
    t.cover = null; t.welle = null;                                         // the pictures are not needed any more: only their size and presence
    let artworkId = 0;
    if (hatCover) {
      artworkId = alt && alt.artwork_id > 0 ? alt.artwork_id : (vergibArtwork([sha], artwork).get(sha) as number);
      artwork.set(sha, artworkId);
    }
    for (const code of t.hinweise) if (code !== 'welle_fehlt') zaehle(code);
    if (t.raster === null) zaehle('kein_raster');
    soll.push({ ...eintragAus(t, ctx.z, hatCover, opt.memoryAbleiten, artworkId), sha, sha_praefix: sha.slice(0, 16) });   // the wanted sha, not a sibling's
    mehr.set(sha, { anlz: anlzSchaetzung(t), cover: coverBytes });
  }

  const v = vergleiche(soll, ist);
  const entfernt = opt.spiegeln ? v.entfernt : [];
  const bleibt = opt.spiegeln ? [] : v.entfernt;                            // mirroring off: they stay on the stick and in its database
  if (soll.length + bleibt.length > MAX_TRACKS) throw zuViele(soll.length + bleibt.length);

  const baum = baueBaum(aufgeloest.baum, idVon);
  const eintraege = baum.reduce((n, k) => n + k.tracks.length, 0);
  let bytes = datenbankSchaetzung(soll.length + bleibt.length, eintraege);
  for (const e of v.neu) { const m = mehr.get(e.sha) as { anlz: number; cover: number }; bytes += e.groesse + m.anlz + m.cover; }
  for (const g of v.geaendert) { const m = mehr.get(g.soll.sha) as { anlz: number; cover: number }; bytes += m.anlz + m.cover; }
  const puffer = Math.max(Math.ceil(bytes * PUFFER_ANTEIL), PUFFER_MIN);
  if (bytes + puffer > ctx.stick.frei) {
    const noetig = bytes + puffer;
    throw new CdjFehler('stick_voll',
      `needs ${noetig} bytes including a buffer of ${puffer}, ${ctx.stick.frei} are free: short by ${noetig - ctx.stick.frei} bytes`);
  }

  const plan: Plan = {
    id: '', stick: ctx.stickId,
    neu: v.neu.map(zeileVon),
    geaendert: v.geaendert.map((g) => ({ ...zeileVon(g.soll), warum: g.warum })),
    entfernt: entfernt.map(zeileVon),
    gleich: v.gleich.length,
    abgelehnt,
    bytes: { neu: bytes, frei_danach: ctx.stick.frei - bytes },
    hinweise: Object.fromEntries(Object.entries(hinweise).sort(([a], [b]) => (a < b ? -1 : 1))),
    satz: [...soll, ...bleibt],
    baum,
    optionen: { ...opt },
  };
  plan.id = planId(plan);
  return plan;
}

