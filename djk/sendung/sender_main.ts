// Entry point of the sender unit: `node sender_main.ts [--instanz <i>]`.
// Reads `start.json` (`{ ziele: string[], aufnahme?: boolean }`) from the run-state folder, the targets from the targets file and the passwords from
// the secret store (the sender reads them itself; they never come through an argument, an environment variable or a file of the run state).
// Exit 0 after a clean stop (SIGTERM, SIGINT or the control file), 1 after a failure (the reason is in `beendet` of the state file), 2 for a bad call.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { Geheimnisse } from './geheimnisse.ts';
import { abgriffProgramm, ffmpegProgramm, konfigOrdner, standDatei, startDatei, steuerDatei, titelDatei } from './paths_sendung.ts';
import { SendungFehler, Sender } from './sender.ts';
import { schreibeStand } from './state.ts';
import { ZielAblage } from './target.ts';
import type { Ziel } from './target.ts';

const { values } = parseArgs({ options: { instanz: { type: 'string', default: '' } } });
const i = values.instanz as string;
if (!/^[a-i]?$/.test(i)) {
  process.stderr.write(`--instanz must be a letter from a to i (or absent for the real instance), got "${i}"\n`);
  process.exit(2);
}

/** A failed start leaves a state file that says why (`laeuft: false`, `beendet`), so the page and the tools can answer without the log. */
function scheitere(grund: string, detail?: string): never {
  const um = new Date();
  try {
    schreibeStand(standDatei(i), {
      version: 1, laeuft: false, aktualisiert_ms: um.getTime(), abgriff: { zustand: 'warte', luecken: 0, spruenge: 0 }, encoder: [], ziele: {},
      beendet: { grund, ...(detail === undefined ? {} : { detail }), um: um.toISOString() },
    });
  } catch { /* the exit code still tells */ }
  process.stderr.write(`sender: ${grund}${detail === undefined ? '' : ` (${detail})`}\n`);
  process.exit(1);
}

function liesStart(): string[] {
  let roh: unknown;
  try { roh = JSON.parse(fs.readFileSync(startDatei(i), 'utf8')); } catch { return scheitere('sendung_kein_ziel', 'no readable start file'); }
  const namen = (roh as { ziele?: unknown } | null)?.ziele;
  if (!Array.isArray(namen) || namen.length === 0 || !namen.every((n) => typeof n === 'string')) {
    return scheitere('sendung_kein_ziel', 'no target in the start file');
  }
  return namen as string[];
}

const ablage = new ZielAblage(konfigOrdner(i));
const geheimnisse = new Geheimnisse(konfigOrdner(i));
const ziele: Ziel[] = [];
for (const name of liesStart()) {
  const z = ablage.hole(name);
  if (z === null) scheitere('sendung_ziel_unbekannt', name);
  ziele.push(z);
}

const sender = new Sender({
  ziele,
  geheim: (s) => geheimnisse.hole(s),
  abgriff: { programm: abgriffProgramm(), args: i === '' ? [] : ['--instanz', i] },
  ffmpeg: ffmpegProgramm(),
  standDatei: standDatei(i),
  steuerDatei: steuerDatei(i),
  titelDatei: titelDatei(i),
});

let ausgang = 0;
sender.on('ende', (grund: string | null) => {
  // The state file is final by now (the sender writes it before it emits `ende`).
  ausgang = grund === null ? 0 : 1;
  process.exit(ausgang);
});
const halt = (): void => { void sender.stopp(); };
process.on('SIGTERM', halt);
process.on('SIGINT', halt);

try {
  await sender.start();
} catch (e) {
  if (e instanceof SendungFehler) scheitere(e.grund, e.detail);
  scheitere('sendung_encoder_abgebrochen', e instanceof Error ? e.message.slice(0, 200) : 'unexpected error');
}
