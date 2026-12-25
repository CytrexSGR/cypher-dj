// Mix and set recording from the page (journey tours, task 2). The recorder cypherdj-setmitschnitt only reads the core's audio ring and writes a WAV
// plus <file.wav>.json; it never touches the core. It runs in its own transient user unit (cypherdj-setmitschnitt plus the instance suffix, the name djk-demo
// uses too, so a demo recording and a page recording exclude each other), not as a child of the page server: a page restart does not stop a recording.
//   POST /mitschnitt/start {name?, segment_min?} -> { ok, datei, seit, s0?, beat_start? }                         page   (name: [a-z0-9_-]{1,40}, default date and time;
//                                                                                                   segment_min: 1..180, default 60, see below)
//   POST /mitschnitt/stopp {name?}  -> { ok, datei, sekunden, luecken, spruenge, segmente }      page   (name: only the recording started under it, else 409
//                                                                                                   kein_mitschnitt: the ear's clean-up cannot end a set)
//   POST /mitschnitt/marke {text?}  -> { ok, s }  a mark at this moment in the set journal (s = seconds into the recording); 409 kein_mitschnitt  page
//   GET  /mitschnitt/stand          -> { laeuft, datei?, seit?, sekunden?, spitze_db?, segmente?, beendet? }  open   (waits while a start takes over the ear's)
//        beendet (the recorder ended by itself) is told once; with ?peek=1 (a page that only watches) it is told and stays for the next plain read
// s0 / beat_start: the answer comes about 1 s (anlaufMs) after the first sample of the file, so its arrival time is NOT the file's zero. s0 is the core sample of
// frame 0 of the file (the recorder writes <file.wav>.start.json at once, the start waits for it for at most startSidecarMs) and beat_start the core beat there,
// worked out with the last /uhr of the core by the segment formula of INTERFACES 1.3 (exact at a constant tempo, an approximation across a tempo ramp
// between the first sample and that /uhr). Both are absent when the sidecar did not appear in time or the core clock is unknown: the recording runs anyway.
// Segments (wave 28): a WAV file holds 4 GiB, so the recorder cuts after segment_min minutes: <name>-01.wav, <name>-02.wav ...; a recording that never reaches
// the first cut keeps <name>.wav. `datei` stays the name the recording was started under (the plain path, which does not exist once it was cut); `segmente` lists
// the files: [{datei (full path), sekunden}] and, while it runs, the open one as {datei, offen: true}. The source is <name>.segmente.json beside them. The
// recorder also stops by itself when less than 2 GiB are free; stand then answers once { laeuft: false, beendet: { datei, ende, sekunden, segmente } }.
// State of a running recording: <zustandsDatei> (/dev/shm/cypherdj[-<i>]/mitschnitt.json) { unit, datei, seit, start_ms }. After a restart stand and stopp find it
// there (unit active), else the file is stale and removed. Stop = the --stopp file, up to 5 s for the unit to end, then the unit is stopped.
// Reasons: mitschnitt_laeuft 409, kein_mitschnitt 409, kern_fehlt 503, mitschnitt_fehler 500 (the log's last line in `detail`), name_ungueltig 400.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { fehlerKoerper } from '../../http/error_form.ts';
import { grundText } from '../../http/reasons.ts';
import { mitFluechtig } from '../../paths.ts';
import { beatBeiSample as beatBeiSampleUhr } from '../../../conductor/src/time.ts';

export const MITSCHNITT_NAME = /^[a-z0-9_-]{1,40}$/;
/** The file of a recording the ear started for itself (hand/hand_ear.ts, name ohr-<yyyymmddhhmmss>); the REC key knows the same pattern. */
export const OHR_DATEI = /^ohr-\d{14}(-\d+)?\.wav$/;
const MARKE_TEXT_MAX = 200;
export const NAME_TEXT = 'a recording name has 1 to 40 characters from a-z, 0-9, _ and -';
export const SEGMENT_STANDARD_MIN = 60;
export const SEGMENT_MIN_TEXT = 'segment_min is the length of one recording file in minutes: a number from 1 to 180 (default 60)';

