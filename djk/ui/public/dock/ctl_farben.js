// The fixed family colours of the controller on the cards of the dock (ADR 047, 050). A control of a strip card names the row a controller drives through it
// (`data-ctl-pfad`: grp/1/send/2, ret/2/hall/decay, grp/1/fader, pm/fader, ins/bk/3/k5). GET /lernen gives the row in front its fixed colour (`farbe`, RGB 0..127,
// the scale of the LEDs): the control then takes that colour on its arc, and the name of a send column the same in a readable tone. Only what a controller drives
// right now is painted, so the strip in front shows the colours of the device and every other card keeps its own identity colour (the border, the letter and the
// knobs of the strip stay; the colour is only the arc). No imports from the page, so the dock stays light.
import { festeFarbe } from '../ctl_farbe.js';

const nummer = (n) => Number.isInteger(n) && n > 0;

/** The row of a send knob of a track (`spur`) or group (`grp`) card into the return with number `retNr`, or null. */
export const sendPfad = (art, nr, retNr) => (nummer(nr) && nummer(retNr) ? `${art}/${nr}/send/${retNr}` : null);
/** The row of a level fader, pan, mute or solo of a group, return or track strip (`art`: grp | ret | spur), or null. */
export const streifenPfad = (art, nr, feld) => (nummer(nr) ? `${art}/${nr}/${feld}` : null);
/** The row of a Hall knob of return number `nr`, or null. */
export const hallPfad = (nr, feld) => (nummer(nr) ? `ret/${nr}/hall/${feld}` : null);
/** The row of knob `param` (k<n>) of the Baukasten stage on slot `slot`, or null (the Hall knobs and every other parameter are no stage knob rows). */
export const stufenPfad = (slot, param) => (nummer(slot) && /^k[1-9][0-9]*$/.test(String(param)) ? `ins/bk/${slot}/${param}` : null);
/** The row of the fader of the project master. */
export const MASTER_PFAD = 'pm/fader';

/** pfad -> { schluessel, led, text, lesbar } of every assignment with a fixed colour; the lowest controller place that names a row wins (as ctl_farben_stream.js ctlFarben). */
export function festeFarben(zuordnungen) {
  const aus = new Map();
  for (const z of (Array.isArray(zuordnungen) ? [...zuordnungen] : []).sort((a, b) => (a?.platz ?? 1) - (b?.platz ?? 1))) {
    if (typeof z?.pfad !== 'string' || aus.has(z.pfad)) continue;
    const f = festeFarbe(z);
    if (f) aus.set(z.pfad, f);
  }
  return aus;
}

let tafel = new Map(), gemerkt = '';
/** The table of the last learn update is kept (the dock is rebuilt and refreshed without a new answer). */
function merke(zuordnungen) {
  const s = JSON.stringify((Array.isArray(zuordnungen) ? zuordnungen : []).map((z) => [z?.pfad, z?.platz, z?.farbe]));
  if (s !== gemerkt) { gemerkt = s; tafel = festeFarben(zuordnungen); }
}

const sendname = (el) => el.closest?.('.w-karte-sendspalte')?.querySelector?.('.w-karte-sendname') ?? null;
function zurueck(el) {
  if (el.dataset.ctlFarbe === undefined) return;
  const vorher = el.dataset.ctlVorher;
  if (vorher) el.style.setProperty('--farbe', vorher); else el.style.removeProperty('--farbe');
  delete el.dataset.ctlFarbe; delete el.dataset.ctlVorher;
  const n = sendname(el);
  if (n) n.style.color = '';
}

/** Paints every `[data-ctl-pfad]` below `wurzel` from the learn table (`zuordnungen`; without it the table of the last call). Cheap when nothing changed:
 *  called with every learn update and with every refresh of the dock. */
export function faerbeKarten(wurzel, zuordnungen) {
  if (zuordnungen !== undefined) merke(zuordnungen);
  for (const el of wurzel?.querySelectorAll?.('[data-ctl-pfad]') ?? []) {
    const f = tafel.get(el.dataset.ctlPfad);
    if (f === undefined) { zurueck(el); continue; }
    if (el.dataset.ctlFarbe === f.schluessel) continue;
    if (el.dataset.ctlFarbe === undefined) el.dataset.ctlVorher = el.style.getPropertyValue('--farbe') ?? '';
    el.dataset.ctlFarbe = f.schluessel;
    el.style.setProperty('--farbe', f.led);
    const n = sendname(el);
    if (n) n.style.color = f.lesbar;
  }
}
