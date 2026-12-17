// The Strudel fields a stream generator carries into the core (window.mjs) and the rule that says which others are deaf. No imports on purpose:
// the page server reads this file too (it must not load Strudel), so it can name a deaf field at the moment of a write, before the first bar has played.
// Its only import is fields_table.mjs (pure, JSON data only).
import { rolleVon, pruefeFelder, SENDS_AKTIV, NUR_STROM_FX, SENDS, istStromFx } from './fields_table.mjs';

// Scheibe 3 (§4.8 Parameter-Schwanz): Strudel-Felder, die als Paar (nr, wert) an /erz/ev gehen, mit ihrer Vorgabe.
export const PARAMETER = [['begin', 0], ['end', 1]];
// P3-kit T3: on a kit target (not kit.midi) the sound's own settings come along; the event value combines with the sound's static one
// (speed multiplies, attack/release/cut override). Vorgabe null = every finite value is sent (an explicit cut(0) must undo a static choke).
export const PARAMETER_KIT = [['speed', 1], ['cut', null], ['attack', null], ['release', null]];
// Fields of an instrument stream (midi or Baukasten graph): clip and legato set the length of the note (dauer), the core ends the note there.
export const BEKANNT_MIDI = new Set(['s', 'n', 'gain', 'velocity', 'note', 'freq', 'clip', 'legato', ...PARAMETER.map(([k]) => k)]);
// Rollslip Task 10: ccn/ccv (Strudel MIDI fields, ccv 0..127) become /erz/cc entries. They sound on an instrument stream that is not a graph (a host with
// a MIDI port); a graph stream (the core counts the CC, no effect) and a kit stream keep them deaf.
export const CC_FELDER = new Set(['ccn', 'ccv']);
export const ccWirkt = (midi, tabelle = null) => !!midi && tabelle?.instrument?.art !== 'graph';

// Rack W2-D: the sound fields of a kit stream, Strudel hap key -> name of the tail code (contract/osc_addresses.ts ERZ_PARAMETER, codes 80..107). A pair is sent
// exactly when the hap carries the key; an absent key means "the pad default applies in the core" (the generator never infers pad defaults). `gain` (times
// `postgain`), `ftype` (strings) and the wire flag `variante` (an explicit `n`) have their own rule in kit_paare.mjs. Strudel has already resolved its aliases
// (.lpf -> cutoff, .hpf -> hcutoff, .bpf -> bandf, .size -> roomsize), so these are the hap keys.
export const KIT_FELDER = [
  ['pan', 'pan'], ['cutoff', 'cutoff'], ['resonance', 'resonance'], ['hcutoff', 'hcutoff'], ['hresonance', 'hresonance'], ['bandf', 'bandf'], ['bandq', 'bandq'],
  ['lpenv', 'lpenv'], ['lpattack', 'lpattack'], ['lpdecay', 'lpdecay'], ['lpsustain', 'lpsustain'], ['lprelease', 'lprelease'], ['ftype', 'ftype'],
  ['shape', 'shape'], ['distort', 'distort'], ['crush', 'crush'], ['coarse', 'coarse'], ['decay', 'decay'], ['sustain', 'sustain'], ['room', 'room'], ['delay', 'delay'],
  ['gain', 'gain'], ['accelerate', 'accelerate'], ['loop', 'loop'], ['loopBegin', 'loop_begin'], ['loopEnd', 'loop_end'], ['nudge', 'nudge'],
];
// Which pairs go first when one beat is too big for a bundle: the highest priority first, the last ones are dropped first (window.mjs passeAn). Pairs that are
// not in this list (begin, end, speed, halbton, cut, attack, release, halten, laenge_beats, the wire flag, knobs and CCs of an instrument) are never dropped.
export const PRIORITAET = ['pan', 'cutoff', 'gain', 'decay', 'resonance', 'hcutoff', 'hresonance', 'sustain', 'shape', 'distort', 'crush', 'coarse', 'lpenv', 'ftype',
  'bandf', 'bandq', 'lpattack', 'lpdecay', 'lpsustain', 'lprelease', 'accelerate', 'loop', 'loop_begin', 'loop_end', 'nudge', 'room', 'delay'];
