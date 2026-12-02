// The analysis job of the content model (slice 1, task 9; spec C9): `InhaltAnalyseLauf` implements the interface the route area asks (`InhaltAnalyse`,
// areas/inhalt/analysis_schnitt.ts). Pattern of the stems job (areas/proj/stems.ts): ONE job at a time, a child at nice 19 and idle I/O class (`InhaltLauf`),
// progress as a state object that the area forwards over SSE, an abort route, a time limit, entered in `arbeitLaeuft` of the page server.
// Order of one job: (1) the Python CLI for the kinds it produces (tempo, beats, takte, tonarten, stimmung, lautheit), its JSON lines are the progress;
// (2) the page-side adapters (adapter_page.ts) for onsets, noten and kurve, in process, after the child.
// Never while a recording or a set recording runs: a start is refused with `aufnahme_laeuft`, and a recording that begins during a job aborts it
// (the job is background work; it must not take disk or CPU from a take). A job on placement (`platziert`) starts only for a source that has no
// content for some kind (zugang `fehlt`) and stays silent when busy or when a recording runs: it is retried at the next placement or by hand.
import fs from 'node:fs';
import path from 'node:path';
import type { InhaltAnalyse, AnalyseGrund, StartFehler } from '../areas/inhalt/analysis_schnitt.ts';
import { ERZEUGTE_ARTEN, InhaltZugang } from './access.ts';
import type { Art } from './envelope.ts';
import { InhaltLauf, inhaltZeitlimitMs, type InhaltLaufOptionen } from './run.ts';
import { adapterNotenKurve, adapterOnsets } from './adapter_page.ts';

/** The kinds the Python CLI produces; the others of `ERZEUGTE_ARTEN` are the page-side adapters' */
export const PYTHON_ARTEN: readonly Art[] = ['tempo', 'beats', 'takte', 'tonarten', 'stimmung', 'lautheit', 'akkorde'];
export const SEITEN_ARTEN: readonly Art[] = ['onsets', 'noten', 'kurve'];
export type ArtStatus = 'wartet' | 'laeuft' | 'ok' | 'leer' | 'fehler' | 'uebersprungen' | 'abgebrochen';
/** `zustand` of the job notice on the project SSE stream (`{ a: 'proj', f: { inhalt: { clip_id?, sha, zustand, prozent? } } }`; djk/contract/inhalt.md) */
export type JobZustand = 'laeuft' | 'fertig' | 'abgebrochen' | 'fehler' | 'veraltet';
const ENDE_STATUS: readonly ArtStatus[] = ['ok', 'leer', 'fehler', 'uebersprungen', 'abgebrochen'];
export type AbbruchGrund = 'abbruch' | 'zeitlimit' | 'aufnahme_laeuft' | 'schliessen';

export interface AnalyseLaufOptionen {
  zugang: InhaltZugang;
  lauf: Pick<InhaltLaufOptionen, 'programm' | 'cwd' | 'env' | 'cpus' | 'spawn'>;
  arbeitsordner: () => string;             // decode cache `audio/` and note curve sidecars `noten/`
  analyse?: () => string | null | undefined;   // the workshop's analysis folder handed to the CLI as --analyse (absent: the CLI's default)
  aufnahmeLaeuft: () => boolean;           // an arrangement recording or a set recording runs (areas.ts)
  killMs?: number;                         // SIGTERM to SIGKILL (default 5000)
  zeitlimitMs?: number;                    // replaces the limit scaled by the source length
  aufnahmeWacheMs?: number;                // how often a running job looks at the recording state (default 1000)
  jetzt?: () => Date;
  log?: (z: Record<string, unknown>) => void;
}

interface Job {
  id: string; sha: string; clipId: string | null; pfad: string; arten: Art[]; stand: Record<string, ArtStatus>;
  prozess: InhaltLauf | null; abgebrochen: AbbruchGrund | null; grund: AbbruchGrund | null; fehler: string | null;
  frist: NodeJS.Timeout | null; wache: NodeJS.Timeout | null;
}

const prozentVon = (stand: Record<string, ArtStatus>): number => {
  const alle = Object.values(stand);
  return alle.length ? Math.round(100 * alle.filter((x) => ENDE_STATUS.includes(x)).length / alle.length) : 100;
};
const kurz = (s: string): string => s.trim().split('\n').pop()?.slice(0, 200) ?? '';

export class InhaltAnalyseLauf implements InhaltAnalyse {
  private readonly o: AnalyseLaufOptionen;
  private job: Job | null = null;
  private letzterStand: Record<string, unknown> | null = null;
  private naechste = 1;
  private hoerer: Array<(stand: Record<string, unknown> | null) => void> = [];
  constructor(o: AnalyseLaufOptionen) { this.o = o; }

