#!/usr/bin/env node
// check_strudel_ref: every fenced block of the Strudel reference (djk-live/references/strudel.md) is evaluated by the studio's own code,
// so the guide cannot claim what the evaluator, the jam track mapping or the live stream path would contradict.
//
// Block kinds (the language tag after the fence decides; any other tag, or none, fails: nothing in the file goes unchecked):
//   ```strudel        one pattern. The craft-card rules of check_cards.mjs apply (// key:, // kit, // bars:, ...): it evaluates, has a period
//                     of 1/2/4/8/16 bars (the periods that close cleanly at the 32-bar module wrap; any other needs // seam-ok),
//                     plays only fields a jam track consumes, stays in its key or in the standard kit names.
//   ```strudel-lines  one pattern per line (blank lines and lines starting with // are skipped). Each must evaluate and make events.
//   ```strudel-check  one case per line:   <code>  // expect: <claim> ; <claim> ...
//                     The code is run through the real evaluator, the jam mapping (ui/project/pattern_clip.ts with the track kinds below)
//                     or the live stream window (generator/src/window.mjs). A line that holds its claim passes, anything else fails.
//
// Claims:
//   error=<text>             the evaluator refuses; its message contains <text> (no case)
//   hint=<text>              it evaluates and one of its hints contains <text>
//   silent                   it evaluates and makes no events
//   period=<n|none>          length in bars after which it repeats (none = does not repeat)
//   fields=<a,b>             the events carry exactly these fields
//   jam[<track>]=played      the jam track plays every field (nothing in ohne_ziel, no refusal)
//   jam[<track>]=refused:<g> the track refuses the whole pattern with the reason <g>
//   jam[<track>]=deaf:<a,b>  these fields are in ohne_ziel
//   jam[<track>]=curve:<z>   an envelope with target <z> is written
//   jam[<track>]=reason:<field>:<grund>   ohne_ziel_gruende has this reason (kein_filter, kein_send, kein_knopf, kein_kit_parameter)
//   stream[<kit|midi|bk|surge>]=played    the live stream plays every field and every sound
//   stream[<kit|midi|bk|surge>]=deaf:<a,b>    these fields are reported as taub
//   stream[<kit|midi|bk|surge>]=dropped:<s>   this sound is not in the kit and is dropped
//   stream[<bk|surge>]=reaches:<knobN|ccN>,..  the first event carries exactly these instrument controls in its tail (knob n of the graph, MIDI CC n)
//   Stream targets: kit (the starter kit), midi (an instrument stream without a field table: felder.json missing or keins), bk (an instrument graph with
//   Cutoff, Resonance and Drive knobs, the table felderTabelleVon() writes for it), surge (a Surge stream on MIDI channel 1 whose host reports every CC of
//   hosts/carla/surge_cc.json: the real table, so room is CC 114 and attack, level, tune and k<n> have no CC).
//
// Tracks of jam[...]: kit (the shipped starter kit), kit808 (starter-808), rb338, bk (graph synth-mono, Cutoff + Resonance + Drive knobs), bk-send (the same
// with a hall send and a delay send to returns), drums-bk (a graph without filter knobs), surge.
//
// usage: node check_strudel_ref.mjs <file.md> ...   (exit 1 when a block or a claim fails)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { kompiliere } from '../../generator/src/compile.mjs';
import { ereignisse } from '../../generator/src/window.mjs';
import { wendeMusterAn } from '../../ui/project/pattern_clip.ts';
import { musterZiele } from '../../ui/project/pattern_targets.ts';
import { felderTabelleVon, leseSurgeZeilen } from '../../ui/areas/live/fields.ts';
import { ERZ_PARAMETER } from '../../contract/osc_addresses.ts';
import { pruefe } from './check_cards.mjs';
import { strudelOrdner } from '../../contract/orte.ts';

// Strudel's logger drops a message equal to the previous one within a second, so a warning would show on the first of two
// quick evaluations only. Every claim starts with a different last message, so each run reports what the studio would.
const core = await import(`${process.env.STRUDEL_PAKETE ?? `${strudelOrdner()}/packages`}/core/index.mjs`);
let zaehler = 0;
function logWeichenstellen() {
  const alt = console.log;
  console.log = () => {};
  try { core.logger(`check reset ${++zaehler}`); } finally { console.log = alt; }
}