// ftype: Strudel takes a string; the core takes 0 = 12 dB, 1 = ladder, 2 = 24 dB.
export const FTYPE = { '12db': 0, ladder: 1, '24db': 2 };
// room and delay are sends into fx/3 and fx/4 (SENDS_AKTIV and NUR_STROM_FX live in fields_table.mjs, which judges the reasons): since W2-G the core wires the stream
// sends (SENDS_AKTIV is true), so they sound; with SENDS_AKTIV false they would be reported deaf (nur_strom_fx).
export { SENDS_AKTIV, NUR_STROM_FX, istStromFx };
export const BEKANNT_KIT = new Set([...BEKANNT_MIDI, ...PARAMETER_KIT.map(([k]) => k), 'postgain',
  ...KIT_FELDER.map(([k]) => k).filter((k) => SENDS_AKTIV || !SENDS.includes(k))]);

/**
 * The target a text field reaches on an instrument with this field table, or null: {knopf: n} (graph) or {cc: c} (Surge) plus `umrechnung`.
 * Names: a role or alias (drive, reso, pos ...) with a row in the table, `k<n>` (graph: every n from 1 to 64), `surge.<param>` (Surge: a parameter of `benannt`).
 */
export function feldZiel(tabelle, name) {
  const art = tabelle?.instrument?.art;
  if (art !== 'graph' && art !== 'surge') return null;
  const k = /^k([1-9][0-9]*)$/.exec(name);
  if (k) return art === 'graph' && Number(k[1]) <= 64 ? { knopf: Number(k[1]), umrechnung: { art: 'position' } } : null;
  if (name.startsWith('surge.')) {
    const b = art === 'surge' && Object.hasOwn(tabelle.benannt ?? {}, name.slice(6)) ? tabelle.benannt[name.slice(6)] : null;
    return b && Number.isInteger(b.cc) ? { cc: b.cc, umrechnung: { art: 'position' } } : null;
  }
  const rolle = rolleVon(name);
  const z = rolle && Object.hasOwn(tabelle.felder ?? {}, rolle) ? tabelle.felder[rolle] : null;
  if (!z) return null;
  return z.knopf !== undefined ? { knopf: z.knopf, umrechnung: z.umrechnung } : { cc: z.cc, umrechnung: z.umrechnung };
}

/**
 * The fields of `namen` that do not sound on a stream of this kind (midi: instrument stream, else kit). Fields starting with _ are Strudel internal; `unit` belongs to a kit sound with unit("c").
 * `tabelle` (optional, instrument stream): the field table of the stream's instrument; the fields it reaches are not deaf.
 */
export function taubeFelder(namen, midi, tabelle = null) {
  const bekannt = midi ? BEKANNT_MIDI : BEKANNT_KIT;
  const ccOk = (f) => CC_FELDER.has(f) && ccWirkt(midi, tabelle);
  const ziel = (f) => midi && feldZiel(tabelle, f);
  return [...new Set(namen)].filter((f) => !bekannt.has(f) && !f.startsWith('_') && !(!midi && f === 'unit') && !ziel(f) && !ccOk(f)).sort();
}

/**
 * Why each deaf field is deaf: {feld: grund}. The reason comes from pruefeFelder (kein_knopf, nur_kit, nur_instrument, nur_strom_fx); a field outside the role
 * namespace (hpenv, vowel ...) or a stream without a table gets `kein_weg` (no way into the core). nur_strom_fx: a field that needs the stream FX path
 * (size, delaytime, delayfeedback, orbit; room and delay sound on a kit stream since W2-G).
 */
export function taubGruende(namen, midi, tabelle = null) {
  const art = !midi ? 'kit' : tabelle?.instrument?.art;
  const aus = {};
  for (const f of namen) {
    let grund = 'kein_weg';
    if (art === 'kit' || art === 'graph' || art === 'surge') {
      const fund = pruefeFelder([f], tabelle, art).find((x) => x.feld === f && (x.grund === 'kein_knopf' || x.grund === 'nur_kit' || x.grund === 'nur_instrument' || x.grund === 'nur_strom_fx'));
      if (fund) grund = fund.grund;
    }
    if (grund === 'kein_weg' && istStromFx(f, art === 'kit')) grund = 'nur_strom_fx';
    aus[f] = grund;
  }
  return aus;
}
