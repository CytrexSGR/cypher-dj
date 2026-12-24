#!/usr/bin/env node
// muster_pruefen (plan strudel-common-bar, task 3): the check child of POST /strudel/gruppe. Reads `[{strom, text}]` from stdin,
// compiles every pattern like the stream processes do (compile.mjs) and writes NOTHING. stdout: one JSON line
// `{ok: true, ms: {<strom>: <compile ms>}, hinweise: {<strom>: [<warning>]}, fakten: {<strom>: {ereignisse, mit_ton, klaenge}}, inhalt: {<strom>: <fingerprint of the events, pattern_inhalt.mjs>}}`, rc 0 (the warnings Strudel logs while the
// text is evaluated, as djk-muster reads them: `Strudel: <line>`, up to 5 per stream). The first refusal: stderr `muster_pruefen: <strom>: <sentence>`, rc 2.
import fs from 'node:fs';
import { kompiliere } from './src/compile.mjs';
import { mitStrudelLog, queryError } from './src/pattern_ereignisse.mjs';
import { musterFakten } from './src/pattern_fakten.mjs';
import { musterInhalt } from './src/pattern_inhalt.mjs';

let liste;
try {
  liste = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!Array.isArray(liste)) throw new Error('not a list');
} catch (e) {
  process.stderr.write(`muster_pruefen: bad input (${e.message})\n`);
  process.exit(3);
}
const ms = {}, hinweise = {}, fakten = {}, inhalt = {};
for (const [eintrag, { strom, text }] of liste.entries()) {
  const t0 = performance.now();
  const { wert: r, zeilen } = mitStrudelLog(() => kompiliere(text));
  const fehler = r.fehler ?? queryError(r.muster, text);
  // the second line says which entry of the list it was: a track may hold several patterns for one stream
  if (fehler) { process.stderr.write(`muster_pruefen: ${strom}: ${fehler}\nmuster_pruefen_entry: ${eintrag}\n`); process.exit(2); }
  hinweise[strom] = zeilen.slice(0, 5).map((z) => `Strudel: ${z.replace(/\s+/g, ' ')}`);
  const f = musterFakten(text);
  if (f) fakten[strom] = f;
  const i = musterInhalt(text);
  if (i) inhalt[strom] = i;
  ms[strom] = Math.round((performance.now() - t0) * 100) / 100;
}
process.stdout.write(`${JSON.stringify({ ok: true, ms, hinweise, fakten, inhalt })}\n`);
process.exit(0);   // a timer from a pattern must not hold the process (as djk-muster)
