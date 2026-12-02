#!/usr/bin/env node
// Stand-in of `python -m inhalt.run` for the tests of the analysis job (contract djk/contract/inhalt.md, "Python CLI"). It obeys the command line
//   --sha <hex> --pfad <file> [--arten a,b] [--analyse <folder>]
// and answers with one JSON line per kind `{art, status, grund?}`, then `{ende: true, ok}`. The kinds of the TypeScript adapters (onsets, noten, kurve)
// are answered `uebersprungen` like the real CLI does. It writes no content: what a test needs in the store, the test writes through the access layer.
// Behaviour by environment:
//   INHALT_ATTRAPPE_FALL = ok (default) | leer (every kind found nothing) | fehler (the first kind fails, ok false) | langsam (sleeps 30 s, ends on SIGTERM)
//                        | taub (like langsam, ignores SIGTERM) | kaputt (exit 1, no end line) | verweigert (exit 2 with a text on stderr)
//   INHALT_ATTRAPPE_SCHLAF_MS = <n>  pause before every line (any case but verweigert), so a test can look at the progress between lines
//   INHALT_ATTRAPPE_PROTOKOLL = <file> appends one JSON line: the arguments, the case, the nice value, OMP_NUM_THREADS, pid and process group;
//                                      a case that sleeps also starts a `sleep 30` grandchild and writes its pid as `enkel`
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';

const FALL = process.env.INHALT_ATTRAPPE_FALL || 'ok';
const argv = process.argv.slice(2);
const wert = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const SEITEN = ['onsets', 'noten', 'kurve'];
const PYTHON = ['tempo', 'beats', 'takte', 'tonarten', 'stimmung', 'lautheit'];
const schlafe = (ms) => new Promise((r) => setTimeout(r, ms));
const zeile = (o) => { fs.writeSync(1, `${JSON.stringify(o)}\n`); };

const protokoll = { argv, fall: FALL, nice: os.getPriority(), omp: process.env.OMP_NUM_THREADS ?? null, pid: process.pid };
if (FALL === 'taub') process.on('SIGTERM', () => {});

if (FALL === 'verweigert') { fs.writeSync(2, 'inhalt.lauf: --sha does not match the sha256 of --pfad\n'); process.exit(2); }

const arten = (wert('--arten') ?? PYTHON.join(',')).split(',').filter(Boolean);
if (FALL === 'langsam' || FALL === 'taub') {
  const enkel = spawn('sleep', ['30'], { stdio: 'ignore' });
  protokoll.enkel = enkel.pid;
}
if (process.env.INHALT_ATTRAPPE_PROTOKOLL) fs.appendFileSync(process.env.INHALT_ATTRAPPE_PROTOKOLL, `${JSON.stringify(protokoll)}\n`);
if (FALL === 'langsam' || FALL === 'taub') { await schlafe(30_000); process.exit(0); }
if (FALL === 'kaputt') { fs.writeSync(2, 'boom\n'); process.exit(1); }

let ok = true;
const pause = Number(process.env.INHALT_ATTRAPPE_SCHLAF_MS || 0);
for (const [i, art] of arten.entries()) {
  if (pause) await schlafe(pause);
  if (SEITEN.includes(art)) zeile({ art, status: 'uebersprungen' });
  else if (FALL === 'fehler' && i === 0) { zeile({ art, status: 'fehler', grund: 'attrappe' }); ok = false; }
  else zeile({ art, status: FALL === 'leer' ? 'leer' : 'ok' });
}
zeile({ ende: true, ok });
