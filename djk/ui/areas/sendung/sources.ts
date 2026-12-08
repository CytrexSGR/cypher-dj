// The virtual master source of the /sendung area (task 22): prepare and remove the silent sink for OBS, and the feed of the display page. The logic sits
// here, not in area.ts, which is near the size limit of a source file; `area.ts` only wires the three routes and maps `QuellenFehler` to a refusal.
//   vorbereite()  makes sure the unit `source_main.ts` runs (it loads the sink, plays the master into it and writes the peak), waits until it reports and
//                 answers the monitor name for OBS, the address of the display page and whether OBS answers.
//   entferne()    stops the unit, unloads the sink of this instance and removes both state files.
//   anzeige()     the title, its source and the level for the display page; the level is the unit's own peak, else the sender's, else null.
// Before the unit is started, `raeumeAuf` removes the leftover of a crash and proves that `pactl` works: a broken sound server is answered at once with
// `quelle_senke_fehlt` and no unit. A unit that ends by itself leaves its reason as the last line of its log (`<grund>: <detail>`); that line is the answer.
import fs from 'node:fs';
import path from 'node:path';
import type { EinheitLaeufer } from '../mitschnitt/area.ts';
import { MasterSenke, SenkeFehler, istQuelleProzess } from '../../../sendung/obs/source.ts';
import { pactlProgramm, quelleEinheitName } from '../../../sendung/paths_sendung.ts';
import type { SendungStand } from '../../../sendung/state.ts';
import type { TitelStand } from './titel_beobachter.ts';

/** A reason the area answers; `area.ts` turns it into the refusal of its table (both reasons are 503 there). */
export class QuellenFehler extends Error {
  readonly grund: string;
  readonly detail?: string;
  constructor(grund: string, detail?: string) {
    super(grund);
    this.grund = grund;
    if (detail !== undefined) this.detail = detail;
  }
}

export interface QuellenAbhaengigkeiten {
  instanz: string;
  shm: () => string;
  laeufer: EinheitLaeufer;
  /** The unit program (node and source_main.ts, with the instance). */
  aufruf: () => { programm: string; args: string[] };
  umgebung: () => Record<string, string>;
  kernDa: () => boolean;
  port: () => number;
  /** The title for the display; asking it renews the lease of the title observer. */
  titel: () => TitelStand;
  /** The state of a running sender, younger than 5 s, else null. */
  frischerStand: () => SendungStand | null;
  /** Whether OBS answers (a failed or slow answer is false, never a throw). */
  obsErreichbar: () => Promise<boolean>;
  jetzt: () => number;
  /** How long a started unit gets to report (default 8000 ms). */
  warteMs?: number;
}

const FRISCH_MS = 2000;
const OBS_WARTE_MS = 3000;
const schlaf = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

export function macheQuellen(d: QuellenAbhaengigkeiten) {
  const unit = quelleEinheitName(d.instanz);
  const pfad = (n: string): string => path.join(d.shm(), n);
  const senke = (): MasterSenke => new MasterSenke({ instanz: d.instanz, pactl: pactlProgramm(), zustandsDatei: pfad('quelle.json') });
  const warteMs = d.warteMs ?? 8000;
  const entferneDatei = (n: string): void => { try { fs.rmSync(pfad(n), { force: true }); } catch { /* best effort */ } };
  const senkeFehler = (e: unknown): QuellenFehler => (
    e instanceof SenkeFehler ? new QuellenFehler(e.grund, e.detail) : new QuellenFehler('quelle_senke_fehlt')
  );

  /** The unit reports when the state file names a live unit process and the first peak is written. */
  const meldet = (): boolean => {
    const z = senke().liesZustand();
    return z !== null && istQuelleProzess(z.pid) && fs.existsSync(pfad('anzeige.json'));
  };
  /** The reason a unit left in its log: `<grund>: <detail>` as its last line; anything else is a plain `quelle_senke_fehlt`. */
  const grundAusLog = (): QuellenFehler => {
    let zeile = '';
    try { zeile = fs.readFileSync(pfad('quelle.log'), 'utf8').split('\n').map((x) => x.trim()).filter(Boolean).pop() ?? ''; } catch { /* no log */ }
    const m = /^(quelle_senke_fehlt|sendung_studio_fehlt)(?:: (.*))?$/.exec(zeile);
    return m ? new QuellenFehler(m[1]!, m[2]) : new QuellenFehler('quelle_senke_fehlt', 'the unit of the source ended');
  };
  const warteBisBereit = async (): Promise<void> => {
    const ende = Date.now() + warteMs;
    for (;;) {
      if (meldet()) return;
      if (!(await d.laeufer.aktiv(unit))) throw grundAusLog();
      if (Date.now() >= ende) break;
      await schlaf(50);
    }
    await d.laeufer.stopp(unit);
    throw new QuellenFehler('quelle_senke_fehlt', 'the unit of the source did not report in time');
  };

  const mitObs = async (): Promise<boolean> => {
    let zeit: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([d.obsErreichbar().catch(() => false), new Promise<boolean>((ok) => { zeit = setTimeout(() => ok(false), OBS_WARTE_MS); })]);
    } finally { clearTimeout(zeit); }
  };

  /** Prepare the source; the caller serialises it with the other writing routes. */
  async function vorbereite(): Promise<{ monitor: string; anzeige: string; obs_erreichbar: boolean; neu: boolean }> {
    if (!d.kernDa()) throw new QuellenFehler('sendung_studio_fehlt');
    const s = senke();
    try { await s.raeumeAuf(); } catch (e) { throw senkeFehler(e); }
    let neu = false;
    if (!(await d.laeufer.aktiv(unit))) {
      entferneDatei('quelle.log');
      entferneDatei('anzeige.json');
      const prog = d.aufruf();
      try { await d.laeufer.start(unit, prog.programm, prog.args, d.umgebung(), pfad('quelle.log')); } catch {
        throw new QuellenFehler('quelle_senke_fehlt', 'the unit of the source did not start');
      }
      neu = true;
    }
    await warteBisBereit();
    return { monitor: s.monitor, anzeige: `http://127.0.0.1:${d.port()}/sendung/display.html`, obs_erreichbar: await mitObs(), neu };
  }

  /** Remove the source: the unit, the sink and the state files. Harmless when nothing is there. */
  async function entferne(): Promise<void> {
    await d.laeufer.stopp(unit);
    try { await senke().entferne(); } catch (e) { throw senkeFehler(e); }
    entferneDatei('anzeige.json');
    entferneDatei('quelle.json');
  }

  /** The unit's peak while its file is younger than 2 s, else the sender's, else null. */
  function pegel(): number | null {
    try {
      const j = JSON.parse(fs.readFileSync(pfad('anzeige.json'), 'utf8')) as { pegel_db?: unknown; aktualisiert_ms?: unknown } | null;
      if (j !== null && typeof j.pegel_db === 'number' && typeof j.aktualisiert_ms === 'number' && d.jetzt() - j.aktualisiert_ms < FRISCH_MS) return j.pegel_db;
    } catch { /* missing or damaged: ask the sender */ }
    const st = d.frischerStand();
    return typeof st?.pegel_db === 'number' ? st.pegel_db : null;
  }

  function anzeige(): { titel: string; quelle: string; pegel_db: number | null; sender: boolean } {
    const t = d.titel();
    return { titel: t.titel, quelle: t.quelle, pegel_db: pegel(), sender: d.frischerStand() !== null };
  }

  return { vorbereite, entferne, anzeige };
}
