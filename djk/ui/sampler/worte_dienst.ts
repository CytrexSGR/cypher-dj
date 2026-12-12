// The transcript service: ONE whisper run at a time for the whole server (Befund 17). It used to live inside `voxBereich`; the vox routes, the sampler cut
// routes (`transkript: auto`) and the wave marker route (`POST /wave/marker`) now share this one object, so "one at a time" holds across all of them.
// The run itself is `worte_run.ts TranskriptLauf` (`python -m werkstatt.worte`, GPU only, faster-whisper large-v3). The result is stored by the sha256 of
// the audio file in `<sampler>/worte/<sha16>.json` (sampler/worte.ts): sample folders may be read-only mounts, and a moved file keeps its transcript.
import fs from 'node:fs';
import path from 'node:path';
import { leseWorte, worteDatei, type Worte } from './worte.ts';
import { TranskriptLauf, transkriptFristMs, wavDauerS, type LaufErgebnis } from './worte_run.ts';
import { samplerOrdner } from './schnitt.ts';
import { ProjFehler } from '../areas/proj/session.ts';

export interface DienstOptionen {
  python: string; cwd: string; ordner?: string;
  programm?: string[];                    // tests: another program instead of `python -m werkstatt.worte` (the contract arguments are appended)
  fristMs?: number; killMs?: number;      // tests: the time limit of a run and the grace between SIGTERM and SIGKILL
}
const KILL_MS = 5000;

/** A refusal the Python side reported in its one JSON line, as the refusal of the route (a missing or foreign line is a crash). */
export function pythonFehler(e: LaufErgebnis, wasZeit: 'transkript' | 'loop'): never {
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

export type TranskriptAnfrage = { pfad: string; sha: string; sprache?: string; neu?: boolean; kiGestoppt?: () => boolean; quelleCypher?: boolean };
export type TranskriptErgebnis = { t: Worte; aus_cache: boolean };

export class WorteDienst {
  private lauf: TranskriptLauf | null = null;   // ONE transcript run at a time, for the whole server
  private readonly opt: () => DienstOptionen;
  private readonly beiExit = (): void => { this.toete(); };
  constructor(opt: () => DienstOptionen) {
    this.opt = opt;
    zuToeten.add(this.beiExit);
    if (!hookGesetzt) { hookGesetzt = true; process.once('exit', () => { for (const x of zuToeten) x(); }); }
  }
  speicher(): string { return this.opt().ordner ?? samplerOrdner(); }
  /** The stored transcript of a file by its sha256, null when there is none. */
  vorhanden(sha: string): Worte | null { return leseWorte(sha, this.speicher()); }
  get laeuft(): boolean { return this.lauf !== null; }

  /** The transcript of an audio file: the stored one (unless `neu`), else one whisper run. Refusals as ProjFehler: ki_gestoppt (409, only for a Cypher request),
   *  vox_laeuft (429), zeitlimit (504), keine_gpu, gpu_belegt (409), modell_fehlt, paket_fehlt (503), pfad_fehlt, quelle_unlesbar, transkript_fehler. */
  async transkribiere(a: TranskriptAnfrage): Promise<TranskriptErgebnis> {
    const o = this.opt();
    if (!a.neu) {
      const da = this.vorhanden(a.sha);
      if (da) return { t: da, aus_cache: true };
    }
    if (a.quelleCypher && a.kiGestoppt?.()) throw new ProjFehler(409, 'ki_gestoppt');
    if (this.lauf) throw new ProjFehler(429, 'vox_laeuft', { text: 'a transcript run is going on; one at a time, try again when it is done' });
    const speicher = this.speicher();
    const aus = worteDatei(a.sha, speicher);
    fs.mkdirSync(path.dirname(aus), { recursive: true });
    // The child writes beside the stored transcript; only a finished run replaces it (a time limit or a crash never touches the old one).
    const lauf_aus = `${aus}.lauf`;
    const frist = o.fristMs ?? transkriptFristMs(wavDauerS(a.pfad));
    const l = new TranskriptLauf({ python: o.python, cwd: o.cwd, ...(o.programm ? { programm: o.programm } : {}) },
      { quelle: a.pfad, aus: lauf_aus, ...(a.sprache && a.sprache !== 'auto' ? { sprache: a.sprache } : {}) });
    this.lauf = l;
    let zeitlimit = false;
    const uhr = setTimeout(() => { zeitlimit = true; l.abbrechen(o.killMs ?? KILL_MS); }, frist);
    uhr.unref();
    let e: LaufErgebnis;
    try { e = await l.fertig; } finally { clearTimeout(uhr); if (this.lauf === l) this.lauf = null; }
    const raeume = (): void => { for (const f of [lauf_aus, `${lauf_aus}.tmp`]) { try { fs.rmSync(f, { force: true }); } catch { /* best effort */ } } };
    if (zeitlimit) {
      raeume();
      throw new ProjFehler(504, 'zeitlimit', { text: `the transcript run took longer than ${Math.round(frist / 1000)} s and was stopped` });
    }
    if (e.zeile?.status !== 'ok' || e.rc !== 0) { raeume(); pythonFehler(e, 'transkript'); }
    try { fs.renameSync(lauf_aus, aus); } catch { raeume(); throw new ProjFehler(502, 'transkript_fehler', { text: 'the transcript run reported success but wrote no transcript', detail: `rc ${e.rc}` }); }
    const t = leseWorte(a.sha, speicher);
    if (!t) throw new ProjFehler(502, 'transkript_fehler', { text: 'the transcript run reported success but wrote no valid transcript', detail: `rc ${e.rc}` });
    return { t, aus_cache: false };
  }
  /** Kills a running child at once (server stop). */
  toete(): void { this.lauf?.toete(); }
  /** Server stop (like `stems.schliesse`): the child is killed, the `exit` hook is no longer needed for this service. */
  schliesse(): void { this.toete(); zuToeten.delete(this.beiExit); }
}

// A server that stops while a transcript runs must not leave the child (it holds the GPU): one `exit` hook for every service of the process.
const zuToeten = new Set<() => void>();
let hookGesetzt = false;
