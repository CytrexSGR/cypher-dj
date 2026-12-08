// Fakes for the /sendung start, stop and state tests: a unit runner that really spawns the given program (so a unit can be active, end by itself
// or be killed), and the paths of two fake programs, a sender and a loopback test server. No systemd, no core, no network.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));
export const ATTRAPPE_SENDER = path.join(HIER, 'sendung_mock_sender.mjs');
export const ATTRAPPE_TESTSERVER = path.join(HIER, 'sendung_mock_testserver.mjs');

/** A runner that spawns the unit's program, standard output and error appended to the log file; `gestartet` records every call. */
export function prozessLaeufer(t) {
  const kinder = new Map();
  const gestartet = [];
  const lauf = {
    gestartet, kinder,
    async start(unit, programm, args, umgebung, logDatei) {
      gestartet.push({ unit, programm, args, umgebung, logDatei });
      fs.mkdirSync(path.dirname(logDatei), { recursive: true });
      const fd = fs.openSync(logDatei, 'a');
      const k = spawn(programm, args, { env: { ...process.env, ...umgebung }, stdio: ['ignore', fd, fd] });
      fs.closeSync(fd);
      const eintrag = { k, code: null, zu: null };
      eintrag.zu = new Promise((ok) => { k.once('close', (code, signal) => { eintrag.code = code ?? (signal ? 128 : null); ok(); }); });
      kinder.set(unit, eintrag);
    },
    async aktiv(unit) { const e = kinder.get(unit); return e !== undefined && e.k.exitCode === null && e.k.signalCode === null; },
    async ende(unit) { const e = kinder.get(unit); return e ? e.code : null; },
    async stopp(unit) { const e = kinder.get(unit); if (e) { e.k.kill('SIGTERM'); await e.zu; } },
    /** Kill a unit the hard way (OOM kill, `kill -9`). */
    async toete(unit) { const e = kinder.get(unit); if (e) { e.k.kill('SIGKILL'); await e.zu; } },
    /** How many starts of that unit were recorded. */
    starts: (unit) => gestartet.filter((g) => g.unit === unit).length,
  };
  t.after(async () => { for (const e of kinder.values()) { e.k.kill('SIGKILL'); await e.zu; } });
  return lauf;
}
