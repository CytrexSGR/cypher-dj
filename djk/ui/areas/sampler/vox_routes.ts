// VOX (plan P3-vox, task 2): word transcripts of a vocal file and loops built from its takes. Four routes, all by the absolute path of an audio file (checked with
// importe.ts loeseAuf against the folders the page may read) or, for the reading routes, by the sha256 of the file:
//   POST /vox/transkript {pfad, sprache?, neu?}   one whisper run (child process, GPU, one at a time), the transcript is stored by sha256 (sampler/worte.ts)
//   GET  /vox/regionen   ?pfad|sha &von_s &bis_s &suche &max    the speech regions of the transcript, one text line each
//   GET  /vox/woerter    ?pfad|sha &von_s &bis_s                the words of a time window (at most 120 s, 200 words)
//   POST /vox/loop {pfad, name, beats, takes[], spitze_db?, schneiden?}   takes of the file become a library loop (+ its words), optionally cut at once
// Every answer has a short English `text` that an agent can read as it is. A Bereich of its own, so that the route lists of the sampler Bereiche stay as pinned.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { ImportFehler, erlaubteWurzeln, importArtVon, loeseAuf, type Wurzel } from '../../importe.ts';
import { ROH_MAX_BYTES } from '../../http/roh.ts';
import { LOOP_NAME } from '../../loops.ts';
import { legeSchnitt, SchnittFehler, samplerOrdner, type Ordner } from '../../sampler/schnitt.ts';
import { leseWorte, worteDatei, WorteUngueltig, type Worte } from '../../sampler/worte.ts';
import { TranskriptLauf, baueVoxLoop, transkriptFristMs, wavDauerS, type LaufErgebnis } from '../../sampler/worte_run.ts';
import { alsAntwort, leseKoerper } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';

export interface VoxOptionen {
  python: string; cwd: string; ordner?: string; loops: string; module: string;
  programm?: string[]; loopProgramm?: string[];   // tests: another program instead of `python -m werkstatt.worte` / `werkstatt.vox_loop` (the contract arguments are appended)
  fristMs?: number; killMs?: number;              // tests: the time limit of a transcript run and the grace between SIGTERM and SIGKILL
  erlaubt?: () => Wurzel[];                       // the folders a path may lie in; default erlaubteWurzeln()
}

const BEATS = [4, 8, 16, 32];
const REGIONEN_STANDARD = 30, REGIONEN_MAX = 200, WOERTER_MAX = 200, FENSTER_MAX_S = 120, TAKES_MAX = 16;
const VORLAUF_S = 0.03, NACHLAUF_S = 0.25;   // a take given by region: lead-in and tail (the track_shots precedent), the tail clipped at the next region
const KILL_MS = 5000;

const arg = (text: string, detail?: string): ProjFehler => new ProjFehler(400, 'argument_ungueltig', { text, ...(detail ? { detail } : {}) });
const nurSchluessel = (d: Record<string, unknown>, ...erlaubt: string[]): void => {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { text: `${k}: the request has no field of that name`, detail: k });
};
/** The sha256 of a file, read as a stream: the event loop keeps serving while a large file is hashed. */
function sha256Strom(pfad: string): Promise<string> {
  return new Promise((ok, nein) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(pfad, { highWaterMark: 1 << 20 });
    s.on('data', (b) => h.update(b)); s.on('error', nein); s.on('end', () => ok(h.digest('hex')));
  });
}
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const r2 = (x: number): string => (Math.round(x * 100) / 100).toFixed(2);
const sek = (x: number): string => (Math.round(x * 10) / 10).toString();

