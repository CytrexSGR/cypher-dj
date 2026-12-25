// Ereignisse eines Muster-Plans im Beat-Fenster [a, b) und die Teilung auf Bundles (Plan 2026-09-27).
// 1 Zyklus = 1 Takt = proTakt Beats (4 ohne Angabe, wie archiv/vor-aufraeumen-2026-12-07:proben/06-erzeuger-muster/uhr/sender.mjs; Plan studio-taktart: n/4 -> n).
import { noteFuer } from './kit.mjs';
import { SCOPE } from './strudel.mjs';
import { PARAMETER, PARAMETER_KIT, BEKANNT_MIDI, BEKANNT_KIT, CC_FELDER, PRIORITAET, ccWirkt, feldZiel } from './fields_bekannt.mjs';
import { kitPaare } from './kit_paare.mjs';
import { humanisiere } from './humanize.mjs';
import { ERZ_PARAMETER } from '../../contract/osc_addresses.ts';
import { feldParameter, alsTabelle } from './fields_file.mjs';

// The Strudel fields the generator carries (and the rule that names the others deaf) live in fields_bekannt.mjs: the page server reads that file too.
// Bundle-Rechnung in Bytes (§2: höchstens 1 400): Kopf 16, /erz/fenster 4 + 68, /erz/ev 4 + 56 + 10 je Paar
// (Typen-Zeichenkette auf 4 Bytes gerundet). Ein /erz/ev ohne Schwanz: 60 Bytes.
export const BUNDLE_MAX = 1400;
export const EV_BUDGET = BUNDLE_MAX - 16 - (4 + 68);
export const evGroesse = (e) => {
  const k = e.param?.length ?? 0;
  return 4 + 8 + ((8 + 2 * k + 4) & ~3) + 36 + 8 * k;
};

// Rollslip Task 10: /erz/cc is 4 + 8 + 8 + 12 + 8 + 4 = 44 bytes. The core takes at most 64 per bundle; the byte budget allows 29.
export const CC_GROESSE = 44;
const BEKANNT_MIDI_CC = new Set([...BEKANNT_MIDI, ...CC_FELDER]);

// One CC entry of a Strudel value (ccn = controller 0..127, ccv = 0..127 -> wert 0..1), or null: no ccn or ccv, not finite, ccn outside 0..127.
export function ccEintrag(v, beat) {
  if (v == null || typeof v !== 'object' || v.ccn == null || v.ccv == null) return null;
  const cc = Math.round(Number(v.ccn));
  const w = Number(v.ccv) / 127;
  if (!Number.isInteger(cc) || cc < 0 || cc > 127 || !Number.isFinite(w)) return null;
  return { beat, cc, wert: Math.min(1, Math.max(0, w)) };
}

// The rounded pitch of a Strudel value (note as a number or name, freq, else n), or null when it has none. Without `nMitS` an `n` beside an `s` is a sound index
// (s("bd").n(2): not a pitch, the rule of the pattern facts and clips); with `nMitS` (an instrument stream: n(5).s("piano") is the note 5, the sound name picks
// nothing there) it counts. Not range checked: a pitch outside 0..127 is reported as `ausserhalb`, not as an unknown sound.
export function midiNoteRoh(v, nMitS = false) {
  if (v == null || typeof v !== 'object') return null;
  let x = v.note ?? (v.freq != null ? SCOPE.freqToMidi(Number(v.freq)) : (v.s == null || nMitS ? v.n : undefined));
  if (typeof x === 'string') x = SCOPE.noteToMidi(x);
  x = Math.round(Number(x));
  return Number.isInteger(x) ? x : null;
}
// Studio S5: MIDI-Note aus einem Strudel-Wert; außerhalb 0..127 → null.
export function midiNote(v, nMitS = false) {
  const x = midiNoteRoh(v, nMitS);
  return x !== null && x >= 0 && x <= 127 ? x : null;
}

// Adds `wert` to the pair of `code` in `param`, or appends the pair when the event has none (a pattern's own .nudge() and the humanize offset share one pair).
const addiere = (param, code, wert) => {
  const p = param.find((x) => x[0] === code);
  if (p) p[1] += wert;
  else param.push([code, wert]);
};

