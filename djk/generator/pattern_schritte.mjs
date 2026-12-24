#!/usr/bin/env node
// muster_schritte (wave 26 V1): the onsets of stream patterns for the bars asked, read from the evaluation (queryArc), never from the text.
// The check child of GET/POST /schritte, of the dry run of POST /strudel and of the hints of a pattern write. Writes NOTHING.
// stdin: {proTakt, eintraege: [{strom, text, zyklus, takte, anker, versatz, lane, midi}]}
//   zyklus: first cycle (= bar, counted from 0) of the map; takte: how many bars; anker/versatz/lane as the stream process compiles the pattern
//   (kompiliere anker = switch bar - versatz, muster.late(versatz), the harmony lane of the stream); midi: an instrument stream (pitch from midiNote), else a kit.
// stdout: one JSON line {ok: true, ergebnisse: {<strom>: {takte: [{zyklus, ereignisse: [{pos, s, ton}]}]}}}: pos = onset in beats from the bar line, s = the sound
// name (or null), ton = MIDI note (instrument streams only, else null). A pattern that does not evaluate: {fehler: 'Line N: ...'} under its stream, the others still answer.
import fs from 'node:fs';
import { kompiliere } from './src/compile.mjs';
import { midiNote } from './src/window.mjs';
import { setzeLane } from './src/strudel.mjs';

const KIT_LEISE = 10 ** (-30 / 20);   // the line of LEISE_DB (ui/areas/live/schritte.ts) as a factor
const MAX_EREIGNISSE_JE_TAKT = 4000;   // a bar denser than this is no groove: the map says so instead of growing without bound
let eingabe;
try {
  eingabe = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (!eingabe || !Array.isArray(eingabe.eintraege)) throw new Error('not a list');
} catch (e) {
  process.stderr.write(`muster_schritte: bad input (${e.message})\n`);
  process.exit(3);
}
const proTakt = Number.isFinite(eingabe.proTakt) && eingabe.proTakt > 0 ? eingabe.proTakt : 4;
const ergebnisse = {};
for (const e of eingabe.eintraege) {
  const r = kompiliere(e.text, { anker: Number.isFinite(e.anker) ? e.anker : 0 });
  if (r.fehler) { ergebnisse[e.strom] = { fehler: r.fehler }; continue; }
  const muster = Number.isInteger(e.versatz) && e.versatz !== 0 ? r.muster.late(e.versatz) : r.muster;
  setzeLane(Array.isArray(e.lane) ? e.lane : []);
  const takte = [];
  let fehler = null;
  try {
    for (let k = 0; k < e.takte; k++) {
      const z = e.zyklus + k;
      const ereignisse = [];
      for (const h of muster.queryArc(z, z + 1, { _cps: 1 })) {
        if (!h.hasOnset()) continue;
        const beginn = Number(h.whole.begin);
        if (beginn < z - 1e-9 || beginn >= z + 1 - 1e-9) continue;
        const wert = h.value;
        // a kit hit sounds at velocity x gain (linear in the core): at -30 dB or lower it is barely audible, a ghost hit that drives the ducker
        const leise = !e.midi && Number(wert?.velocity ?? 1) * Number(wert?.gain ?? 1) <= KIT_LEISE;
        ereignisse.push({ pos: Math.round((beginn - z) * proTakt * 1e6) / 1e6, s: typeof wert?.s === 'string' ? wert.s : null, ton: e.midi ? midiNote(wert, true) : null, ...(leise ? { leise } : {}) });
        if (ereignisse.length > MAX_EREIGNISSE_JE_TAKT) throw new Error(`more than ${MAX_EREIGNISSE_JE_TAKT} events in one bar`);
      }
      ereignisse.sort((a, b) => a.pos - b.pos);
      takte.push({ zyklus: z, ereignisse });
    }
  } catch (x) {
    fehler = `Line 1: ${String(x.message).slice(0, 200)}`;
  } finally { setzeLane([]); }
  ergebnisse[e.strom] = fehler === null ? { takte } : { fehler };
}
process.stdout.write(`${JSON.stringify({ ok: true, ergebnisse })}\n`);
process.exit(0);   // a timer from a pattern must not hold the process (as djk-muster)
