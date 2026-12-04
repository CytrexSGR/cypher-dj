#!/usr/bin/env node
// muster_pruefen (plan strudel-common-bar, task 3): the check child of POST /strudel/gruppe. Reads `[{strom, text}]` from stdin,
// compiles every pattern like the stream processes do (compile.mjs) and writes NOTHING. stdout: one JSON line
// `{ok: true, ms: {<strom>: <compile ms>}}`, rc 0. The first refusal: stderr `muster_pruefen: <strom>: <sentence>`, rc 2.
import fs from 'node:fs';
import { kompiliere } from './src/compile.mjs';

let liste;
try {
  liste = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!Array.isArray(liste)) throw new Error('not a list');
} catch (e) {
  process.stderr.write(`muster_pruefen: bad input (${e.message})\n`);
  process.exit(3);
}
const ms = {};
for (const { strom, text } of liste) {
  const t0 = performance.now();
  const r = kompiliere(text);
  if (r.fehler) { process.stderr.write(`muster_pruefen: ${strom}: ${r.fehler}\n`); process.exit(2); }
  ms[strom] = Math.round((performance.now() - t0) * 100) / 100;
}
process.stdout.write(`${JSON.stringify({ ok: true, ms })}\n`);
process.exit(0);   // a timer from a pattern must not hold the process (as djk-muster)