// proTakt: default for plan entries without their own `proTakt` (an entry keeps the cycle it was planned with).
// tabelle: the field table of felder.json (fields_file.mjs; the old filterziel mapping is accepted and converted). On an instrument stream every field the table
// reaches (role names, k<n>, surge.<param>) becomes a tail pair (knob or CC of the instrument) and is not deaf; at most 4 pairs per event, the fields after the
// fourth are collected in `ueberzaehlig` (counted, not deaf). Without a table (null, art keins) they stay deaf as before.
export function ereignisse(plan, kit, a, b, proTakt = 4, tabelle = null) {
  tabelle = alsTabelle(tabelle);
  const evs = [];
  const ccs = [];
  const ccAn = ccWirkt(kit?.midi, tabelle);
  const unbekannt = new Set();
  const ausserhalb = new Set();
  const felder = new Set();
  const ueberzaehlig = new Set();
  for (let k = 0; k < plan.length; k++) {
    const sa = Math.max(a, plan[k].ab);
    const sb = Math.min(b, k + 1 < plan.length ? plan[k + 1].ab : Infinity);
    if (sa >= sb || !plan[k].muster) continue;
    const pt = plan[k].proTakt ?? proTakt;
    for (const h of plan[k].muster.queryArc(sa / pt, sb / pt, { _cps: 1 })) {   // _cps 1: loopAt/fit/splice get a speed that D9 turns back into laenge_beats
      // a CC sits at the start of each part of the hap (a signal cut by segment() is one hap with a part per step: its structure comes from the left side)
      const cc = ccAn ? ccEintrag(h.value, Number(h.part.begin) * pt) : null;
      if (cc) ccs.push(cc);
      else if (ccAn && h.value && typeof h.value === 'object') {
        // ccn/ccv that gave no CC (one of the two missing, out of range, no number): deaf, not swallowed
        for (const f of CC_FELDER) if (h.value[f] != null) felder.add(f);
      }
      if (!h.hasOnset()) continue;
      const beat = Number(h.whole.begin) * pt;
      if (beat < sa - 1e-9 || beat >= sb - 1e-9) continue;
      const note = kit?.midi ? midiNote(h.value, true) : noteFuer(kit, h.value);
      if (note == null) {
        if (cc) continue;   // ccn/ccv without a note is a CC, not an unknown sound
        if (kit?.midi) {   // a pitch outside 0..127 is dropped for that reason, not as "unknown in the kit"
          const roh = midiNoteRoh(h.value, true);
          if (roh !== null) { ausserhalb.add(String(roh)); continue; }
        }
        unbekannt.add(String(h.value?.s ?? JSON.stringify(h.value)));
        continue;
      }
      // Studio S5: on an instrument stream like Strudel's MIDI output (midi.mjs:387): velocity (0,9) × gain. Rack W2-D: on a kit stream velocity is its own field
      // (default 1) and gain goes as the tail pair 101 (the core multiplies pad gain x velocity x gain, as superdough does); before, gain replaced velocity.
      const g = kit?.midi ? Number(h.value?.velocity ?? 0.9) * Number(h.value?.gain ?? 1) : Number(h.value?.velocity ?? 1);
      // gain(0) is silence: a MIDI host clamps velocity 0 to 1 (a quiet note instead of none), so a note that rounds to velocity 0 is not sent
      if (kit?.midi && Math.round(Math.min(1, Math.max(0, Number.isFinite(g) ? g : 1)) * 127) < 1) continue;
      const param = [];
      let velocity = Math.min(1, Math.max(0, Number.isFinite(g) ? g : 1));
      const v = h.value;
      const gib = (name, vorgabe) => {
        const w = v?.[name] == null ? NaN : Number(v[name]);
        if (Number.isFinite(w) && w !== vorgabe) param.push([ERZ_PARAMETER[name], w]);
      };
      for (const [name, vorgabe] of PARAMETER) gib(name, vorgabe);
      let dauer = Number(h.whole.end - h.whole.begin) * pt;
      let bekannt = ccAn ? BEKANNT_MIDI_CC : BEKANNT_MIDI;
      if (!kit?.midi) {
        bekannt = BEKANNT_KIT;
        // unit "c": the speed is cps-dependent (queried with _cps 1), so it becomes a window length in beats: L = (end - begin) / |speed| · proTakt,
        // sent as laenge_beats > 0 (the core ignores anything else); the direction goes as the speed pair [speed, -1] (the core multiplies the
        // sign into the rate it derives from L: reversed and stretched to L). Speed 0, a non-finite speed or an empty window: no event at all
        // (silence like speed 0 elsewhere; without the pairs the core would play the native sound).
        const zyklus = v?.unit === 'c';
        for (const [name, vorgabe] of PARAMETER_KIT) if (!(zyklus && name === 'speed')) gib(name, vorgabe);
        if (zyklus) {
          const sp = v.speed == null ? 1 : Number(v.speed);
          const b0 = Number.isFinite(Number(v.begin)) && v.begin != null ? Number(v.begin) : 0;
          const e0 = Number.isFinite(Number(v.end)) && v.end != null ? Number(v.end) : 1;
          if (!Number.isFinite(sp) || sp === 0 || !(e0 > b0)) continue;
          if (sp < 0) param.push([ERZ_PARAMETER.speed, -1]);
          param.push([ERZ_PARAMETER.laenge_beats, ((e0 - b0) / Math.abs(sp)) * pt]);
          bekannt = new Set([...BEKANNT_KIT, 'unit']);
        }
        param.push(...kitPaare(v));
        // Rack W3-B: humanize of the sound (kit.json humanize_ms / humanize_vel): a deterministic offset of velocity and, as seconds on the nudge pair, of the onset
        const hm = kit?.humanize?.get(note);
        if (hm) {
          const o = humanisiere(hm, beat, note, plan[k].nr, velocity);
          velocity = o.velocity;
          if (o.nudge > 0) addiere(param, ERZ_PARAMETER.nudge, o.nudge);
        }
        const halbton = midiNote(v);
        if (halbton != null && (v.note != null || v.freq != null) && halbton !== 36) param.push([ERZ_PARAMETER.halbton, halbton - 36]);
        const klipp = Number(v?.clip ?? v?.legato);
        if (v?.clip != null || v?.legato != null || v?.release != null) {
          param.push([ERZ_PARAMETER.halten, 1]);
          if (Number.isFinite(klipp) && (v.clip != null || v.legato != null)) dauer *= klipp;
        }
      } else {
        // wave 26 V5: clip and legato set the length of the note on an instrument stream too (the core ends the note at beat + dauer); 0, negative or no number: as before
        const klipp = Number(v?.clip ?? v?.legato);
        if (Number.isFinite(klipp) && klipp > 0) dauer *= klipp;
        const f = feldParameter(tabelle, v);
        param.push(...f.paare);
        for (const n of f.ueber) ueberzaehlig.add(n);
      }
      if (v && typeof v === 'object') for (const f of Object.keys(v)) if (!bekannt.has(f) && !f.startsWith('_') && !(kit?.midi && feldZiel(tabelle, f))) felder.add(f);  // _slices u. a.: Strudel-intern
      evs.push({ beat, note, dauer, velocity, muster: plan[k].nr, param });
    }
  }
  evs.sort((x, y) => x.beat - y.beat || x.note - y.note);
  ccs.sort((x, y) => x.beat - y.beat || x.cc - y.cc);
  return { evs, ccs, unbekannt, felder, ueberzaehlig, ausserhalb };
}

