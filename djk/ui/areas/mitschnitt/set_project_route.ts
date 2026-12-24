// Set to project (slice 1), the route: POST /mitschnitt/projekt {datei?} turns a recorded set (its journal <name>.set.jsonl and its end file) into a new
// production project. The pure part is project/set_project.ts; this file reads the files, evaluates the pattern texts in the child processes first
// (pattern_run.ts, like the jam draft), runs the build inside the project chain and writes with `projekte.kopiere` (the open project stays open, the
// core is untouched, a refusal leaves no folder behind). The loop player's cells are read from the live container and copied into audio/ of the new project
// (set_project_audio.ts).
//   Answer: { slug, name, takte, tempo_bpm, versatz_s, abschnitte [{name, von_takt, bis_takt}], spuren [{spur_id, name, quelle, clips}], hinweise, ohne_ziel_gruende? }
//   Reasons: mitschnitt_laeuft 409, kein_journal 404, journal_kaputt 422, kein_liveprojekt 409, set_zu_kurz 409, argument_ungueltig 400, beschaeftigt, and the
//   ones of the draft builder (kit_unbekannt, muster_fehler, entwurf_ungueltig ...).
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { fuehreListeAus } from '../../project/commands.ts';
import { maschineAmPlatz } from '../../project/commands_machine.ts';
import { masterBeats } from '../../project/machine_ausrollen.ts';
import { maschineZuArrangement } from '../../project/machine_arrangement.ts';
import { laufZuAbschnitten, leseDatei, type Lauf } from '../../project/machine_history.ts';
import { AblageFehler, type Projekte } from '../../project/storage.ts';
import { JAM_TAKTE, jamSchleife } from '../../project/jam_loop.ts';
import type { Projekt } from '../../project/model.ts';
import type { PlaceNumber } from '../../project/model_types.ts';
import type { MusterErgebnis, MusterFehlschlag } from '../../project/pattern_clip.ts';
import { formatFehler, pruefeProjekt } from '../../project/model_check_project.ts';
import { journalLeser, setZuProjekt, SetFehler, type EndeDatei, type SpurAntwort } from '../../project/set_project.ts';
import { alsAntwort } from '../proj/area.ts';
import { strudelNotenVon } from '../proj/jam_production.ts';
import { type Anfrage, type Antwort, ausCache, vorlauf } from '../proj/pattern_run.ts';
import { ProjFehler, LIVE_SLUG, rastend } from '../proj/session_helpers.ts';
import { journalPfad } from './set_buch.ts';
import { setAudio } from './set_project_audio.ts';
import { pultPlaceIds } from '../../../contract/pult.ts';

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

/** The machine part: every run of a machine place that overlaps the recording becomes an arrangement group (project/machine_arrangement.ts). */
function maschinenHaken(live: Projekt, verlaufRoh: unknown): { starts(B0: number, endBeat: number): number[]; haken: NonNullable<Parameters<typeof setZuProjekt>[1]['maschinen']> } {
  let plaetze: Record<string, Lauf[]> = {};
  try { plaetze = leseDatei({ schema: 2, plaetze: verlaufRoh }).plaetze; } catch { /* no history */ }
  const zuschneiden = (l: Lauf, B0: number, endBeat: number): Lauf | null => {
    const e = l.eintraege.map((x, i) => ({ x, bis: i + 1 < l.eintraege.length ? l.eintraege[i + 1].ab_beat : (l.stopp_beat ?? Infinity) }));
    const drin = e.filter((s) => s.bis > B0 + 1e-9 && s.x.ab_beat < endBeat - 1e-9);
    if (drin.length === 0) return null;
    const eintraege = drin.map((s) => ({ muster: s.x.muster, ab_beat: Math.max(s.x.ab_beat, B0) }));
    const letztesEnde = drin[drin.length - 1].bis;
    const stopp = Math.min(l.stopp_beat ?? Infinity, endBeat);
    return { start_beat: eintraege[0].ab_beat, eintraege, fill: l.fill, ...(letztesEnde > endBeat || l.stopp_beat !== undefined ? { stopp_beat: stopp } : {}) };
  };
  return {
    starts: (B0, endBeat) => Object.values(plaetze).flatMap((ls) => ls.flatMap((l) => { const z = zuschneiden(l, B0, endBeat); return z ? z.eintraege.map((x) => x.ab_beat) : []; })),
    haken: (gebaut, z) => {
      let projekt = gebaut;
      const hinweise: string[] = [], spuren: SpurAntwort[] = [];
      for (const [platzTxt, laeufe] of Object.entries(plaetze)) {
        const platz = Number(platzTxt) as PlaceNumber;
        const lauf = laeufe.flatMap((l) => { const t = zuschneiden(l, z.B0, z.endBeat); return t ? [t] : []; });
        if (lauf.length === 0) continue;
        let g;
        try { g = maschineAmPlatz(live, platz); } catch { hinweise.push(`machine place ${platz}: the live container holds no machine there any more; its runs are not converted`); continue; }
        const m = g.maschine;
        if (!m) continue;
        const sp = live.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen);
        let gruppeId: string | undefined;
        for (const l of lauf) {
          const abschn = laufZuAbschnitten(l, (muster) => masterBeats(m, sp.map((s) => s.mzellen?.[muster - 1] ?? null)));
          if (abschn.length === 0) continue;
          try {
            const r = maschineZuArrangement(projekt, { maschine: m, spuren: sp, name: `Live ${pultPlaceIds[platz - 1]}` }, abschn, {
              ab_beat: l.eintraege[0].ab_beat - z.B0, ...(gruppeId ? { gruppe_id: gruppeId } : {}),
              rastend: (i) => {
                const gd = sp[i]?.geraet as { name?: string; graph?: string } | undefined;
                return gd?.name === 'bk' && gd.graph ? new Set(rastend(gd.graph) ?? Array.from({ length: 64 }, (_, k) => k)) : new Set<number>();
              } });
            projekt = fuehreListeAus(projekt, r.befehle).projekt;
            gruppeId = (projekt.gruppen ?? []).find((x) => x.name === r.bericht.gruppe_name)?.id;
            for (const s of r.bericht.spuren) {
              const id = projekt.spuren.find((x) => x.name === s.name && x.ausgang?.id === gruppeId)?.id ?? '';
              spuren.push({ spur_id: id, name: s.name, quelle: `maschine ${platz}`, clips: s.clips });
            }
            hinweise.push(...r.bericht.hinweise.map((h) => `machine ${platz}: ${h}`));
          } catch (e) {
            hinweise.push(`machine ${platz}: a run from bar ${Math.floor((l.eintraege[0].ab_beat - z.B0) / z.taktBeats) + 1} was not converted (${(e as Error).message})`);
          }
        }
      }
      return { projekt, hinweise, spuren };
    },
  };
}

