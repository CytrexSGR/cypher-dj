// Set to project (slice 1), the route: POST /mitschnitt/projekt {datei?} turns a recorded set (its journal <name>.set.jsonl and its end file) into a new
// production project. The pure part is project/set_project.ts; this file reads the files, evaluates the pattern texts in the child processes first
// (pattern_run.ts, like the jam draft), runs the build inside the project chain and writes with `projekte.kopiere` (the open project stays open, the
// core is untouched, a refusal leaves no folder behind). The loop player's cells are read from the live container and copied into audio/ of the new project
// (set_project_audio.ts).
//   Answer: { slug, name, takte, tempo_bpm, versatz_s, abschnitte [{name, von_takt, bis_takt}], spuren [{spur_id, name, quelle, clips}], hinweise, ohne_ziel_gruende? }
//   Reasons: mitschnitt_laeuft 409, kein_journal 404, journal_kaputt 422, kein_liveprojekt 409, set_zu_kurz 409, argument_ungueltig 400, beschaeftigt, and the
//   ones of the draft builder (kit_unbekannt, muster_fehler, entwurf_ungueltig ...).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { AblageFehler, type Projekte } from '../../project/storage.ts';
import { JAM_TAKTE, jamSchleife } from '../../project/jam_loop.ts';
import type { Projekt } from '../../project/model.ts';
import type { MusterErgebnis, MusterFehlschlag } from '../../project/pattern_clip.ts';
import { formatFehler, pruefeProjekt } from '../../project/model_check_project.ts';
import { journalLeser, setZuProjekt, SetFehler, type EndeDatei, type Journal } from '../../project/set_project.ts';
import { alsAntwort } from '../proj/area.ts';
import { strudelNotenVon } from '../proj/jam_production.ts';
import { kitKlaenge } from '../proj/kits.ts';
import { type Anfrage, type Antwort, ausCache, vorlauf } from '../proj/pattern_run.ts';
import { passendeLaenge } from '../../project/set_project_passend.ts';
import { ProjFehler, LIVE_SLUG } from '../proj/session_helpers.ts';
import { journalPfad } from './set_buch.ts';
import { schneide, setAudio } from './set_project_audio.ts';
import { maschinenHaken, type LaufQuelle } from './set_project_maschinen.ts';
import { segmenteVon } from './area.ts';
import { einsammelName } from '../../project/source_path.ts';
import { EXPORT_FENSTER_TAKTE_MAX, fensterAus, laeufeAus, liveSpur, type Fenster, type Wunsch } from '../../project/set_project_window.ts';

const NAME_MAX = 80;
const BLOCK = 32;   // texts per evaluation round: well below the 64 of the cache
const DATEI_NAME = /^[A-Za-z0-9_.-]{1,120}$/;

export interface SetProjektOptionen {
  /** The folder of the recordings (the one /mitschnitt/start writes to). */
  ordner(): string;
  /** A recording runs right now: its journal is still open. */
  laeuft(): boolean;
  projekte: Projekte;
  /** The folder of a project (to put the journal beside it). */
  projektOrdner(slug: string): string;
  seriell<T>(f: () => Promise<T>): Promise<T>;
  /** The evaluation of the texts in child processes (tests give a fake); default: pattern_run.ts. */
  vorlauf?(anfragen: Anfrage[]): Promise<unknown>;
  /** What the evaluation answered for one text (tests give a fake); default: the cache of pattern_run.ts. */
  lies?(a: Anfrage): Antwort | null;
  log?(z: Record<string, unknown>): void;
}

const ungueltig = (text: string): ProjFehler => new ProjFehler(400, 'argument_ungueltig', { detail: text });
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** The stem of a journal: a file name with or without `.wav` / `.set.jsonl`; a cut recording `<name>-01.wav` belongs to the journal `<name>`. */
function stammVon(ordner: string, datei: string | undefined): string {
  const stamme = (n: string): string => n.replace(/\.set\.jsonl$/, '').replace(/\.wav$/, '');
  if (datei !== undefined) {
    if (!DATEI_NAME.test(path.basename(datei))) throw ungueltig('datei: the name of a recording in the recordings folder');
    const n = stamme(path.basename(datei));
    for (const k of [n, n.replace(/-\d{2}$/, '')]) if (fs.existsSync(path.join(ordner, `${k}.set.jsonl`))) return path.join(ordner, k);
    throw new ProjFehler(404, 'kein_journal', { detail: `${n}.set.jsonl` });
  }
  let beste: { n: string; t: number } | null = null;
  try {
    for (const e of fs.readdirSync(ordner)) {
      if (!e.endsWith('.set.jsonl')) continue;
      const t = fs.statSync(path.join(ordner, e)).mtimeMs;
      if (!beste || t > beste.t) beste = { n: e, t };
    }
  } catch { /* no folder: no journal */ }
  if (!beste) throw new ProjFehler(404, 'kein_journal');
  return path.join(ordner, stamme(beste.n));
}