// Rack W2-D: an event with up to 12 more pairs makes a beat too big for one bundle, and two bundles for one window replace each other in the core (Erzeuger::fenster
// drops the earlier events of [ab, bis)), so a beat cannot be split. Instead the pairs of lowest priority (PRIORITAET, last = first to go) of the events of an
// overflowing beat are dropped, one at a time, until the beat fits; the pairs of the structure (begin, end, speed, halbton ...) and the knobs and CCs of an
// instrument are never touched. Mutates evs; returns the number of pairs dropped. What does not fit even without pairs is cut by kuerze() below.
const RANG = new Map(PRIORITAET.map((n, i) => [ERZ_PARAMETER[n], i]));
export function passeAn(evs, ccs = [], budget = EV_BUDGET) {
  let weg = 0;
  const gruppen = new Map();
  for (const e of evs) {
    if (!gruppen.has(e.beat)) gruppen.set(e.beat, []);
    gruppen.get(e.beat).push(e);
  }
  for (const [beat, g] of gruppen) {
    let summe = g.reduce((s, e) => s + evGroesse(e), 0) + CC_GROESSE * ccs.filter((c) => c.beat === beat).length;
    if (summe <= budget) continue;
    const kandidaten = [];
    g.forEach((e, i) => { for (const p of e.param) if (RANG.has(p[0])) kandidaten.push({ e, p, rang: RANG.get(p[0]), i }); });
    kandidaten.sort((x, y) => y.rang - x.rang || y.i - x.i);
    for (const k of kandidaten) {
      if (summe <= budget) break;
      const vor = evGroesse(k.e);
      k.e.param.splice(k.e.param.indexOf(k.p), 1);
      summe -= vor - evGroesse(k.e);
      weg++;
    }
  }
  return weg;
}