  laeuft(): boolean { return this.job !== null; }
  stand(): Record<string, unknown> | null { return this.letzterStand ? structuredClone(this.letzterStand) : null; }
  beiStand(f: (stand: Record<string, unknown> | null) => void): void { this.hoerer.push(f); }

  private melde(): void {
    const j = this.job;
    if (j) {
      this.letzterStand = { auftrag_id: j.id, sha: j.sha, ...(j.clipId ? { clip_id: j.clipId } : {}), arten: { ...j.stand }, laeuft: true,
        zustand: 'laeuft' satisfies JobZustand, prozent: Math.min(99, prozentVon(j.stand)) };   // 100 is the end
    } else if (this.letzterStand) this.letzterStand = { ...this.letzterStand, laeuft: false };
    for (const f of this.hoerer) { try { f(this.stand()); } catch { /* a broken listener does not stop the job */ } }
  }

  starte(a: { sha: string; pfad: string; arten?: Art[]; grund: AnalyseGrund; clip_id?: string }): { auftrag_id: string } | { fehler: StartFehler } {
    if (this.job) return { fehler: 'analyse_laeuft' };
    if (this.o.aufnahmeLaeuft()) return { fehler: 'aufnahme_laeuft' };
    const gewuenscht = a.arten?.length ? new Set(a.arten) : null;
    const arten = ERZEUGTE_ARTEN.filter((x) => !gewuenscht || gewuenscht.has(x));
    const id = String(this.naechste++);
    const j: Job = { id, sha: a.sha, clipId: a.clip_id ?? null, pfad: a.pfad, arten, stand: Object.fromEntries(arten.map((x) => [x, 'wartet' as ArtStatus])),
      prozess: null, abgebrochen: null, grund: null, fehler: null, frist: null, wache: null };
    this.job = j;
    this.o.log?.({ typ: 'inhalt_analyse_start', auftrag_id: id, sha: a.sha.slice(0, 16), arten, grund: a.grund });
    this.melde();
    j.frist = setTimeout(() => this.bricheAb(j, 'zeitlimit'), this.o.zeitlimitMs ?? inhaltZeitlimitMs(this.frames(a.sha, a.pfad)));
    j.wache = setInterval(() => { if (this.o.aufnahmeLaeuft()) this.bricheAb(j, 'aufnahme_laeuft'); }, this.o.aufnahmeWacheMs ?? 1000);
    j.wache.unref();
    void this.fuehre(j);
    return { auftrag_id: id };
  }

  /**
   * The trigger on placement: starts a job for the kinds this source has no content for, nothing when it has some for every kind, a job runs
   * or a recording runs. Resolves to whether a job was started. Never throws.
   */
  async platziert(sha: string, pfad: string): Promise<boolean> {
    try {
      if (this.job || this.o.aufnahmeLaeuft()) return false;
      const fehlt = await this.o.zugang.fehlt(sha, ERZEUGTE_ARTEN);
      if (fehlt.length === 0) return false;
      return 'auftrag_id' in this.starte({ sha, pfad, arten: fehlt, grund: 'platziert' });   // busy after the await: silently not started
    } catch (e) { this.o.log?.({ typ: 'inhalt_analyse_platziert_fehler', fehler: (e as Error)?.message ?? String(e) }); return false; }
  }

  abbrechen(): boolean {
    if (!this.job) return false;
    this.bricheAb(this.job, 'abbruch');
    return true;
  }

  /** Server stop: the child is killed at once, nothing is left behind */
  schliesse(): void {
    const j = this.job;
    if (!j) return;
    j.abgebrochen ??= 'schliessen';
    j.prozess?.toete();
    if (j.frist) clearTimeout(j.frist);
    if (j.wache) clearInterval(j.wache);
  }

  private bricheAb(j: Job, grund: AbbruchGrund): void {
    if (this.job !== j) return;
    j.abgebrochen ??= grund;
    j.prozess?.abbrechen(this.o.killMs ?? 5000);
  }

  /** The length of the source in frames for the time limit: the decode when it is there, else the file size as 16-bit stereo */
  private frames(sha: string, pfad: string): number {
    try { return Math.floor(fs.statSync(path.join(this.o.arbeitsordner(), 'audio', `${sha}.f32`)).size / 8); } catch { /* not decoded */ }
    try { return Math.floor(fs.statSync(pfad).size / 4); } catch { return 0; }
  }

