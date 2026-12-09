// The Strudel fields a stream generator carries into the core (window.mjs) and the rule that says which others are deaf. No imports on purpose:
// the page server reads this file too (it must not load Strudel), so it can name a deaf field at the moment of a write, before the first bar has played.
// Its only import is fields_table.mjs (pure, JSON data only).
import { rolleVon, pruefeFelder } from './fields_table.mjs';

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
export const BEKANNT_KIT = new Set([...BEKANNT_MIDI, ...PARAMETER_KIT.map(([k]) => k)]);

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
 * Why each deaf field is deaf: {feld: grund}. The reason comes from pruefeFelder (kein_knopf, nur_kit, nur_instrument); a field outside the role
 * namespace (hcutoff, room ...) or a stream without a table gets `kein_weg` (no way into the core).
 */
export function taubGruende(namen, midi, tabelle = null) {
  const art = !midi ? 'kit' : tabelle?.instrument?.art;
  const aus = {};
  for (const f of namen) {
    let grund = 'kein_weg';
    if (art === 'kit' || art === 'graph' || art === 'surge') {
      const fund = pruefeFelder([f], tabelle, art).find((x) => x.feld === f && (x.grund === 'kein_knopf' || x.grund === 'nur_kit' || x.grund === 'nur_instrument'));
      if (fund) grund = fund.grund;
    }
    aus[f] = grund;
  }
  return aus;
}