// After passeAn: a beat that still holds more than one bundle loses its last notes (then its last CCs), so the rest of the window is sent and the
// stream process does not throw in teile(). Mutates evs and ccs; returns the number of notes and CCs dropped.
export function kuerze(evs, ccs = [], budget = EV_BUDGET) {
  const summe = new Map();
  for (const c of ccs) summe.set(c.beat, (summe.get(c.beat) ?? 0) + CC_GROESSE);
  for (const e of evs) summe.set(e.beat, (summe.get(e.beat) ?? 0) + evGroesse(e));
  let weg = 0;
  for (const [liste, groesse] of [[evs, evGroesse], [ccs, () => CC_GROESSE]]) {
    for (let i = liste.length - 1; i >= 0; i--) {
      const beat = liste[i].beat;
      if (summe.get(beat) <= budget) continue;
      summe.set(beat, summe.get(beat) - groesse(liste[i]));
      liste.splice(i, 1);
      weg++;
    }
  }
  return weg;
}

// Splits [a, b) into gapless sub-windows whose /erz/ev and /erz/cc together take at most `budget` bytes; cuts fall only between different beats.
// On one beat the CC comes before the note (as in the core). Every sub-window carries evs and ccs (ccs empty without a CC).
export function teile(evs, a, b, budget = EV_BUDGET, ccs = []) {
  const teile_ = [...ccs.map((c) => ({ beat: c.beat, g: CC_GROESSE, cc: c })), ...evs.map((e) => ({ beat: e.beat, g: evGroesse(e), ev: e }))]
    .sort((x, y) => x.beat - y.beat || (x.cc ? 0 : 1) - (y.cc ? 0 : 1));
  const stueck = (von, bis) => {
    const t = teile_.slice(von, bis);
    return { evs: t.filter((x) => x.ev).map((x) => x.ev), ccs: t.filter((x) => x.cc).map((x) => x.cc) };
  };
  const out = [];
  let ab = a;
  let i = 0;
  while (i < teile_.length) {
    let j = i;
    let summe = 0;
    let schnitt = -1;  // letzter Index, vor dem geschnitten werden darf (Beatwechsel)
    while (j < teile_.length && summe + teile_[j].g <= budget) {
      summe += teile_[j].g;
      ++j;
      if (j < teile_.length && teile_[j].beat !== teile_[j - 1].beat) schnitt = j;
    }
    if (j === teile_.length) break;
    if (schnitt <= i) throw new Error(`Ereignisse passen auf Beat ${teile_[i].beat} nicht in ein Bundle`);
    out.push({ ab, bis: teile_[schnitt].beat, ...stueck(i, schnitt) });
    ab = teile_[schnitt].beat;
    i = schnitt;
  }
  out.push({ ab, bis: b, ...stueck(i, teile_.length) });
  return out;
}
