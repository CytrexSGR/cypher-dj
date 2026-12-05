// LINK and CLOCK in the header: pure functions of the state the page server reports ({laeuft, an, teilnehmer}); no DOM here.
// "laeuft" says whether the Link bridge answers. The studio leads: other Link programs follow its tempo and bar.

/** The button text: "LINK" plus the number of other participants when on and running, "LINK" when off, "LINK –" when the bridge does not run. */
export function linkText(stand) {
  if (!stand?.laeuft) return 'LINK –';
  return stand.an ? `LINK ${stand.teilnehmer ?? 0}` : 'LINK';
}
/** The classes of the button: `an` when on, `fehlt` (dashed, dimmed) when the bridge does not run. */
export function linkKlassen(stand) {
  if (!stand?.laeuft) return ['fehlt'];
  return stand.an ? ['an'] : [];
}
/** The body of the click: the opposite of what is shown; from not running it asks for on (the answer then says why not). */
export function linkAnfrage(stand) {
  return { an: !(stand?.laeuft && stand.an === true) };
}
/** null when the request went through, else the answer's own text. */
export function linkMeldung(code, j) {
  if (code === 200 && j?.ok === true) return null;
  if (typeof j?.text === 'string' && j.text !== '') return j.text;
  return `LINK refused: ${j?.fehler ?? `status ${code}`}`;
}
export const LINK_TITEL = 'Ableton Link: other Link programs on the network follow the studio\'s tempo and bar; the studio leads, their tempo changes are overwritten. The number counts the other participants.';

// CLOCK: the MIDI clock switch, the controller row `clock` (0 off, 1 on). Like KEY it is set over /regler and shown from the core's own report.
/** true, false, or null while no word of the core is known. The core reports the row only on a change, never in its hello, so an untouched switch is silent:
 *  once the core has spoken (its hello row `keylock` is here) a clock never reported stands at its default, off. */
export function clockStand(regler) {
  const w = regler?.clock;
  if (typeof w === 'number') return w >= 0.5;
  return typeof regler?.keylock === 'number' ? false : null;
}
/** The body of the click: the opposite, at once; unknown asks for on. */
export function clockAnfrage(stand) {
  return { pfad: 'clock', nach: stand === true ? 0 : 1, ab: 'jetzt' };
}
export function clockText(stand) {
  return stand === null ? 'CLOCK ?' : 'CLOCK';
}
/** null when the request went through, else what to tell. */
export function clockMeldung(code, j) {
  if (code !== 200) return `CLOCK refused: ${j?.fehler ?? code}`;
  const q = j?.quittung;
  if (!q) return 'CLOCK: no answer from the core';
  if (q.status === 6) return `CLOCK refused: ${q.grund}`;
  if (q.status === 4) return 'CLOCK: too late, not switched (try again)';
  return null;
}
export const CLOCK_TITEL = 'MIDI clock: 24 ticks per beat on the port cypherdj-kern:clock (connect it to your device with the audio server\'s patchbay, for example pw-link); switching on starts the device on the next bar one, switching off stops it. The studio leads.';