const HIER = path.dirname(fileURLToPath(import.meta.url));
const KITS = JSON.parse(readFileSync(path.join(HIER, '..', '..', 'starter', 'kits.json'), 'utf8'));
const kitKlaenge = (name) => KITS.find((k) => k.name === name).klaenge;

// --- fake tracks: only what the mapping reads ---
const BEREICHE = {
  'synth-mono': { namen: { 1: 'Cutoff', 2: 'Resonance', 3: 'Drive' }, bereiche: { 1: { min: 40, max: 12000, log: true, vorgabe: 0.5 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 }, 3: { min: 0, max: 1, log: false, vorgabe: 0 } } },
  'drums-909': { namen: { 1: 'Tune', 2: 'Decay' }, bereiche: { 1: { min: 0, max: 1, log: false, vorgabe: 0.5 }, 2: { min: 0, max: 1, log: false, vorgabe: 0.5 } } },
};
const bkRegler = (g) => BEREICHE[g] ?? null;
// the real CC table of the Surge host (hosts/carla/surge_cc.json), every CC reported as mapped: the table the page server writes for a current host
const SURGE_ZEILEN = leseSurgeZeilen(path.join(HIER, '..', '..', 'hosts', 'carla', 'surge_cc.json'));
if (!SURGE_ZEILEN?.length) throw new Error('hosts/carla/surge_cc.json is missing or unusable');
const SURGE_GEMELDET = Object.fromEntries(SURGE_ZEILEN.map((z) => [String(z.cc), z.param]));
const spur = (geraet, extra = {}) => ({ id: 'sx', nr: 2, name: 'T', farbe: '#888888', art: 'instrument', geraet, fader_db: 0, pan: 0, mute: false, solo: false, clips: [], ...extra });
const bk = (graph, extra) => spur({ art: 'intern', name: 'bk', graph, parameter: {} }, extra);
const hall = { an: true, pre: 0, decay: 0.5, groesse: 0.5, tief: 0.5, highcut: 0.8, fahne: 0.5 };
const ret = (id, nr, extra = {}) => ({ id, nr, name: `R${nr}`, farbe: '#888888', fader_db: 0, pan: 0, mute: false, solo: false, hall, ...extra });
const PROJEKT_MIT_SENDS = {
  returns: [
    ret('r1', 1),
    ret('r2', 2, { hall: { ...hall, an: false }, inserts: [{ id: 'i2', art: 'bk', slot: 1, an: true, werte: {}, graph: 'fx-delay-sync' }] }),
  ],
};
const SPUREN = {
  kit: { spur: spur({ art: 'intern', name: 'kit', kit: 'starter' }), klaenge: kitKlaenge('starter'), kitName: 'starter' },
  kit808: { spur: spur({ art: 'intern', name: 'kit', kit: 'starter-808' }), klaenge: kitKlaenge('starter-808'), kitName: 'starter-808' },
  rb338: { spur: spur({ art: 'intern', name: 'rb338', parameter: {} }) },
  bk: { spur: bk('synth-mono') },
  'bk-send': { spur: bk('synth-mono', { sends: [{ id: 'r1', db: -12 }, { id: 'r2', db: -12 }] }), projekt: PROJEKT_MIT_SENDS },
  'drums-bk': { spur: bk('drums-909') },
  surge: { spur: spur({ art: 'wirt', name: 'surge', slot: 1 }) },
};

function jam(code, track) {
  logWeichenstellen();
  const t = SPUREN[track];
  if (!t) return { fehler: `unknown jam track ${track}` };
  const erg = musterZuEreignissen({ code, takte: null });
  if (!erg.ok) return { fehler: `evaluator: ${erg.fehler}` };
  const basis = () => 0;
  const r = wendeMusterAn(erg, t.spur, t.klaenge ?? null, t.kitName ?? null, basis, undefined, musterZiele(t.projekt ?? null, t.spur, bkRegler));
  return { r };
}