function endeDateiVon(stamm: string): EndeDatei | null {
  try {
    const j = JSON.parse(fs.readFileSync(`${stamm}.wav.json`, 'utf8')) as Record<string, unknown>;
    if (!zahl(j.s0) || !zahl(j.rate) || !zahl(j.frames) || j.ok === false) return null;
    return { s0: j.s0, rate: j.rate, frames: j.frames };
  } catch { return null; }
}

/** The live container as the set left it (saved beside the journal at stop), else the live project of the studio now. A saved copy in another
 *  format is refused: the live project of now would be another mixer than the one of the set. */
function liveVon(o: SetProjektOptionen, stamm: string, hinweise: string[]): Projekt {
  let gesichert: Projekt | undefined;
  try {
    const p = JSON.parse(fs.readFileSync(`${stamm}.set.live.json`, 'utf8')) as Projekt;
    if (p && p.live === true && Array.isArray(p.spuren)) gesichert = p;
  } catch { /* an older recording: the live project of now */ }
  if (gesichert) {
    const alt = formatFehler(gesichert);
    if (alt !== null) throw new ProjFehler(409, 'projekt_ungueltig', { text: alt, detail: alt });
    return gesichert;
  }
  try {
    const p = o.projekte.lies(LIVE_SLUG);
    if (p.live === true) { hinweise.push('the recording has no saved copy of the live container: the mixer of the live container as it is now was used'); return p; }
  } catch { /* none */ }
  throw new ProjFehler(409, 'kein_liveprojekt');
}

/** The run history of the live container, for a recording whose journal has no end line. */
function historie(o: SetProjektOptionen): unknown {
  try { return JSON.parse(fs.readFileSync(path.join(o.projektOrdner(LIVE_SLUG), 'maschine_verlauf.json'), 'utf8')).plaetze; } catch { return {}; }
}

const freierName = (stamm: string, vorhanden: Set<string>): string => {
  const rest = path.basename(stamm);
  for (let i = 1; ; i++) {
    const zusatz = i === 1 ? '' : ` (${i})`;
    const n = `Set ${rest}`.slice(0, NAME_MAX - zusatz.length) + zusatz;
    if (!vorhanden.has(n.toLowerCase())) return n;
  }
};

async function lies_(stamm: string, leser: ReturnType<typeof journalLeser>, nur?: RegExp): Promise<Journal> {
  // line by line: the journal of a whole night is larger than one string can be, and the server stays responsive while it is read
  let datei: fs.promises.FileHandle;
  try { datei = await fs.promises.open(journalPfad(`${stamm}.wav`)); } catch { throw new ProjFehler(404, 'kein_journal'); }
  try {
    for await (const zeile of datei.readLines()) if (!nur || nur.test(zeile)) leser.zeile(zeile);
    return leser.fertig();
  } catch (e) {
    if (e instanceof SetFehler) throw new ProjFehler(422, e.grund, { detail: e.message });
    throw e;
  } finally { await datei.close().catch(() => { /* the line reader closed it */ }); }
}