/** The seam to systemd: tests give a fake, the server the real one (systemd-run / systemctl --user). */
export interface EinheitLaeufer {
  start(unit: string, programm: string, args: string[], umgebung: Record<string, string>, logDatei: string): Promise<void>;
  aktiv(unit: string): Promise<boolean>;
  /** Exit status of the main process of an ended unit; null when unknown. */
  ende(unit: string): Promise<number | null>;
  stopp(unit: string): Promise<void>;
}

const lauf = (cmd: string, args: string[]): Promise<{ code: number; aus: string; fehl: string }> => new Promise((ok) => {
  execFile(cmd, args, { timeout: 15000 }, (e, aus, fehl) => ok({ code: e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : 1) : 0, aus: String(aus), fehl: String(fehl) }));
});

export const systemdLaeufer: EinheitLaeufer = {
  async start(unit, programm, args, umgebung, logDatei) {
    await lauf('systemctl', ['--user', 'reset-failed', unit]);   // an earlier failed run of the same name would block the new one (and its exit status is read below)
    const env = Object.entries(umgebung).map(([k, v]) => `--setenv=${k}=${v}`);
    const r = await lauf('systemd-run', ['--user', '--quiet', `--unit=${unit}`, ...env, '-p', 'Nice=5', '-p', `StandardError=append:${logDatei}`, programm, ...args]);
    if (r.code !== 0) throw new Error(r.fehl.trim().split('\n').pop() || 'systemd-run failed');
  },
  async aktiv(unit) { return (await lauf('systemctl', ['--user', 'is-active', '--quiet', unit])).code === 0; },
  async ende(unit) {
    const r = await lauf('systemctl', ['--user', 'show', unit, '-p', 'ExecMainStatus', '--value']);
    const n = Number(r.aus.trim());
    return r.code === 0 && r.aus.trim() !== '' && Number.isFinite(n) ? n : null;
  },
  async stopp(unit) { await lauf('systemctl', ['--user', 'stop', unit]); },
};

export interface MitschnittOptionen {
  ordner: () => string;                 // where the WAVs go
  zustandsDatei: string;                // mitschnitt.json
  programm: () => string;               // the recorder binary (env CYPHERDJ_SETMITSCHNITT is read by the server's default)
  instanz?: string;                     // '' or a..i: unit suffix and the recorder's ring
  kernDa?: () => boolean;               // the page server's own core state: an orphaned ring does not make the recorder exit
  laeufer?: EinheitLaeufer;
  jetzt?: () => Date;
  anlaufMs?: number;                    // how long the unit must stay up to count as started (default 1000)
  uhr?: () => KernUhr | null;           // the core clock of the page server, for beat_start (absent: no beat_start)
  startSidecarMs?: number;              // how long start waits for <file>.start.json after the unit is up (default 1500)
  stoppWarteMs?: number;                // how long the unit gets to end after the --stopp file (default 5000)
  /** Set journal hooks (areas/mitschnitt/set_buch.ts): called once the unit is confirmed running, and once when the recording ended (stop route or by itself). */
  beiStart?: (datei: string, z: { seit: string; start_ms: number }) => void;
  beiStopp?: (datei: string) => void;
  /** A mark for the set journal of the running recording; false: no journal took it, a throw: the file did not take it. */
  beiMarke?: (text: string, datei: string) => boolean;
}

/** The last /uhr of the core: sample and beat at a block start, bpm, bpm_pro_s = the segment's k (BPM per second, optional). */
export interface KernUhr { sample: number; beat: number; bpm: number; bpm_pro_s?: number }

