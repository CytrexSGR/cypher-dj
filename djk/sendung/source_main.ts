// Entry point of the virtual master source unit: `node source_main.ts [--instanz <i>] [--shm <folder>]`.
// It loads the null sink of its instance if missing, starts the tap and `pw-cat --playback --raw` bound to that sink (never to a hardware node), passes the
// master from one to the other, writes `quelle.json` (through `MasterSenke`) and the peak over 250 ms into `anzeige.json`, and on SIGTERM or any end stops
// both children, unloads its own module and removes both files. It starts with `raeumeAuf`, so the leftover of a crash is gone before the new sink is made.
// `--shm` replaces the run folder (tests only); the programs come from CYPHERDJ_ABGRIFF, CYPHERDJ_PACTL and CYPHERDJ_PWCAT, else the path.
// Exit 0 after SIGTERM or SIGINT, 1 after a failure (the last line of the standard error says why: `quelle_senke_fehlt`, `sendung_studio_fehlt`),
// 2 for a bad call.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { MasterSenke, SenkeFehler, schreibeJson, spitzeDb, zuDb } from './obs/source.ts';
import { abgriffProgramm, anzeigeDatei, pactlProgramm, pwCatProgramm, quelleDatei } from './paths_sendung.ts';

const TAKT_MS = 250;
const MAX_WARTESCHLANGE = 48000 * 8;      // one second of float32 stereo: more queued for pw-cat is dropped, the sink stays live

let werte: { instanz?: string; shm?: string };
try {
  werte = parseArgs({ options: { instanz: { type: 'string', default: '' }, shm: { type: 'string' } } }).values;
} catch (e) {
  process.stderr.write(`quelle_main: ${e instanceof Error ? e.message : 'bad call'}\n`);
  process.exit(2);
}
const i = werte.instanz ?? '';
if (!/^[a-i]?$/.test(i)) {
  process.stderr.write(`--instanz must be a letter from a to i (or absent for the real instance), got "${i}"\n`);
  process.exit(2);
}
const zustandsDatei = werte.shm === undefined ? quelleDatei(i) : path.join(werte.shm, 'quelle.json');
const anzeige = werte.shm === undefined ? anzeigeDatei(i) : path.join(werte.shm, 'anzeige.json');
const senke = new MasterSenke({ instanz: i, pactl: pactlProgramm(), zustandsDatei });

const meldeEnde = (grund: string, detail?: string): void => { process.stderr.write(`${grund}${detail ? `: ${detail}` : ''}\n`); };
const aufraeumen = async (laut: boolean): Promise<void> => {
  try { fs.rmSync(anzeige, { force: true }); } catch { /* best effort */ }
  try { await senke.entferne(); } catch (e) {
    if (laut) meldeEnde('quelle_senke_fehlt', e instanceof SenkeFehler ? e.detail : 'the sink could not be unloaded');
  }
};
const scheitere = async (grund: string, detail?: string): Promise<never> => {
  meldeEnde(grund, detail);
  await aufraeumen(false);                // the failure is reported; a second failure to unload would only bury it
  process.exit(1);
};

/** The last line a child wrote to its standard error. */
function letzteZeile(k: ChildProcess, sammler: { text: string }): void {
  k.stderr?.on('data', (d: Buffer) => { sammler.text = `${sammler.text}${d}`.slice(-2000); });
}
const zeileAus = (t: string): string => t.split('\n').map((x) => x.trim()).filter(Boolean).pop() ?? '';

// One stop handler from the start: a stop that arrives while the sink is being made is held and carried out once the source
// stands. Without a handler in that window SIGTERM took the default action and the unit died without cleaning up (seen on a
// loaded runner). The handler is never swapped: removing the last listener of a signal closes node's signal watcher, and a
// signal that arrives in that moment is lost.
let steht = false;
let fruehStopp = false;
const aufStopp = (): void => { if (steht) void beende(0); else fruehStopp = true; };
process.on('SIGTERM', aufStopp);
process.on('SIGINT', aufStopp);

try {
  await senke.raeumeAuf();
  await senke.bereite(process.pid);
} catch (e) {
  await scheitere('quelle_senke_fehlt', e instanceof SenkeFehler ? e.detail : 'the sink could not be made');
}

let beendet = false;
const tapFehl = { text: '' }, pwFehl = { text: '' };
const tap = spawn(abgriffProgramm(), i === '' ? [] : ['--instanz', i], { stdio: ['ignore', 'pipe', 'pipe'] });
const pw = spawn(pwCatProgramm(), ['--playback', '--raw', '--format', 'f32', '--rate', '48000', '--channels', '2', '--target', senke.name, '-'], {
  stdio: ['pipe', 'ignore', 'pipe'],
});
letzteZeile(tap, tapFehl);
letzteZeile(pw, pwFehl);
for (const k of [tap, pw]) k.stdin?.on('error', () => { /* the reader ended: its own end is handled below */ });

let rest: Buffer = Buffer.alloc(0);
let spitze = 0;
tap.stdout.on('data', (d: Buffer) => {
  const r = spitzeDb(rest.length === 0 ? d : Buffer.concat([rest, d]));
  rest = r.rest;
  if (r.spitze > spitze) spitze = r.spitze;
  if (pw.stdin !== null && !pw.stdin.destroyed && pw.stdin.writableLength < MAX_WARTESCHLANGE) pw.stdin.write(d);
});
const takt = setInterval(() => {
  try {
    schreibeJson(anzeige, { pegel_db: zuDb(spitze), aktualisiert_ms: Date.now() });
  } catch { /* a full or missing folder must not end the source */ }
  spitze = 0;
}, TAKT_MS);

const stoppeKinder = async (): Promise<void> => {
  clearInterval(takt);
  const zu = [tap, pw].map((k) => new Promise<void>((ok) => {
    if (k.exitCode !== null || k.signalCode !== null) return ok();
    k.once('close', () => ok());
    k.kill('SIGTERM');
    setTimeout(() => { try { k.kill('SIGKILL'); } catch { /* gone */ } }, 3000).unref();
  }));
  await Promise.all(zu);
};
const beende = async (code: number, grund?: string, detail?: string): Promise<never> => {
  if (beendet) return new Promise<never>(() => { /* the first call is on its way out */ });
  beendet = true;
  if (grund !== undefined) meldeEnde(grund, detail);
  await stoppeKinder();
  await aufraeumen(grund === undefined);
  process.exit(code);
};

tap.on('error', (e) => { void beende(1, 'sendung_studio_fehlt', `the tap did not start (${(e as NodeJS.ErrnoException).code ?? e.message})`); });
pw.on('error', (e) => { void beende(1, 'quelle_senke_fehlt', `pw-cat did not start (${(e as NodeJS.ErrnoException).code ?? e.message})`); });
tap.on('close', (code, signal) => {
  if (beendet) return;
  void beende(1, 'sendung_studio_fehlt', `the tap ended (${signal ?? `status ${code}`})${zeileAus(tapFehl.text) ? `: ${zeileAus(tapFehl.text)}` : ''}`);
});
pw.on('close', (code, signal) => {
  if (beendet) return;
  void beende(1, 'quelle_senke_fehlt', `pw-cat ended (${signal ?? `status ${code}`})${zeileAus(pwFehl.text) ? `: ${zeileAus(pwFehl.text)}` : ''}`);
});
steht = true;
if (fruehStopp) void beende(0);
