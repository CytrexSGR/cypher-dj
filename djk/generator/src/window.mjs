// Ereignisse eines Muster-Plans im Beat-Fenster [a, b) und die Teilung auf Bundles (Plan 2026-09-27).
// 1 Zyklus = 1 Takt = proTakt Beats (4 ohne Angabe, wie proben/06-erzeuger-muster/uhr/sender.mjs; Plan studio-taktart: n/4 -> n).
import { noteFuer } from './kit.mjs';
import { SCOPE } from './strudel.mjs';
import { ERZ_PARAMETER } from '../../contract/osc_addresses.ts';

// Scheibe 3 (§4.8 Parameter-Schwanz): Strudel-Felder, die als Paar (nr, wert) an /erz/ev gehen, mit ihrer Vorgabe.
// Ein neuer Parameter ist hier eine Zeile und im Kern ein case; der Vertrag bekommt nur einen Code.
const PARAMETER = [['begin', 0], ['end', 1]];
// P3-kit T3: on a kit target (not kit.midi) the sound's own settings come along; the event value combines with the sound's static one
// (speed multiplies, attack/release/cut override). Vorgabe null = every finite value is sent (an explicit cut(0) must undo a static choke).
const PARAMETER_KIT = [['speed', 1], ['cut', null], ['attack', null], ['release', null]];
// Strudel-Felder, die der Erzeuger heute versteht (Rest wird gemeldet, nicht still verschluckt)
const BEKANNT_MIDI = new Set(['s', 'n', 'gain', 'velocity', 'note', 'freq', ...PARAMETER.map(([k]) => k)]);
const BEKANNT_KIT = new Set([...BEKANNT_MIDI, ...PARAMETER_KIT.map(([k]) => k), 'clip', 'legato']);

// Bundle-Rechnung in Bytes (§2: höchstens 1 400): Kopf 16, /erz/fenster 4 + 68, /erz/ev 4 + 56 + 10 je Paar
// (Typen-Zeichenkette auf 4 Bytes gerundet). Ein /erz/ev ohne Schwanz: 60 Bytes.
export const BUNDLE_MAX = 1400;
export const EV_BUDGET = BUNDLE_MAX - 16 - (4 + 68);
export const evGroesse = (e) => {
  const k = e.param?.length ?? 0;
  return 4 + 8 + ((8 + 2 * k + 4) & ~3) + 36 + 8 * k;
};

// Studio S5: MIDI-Note aus einem Strudel-Wert (note als Zahl oder Name, freq, sonst n ohne s); außerhalb 0..127 → null.
export function midiNote(v) {
  if (v == null || typeof v !== 'object') return null;
  let x = v.note ?? (v.freq != null ? SCOPE.freqToMidi(Number(v.freq)) : (v.s == null ? v.n : undefined));
  if (typeof x === 'string') x = SCOPE.noteToMidi(x);
  x = Math.round(Number(x));
  return Number.isInteger(x) && x >= 0 && x <= 127 ? x : null;
}

// proTakt: default for plan entries without their own `proTakt` (an entry keeps the cycle it was planned with).
export function ereignisse(plan, kit, a, b, proTakt = 4) {
  const evs = [];
  const unbekannt = new Set();
  const felder = new Set();
  for (let k = 0; k < plan.length; k++) {
    const sa = Math.max(a, plan[k].ab);
    const sb = Math.min(b, k + 1 < plan.length ? plan[k + 1].ab : Infinity);
    if (sa >= sb || !plan[k].muster) continue;
    const pt = plan[k].proTakt ?? proTakt;
    for (const h of plan[k].muster.queryArc(sa / pt, sb / pt, { _cps: 1 })) {   // _cps 1: loopAt/fit/splice get a speed that D9 turns back into laenge_beats
      if (!h.hasOnset()) continue;
      const beat = Number(h.whole.begin) * pt;
      if (beat < sa - 1e-9 || beat >= sb - 1e-9) continue;
      const note = kit?.midi ? midiNote(h.value) : noteFuer(kit, h.value);
      if (note == null) {
        unbekannt.add(String(h.value?.s ?? JSON.stringify(h.value)));
        continue;
      }
      const g = kit?.midi   // Studio S5: wie Strudels MIDI-Ausgabe (midi.mjs:387): velocity (0,9) × gain
        ? Number(h.value?.velocity ?? 0.9) * Number(h.value?.gain ?? 1)
        : Number(h.value?.gain ?? h.value?.velocity ?? 1);
      const param = [];
      const v = h.value;
      const gib = (name, vorgabe) => {
        const w = v?.[name] == null ? NaN : Number(v[name]);
        if (Number.isFinite(w) && w !== vorgabe) param.push([ERZ_PARAMETER[name], w]);
      };
      for (const [name, vorgabe] of PARAMETER) gib(name, vorgabe);
      let dauer = Number(h.whole.end - h.whole.begin) * pt;
      let bekannt = BEKANNT_MIDI;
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
        const halbton = midiNote(v);
        if (halbton != null && (v.note != null || v.freq != null) && halbton !== 36) param.push([ERZ_PARAMETER.halbton, halbton - 36]);
        const klipp = Number(v?.clip ?? v?.legato);
        if (v?.clip != null || v?.legato != null || v?.release != null) {
          param.push([ERZ_PARAMETER.halten, 1]);
          if (Number.isFinite(klipp) && (v.clip != null || v.legato != null)) dauer *= klipp;
        }
      }
      if (v && typeof v === 'object') for (const f of Object.keys(v)) if (!bekannt.has(f) && !f.startsWith('_')) felder.add(f);  // _slices u. a.: Strudel-intern
      evs.push({ beat, note, dauer,
        velocity: Math.min(1, Math.max(0, Number.isFinite(g) ? g : 1)), muster: plan[k].nr, param });
    }
  }
  evs.sort((x, y) => x.beat - y.beat || x.note - y.note);
  return { evs, unbekannt, felder };
}

// [a, b) in lückenlose Teilfenster, deren /erz/ev zusammen höchstens budget Bytes haben; geschnitten wird nur zwischen
// verschiedenen Beats.
export function teile(evs, a, b, budget = EV_BUDGET) {
  const out = [];
  let ab = a;
  let i = 0;
  while (i < evs.length) {
    let j = i;
    let summe = 0;
    let schnitt = -1;  // letzter Index, vor dem geschnitten werden darf (Beatwechsel)
    while (j < evs.length && summe + evGroesse(evs[j]) <= budget) {
      summe += evGroesse(evs[j]);
      ++j;
      if (j < evs.length && evs[j].beat !== evs[j - 1].beat) schnitt = j;
    }
    if (j === evs.length) break;
    if (schnitt <= i) throw new Error(`Ereignisse passen auf Beat ${evs[i].beat} nicht in ein Bundle`);
    out.push({ ab, bis: evs[schnitt].beat, evs: evs.slice(i, schnitt) });
    ab = evs[schnitt].beat;
    i = schnitt;
  }
  out.push({ ab, bis: b, evs: evs.slice(i) });
  return out;
}