/** The core beat at core sample `s` from a /uhr stamp (segment formula of INTERFACES 1.3, `s` before or after the stamp); null when the stamp is unusable. */
export function beatBeiSample(uhr: KernUhr | null | undefined, s: number): number | null {
  if (!uhr || ![uhr.sample, uhr.beat, uhr.bpm, s].every(Number.isFinite)) return null;
  const k = Number.isFinite(Number(uhr.bpm_pro_s)) ? Number(uhr.bpm_pro_s) : 0;
  return beatBeiSampleUhr({ sample: uhr.sample, mono_ns: 0, beat: uhr.beat, bpm: uhr.bpm, bpm_pro_s: k }, s);   // the formula lives in conductor/src/time.ts; mono_ns is not read
}

export interface SegmentAntwort { datei: string; sekunden?: number; offen?: true }

/** The files of a recording from <name>.segmente.json beside it (the closed ones), plus the open one while it runs; without that file one plain file. */
export function segmenteVon(datei: string, laeuft: boolean, gesamtSekunden?: number): SegmentAntwort[] {
  const stamm = datei.replace(/\.wav$/, '');
  let liste: Array<{ datei?: unknown; samples?: unknown }> | null = null;
  try {
    const j = JSON.parse(fs.readFileSync(`${stamm}.segmente.json`, 'utf8')) as { segmente?: unknown };
    if (Array.isArray(j.segmente)) liste = j.segmente as Array<{ datei?: unknown; samples?: unknown }>;
  } catch { /* no cut yet, or a recorder without segments */ }
  const ordner = path.dirname(datei);
  const zu: SegmentAntwort[] = (liste ?? []).filter((g) => typeof g?.datei === 'string' && typeof g?.samples === 'number')
    .map((g) => ({ datei: path.join(ordner, g.datei as string), sekunden: Math.round((g.samples as number) / 48) / 1000 }));
  if (!laeuft) return zu.length > 0 ? zu : [{ datei, ...(gesamtSekunden !== undefined ? { sekunden: gesamtSekunden } : {}) }];
  const offen = zu.length === 0 ? datei : `${stamm}-${String(zu.length + 1).padStart(2, '0')}.wav`;
  return [...zu, { datei: offen, offen: true }];
}

interface Zustand { unit: string; datei: string; seit: string; start_ms: number }

const schlaf = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
const zweistellig = (n: number): string => String(n).padStart(2, '0');
const standardName = (d: Date): string => `${d.getFullYear()}-${zweistellig(d.getMonth() + 1)}-${zweistellig(d.getDate())}_${zweistellig(d.getHours())}-${zweistellig(d.getMinutes())}-${zweistellig(d.getSeconds())}`;

/** The last non-empty line of a text file; '' when it cannot be read. */
function letzteZeile(datei: string): string {
  try { return fs.readFileSync(datei, 'utf8').split('\n').map((z) => z.trim()).filter(Boolean).pop() ?? ''; } catch { return ''; }
}
/** The peak of the last 10-second line the recorder logged ("setmitschnitt: 20 s, peak -12.3 dBFS"); undefined before the first. A silent stretch (-200) is floored to -120. */
export function spitzeAusLog(datei: string): number | undefined {
  let text = '';
  try { text = fs.readFileSync(datei, 'utf8'); } catch { return undefined; }
  let letzte: number | undefined;
  for (const m of text.matchAll(/peak (-?\d+(?:\.\d+)?|-?inf) dBFS/g)) letzte = Number.isFinite(Number(m[1])) ? Math.max(-120, Number(m[1])) : -120;
  return letzte;
}

/** The recorder logged a failed write (anywhere in its log: other lines follow it). */
export function schreibfehlerImLog(datei: string): boolean {
  try { return fs.readFileSync(datei, 'utf8').includes('WRITE ERROR'); } catch { return false; }
}

/**
 * Synchronous question "does a set recording run?" for callers that must refuse or abort work while one does (the content analysis job): the state file
 * names a unit and that unit is active. Same test as the area's own `laufend`, without removing a stale state file (the area does that on its next look).
 */