function stream(code, ziel) {
  logWeichenstellen();
  const k = kompiliere(code);
  if (!k.muster) return { fehler: `compile: ${k.fehler}` };
  const klaenge = kitKlaenge('starter');
  const kit = ziel !== 'kit' ? { midi: true } : {
    note: new Map(klaenge.map((x) => [x.name, x.note])),
    bank: klaenge.reduce((m, x) => m.set(x.name.split(':')[0], (m.get(x.name.split(':')[0]) ?? 0) + 1), new Map()),
  };
  // the field table the page server writes into felder.json for this kind of instrument stream (null: no file, the fields stay deaf)
  const tabelle = ziel === 'bk' ? felderTabelleVon({ graph: 'synth-mono' }, bkRegler)
    : ziel === 'surge' ? felderTabelleVon({ surge: { klang: 'check', cc_zuordnung: SURGE_GEMELDET } }, bkRegler, SURGE_ZEILEN) : null;
  return { r: ereignisse([{ ab: 0, nr: 1, muster: k.muster }], kit, 0, 16, 4, tabelle) };
}

const liste = (s) => s.split(',').map((x) => x.trim()).filter(Boolean).sort();
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function behaupte(code, claim) {
  const m = /^(error|hint|silent|period|fields|jam\[([\w-]+)\]|stream\[(kit|midi|bk|surge)\])(?:=(.*))?$/.exec(claim.trim());
  if (!m) return `unreadable claim: ${claim.trim()}`;
  const [, art, jamTrack, streamZiel, wert = ''] = m;
  if (jamTrack) {
    const { r, fehler } = jam(code, jamTrack);
    if (fehler) return fehler;
    const [was, ...rest] = wert.split(':');
    const arg = rest.join(':');
    if ('grund' in r) return was === 'refused' && r.grund === arg ? null : `jam[${jamTrack}] refused (${r.grund}): ${r.text}`;
    if (was === 'refused') return `jam[${jamTrack}] did not refuse; ohne_ziel=${r.ohne_ziel.join(',') || '-'}`;
    if (was === 'played') return r.ohne_ziel.length ? `jam[${jamTrack}] leaves fields without target: ${r.ohne_ziel.join(',')}` : null;
    if (was === 'deaf') { const fehlt = liste(arg).filter((f) => !r.ohne_ziel.includes(f)); return fehlt.length ? `jam[${jamTrack}] plays ${fehlt.join(',')} (ohne_ziel=${r.ohne_ziel.join(',') || '-'}; curves ${r.huellkurven.map((h) => h.ziel).join(',') || '-'})` : null; }
    if (was === 'curve') return r.huellkurven.some((h) => h.ziel === arg) ? null : `jam[${jamTrack}] has no envelope for ${arg} (has ${r.huellkurven.map((h) => h.ziel).join(',') || '-'}; ohne_ziel=${r.ohne_ziel.join(',') || '-'})`;
    if (was === 'reason') { const [f, g] = arg.split(':'); return r.ohne_ziel_gruende?.[f] === g ? null : `jam[${jamTrack}] reason for ${f} is ${r.ohne_ziel_gruende?.[f] ?? 'none'}, expected ${g}`; }
    return `unknown jam claim ${was}`;
  }
  if (streamZiel) {
    const { r, fehler } = stream(code, streamZiel);
    if (fehler) return fehler;
    const felder = [...r.felder].sort(), unb = [...r.unbekannt].sort();
    const [was, ...rest] = wert.split(':');
    const arg = rest.join(':');
    if (was === 'played') return felder.length || unb.length ? `stream[${streamZiel}] fields taub=${felder.join(',') || '-'} dropped=${unb.join(',') || '-'}` : (r.evs.length ? null : 'stream makes no events');
    if (was === 'deaf') { const fehlt = liste(arg).filter((f) => !felder.includes(f)); return fehlt.length ? `stream[${streamZiel}] does not report ${fehlt.join(',')} as taub (taub=${felder.join(',') || '-'})` : null; }
    if (was === 'reaches') {
      const codes = (r.evs[0]?.param ?? []).map(([c]) => (c >= ERZ_PARAMETER.cc ? `cc${c - ERZ_PARAMETER.cc}` : `knob${c - ERZ_PARAMETER.regler + 1}`)).filter((x) => /^(cc|knob)\d+$/.test(x));
      return gleich([...codes].sort(), liste(arg)) ? null : `stream[${streamZiel}] first event reaches ${codes.join(',') || '-'}, expected ${liste(arg).join(',')}`;
    }
    if (was === 'dropped') return unb.includes(arg) ? null : `stream[${streamZiel}] does not drop ${arg} (dropped=${unb.join(',') || '-'})`;
    return `unknown stream claim ${was}`;
  }
  logWeichenstellen();
  const erg = musterZuEreignissen({ code, takte: null });
  if (art === 'error') {
    if (erg.ok) return 'evaluates, expected a refusal';
    return `${erg.grund} ${erg.fehler}`.toLowerCase().includes(wert.toLowerCase()) ? null : `refused with "${erg.fehler}", expected to contain "${wert}"`;
  }
  if (!erg.ok) return `refused: ${erg.fehler}`;
  if (art === 'hint') return [...erg.hinweise, ...erg.komplex.map((k) => `komplex ${k}`)].some((h) => h.toLowerCase().includes(wert.toLowerCase())) ? null : `no hint with "${wert}" (hints: ${erg.hinweise.join(' | ') || '-'})`;
  if (art === 'silent') return erg.ereignisse.length === 0 ? null : `${erg.ereignisse.length} events, expected none`;
  if (art === 'period') return String(erg.periode_takte ?? 'none') === wert ? null : `period ${erg.periode_takte ?? 'none'}, expected ${wert}`;
  if (art === 'fields') {
    const f = [...new Set(erg.ereignisse.flatMap((e) => Object.keys(e.werte)))].sort();
    return gleich(f, liste(wert)) ? null : `fields ${f.join(',')}, expected ${wert}`;
  }
  return `unknown claim ${claim}`;
}

