// Hand-off of prepared tracks to the preparation queue (library plan task 11). A track that the page prepared (PREPARE) has its analysis, but not its
// content layers and waveforms; a set prepared with PREPARE ALL should get the same for tracks that were prepared before. Both ask the queue command
// `python -m vorbereitung auftrag`, detached: the page never waits for it and a failure is only logged. The queue is a file of its own in the instance's
// state folder; the media library is only read by the command (the 16 character mid is resolved through it).
import { spawn } from 'node:child_process';
import type { Socket } from 'node:net';
import type { VorbereitStand } from './media_library.ts';

/** Starts one command detached, without a shell. The seam of the tests; the real one is `starteLoesgeloest`. */
export type AuftragStarter = (argv: string[], o: { cwd: string; env: NodeJS.ProcessEnv }) => void;

export interface AuftragOptionen {
  python: string;
  /** Working folder of the command: the `djk` folder, where the package `vorbereitung` lives. */
  cwd: string;
  /** Test instance letter, '' for the live studio: it selects the state folder and the media library of the command. */
  instanz: string;
  db?: () => string;
  quellen?: () => string;
  /** The sets folder when the page server was given one (`--sammlungen`): handed to the command in CYPHERDJ_SAMMLUNGEN, which resolves `--set` through it. */
  sammlungen?: () => string;
  /** undefined: really start; null: never (tests); a function: that. */
  start?: AuftragStarter | null;
  log?: (zeile: Record<string, unknown>) => void;
  fristMs?: number;
}

const MID = /^[0-9a-f]{16}$/;
const ERFOLG = new Set(['neu', 'vorhanden', 'analysiert']);

export class VorbereitungAuftrag {
  /** Public so that a test can swap the starter after the server has started. */
  start: AuftragStarter | null;
  private readonly o: AuftragOptionen;

  constructor(o: AuftragOptionen) {
    this.o = o;
    this.start = o.start === undefined ? (argv, a) => this.starteLoesgeloest(argv, a) : o.start;
  }

  /** The `bei` listener of the Vorbereiter: one call at the end of a run. Only a success (`neu`, `vorhanden`, `analysiert`) queues the track, with
   *  priority `jetzt`; an error never does. It never throws. An arrow function so that it can be handed over as it is. */
  nachErfolg = (mid: string, stand: VorbereitStand): void => {
    if (!ERFOLG.has(stand.status)) return;
    if (!MID.test(mid)) { this.o.log?.({ typ: 'vorbereitung_auftrag_ungueltig', material_id: String(mid).slice(0, 40) }); return; }
    this.ruf(['--prioritaet', 'jetzt', '--mid', mid]);
  };

  /** PREPARE ALL of a set: every track of the set goes into the queue with priority `set` (the command skips what is done and what is excluded).
   *  The set name stays one value after `=`, so a name with a leading dash is not read as an option. It never throws. */
  fuerSet = (slug: string): void => { this.ruf(['--prioritaet', 'set', `--set=${slug}`]); };

  private ruf(auswahl: string[]): void {
    const start = this.start;
    if (start === null) return;
    try {
      const o = this.o;
      const argv = [o.python, '-m', 'vorbereitung', 'auftrag', ...auswahl, ...(o.db ? ['--db', o.db()] : []), ...(o.quellen ? ['--quellen', o.quellen()] : [])];
      start(argv, { cwd: o.cwd, env: { ...process.env, CYPHERDJ_INSTANZ: o.instanz, ...(o.sammlungen ? { CYPHERDJ_SAMMLUNGEN: o.sammlungen() } : {}) } });
      this.o.log?.({ typ: 'vorbereitung_auftrag', auswahl: auswahl.slice(0, 2).join(' ') });
    } catch (e) { this.o.log?.({ typ: 'vorbereitung_auftrag_fehler', fehler: (e as Error).message }); }
  }

  /** The real starter: its own process group, no shell, stdout ignored; an exit code other than 0 is logged with the last line of stderr. */
  private starteLoesgeloest(argv: string[], a: { cwd: string; env: NodeJS.ProcessEnv }): void {
    const k = spawn(argv[0], argv.slice(1), { cwd: a.cwd, env: a.env, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    let fehl = '';
    k.stderr.on('data', (d: Buffer) => { fehl = (fehl + d.toString('utf8')).slice(-2048); });
    const uhr = setTimeout(() => k.kill('SIGKILL'), this.o.fristMs ?? 60_000);
    uhr.unref();
    k.once('error', (e) => { clearTimeout(uhr); this.o.log?.({ typ: 'vorbereitung_auftrag_fehler', fehler: e.message }); });
    k.once('close', (rc) => {
      clearTimeout(uhr);
      if (rc !== 0) this.o.log?.({ typ: 'vorbereitung_auftrag_fehler', rc, fehler: (fehl.trim().split('\n').pop() ?? '').slice(0, 160) });
    });
    k.unref();
    (k.stderr as Socket).unref();   // a piped child stream is a socket at run time
  }
}