/** A refusal the Python side reported in its one JSON line, as the refusal of the route (a missing or foreign line is a crash). */
function pythonFehler(e: LaufErgebnis, wasZeit: 'transkript' | 'loop'): never {
  const z = e.zeile, grund = typeof z?.grund === 'string' ? z.grund : '', text = typeof z?.text === 'string' ? z.text : '';
  const detail = text !== '' ? text.slice(0, 300) : e.fehl.trim().slice(-300);
  switch (grund) {
    case 'modell_fehlt': throw new ProjFehler(503, 'modell_fehlt', { text: 'the whisper model is not on this machine; a download needs the owner\'s OK' + (detail ? ` (${detail})` : '') });
    case 'paket_fehlt': throw new ProjFehler(503, 'paket_fehlt', { text: 'the faster-whisper package is not installed in the Python environment of the workshop', ...(detail ? { detail } : {}) });
    case 'keine_gpu': throw new ProjFehler(409, 'keine_gpu', { text: 'no usable GPU for the transcript (whisper does not run on the CPU)' });
    case 'gpu_belegt': throw new ProjFehler(409, 'gpu_belegt', { text: 'the GPU has too little free memory for the transcript right now (a stem run or the studio uses it); try again later' });
    case 'quelle_fehlt': throw new ProjFehler(404, 'pfad_fehlt');
    case 'quelle_unlesbar': throw new ProjFehler(422, 'quelle_unlesbar', { text: 'the audio file cannot be read', ...(detail ? { detail } : {}) });
    case 'loop_vorhanden': throw new ProjFehler(409, 'loop_vorhanden', { text: 'a loop of that name exists already in the library; choose another name' });
    case 'take_ungueltig': throw new ProjFehler(400, 'take_ungueltig', { text: `a take is not usable${detail ? `: ${detail}` : ''}` });
    case 'argument_ungueltig': throw new ProjFehler(400, 'argument_ungueltig', { text: detail || 'the request has an invalid value' });
    default:
      throw new ProjFehler(502, wasZeit === 'transkript' ? 'transkript_fehler' : 'loop_fehler',
        { text: wasZeit === 'transkript' ? 'the transcript run failed' : 'the loop build failed', detail: (detail || `rc ${e.rc}${e.signal ? ` signal ${e.signal}` : ''}`).slice(0, 300) });
  }
}

const fehlerAntwort = (e: unknown, ctx: BereichKontext): Antwort => {
  if (e instanceof ImportFehler) return { code: e.code, j: { fehler: e.grund, text: e.text, ...(e.detail ? { detail: e.detail } : {}) } };
  if (e instanceof SchnittFehler) return { code: e.code, j: { fehler: e.grund, text: e.text } };
  if (e instanceof WorteUngueltig) return { code: 409, j: { fehler: 'transkript_ungueltig', text: 'the stored transcript is not a valid schema 1 file; run the transcript again with neu', detail: e.message } };
  return alsAntwort(e, ctx);
};

const wortText = (t: Worte, nr: number): string => {
  const w = t.woerter.filter((x) => x.region === nr).map((x) => x.wort.trim() + (x.zweifel ? '?' : '')).filter((x) => x !== '' && x !== '?');
  return w.length === 0 ? '(no words)' : `"${w.join(' ')}"`;
};
const regionZeile = (t: Worte, r: Worte['regionen'][number]): string =>
  `#${r.nr}  ${r2(r.start)}-${r2(r.ende)}  ${r2(r.ende - r.start)}s  ${Math.round(r.spitze_db)}dB  ${wortText(t, r.nr)}`;

const regionJson = (t: Worte, r: Worte['regionen'][number]): Record<string, unknown> => {
  const w = t.woerter.filter((x) => x.region === r.nr);
  return { nr: r.nr, start: r.start, ende: r.ende, dauer_s: Math.round((r.ende - r.start) * 1000) / 1000, spitze_db: r.spitze_db, woerter: w.length, zweifel: w.filter((x) => x.zweifel).length,
    text: w.map((x) => x.wort.trim() + (x.zweifel ? '?' : '')).join(' ') };
};

/** The options of the server (read at every request: a getter follows the options) plus the test overrides `vox`. */
export type VoxBasis = Pick<VoxOptionen, 'python' | 'cwd' | 'ordner' | 'loops' | 'module'> & { vox?: Partial<VoxOptionen> };

