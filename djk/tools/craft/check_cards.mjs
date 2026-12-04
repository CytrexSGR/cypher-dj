#!/usr/bin/env node
// check_cards: evaluates every ```strudel block of the djk-craft skill the way a jam track does (generator/src/pattern_ereignisse.mjs)
// and fails on what the studio would refuse or play badly: an evaluation error, a period that is not 1, 2, 4, 8 or 16 bars (the seam
// the jam reports as naht), fields no track plays, notes outside the declared key, drum names the standard kits do not have.
//
// Directives, as comment lines at the top of a block:
//   // key: F:phrygian      every note must lie in this scale (root C..B with # or b; modes below)
//   // kit                  a drum pattern for a kit track: every event needs s(...) with a standard kit name
//   // bars: 2              the period must be exactly this many bars
//   // seam-ok              a period that is none, above 16 or does not divide 32 (so it jumps at the module wrap) is intended (the card says why)
//   // out-of-key: 1        this many notes outside the key are intended (the card says why)
//
// The evaluator's `hinweise` count as failures too: a skipped `.add("<..>")` (plain string on a control pattern), an ignored setcps and
// the like evaluate without an error and play differently from what the card says. The repetition hint is left to the period check (`// seam-ok`);
// every other hint is a card bug.
//
// usage: node check_cards.mjs <file.md|dir> ...   (exit 1 when a block fails)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { strudelOrdner } from '../../contract/orte.ts';

// Strudel's logger drops a message equal to the previous one within a second, so two cards with the same warning in a row would
// report it once. Each card starts with a different last message.
const core = await import(`${process.env.STRUDEL_PAKETE ?? `${strudelOrdner()}/packages`}/core/index.mjs`);
let zaehler = 0;
function logWeichenstellen() {
  const alt = console.log;
  console.log = () => {};
  try { core.logger(`check_cards reset ${++zaehler}`); } finally { console.log = alt; }
}

export const KIT = new Set(['bd', 'sd', 'cp', 'hh', 'oh', 'rim', 'rd', 'cr', 'lt', 'mt', 'ht']);
export const FELDER = new Set(['note', 'n', 's', 'velocity', 'gain', 'clip', 'room', 'delay', 'cutoff', 'resonance', 'pan']);
const MODI = {
  major: [0, 2, 4, 5, 7, 9, 11], ionian: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], aeolian: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10], 'harmonic minor': [0, 2, 3, 5, 7, 8, 11], 'melodic minor': [0, 2, 3, 5, 7, 9, 11],
  'minor pentatonic': [0, 3, 5, 7, 10], 'major pentatonic': [0, 2, 4, 7, 9], 'phrygian dominant': [0, 1, 4, 5, 7, 8, 10],
};
const GRUND = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

function tonart(t) {
  const m = /^([a-g])([#b]?)\d*\s*:\s*(.+)$/i.exec(t.trim());
  if (!m) return null;
  const modus = MODI[m[3].trim().toLowerCase()];
  if (!modus) return null;
  const g = (GRUND[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? 11 : 0)) % 12;
  return new Set(modus.map((x) => (x + g) % 12));
}

export function bloecke(text) {
  const aus = [];
  const zeilen = text.split('\n');
  for (let i = 0; i < zeilen.length; i++) {
    if (zeilen[i].trim() !== '```strudel') continue;
    const start = i + 1;
    const code = [];
    for (i++; i < zeilen.length && zeilen[i].trim() !== '```'; i++) code.push(zeilen[i]);
    aus.push({ zeile: start, code: code.join('\n') });
  }
  return aus;
}

export function pruefe({ code }) {
  const fehler = [];
  const d = {};
  for (const z of code.split('\n')) {
    const m = /^\s*\/\/\s*(key|kit|bars|seam-ok|out-of-key)\s*(?::\s*(.*))?$/.exec(z);
    if (m) d[m[1]] = m[2] ?? true;
  }
  logWeichenstellen();
  const r = musterZuEreignissen({ code, takte: null });
  if (!r.ok) return [`${r.grund}: ${r.fehler}`];
  if (!r.ereignisse.length) fehler.push('no events');
  for (const h of r.hinweise) {
    if (/^no repetition within /.test(h)) continue;   // the period check below owns that one
    fehler.push(`hint: ${h}`);
  }
  const p = r.periode_takte;
  if (d.bars && p !== Number(d.bars)) fehler.push(`period ${p} bars, expected ${d.bars}`);
  if (!d['seam-ok'] && ![1, 2, 4, 8, 16].includes(p)) fehler.push(`period ${p ?? 'none'} bars: the jam loop jumps at the 32-bar wrap or is cut at 16 bars (naht); make it 1, 2, 4, 8 or 16 bars for a clean loop or mark seam-ok`);
  if (r.komplex.length) fehler.push(`not played: ${r.komplex.join(', ')}`);
  const fremd = new Set();
  for (const e of r.ereignisse) for (const k of Object.keys(e.werte)) if (!FELDER.has(k)) fremd.add(k);
  if (fremd.size) fehler.push(`fields no jam track plays: ${[...fremd].join(', ')}`);
  if (d.kit) {
    const falsch = new Set();
    for (const e of r.ereignisse) if (typeof e.werte.s !== 'string' || !KIT.has(e.werte.s)) falsch.add(String(e.werte.s));
    if (falsch.size) fehler.push(`not a standard kit sound: ${[...falsch].join(', ')}`);
  } else {
    if (r.ereignisse.some((e) => e.ton === null)) fehler.push('events without a note (an instrument track needs note() or n().scale())');
    if (d.key) {
      const t = tonart(d.key);
      if (!t) fehler.push(`unknown key ${d.key}`);
      else {
        const aus = r.ereignisse.filter((e) => e.ton !== null && !t.has(((e.ton % 12) + 12) % 12)).length;
        const erlaubt = Number(d['out-of-key'] ?? 0);
        if (aus > erlaubt) fehler.push(`${aus} note(s) outside ${d.key}`);
      }
    } else fehler.push('pitched block without // key:');
  }
  return fehler;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dateien = [];
  for (const a of process.argv.slice(2)) {
    if (statSync(a).isDirectory()) {
      const lauf = (o) => { for (const f of readdirSync(o)) { const p = join(o, f); if (statSync(p).isDirectory()) lauf(p); else if (f.endsWith('.md')) dateien.push(p); } };
      lauf(a);
    } else dateien.push(a);
  }
  let alle = 0, schlecht = 0;
  for (const f of dateien.sort()) {
    for (const b of bloecke(readFileSync(f, 'utf8'))) {
      alle++;
      const fe = pruefe(b);
      if (fe.length) { schlecht++; console.log(`FAIL ${f}:${b.zeile}\n  ${fe.join('\n  ')}`); }
    }
  }
  console.log(`${alle} blocks, ${alle - schlecht} ok, ${schlecht} failed`);
  process.exit(schlecht ? 1 : 0);
}