export function mitschnittLaeuft(zustandsDatei: string, instanz = ''): boolean {
  let z: Partial<Zustand>;
  try { z = JSON.parse(fs.readFileSync(zustandsDatei, 'utf8')) as Partial<Zustand>; } catch { return false; }
  const unit = typeof z.unit === 'string' && z.unit !== '' ? z.unit : `cypherdj-setmitschnitt${instanz ? `-${instanz}` : ''}`;
  return spawnSync('systemctl', ['--user', 'is-active', '--quiet', unit], { stdio: 'ignore' }).status === 0;
}

export function mitschnittBereich(ctx: Pick<BereichKontext, 'log'>, opt: MitschnittOptionen): Bereich {
  const sfx = opt.instanz ? `-${opt.instanz}` : '';
  const unit = `cypherdj-setmitschnitt${sfx}`;
  const laeufer = opt.laeufer ?? systemdLaeufer;
  const jetzt = opt.jetzt ?? ((): Date => new Date());
  const kernDa = opt.kernDa ?? ((): boolean => true);
  const anlaufMs = opt.anlaufMs ?? 1000, startSidecarMs = opt.startSidecarMs ?? 1500, stoppWarteMs = opt.stoppWarteMs ?? 5000;

  const liesZustand = (): Zustand | null => {
    try {
      const z = JSON.parse(fs.readFileSync(opt.zustandsDatei, 'utf8')) as Partial<Zustand>;
      return typeof z.unit === 'string' && typeof z.datei === 'string' && typeof z.seit === 'string' && typeof z.start_ms === 'number' ? z as Zustand : null;
    } catch { return null; }
  };
  const loescheZustand = (): void => { try { fs.rmSync(opt.zustandsDatei, { force: true }); } catch { /* best effort */ } };
  /** The recording that runs: the state file with an active unit. A state file whose unit is gone is stale and removed. */
  const laufend = async (): Promise<Zustand | null> => {
    const z = liesZustand();
    if (!z) return null;
    if (await laeufer.aktiv(z.unit)) return z;
    loescheZustand();
    return null;
  };

  const fehler = (a: http.ServerResponse, code: number, grund: string, extra: { text?: string; detail?: string } = {}): void => {
    ctx.log({ typ: 'mitschnitt_abgelehnt', grund });
    json(a, code, { ...fehlerKoerper(grund, extra.text ?? grundText(grund)), ...(extra.detail ? { detail: extra.detail } : {}) });
  };

  // a hook of the set journal must never break the recording routes
  const meldeHaken = (name: string, f: () => void): void => {
    try { f(); } catch (e) { ctx.log({ typ: 'mitschnitt_haken_fehler', haken: name, fehler: (e as Error)?.message ?? String(e) }); }
  };

  // start and stop run one after the other: two clicks cannot start two units or stop one twice
  let kette: Promise<unknown> = Promise.resolve();
  const seriell = <T>(f: () => Promise<T>): Promise<T> => { const n = kette.then(f, f); kette = n.catch(() => undefined); return n; };
  // while a real start takes the recorder from the ear nothing runs for a moment: stand waits for the new recording instead of saying so
  let uebernahme: Promise<void> | null = null;
  /** Was this file started under `name`? An existing name got a number appended. */
  const gestartetAls = (datei: string, name: string): boolean => {
    const stamm = path.basename(datei, '.wav');
    return stamm === name || (stamm.startsWith(`${name}-`) && /^\d+$/.test(stamm.slice(name.length + 1)));
  };

  /** Ends the running recording: the stop file first, the unit if it stays; answers its end file (null: the recorder wrote none). */
  const halte = async (z: Zustand): Promise<{ frames?: unknown; ok?: unknown; ereignisse?: unknown } | null> => {
    const stoppDatei = z.datei.replace(/\.wav$/, '.stopp');
    fs.writeFileSync(stoppDatei, '');
    const bis = Date.now() + stoppWarteMs;
    let aktiv = true;
    while (Date.now() < bis) { aktiv = await laeufer.aktiv(z.unit); if (!aktiv) break; await schlaf(Math.min(50, Math.max(1, bis - Date.now()))); }
    if (aktiv) await laeufer.stopp(z.unit);
    fs.rmSync(stoppDatei, { force: true });
    loescheZustand();
    let ende: { frames?: unknown; ok?: unknown; ereignisse?: unknown } | null = null;
    try { ende = JSON.parse(fs.readFileSync(`${z.datei}.json`, 'utf8')); } catch { /* the recorder wrote no end file */ }
    meldeHaken('beiStopp', () => opt.beiStopp?.(z.datei));
    return ende;
  };

  const startRoute: Route['handler'] = async (q, a) => {
    let body: Record<string, unknown>;
    try { body = await koerper(q); } catch { return fehler(a, 400, 'json'); }
    const roh = body.name;
    if (roh !== undefined && (typeof roh !== 'string' || !MITSCHNITT_NAME.test(roh))) return fehler(a, 400, 'name_ungueltig', { text: NAME_TEXT });
    const seg = body.segment_min;
    if (seg !== undefined && (typeof seg !== 'number' || !Number.isFinite(seg) || seg < 1 || seg > 180)) return fehler(a, 400, 'argument_ungueltig', { text: SEGMENT_MIN_TEXT });
    await seriell(async () => {
      let uebernommen = (): void => undefined;
      try {
        // the recording of the ear (tool ohr) is nobody's set: a real start ends it and takes the recorder (the ear listens on, on the new one)
        const vorher = await laufend();
        if (vorher && OHR_DATEI.test(path.basename(vorher.datei)) && !(typeof roh === 'string' && OHR_DATEI.test(`${roh}.wav`))) {
          uebernahme = new Promise<void>((ok) => { uebernommen = ok; });
          await halte(vorher);
        }
        // the unit of a demo recording counts too: no state file of ours, but the same unit name is taken
        if (await laufend() || await laeufer.aktiv(unit)) return fehler(a, 409, 'mitschnitt_laeuft');
        if (!kernDa()) return fehler(a, 503, 'kern_fehlt');
        const ordner = opt.ordner();
        fs.mkdirSync(ordner, { recursive: true });
        const jetztWert = jetzt();
        const stamm = typeof roh === 'string' ? roh : standardName(jetztWert);
        let datei = path.join(ordner, `${stamm}.wav`);
        // never overwrite an earlier recording: a cut one has no plain file, only <name>-01.wav and <name>.segmente.json (after a crash no .json either)
        const vorhanden = (d: string): boolean => fs.existsSync(d) || fs.existsSync(`${d}.json`) || fs.existsSync(`${d}.start.json`) || fs.existsSync(d.replace(/\.wav$/, '-01.wav')) || fs.existsSync(d.replace(/\.wav$/, '.segmente.json'));
        for (let n = 2; vorhanden(datei); n++) datei = path.join(ordner, `${stamm}-${n}.wav`);
        const stoppDatei = datei.replace(/\.wav$/, '.stopp');
        const logDatei = `${datei}.log`;
        fs.rmSync(stoppDatei, { force: true });
        fs.rmSync(`${datei}.start.json`, { force: true });
        fs.writeFileSync(logDatei, '');
        // stderr goes to <file>.log beside the WAV (a unit property, so no pipe of the page server is involved)
        await laeufer.start(unit, opt.programm(), ['--aus', datei, '--stopp', stoppDatei, '--segment-minuten', String(seg ?? SEGMENT_STANDARD_MIN)], { CYPHERDJ_INSTANZ: opt.instanz ?? '' }, logDatei);
        const bis = Date.now() + anlaufMs;
        let aktiv = true;
        while (Date.now() < bis) { aktiv = await laeufer.aktiv(unit); if (!aktiv) break; await schlaf(Math.min(50, Math.max(1, bis - Date.now()))); }
        if (!aktiv) {
          const code = await laeufer.ende(unit);
          const zeile = letzteZeile(logDatei);
          ctx.log({ typ: 'mitschnitt_start_fehlt', code, zeile });
          return code === 3 ? fehler(a, 503, 'kern_fehlt', { detail: zeile }) : fehler(a, 500, 'mitschnitt_fehler', { detail: zeile || `recorder ended with status ${code ?? 'unknown'}` });
        }
        // the first sample of the file: the recorder's start sidecar (bounded wait; the unit staying up is checked on the way)
        let s0: number | undefined;
        for (const bisS = Date.now() + startSidecarMs; ;) {
          try { const v = Number((JSON.parse(fs.readFileSync(`${datei}.start.json`, 'utf8')) as { s0?: unknown }).s0); if (Number.isFinite(v)) { s0 = v; break; } } catch { /* not there yet */ }
          if (Date.now() >= bisS || !(await laeufer.aktiv(unit))) break;
          await schlaf(Math.min(20, Math.max(1, bisS - Date.now())));
        }
        const beatStart = s0 === undefined ? null : beatBeiSample(opt.uhr?.() ?? null, s0);
        const z: Zustand = { unit, datei, seit: jetztWert.toISOString(), start_ms: jetztWert.getTime() };
        fs.mkdirSync(path.dirname(opt.zustandsDatei), { recursive: true });
        fs.writeFileSync(opt.zustandsDatei, JSON.stringify(z));
        ctx.log({ typ: 'mitschnitt_start', datei });
        meldeHaken('beiStart', () => opt.beiStart?.(datei, { seit: z.seit, start_ms: z.start_ms }));
        json(a, 200, { ok: true, datei, seit: z.seit, ...(s0 !== undefined ? { s0 } : {}), ...(beatStart !== null ? { beat_start: beatStart } : {}), ...mitFluechtig(datei) });
      } catch (e) {
        ctx.log({ typ: 'mitschnitt_fehler', fehler: (e as Error)?.message ?? String(e) });
        fehler(a, 500, 'mitschnitt_fehler', { detail: (e as Error)?.message ?? String(e) });
      } finally { uebernahme = null; uebernommen(); }
    });
  };

  const stoppRoute: Route['handler'] = async (q, a) => {
    let body: Record<string, unknown>;
    try { body = await koerper(q); } catch { return fehler(a, 400, 'json'); }
    const nur = body.name;
    if (nur !== undefined && (typeof nur !== 'string' || !MITSCHNITT_NAME.test(nur))) return fehler(a, 400, 'name_ungueltig', { text: NAME_TEXT });
    await seriell(async () => {
      try {
        const z = await laufend();
        if (!z || (typeof nur === 'string' && !gestartetAls(z.datei, nur))) return fehler(a, 409, 'kein_mitschnitt');
        const ende = await halte(z);
        if (!ende || ende.ok === false || typeof ende.frames !== 'number') {
          return fehler(a, 500, 'mitschnitt_fehler', { detail: letzteZeile(`${z.datei}.log`) || 'the recorder wrote no end file' });
        }
        const ereignisse = Array.isArray(ende.ereignisse) ? ende.ereignisse as Array<{ art?: unknown }> : [];
        const zaehle = (art: string): number => ereignisse.filter((e) => e?.art === art).length;
        ctx.log({ typ: 'mitschnitt_stopp', datei: z.datei });
        const sekunden = Math.round(ende.frames / 48) / 1000;
        json(a, 200, { ok: true, datei: z.datei, sekunden, luecken: zaehle('luecke'), spruenge: zaehle('sprung'), segmente: segmenteVon(z.datei, false, sekunden), ...mitFluechtig(z.datei) });
      } catch (e) {
        ctx.log({ typ: 'mitschnitt_fehler', fehler: (e as Error)?.message ?? String(e) });
        fehler(a, 500, 'mitschnitt_fehler', { detail: (e as Error)?.message ?? String(e) });
      }
    });
  };

  const standRoute: Route['handler'] = async (_q, a, url) => {
    try {
      const schau = url.searchParams.get('peek') === '1';
      if (uebernahme) await uebernahme;
      const vorher = liesZustand();
      const z = !schau ? await laufend() : vorher && await laeufer.aktiv(vorher.unit) ? vorher : null;   // a peek removes nothing
      if (!z) {
        // the recorder ended by itself (disk nearly full): its end file says why; a plain read tells this once, the stale state file is gone then
        let beendet: Record<string, unknown> | undefined;
        if (vorher) {
          if (!schau) meldeHaken('beiStopp', () => opt.beiStopp?.(vorher.datei));
          try {
            const e = JSON.parse(fs.readFileSync(`${vorher.datei}.json`, 'utf8')) as { frames?: unknown; ende?: unknown };
            if (typeof e.frames === 'number' && typeof e.ende === 'string') {
              const sekunden = Math.round(e.frames / 48) / 1000;
              beendet = { datei: vorher.datei, ende: e.ende, sekunden, segmente: segmenteVon(vorher.datei, false, sekunden) };
            }
          } catch { /* no end file */ }
        }
        return json(a, 200, { laeuft: false, ...(beendet ? { beendet } : {}) });
      }
      const spitze = spitzeAusLog(`${z.datei}.log`);
      json(a, 200, { laeuft: true, datei: z.datei, ...mitFluechtig(z.datei), segmente: segmenteVon(z.datei, true), seit: z.seit, sekunden: Math.max(0, Math.round((jetzt().getTime() - z.start_ms) / 100) / 10), ...(spitze !== undefined ? { spitze_db: spitze } : {}), ...(schreibfehlerImLog(`${z.datei}.log`) ? { schreibfehler: true } : {}) });
    } catch (e) {
      fehler(a, 500, 'mitschnitt_fehler', { detail: (e as Error)?.message ?? String(e) });
    }
  };

  // the set recording of the human, not the one of the ear; a look only: a stale state file is left to `stand`, which tells why it ended
  const markeRoute: Route['handler'] = async (q, a) => {
    let body: Record<string, unknown>;
    try { body = await koerper(q); } catch { return fehler(a, 400, 'json'); }
    const text = body.text ?? '';
    if (Object.keys(body).some((k) => k !== 'text') || typeof text !== 'string' || text.length > MARKE_TEXT_MAX) {
      return fehler(a, 400, 'argument_ungueltig', { text: `marke takes only text, up to ${MARKE_TEXT_MAX} characters` });
    }
    try {
      const z = liesZustand();
      if (!z || OHR_DATEI.test(path.basename(z.datei)) || !(await laeufer.aktiv(z.unit))) return fehler(a, 409, 'kein_mitschnitt');
      if (!opt.beiMarke?.(text, z.datei)) return fehler(a, 409, 'kein_mitschnitt');
      json(a, 200, { ok: true, s: Math.max(0, Math.round((jetzt().getTime() - z.start_ms) / 100) / 10) });
    } catch (e) {
      fehler(a, 500, 'mitschnitt_fehler', { detail: (e as Error)?.message ?? String(e) });
    }
  };

  const routen = (): Route[] => [
    { methode: 'POST', pfad: '/mitschnitt/start', schutz: 'fremdePost', handler: startRoute },
    { methode: 'POST', pfad: '/mitschnitt/stopp', schutz: 'fremdePost', handler: stoppRoute },
    { methode: 'GET', pfad: '/mitschnitt/stand', schutz: 'offen', handler: standRoute },
    { methode: 'POST', pfad: '/mitschnitt/marke', schutz: 'fremdePost', handler: markeRoute,
      nurAgent: 'Absicht: the agent sets a mark when the human says so while playing; the page has no mark key yet' },
  ];
  return { name: 'mitschnitt', routen };
}