// --- blocks ---
export function alleBloecke(text) {
  const aus = [];
  const zeilen = text.split('\n');
  for (let i = 0; i < zeilen.length; i++) {
    const m = /^(\s*)```(.*)$/.exec(zeilen[i]);
    if (!m) continue;
    const art = m[2].trim();
    const start = i + 1;
    const code = [];
    for (i++; i < zeilen.length && !/^\s*```\s*$/.test(zeilen[i]); i++) code.push(zeilen[i]);
    if (i >= zeilen.length) aus.push({ art, zeile: start, code: '', offen: true });
    else aus.push({ art, zeile: start, code: code.join('\n') });
  }
  return aus;
}

export function pruefeBlock(b) {
  if (b.offen) return ['fence is never closed'];
  const fehler = [];
  if (b.art === 'strudel') return pruefe({ code: b.code });
  if (b.art === 'strudel-lines') {
    const z = b.code.split('\n').filter((l) => l.trim() && !l.trim().startsWith('//'));
    if (!z.length) return ['empty block'];
    for (const l of z) {
      logWeichenstellen();
      const r = musterZuEreignissen({ code: l, takte: null });
      if (!r.ok) fehler.push(`${l}\n    -> ${r.fehler}`);
      else if (!r.ereignisse.length) fehler.push(`${l}\n    -> no events`);
      else if (r.komplex.length) fehler.push(`${l}\n    -> not played: ${r.komplex.join(', ')}`);
    }
    return fehler;
  }
  if (b.art === 'strudel-check') {
    const z = b.code.split('\n').filter((l) => l.trim() && !l.trim().startsWith('//'));
    if (!z.length) return ['empty block'];
    for (const l of z) {
      const i = l.lastIndexOf('// expect:');
      if (i < 0) { fehler.push(`${l}\n    -> no "// expect:" claim`); continue; }
      const code = l.slice(0, i).trim();
      for (const c of l.slice(i + '// expect:'.length).split(';').filter((x) => x.trim())) {
        const f = behaupte(code, c);
        if (f) fehler.push(`${code}\n    -> [${c.trim()}] ${f}`);
      }
    }
    return fehler;
  }
  return [`unchecked block type "${b.art}": use strudel, strudel-lines or strudel-check (or inline code), nothing in this file may go unchecked`];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let alle = 0, schlecht = 0;
  for (const f of process.argv.slice(2)) {
    for (const b of alleBloecke(readFileSync(f, 'utf8'))) {
      alle++;
      const fe = pruefeBlock(b);
      if (fe.length) { schlecht++; console.log(`FAIL ${f}:${b.zeile} (${b.art || 'no language'})\n  ${fe.join('\n  ')}`); }
    }
  }
  console.log(`${alle} blocks, ${alle - schlecht} ok, ${schlecht} failed`);
  process.exit(schlecht ? 1 : 0);
}