export async function setProjekt(o: SetProjektOptionen, body: Record<string, unknown>): Promise<{ code: number; j: Record<string, unknown> }> {
  const fremd = Object.keys(body).filter((x) => !['datei', 'von_s', 'takte', 'marke'].includes(x));
  if (fremd.length) throw ungueltig(`unknown field ${fremd[0]}; expected datei, von_s, takte, marke`);
  const { von_s, takte, marke } = body;
  if (von_s !== undefined && !(zahl(von_s) && von_s >= 0)) throw ungueltig('von_s: seconds into the recording, 0 or more');
  if (takte !== undefined && !(Number.isInteger(takte) && (takte as number) >= 1 && (takte as number) <= EXPORT_FENSTER_TAKTE_MAX)) {
    throw ungueltig(`takte: 1 to ${EXPORT_FENSTER_TAKTE_MAX} bars`);
  }
  if (marke !== undefined && !(Number.isInteger(marke) && marke !== 0)) throw ungueltig('marke: 1 = the first mark of the recording, -1 = the last');
  if (marke !== undefined && von_s !== undefined) throw ungueltig('marke or von_s, not both');
  // without any of the three: the whole set
  const wunsch: Wunsch | null = von_s === undefined && takte === undefined && marke === undefined ? null
    : { ...(von_s !== undefined ? { von_s: von_s as number } : {}), ...(takte !== undefined ? { takte: takte as number } : {}),
      ...(marke !== undefined ? { marke: marke as number } : {}) };
  if (body.datei !== undefined && (typeof body.datei !== 'string' || body.datei === '')) throw ungueltig('datei: the name of a recording');
  if (o.laeuft()) throw new ProjFehler(409, 'mitschnitt_laeuft');
  const ordner = o.ordner();
  const stamm = stammVon(ordner, body.datei as string | undefined);
  const vorab: string[] = [];
  const live = liveVon(o, stamm, vorab);
  const endeDatei = endeDateiVon(stamm);
  const taktBeats = live.taktart[0] * 4 / live.taktart[1];
  // the window needs the clock of the whole recording before the journal is read for real: a first pass over the few lines that tell it
  let fenster: Fenster | undefined, bereich: { von: number; bis: number } | undefined;
  if (wunsch) {
    const uhr = await lies_(stamm, journalLeser(), /^\{"art":"(kopf|uhr|neustart|marke|ende)"/);
    try { fenster = fensterAus(uhr.kopf, uhr.zeilen, uhr.ende, endeDatei, taktBeats, wunsch); } catch (e) {
      if (e instanceof SetFehler) throw new ProjFehler(e.grund === 'argument_ungueltig' ? 400 : 409, e.grund, { detail: e.message });
      throw e;
    }
    bereich = { von: fenster.B0, bis: fenster.B0 + fenster.takte * taktBeats };
  }
  const journal = await lies_(stamm, journalLeser(undefined, bereich));
  // LIVE: the same window of the recording, cut before the project exists (its hash goes into the clip)
  let schnitt: { datei: string; ordner: string; sha256: string } | undefined;
  if (fenster) {
    const ordnerTmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'set-live-'));
    const tmp = path.join(ordnerTmp, 'live.wav');
    const teile = segmenteVon(`${stamm}.wav`, false).map((x) => x.datei).filter((x) => fs.existsSync(x));
    const c = teile.length ? await schneide(teile, fenster.frame_von, fenster.frames, tmp) : null;
    if (c) schnitt = { datei: tmp, ordner: ordnerTmp, sha256: c.sha256 };
    else { vorab.push('no LIVE track: the recording of this window cannot be read'); fs.rmSync(ordnerTmp, { recursive: true, force: true }); }
  }

  // every pattern text is evaluated first, in the child processes; the build below only reads what they answered
  const texte = new Set<string>();
  for (const s of journal.kopf.stroeme ?? []) if (typeof s?.text === 'string') texte.add(s.text);
  for (const z of journal.zeilen) if (z.art === 'muster' && typeof z.text === 'string') texte.add(z.text);
  const anfragen: Anfrage[] = [...texte].filter((t) => t.trim() !== '' && !/^\s*silence\s*;?\s*$/.test(t)).map((code) => ({ code, takte: JAM_TAKTE }));
  // The cache of pattern_run.ts holds 64 answers and drops the oldest: a long set has more texts. So evaluate in batches below the cap and take
  // every answer out of the cache at once into a map of this call.
  const antworten = new Map<string, Antwort>();
  const lies = o.lies ?? ausCache;
  for (let i = 0; i < anfragen.length; i += BLOCK) {
    const block = anfragen.slice(i, i + BLOCK);
    await (o.vorlauf ?? vorlauf)(block);
    for (const a of block) { const r = lies(a); if (r) antworten.set(a.code, r); }
  }
  const fehlend = anfragen.filter((a) => !antworten.has(a.code)).length;
  if (fehlend > 0) vorab.push(`${fehlend} of ${anfragen.length} pattern texts could not be evaluated (not available): their clips are missing; repeat the call`);

  const ausKarte = (a: Anfrage): Antwort => antworten.get(a.code) ?? { ok: false, grund: 'muster_nicht_verfuegbar', fehler: 'Line 1: the pattern has not been evaluated: repeat the call' };
  const loopVon = (code: string): number | { fehler: string } => {
    const erg = ausKarte({ code, takte: JAM_TAKTE });
    if (!erg.ok) { const f = erg as MusterFehlschlag; return { fehler: `${f.grund}: ${f.fehler}` }; }
    return jamSchleife(erg as MusterErgebnis).loop_takte;
  };
  // the run lines of the journal win over the history at the stop: they hold only what played while recording (an older journal has none)
  const zeilenLaeufe = laeufeAus(journal.kopf, journal.maschine ?? []);
  const quelle: LaufQuelle = zeilenLaeufe ? 'zeilen' : journal.ende ? 'ende' : 'historie';
  const m = maschinenHaken(live, zeilenLaeufe ?? (journal.ende ? journal.ende.maschinen_verlauf : historie(o)) ?? {}, journal, quelle);
  let ton = setAudio(o.projektOrdner(LIVE_SLUG));
  const antwort = await o.seriell(async () => {
    let gruende: Record<string, Record<string, string>> = {};
    let r;
    try {
      const eingabe = { journal, live, endeDatei, aufnahme: `${path.basename(stamm)}.wav`, maschinenStarts: m.starts(0, Infinity), ...(fenster ? { fenster } : {}) };   // the converter keeps the ones inside the recording
      r = await passendeLaenge((hoechstens) => {
        gruende = {}; ton = setAudio(o.projektOrdner(LIVE_SLUG));   // a shorter try starts clean: only what the project uses is copied
        return setZuProjekt({ ...eingabe, ...(hoechstens ? { hoechstens } : {}) }, {
          strudelNoten: strudelNotenVon(live, ausKarte), kitKlaenge, loopVon, maschinen: m.haken, audio: ton.audio,
          meldung: (id, g) => { gruende[id] = { ...gruende[id], ...g }; },
        });
      });
    } catch (e) {
      if (e instanceof SetFehler) throw new ProjFehler(e.grund === 'set_zu_kurz' || e.grund === 'zu_gross' ? 409 : 422, e.grund, { detail: e.message });
      if (e instanceof ProjFehler) throw e;
      throw new ProjFehler(500, 'entwurf_ungueltig', { detail: (e as Error).message });
    }
    const name = freierName(stamm, new Set(o.projekte.liste().map((x) => x.name.toLowerCase())));
    let liveName: string | undefined;
    if (schnitt) {
      liveName = einsammelName('LIVE.wav', schnitt.sha256);
      const l = liveSpur(r.projekt, { sha256: schnitt.sha256, pfad_hinweis: `audio/${liveName}` }, r.takte * taktBeats);
      r.spuren.push({ spur_id: l.spur_id, name: 'LIVE', quelle: 'recording', clips: 1 });
      r.hinweise.push(...l.hinweise);
    }
    const g = pruefeProjekt(JSON.parse(JSON.stringify({ ...r.projekt, name })));
    if ('fehler' in g) throw new ProjFehler(500, 'entwurf_ungueltig', { detail: g.fehler });
    try {
      const neu = o.projekte.kopiere(LIVE_SLUG, name, g.projekt);   // a failure inside removes the new folder again
      try {
        ton.schreibe(o.projektOrdner(neu.slug));
        if (schnitt && liveName) {
          const audio = path.join(o.projektOrdner(neu.slug), 'audio');
          fs.mkdirSync(audio, { recursive: true });
          fs.copyFileSync(schnitt.datei, path.join(audio, liveName));
        }
      } catch (e) { fs.rmSync(o.projektOrdner(neu.slug), { recursive: true, force: true }); throw e; }
      const mitGruenden = Object.keys(gruende).length ? { ohne_ziel_gruende: gruende } : {};
      return { code: 200, j: { slug: neu.slug, name: neu.projekt.name, takte: r.takte, tempo_bpm: r.tempo_bpm, versatz_s: r.versatz_s, abschnitte: r.abschnitte, spuren: r.spuren,
        hinweise: [...vorab, ...r.hinweise, `DJ deck tracks are not converted; the recording ${path.basename(stamm)}.wav holds what they played`],
        ...mitGruenden } };
    } catch (e) {
      if (e instanceof AblageFehler) throw e;
      throw new ProjFehler(500, 'entwurf_ungueltig', { detail: (e as Error).message });
    }
  });
  if (schnitt) await fs.promises.rm(schnitt.ordner, { recursive: true, force: true });
  // provenance: the journal beside the project (an unknown file is ignored by the model). Over a gigabyte after a whole night: copied without blocking
  // the server and outside the project chain
  try {
    await fs.promises.copyFile(journalPfad(`${stamm}.wav`), path.join(o.projektOrdner(antwort.j.slug as string), 'set.jsonl'));
  } catch { /* the project is the result, the copy is a bonus */ }
  return antwort;
}

export function setProjektBereich(ctx: Pick<BereichKontext, 'log'> & Partial<BereichKontext>, o: SetProjektOptionen): Bereich {
  const handler = async (q: http.IncomingMessage, a: http.ServerResponse): Promise<void> => {
    let body: Record<string, unknown>;
    try { body = await koerper(q); } catch { return json(a, 400, { ok: false, grund: 'json', fehler: 'json' }); }
    try {
      const r = await setProjekt(o, body);
      json(a, r.code, r.j);
    } catch (e) {
      const r = alsAntwort(e, ctx as BereichKontext);
      json(a, r.code, r.j);
    }
  };
  const routen = (): Route[] => [{ methode: 'POST', pfad: '/mitschnitt/projekt', schutz: 'fremdePost', handler }];
  return { name: 'set_projekt', routen };
}
