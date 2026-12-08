// Paths of the live-streaming feature, built from `instanz` and `shmOrdner` of the page server's path module.
// The instance comes from CYPHERDJ_INSTANZ at every call (tests set it at run time), never at import. A test instance keeps everything in its own
// shm folder, the real instance keeps the configuration (targets, secrets) in the user config folder and its run state in the plain shm folder.
import os from 'node:os';
import path from 'node:path';
import { REPO, instanz, shmOrdner } from '../ui/paths.ts';

/** Folder of the targets file and the secret store. */
export function konfigOrdner(i: string = instanz()): string {
  return i ? path.join(shmOrdner(i), 'sendung-konfig') : path.join(os.homedir(), '.config', 'cypherdj', 'sendung');
}
/** Folder of the run state: state, title, control and start file of the sender. */
export function shmSendung(i: string = instanz()): string { return path.join(shmOrdner(i), 'sendung'); }
export const standDatei = (i: string = instanz()): string => path.join(shmSendung(i), 'stand.json');
export const titelDatei = (i: string = instanz()): string => path.join(shmSendung(i), 'titel.json');
export const steuerDatei = (i: string = instanz()): string => path.join(shmSendung(i), 'steuer.json');
export const startDatei = (i: string = instanz()): string => path.join(shmSendung(i), 'start.json');
/** State file of the virtual master source unit (`{ pid, sink, modul, seit }`) and the level it measures (`{ pegel_db, aktualisiert_ms }`). */
export const quelleDatei = (i: string = instanz()): string => path.join(shmSendung(i), 'quelle.json');
export const anzeigeDatei = (i: string = instanz()): string => path.join(shmSendung(i), 'anzeige.json');

/** The tap binary: CYPHERDJ_ABGRIFF, else the core build folder of this checkout. An empty value counts as unset. */
export function abgriffProgramm(): string {
  return process.env.CYPHERDJ_ABGRIFF || path.join(REPO, 'djk', 'core', 'build', 'cypherdj-abgriff');
}
/** The encoder program: CYPHERDJ_FFMPEG, else `ffmpeg` from the path. An empty value counts as unset. */
export function ffmpegProgramm(): string { return process.env.CYPHERDJ_FFMPEG || 'ffmpeg'; }
/** The PulseAudio-compatible control program `pactl`: CYPHERDJ_PACTL, else the one in the path. An empty value counts as unset. */
export function pactlProgramm(): string { return process.env.CYPHERDJ_PACTL || 'pactl'; }
/** The PipeWire player `pw-cat`: CYPHERDJ_PWCAT, else the one in the path. An empty value counts as unset. */
export function pwCatProgramm(): string { return process.env.CYPHERDJ_PWCAT || 'pw-cat'; }
/** Name of the sender's transient user unit. */
export function einheitName(i: string = instanz()): string { return `cypherdj-sendung${i ? `-${i}` : ''}`; }
/** Name of the transient user unit of the virtual master source. */
export function quelleEinheitName(i: string = instanz()): string { return `cypherdj-sendung-quelle${i ? `-${i}` : ''}`; }