  private setze(j: Job, art: string, status: ArtStatus): void {
    if (art in j.stand) { j.stand[art] = status; this.melde(); }
  }

  private async fuehre(j: Job): Promise<void> {
    try {
      const py = j.arten.filter((x) => PYTHON_ARTEN.includes(x));
      if (py.length && !j.abgebrochen) await this.fuehrePython(j, py);
      for (const art of SEITEN_ARTEN) if (j.arten.includes(art) && !j.abgebrochen) j.stand[art] = 'laeuft';
      const ao = { zugang: this.o.zugang, arbeitsordner: this.o.arbeitsordner, ...(this.o.jetzt ? { jetzt: this.o.jetzt } : {}) };
      if (j.arten.includes('onsets') && !j.abgebrochen) { this.melde(); const r = await adapterOnsets(ao, j.sha); this.setze(j, 'onsets', r.status); }
      const nk = SEITEN_ARTEN.filter((x) => x !== 'onsets' && j.arten.includes(x));
      if (nk.length && !j.abgebrochen) {
        this.melde();
        const r = await adapterNotenKurve(ao, j.sha, nk);
        for (const x of nk) this.setze(j, x, r[x as 'noten' | 'kurve']?.status ?? 'fehler');
      }
    } catch (e) {
      j.fehler = ((e as Error)?.message ?? String(e)).slice(0, 200);
      this.o.log?.({ typ: 'inhalt_analyse_fehler', auftrag_id: j.id, fehler: j.fehler });
    } finally {
      if (j.frist) clearTimeout(j.frist);
      if (j.wache) clearInterval(j.wache);
      for (const [art, s] of Object.entries(j.stand)) if (s === 'wartet' || s === 'laeuft') j.stand[art] = j.abgebrochen ? 'abgebrochen' : 'fehler';
      // a source that is gone or changed since the job was asked for is `veraltet` (the stale check), not a failure of the job
      const zustand: JobZustand = j.abgebrochen ? 'abgebrochen' : j.fehler?.startsWith('source_missing') || j.fehler?.startsWith('cli_refused') ? 'veraltet'
        : j.fehler || Object.values(j.stand).includes('fehler') ? 'fehler' : 'fertig';
      this.letzterStand = { auftrag_id: j.id, sha: j.sha, ...(j.clipId ? { clip_id: j.clipId } : {}), arten: { ...j.stand }, laeuft: false, zustand,
        prozent: zustand === 'fertig' ? 100 : prozentVon(j.stand),
        ...(j.abgebrochen ? { grund: j.abgebrochen } : {}), ...(j.fehler ? { fehler: j.fehler } : {}) };
      this.job = null;   // before the last notice: a listener that asks laeuft() sees the job as over
      this.o.log?.({ typ: 'inhalt_analyse_ende', auftrag_id: j.id, arten: j.stand, ...(j.abgebrochen ? { grund: j.abgebrochen } : {}) });
      for (const f of this.hoerer) { try { f(this.stand()); } catch { /* see melde */ } }
    }
  }

  private async fuehrePython(j: Job, py: Art[]): Promise<void> {
    // stale check: the file the job was asked for is gone (a removable disk, a moved file); the CLI would only fail on it
    if (!fs.existsSync(j.pfad)) {
      j.fehler = 'source_missing';
      for (const x of py) j.stand[x] = 'fehler';
      this.melde();
      return;
    }
    for (const x of py) j.stand[x] = 'laeuft';
    this.melde();
    const analyse = this.o.analyse?.();
    const lauf = new InhaltLauf({ ...this.o.lauf }, { sha: j.sha, pfad: j.pfad, arten: py, analyse: analyse ?? null },
      (z) => { if (py.includes(z.art as Art)) this.setze(j, z.art, (['ok', 'leer', 'fehler', 'uebersprungen'].includes(z.status) ? z.status : 'fehler') as ArtStatus); });
    j.prozess = lauf;
    if (j.abgebrochen) lauf.abbrechen(this.o.killMs ?? 5000);   // an abort that came between the start and the child
    const e = await lauf.fertig;
    j.prozess = null;
    if (!j.abgebrochen && (e.rc !== 0 || e.ende === null)) {
      // exit 2 = usage, or the sha is not the sha of the file (the source changed since it was placed); anything else without an end line = a crash
      j.fehler = (e.rc === 2 ? `cli_refused: ${kurz(e.fehl)}` : `cli_failed (${e.rc ?? e.signal ?? 'no exit'}): ${kurz(e.fehl)}`).slice(0, 200);
    }
  }
}
