// The Strudel fields a stream generator carries into the core (window.mjs) and the rule that says which others are deaf. No imports on purpose:
// the page server reads this file too (it must not load Strudel), so it can name a deaf field at the moment of a write, before the first bar has played.

// Scheibe 3 (§4.8 Parameter-Schwanz): Strudel-Felder, die als Paar (nr, wert) an /erz/ev gehen, mit ihrer Vorgabe.
export const PARAMETER = [['begin', 0], ['end', 1]];
// P3-kit T3: on a kit target (not kit.midi) the sound's own settings come along; the event value combines with the sound's static one
// (speed multiplies, attack/release/cut override). Vorgabe null = every finite value is sent (an explicit cut(0) must undo a static choke).
export const PARAMETER_KIT = [['speed', 1], ['cut', null], ['attack', null], ['release', null]];
// Fields of an instrument stream (midi or Baukasten graph): clip and legato set the length of the note (dauer), the core ends the note there.
export const BEKANNT_MIDI = new Set(['s', 'n', 'gain', 'velocity', 'note', 'freq', 'clip', 'legato', ...PARAMETER.map(([k]) => k)]);
export const BEKANNT_KIT = new Set([...BEKANNT_MIDI, ...PARAMETER_KIT.map(([k]) => k)]);

/** The fields of `namen` that do not sound on a stream of this kind (midi: instrument stream, else kit). Fields starting with _ are Strudel internal; `unit` belongs to a kit sound with unit("c"). */
export function taubeFelder(namen, midi) {
  const bekannt = midi ? BEKANNT_MIDI : BEKANNT_KIT;
  return [...new Set(namen)].filter((f) => !bekannt.has(f) && !f.startsWith('_') && !(!midi && f === 'unit')).sort();
}
