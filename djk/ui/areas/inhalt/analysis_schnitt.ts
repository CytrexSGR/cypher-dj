// The interface between the route area `inhalt` and the analysis job (content model slice 1, task 6; the job itself is task 9).
// The routes only ask this interface; they never run analysis work. Task 6 ships the stub `keineAnalyse` (nothing runs, a start is refused with
// 503 analyse_fehlt), task 9 passes the real `InhaltAnalyseLauf` into `inhaltBereich`.
import type { Art } from '../../inhalt/envelope.ts';

export type AnalyseGrund = 'hand' | 'seite' | 'platziert';
export type StartFehler = 'analyse_laeuft' | 'aufnahme_laeuft' | 'analyse_fehlt';

export interface InhaltAnalyse {
  /** true while a job runs (the CLEAN UP flag of the page server reads it) */
  laeuft(): boolean;
  /** the progress state of the last or running job, `{ auftrag_id, sha, clip_id?, arten: { <art>: status }, laeuft, zustand, prozent }`; `zustand` is
   *  'laeuft' while it runs and 'fertig' | 'abgebrochen' | 'fehler' | 'veraltet' at the end (what the page lane reads); null before the first job */
  stand(): Record<string, unknown> | null;
  /** starts one job over the file `pfad` of the source `sha` (64 hex); `arten` absent = every kind that has a producer */
  starte(a: { sha: string; pfad: string; arten?: Art[]; grund: AnalyseGrund; clip_id?: string }): { auftrag_id: string } | { fehler: StartFehler };
  /** aborts the running job; false when none runs */
  abbrechen(): boolean;
  /** optional: the job calls `f(stand)` on every progress change; the area forwards it over SSE as `{ a: 'proj', f: { inhalt: stand } }` */
  beiStand?(f: (stand: Record<string, unknown> | null) => void): void;
  /** optional: the trigger on placement of an audio clip (task 9): starts a job when the source has no content, otherwise and when busy it does nothing */
  platziert?(sha: string, pfad: string): Promise<boolean>;
  /** optional: server stop; a running child is killed at once */
  schliesse?(): void;
}

/** the stub of task 6: no job exists yet */
export const keineAnalyse: InhaltAnalyse = {
  laeuft: () => false,
  stand: () => null,
  starte: () => ({ fehler: 'analyse_fehlt' }),
  abbrechen: () => false,
};