export function voxBereich(ctx: BereichKontext, basis: VoxBasis): Bereich & { schliesse(): void } {
  const opt = new Proxy({} as VoxOptionen, { get: (_t, k: string) => ((basis.vox ?? {}) as Record<string, unknown>)[k] ?? (basis as Record<string, unknown>)[k] });
  let lauf: TranskriptLauf | null = null;   // ONE transcript run at a time, for the whole server
  const speicher = (): string => opt.ordner ?? samplerOrdner();
  const wurzeln = (): Wurzel[] => (opt.erlaubt ?? (() => erlaubteWurzeln()))();
  const ordner = (): Ordner => ({ ordner: opt.ordner, loops: opt.loops, module: opt.module });

  /** The file of a request (`pfad`) and its sha256; reading routes may name the sha256 instead. */
  const quelleVon = async (d: Record<string, unknown>, nurSha = false): Promise<{ pfad: string | null; sha: string }> => {
    if (d.pfad !== undefined && d.pfad !== null && d.pfad !== '') {
      const pfad = loeseAuf(d.pfad, wurzeln());
      let groesse = -1; try { const st = fs.statSync(pfad); if (st.isFile()) groesse = st.size; } catch { /* below */ }
      if (groesse < 0) throw new ProjFehler(400, 'ist_ordner');
      // Refused before a single byte is read: only audio files, and none larger than the import limit.
      if (importArtVon(path.basename(pfad))?.art !== 'audio') throw new ProjFehler(415, 'typ_unbekannt', { text: 'the file is not an audio file (wav, aif, flac, ogg, mp3, m4a or opus expected)' });
      if (groesse > ROH_MAX_BYTES) throw new ProjFehler(413, 'datei_zu_gross');
      return { pfad, sha: await sha256Strom(pfad) };
    }
    if (nurSha && typeof d.sha === 'string' && /^[0-9a-f]{16,64}$/.test(d.sha)) return { pfad: null, sha: d.sha };
    throw arg(nurSha ? 'pfad or sha: the absolute path of the audio file (or its sha256) expected' : 'pfad: the absolute path of an audio file expected', 'pfad');
  };
  const transkript = (sha: string): Worte => {
    const t = leseWorte(sha, speicher());
    if (!t) throw new ProjFehler(404, 'transkript_fehlt', { text: 'there is no transcript for this file yet: run vox transkript on it first' });
    return t;
  };
  const zeitFenster = (d: Record<string, unknown>, pflicht: boolean): { von: number; bis: number } | null => {
    const hat = d.von_s !== undefined || d.bis_s !== undefined;
    if (!hat && !pflicht) return null;
    if (!zahl(d.von_s) || !zahl(d.bis_s) || d.von_s < 0 || d.bis_s <= d.von_s) throw arg('von_s and bis_s: seconds expected, bis_s after von_s');
    return { von: d.von_s, bis: d.bis_s };
  };

  const kopf = (t: Worte, quelle: string, cache: boolean): string => {
    const zw = t.woerter.filter((w) => w.zweifel).length;
    return `${path.basename(quelle || t.quelle.pfad)} ${Math.round(t.quelle.dauer_s)} s · ${t.sprache} ${t.sprache_p === null || t.sprache_p === undefined ? '?' : (Math.round(t.sprache_p * 100) / 100).toFixed(2)} · ${t.woerter.length} words (${zw} doubtful) · ${t.regionen.length} regions · ${t.modell} ${sek(t.sekunden)} s · cache ${cache ? 'yes' : 'no'}`;
  };
  const transkriptAntwort = (t: Worte, sha: string, quelle: string, cache: boolean): Antwort => {
    const zw = t.woerter.filter((w) => w.zweifel).length;
    const zeilen = t.regionen.slice(0, 10).map((r) => regionZeile(t, r));
    const mehr = t.regionen.length > 10 ? [`... ${t.regionen.length - 10} more regions (vox regionen)`] : [];
    return { code: 200, j: { sha, woerter: t.woerter.length, zweifel: zw, regionen: t.regionen.length, sprache: t.sprache, sekunden: t.sekunden, aus_cache: cache,
      text: [kopf(t, quelle, cache), ...zeilen, ...mehr].join('\n') } };
  };

  const transkribiere = async (d: Record<string, unknown>, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'pfad', 'sprache', 'neu');
    if (d.sprache !== undefined && (typeof d.sprache !== 'string' || !/^(auto|[a-z]{2,3})$/.test(d.sprache))) throw arg('sprache: auto or a language code such as en or de expected');
    if (d.neu !== undefined && typeof d.neu !== 'boolean') throw arg('neu: true or false expected');
    const q = await quelleVon(d);
    const pfad = q.pfad as string;
    if (!d.neu) {
      const da = leseWorte(q.sha, speicher());
      if (da) return transkriptAntwort(da, q.sha, pfad, true);
    }
    if (quelle === 'cypher' && ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
    if (lauf) throw new ProjFehler(429, 'vox_laeuft', { text: 'a transcript run is going on; one at a time, try again when it is done' });
    const aus = worteDatei(q.sha, speicher());
    fs.mkdirSync(path.dirname(aus), { recursive: true });
    // The child writes beside the stored transcript; only a finished run replaces it (a time limit or a crash never touches the old one).
    const lauf_aus = `${aus}.lauf`;
    const frist = opt.fristMs ?? transkriptFristMs(wavDauerS(pfad));
    const l = new TranskriptLauf({ python: opt.python, cwd: opt.cwd, ...(opt.programm ? { programm: opt.programm } : {}) }, { quelle: pfad, aus: lauf_aus, ...(d.sprache && d.sprache !== 'auto' ? { sprache: d.sprache as string } : {}) });
    lauf = l;
    let zeitlimit = false;
    const uhr = setTimeout(() => { zeitlimit = true; l.abbrechen(opt.killMs ?? KILL_MS); }, frist);
    uhr.unref();
    let e: LaufErgebnis;
    try { e = await l.fertig; } finally { clearTimeout(uhr); if (lauf === l) lauf = null; }
    const raeume = (): void => { for (const f of [lauf_aus, `${lauf_aus}.tmp`]) { try { fs.rmSync(f, { force: true }); } catch { /* best effort */ } } };
    if (zeitlimit) {
      raeume();
      throw new ProjFehler(504, 'zeitlimit', { text: `the transcript run took longer than ${Math.round(frist / 1000)} s and was stopped` });
    }
    if (e.zeile?.status !== 'ok' || e.rc !== 0) { raeume(); pythonFehler(e, 'transkript'); }
    try { fs.renameSync(lauf_aus, aus); } catch { raeume(); throw new ProjFehler(502, 'transkript_fehler', { text: 'the transcript run reported success but wrote no transcript', detail: `rc ${e.rc}` }); }
    const t = leseWorte(q.sha, speicher());
    if (!t) throw new ProjFehler(502, 'transkript_fehler', { text: 'the transcript run reported success but wrote no valid transcript', detail: `rc ${e.rc}` });
    return transkriptAntwort(t, q.sha, pfad, false);
  };

  const regionen = async (url: URL): Promise<Antwort> => {
    const d = Object.fromEntries(url.searchParams);
    const q = await quelleVon(d, true);
    const t = transkript(q.sha);
    const f = zeitFenster({ von_s: d.von_s !== undefined ? Number(d.von_s) : undefined, bis_s: d.bis_s !== undefined ? Number(d.bis_s) : undefined }, false);
    const max = d.max === undefined ? REGIONEN_STANDARD : Number(d.max);
    if (!Number.isInteger(max) || max < 1 || max > REGIONEN_MAX) throw arg(`max: a whole number from 1 to ${REGIONEN_MAX} expected`);
    const suche = (d.suche ?? '').trim().toLowerCase();
    const alle = t.regionen.filter((r) => (!f || (r.start < f.bis && r.ende > f.von)) && (suche === '' || wortText(t, r.nr).toLowerCase().replace(/\?/g, '').includes(suche)));
    const zeilen = alle.slice(0, max);
    const text = zeilen.length === 0 ? '(no regions)' : [...zeilen.map((r) => regionZeile(t, r)), ...(alle.length > max ? [`... ${alle.length - max} more (raise max or narrow von_s/bis_s/suche)`] : [])].join('\n');
    return { code: 200, j: { sha: q.sha, gesamt: alle.length, regionen: zeilen.map((r) => regionJson(t, r)), ...(alle.length > max ? { mehr: true } : {}), text } };
  };

  const woerter = async (url: URL): Promise<Antwort> => {
    const d = Object.fromEntries(url.searchParams);
    const q = await quelleVon(d, true);
    const t = transkript(q.sha);
    const f = zeitFenster({ von_s: d.von_s !== undefined ? Number(d.von_s) : undefined, bis_s: d.bis_s !== undefined ? Number(d.bis_s) : undefined }, true)!;
    if (f.bis - f.von > FENSTER_MAX_S) throw arg(`von_s..bis_s: a window of at most ${FENSTER_MAX_S} s expected`);
    const alle = t.woerter.filter((w) => w.start < f.bis && w.ende > f.von);
    const zeilen = alle.slice(0, WOERTER_MAX);
    const text = zeilen.length === 0 ? '(no words)' : [...zeilen.map((w) => `${r2(w.start)}-${r2(w.ende)}  ${w.wort.trim()}${w.zweifel ? '?' : ''}  ${r2(w.p)}`),
      ...(alle.length > WOERTER_MAX ? [`... ${alle.length - WOERTER_MAX} more (narrow the window)`] : [])].join('\n');
    return { code: 200, j: { sha: q.sha, gesamt: alle.length, woerter: zeilen.map((w) => ({ wort: w.wort, start: w.start, ende: w.ende, p: w.p, db: w.db, zweifel: w.zweifel, region: w.region })),
      ...(alle.length > WOERTER_MAX ? { mehr: true } : {}), text } };
  };

  /** The takes of a loop request as the `von:bis:takt[:dehnen]` arguments of vox_loop.py (a region becomes its bounds with lead-in and tail). */
  const nehmeTakes = (roh: unknown, t: Worte, beats: number): { arg: string; von: number; bis: number; takt: number; dehnen: number }[] => {
    if (!Array.isArray(roh) || roh.length === 0 || roh.length > TAKES_MAX) throw arg(`takes: a list of 1..${TAKES_MAX} takes expected`);
    return roh.map((x, i) => {
      const wo = `takes[${i}]`;
      if (x === null || typeof x !== 'object' || Array.isArray(x)) throw arg(`${wo}: object expected`);
      const k = x as Record<string, unknown>;
      for (const s of Object.keys(k)) if (!['region', 'von_s', 'bis_s', 'takt', 'dehnen'].includes(s)) throw new ProjFehler(400, 'argument_unbekannt', { text: `${wo}.${s}: the take has no field of that name`, detail: s });
      if (!Number.isInteger(k.takt) || (k.takt as number) < 1 || ((k.takt as number) - 1) * 4 >= beats) throw new ProjFehler(400, 'take_ungueltig', { text: `${wo}.takt: a bar from 1 to ${beats / 4} expected (the loop has ${beats / 4} bars)` });
      const dehnen = k.dehnen === undefined ? 1 : k.dehnen;
      if (!zahl(dehnen) || dehnen < 0.5 || dehnen > 2) throw new ProjFehler(400, 'take_ungueltig', { text: `${wo}.dehnen: a factor from 0.5 to 2 expected` });
      let von: number, bis: number;
      if (k.region !== undefined) {
        if (k.von_s !== undefined || k.bis_s !== undefined) throw new ProjFehler(400, 'take_ungueltig', { text: `${wo}: give either region or von_s and bis_s, not both` });
        const idx = t.regionen.findIndex((r) => r.nr === k.region);
        if (idx < 0) throw new ProjFehler(400, 'take_ungueltig', { text: `${wo}.region: the transcript has no region ${String(k.region)}` });
        const r = t.regionen[idx], naechste = t.regionen[idx + 1];
        von = Math.max(0, r.start - VORLAUF_S);
        bis = r.ende + NACHLAUF_S;
        if (naechste && naechste.start > r.ende) bis = Math.min(bis, naechste.start);
        else if (naechste) bis = r.ende;
      } else {
        if (!zahl(k.von_s) || !zahl(k.bis_s) || k.von_s < 0 || k.bis_s <= k.von_s) throw new ProjFehler(400, 'take_ungueltig', { text: `${wo}: region, or von_s and bis_s (seconds, bis_s after von_s) expected` });
        von = k.von_s; bis = k.bis_s;
      }
      von = Math.round(von * 1000) / 1000; bis = Math.round(bis * 1000) / 1000;
      return { arg: `${von}:${bis}:${k.takt}${dehnen !== 1 ? `:${dehnen}` : ''}`, von, bis, takt: k.takt as number, dehnen };
    });
  };

  const baueLoop = async (d: Record<string, unknown>, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'pfad', 'name', 'beats', 'takes', 'spitze_db', 'schneiden');
    if (typeof d.name !== 'string' || !LOOP_NAME.test(d.name)) throw arg('name: 1..32 characters a-z, 0-9, _ or - expected');
    if (typeof d.beats !== 'number' || !BEATS.includes(d.beats)) throw arg(`beats: ${BEATS.join(', ')} expected`);
    if (d.spitze_db !== undefined && (!zahl(d.spitze_db) || d.spitze_db > 0 || d.spitze_db < -30)) throw arg('spitze_db: a level from -30 to 0 dBFS expected');
    if (d.schneiden !== undefined && !['wort', 'pause', 'raster'].includes(d.schneiden as string)) throw arg('schneiden: wort, pause or raster expected');
    const q = await quelleVon(d);
    const t = transkript(q.sha);
    const takes = nehmeTakes(d.takes, t, d.beats);
    if (quelle === 'cypher' && ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
    const e = await baueVoxLoop({ python: opt.python, cwd: opt.cwd, ...(opt.loopProgramm ? { programm: opt.loopProgramm } : {}) },
      { quelle: q.pfad as string, worte: worteDatei(q.sha, speicher()), loops: opt.loops, name: d.name, beats: d.beats, takes: takes.map((x) => x.arg), ...(d.spitze_db !== undefined ? { spitzeDb: d.spitze_db } : {}) });
    if (e.zeile?.status !== 'ok') pythonFehler(e, 'loop');
    const z = e.zeile;
    const ueberlappung = typeof z.ueberlappung === 'number' ? z.ueberlappung : 0;
    const j: Record<string, unknown> = { loop: d.name, beats: d.beats, takes: takes.length, worte: z.worte ?? 0, ...(ueberlappung > 0 ? { ueberlappung } : {}) };
    let text = `loop ${d.name} · ${d.beats} beats · ${takes.length} take${takes.length === 1 ? '' : 's'} · ${String(z.worte ?? 0)} words`;
    if (ueberlappung > 0) text += ` · takes overlap by ${ueberlappung} frames (summed)`;
    if (d.schneiden !== undefined) {
      try {
        const s = legeSchnitt({ quelle: { art: 'loop', ref: d.name }, methode: d.schneiden as string }, ordner());
        j.schnitt = s.id; j.scheiben = s.grenzen.length - 1;
        text += ` · cut ${s.id} by ${d.schneiden}: ${s.grenzen.length - 1} slices`;
      } catch (x) {
        const f = x instanceof SchnittFehler ? { fehler: x.grund, text: x.text } : { fehler: 'intern', text: (x as Error).message };
        j.schnitt = null; j.schnitt_fehler = f;
        text += ` · the loop is built, but the cut by ${d.schneiden} was refused: ${f.fehler}`;
      }
    }
    return { code: 200, j: { ...j, text } };
  };

  const antworte = async (r: http.ServerResponse, f: () => Antwort | Promise<Antwort>): Promise<void> => {
    let x: Antwort;
    try { x = await f(); } catch (e) { x = fehlerAntwort(e, ctx); }
    json(r, x.code, x.j);
  };
  const routen = (): Route[] => [
    { methode: 'POST', pfad: '/vox/transkript', schutz: 'fremdePost', handler: async (q, r) => { const quelle = ctx.quelle(); await antworte(r, async () => transkribiere(await leseKoerper(q), quelle)); } },
    { methode: 'GET', pfad: '/vox/regionen', schutz: 'offen', handler: async (_q, r, url) => antworte(r, () => regionen(url)) },
    { methode: 'GET', pfad: '/vox/woerter', schutz: 'offen', handler: async (_q, r, url) => antworte(r, () => woerter(url)) },
    { methode: 'POST', pfad: '/vox/loop', schutz: 'fremdePost', handler: async (q, r) => { const quelle = ctx.quelle(); await antworte(r, async () => baueLoop(await leseKoerper(q), quelle)); } },
  ];
  const toete = (): void => { lauf?.toete(); };
  registriere(toete);
  /** Server stop (like `stems.schliesse`): a running transcript child is killed at once, not left to its deadline; the `exit` hook is no longer needed for this Bereich. */
  const schliesse = (): void => { toete(); zuToeten.delete(toete); };
  return { name: 'sampler-vox', routen, schliesse };
}

// A server that stops while a transcript runs must not leave the child (it holds the GPU): one `exit` hook for every Bereich of the process.
const zuToeten = new Set<() => void>();
function registriere(f: () => void): void {
  if (zuToeten.size === 0) process.once('exit', () => { for (const x of zuToeten) x(); });
  zuToeten.add(f);
}