const freierName = (stamm: string, vorhanden: Set<string>): string => {
  const rest = path.basename(stamm);
  for (let i = 1; ; i++) {
    const zusatz = i === 1 ? '' : ` (${i})`;
    const n = `Set ${rest}`.slice(0, NAME_MAX - zusatz.length) + zusatz;
    if (!vorhanden.has(n.toLowerCase())) return n;
  }
};

export async function setProjekt(o: SetProjektOptionen, body: Record<string, unknown>): Promise<{ code: number; j: Record<string, unknown> }> {
  const fremd = Object.keys(body).filter((x) => x !== 'datei');
  if (fremd.length) throw ungueltig(`unknown field ${fremd[0]}; expected datei`);
  if (body.datei !== undefined && (typeof body.datei !== 'string' || body.datei === '')) throw ungueltig('datei: the name of a recording');
  if (o.laeuft()) throw new ProjFehler(409, 'mitschnitt_laeuft');
  const ordner = o.ordner();
  const stamm = stammVon(ordner, body.datei as string | undefined);
  // line by line: the journal of a whole night is larger than one string can be, and the server stays responsive while it is read
  let datei: fs.promises.FileHandle;
  try { datei = await fs.promises.open(journalPfad(`${stamm}.wav`)); } catch { throw new ProjFehler(404, 'kein_journal'); }
  let journal;
  try {
    const leser = journalLeser();
    for await (const zeile of datei.readLines()) leser.zeile(zeile);
    journal = leser.fertig();
  } catch (e) {
    if (e instanceof SetFehler) throw new ProjFehler(422, e.grund, { detail: e.message });
    throw e;
  } finally { await datei.close().catch(() => { /* the line reader closed it */ }); }
  const vorab: string[] = [];
  const live = liveVon(o, stamm, vorab);
  const endeDatei = endeDateiVon(stamm);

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
  const verlaufRoh = (journal.ende?.maschinen_verlauf ?? {}) as unknown;
  const m = maschinenHaken(live, verlaufRoh);
  const ton = setAudio(o.projektOrdner(LIVE_SLUG));
  const antwort = await o.seriell(async () => {
    const gruende: Record<string, Record<string, string>> = {};
    let r;
    try {
      const eingabe = { journal, live, endeDatei, aufnahme: `${path.basename(stamm)}.wav`, maschinenStarts: m.starts(0, Infinity) };   // the converter keeps the ones inside the recording
      r = setZuProjekt(eingabe, {
        strudelNoten: strudelNotenVon(live, ausKarte), loopVon, maschinen: m.haken, audio: ton.audio,
        meldung: (id, g) => { gruende[id] = { ...gruende[id], ...g }; },
      });
    } catch (e) {
      if (e instanceof SetFehler) throw new ProjFehler(e.grund === 'set_zu_kurz' ? 409 : 422, e.grund, { detail: e.message });
      if (e instanceof ProjFehler) throw e;
      throw new ProjFehler(500, 'entwurf_ungueltig', { detail: (e as Error).message });
    }
    const name = freierName(stamm, new Set(o.projekte.liste().map((x) => x.name.toLowerCase())));
    const g = pruefeProjekt(JSON.parse(JSON.stringify({ ...r.projekt, name })));
    if ('fehler' in g) throw new ProjFehler(500, 'entwurf_ungueltig', { detail: g.fehler });
    try {
      const neu = o.projekte.kopiere(LIVE_SLUG, name, g.projekt);   // a failure inside removes the new folder again
      try { ton.schreibe(o.projektOrdner(neu.slug)); } catch (e) { fs.rmSync(o.projektOrdner(neu.slug), { recursive: true, force: true }); throw e; }
      const mitGruenden = Object.keys(gruende).length ? { ohne_ziel_gruende: gruende } : {};
      return { code: 200, j: { slug: neu.slug, name: neu.projekt.name, takte: r.takte, tempo_bpm: r.tempo_bpm, versatz_s: r.versatz_s, abschnitte: r.abschnitte, spuren: r.spuren,
        hinweise: [...vorab, ...r.hinweise], ...mitGruenden } };
    } catch (e) {
      if (e instanceof AblageFehler) throw e;
      throw new ProjFehler(500, 'entwurf_ungueltig', { detail: (e as Error).message });
    }
  });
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
