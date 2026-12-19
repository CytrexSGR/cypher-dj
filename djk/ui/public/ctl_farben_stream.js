// The knobs of the Strudel streams in the colours of the Launch Control LEDs (Andreas 2026-12-18: „wenn es geht würde ich mich an den farben
// orientieren können“). A knob that a controller place drives right now (an entry of GET /lernen with a `box`) takes the LED colour of its box, by the
// rank of that box among the boxes the place drives (lc3.py box_raenge, device_window.js markiere); every other knob keeps the colour of its stream.
// So only the stream in front of the controller is coloured, and the colours on the screen are the ones on the device.
import { CTL_LED, CTL_LED_TEXT } from './device_window.js';
import { lernen } from './learn_view.js';

/** Pure: pfad -> index into CTL_LED for every assignment with a box, ranked per controller place (the first place that names a pfad wins). */
export function ctlFarbIndex(zuordnungen) {
  const proPlatz = new Map();
  for (const z of Array.isArray(zuordnungen) ? zuordnungen : []) {
    if (typeof z?.pfad !== 'string' || !Number.isInteger(z.box) || z.box < 0) continue;
    const p = z.platz ?? 1;
    if (!proPlatz.has(p)) proPlatz.set(p, []);
    proPlatz.get(p).push(z);
  }
  const aus = new Map();
  for (const [, zs] of [...proPlatz].sort((a, b) => a[0] - b[0])) {
    const rang = new Map([...new Set(zs.map((z) => z.box))].sort((a, b) => a - b).map((b, i) => [b, i]));
    for (const z of zs) if (!aus.has(z.pfad)) aus.set(z.pfad, rang.get(z.box) % CTL_LED.length);
  }
  return aus;
}

let schluessel = '', index = new Map();
/** Colours every `.knopf[data-ctl-pfad]` below `wurzel` (called with the 250 ms follow-up of the sound columns; cheap when nothing changed). */
export function faerbeStromKnoepfe(wurzel = document) {
  const z = lernen?.zuordnungen ?? [];
  const s = JSON.stringify(z.map((x) => [x.pfad, x.platz, x.box]));
  if (s !== schluessel) { schluessel = s; index = ctlFarbIndex(z); }
  for (const el of wurzel.querySelectorAll?.('.knopf[data-ctl-pfad]') ?? []) {
    const i = index.get(el.dataset.ctlPfad);
    if (i === undefined) { if (el.dataset.ctlFarbe !== undefined) { delete el.dataset.ctlFarbe; el.style.removeProperty('--farbe'); el.removeAttribute('data-ctl-titel'); } continue; }
    if (el.dataset.ctlFarbe === String(i)) continue;
    el.dataset.ctlFarbe = String(i);
    el.style.setProperty('--farbe', CTL_LED[i]);   // the arc of the knob: the colour of the LED of the encoder that drives it
  }
}

/** The front panel of an instrument channel k (INSTRUMENTS area and its window, Andreas 2026-12-19: the LEDs of the controller are red, green, yellow, blue
 *  and pink, the wobble bass panel did not show them): a knob a controller place drives takes the LED colour of its box on its arc, and the section that
 *  holds it shows the colour on its title, the same index as the Strudel columns and the device window of a track. Cheap; called with every learn update. */
export function faerbePlatte(liste, k, zuordnungen = lernen?.zuordnungen ?? []) {
  const index = ctlFarbIndex(zuordnungen);
  for (const s of liste?.querySelectorAll?.('.fp-sektion[data-ctl-box]') ?? []) { s.removeAttribute('data-ctl-box'); s.style.removeProperty('--ctl-led'); s.style.removeProperty('--ctl-ledtext'); }
  for (const z of liste?.querySelectorAll?.('.fp-zelle[data-param]') ?? []) {
    const m = /^k(\d+)$/.exec(z.dataset.param ?? ''), i = m ? index.get(`${k}/bk/${m[1]}`) : undefined;
    if (i === undefined) { if (z.dataset.ctlFarbe !== undefined) { z.removeAttribute('data-ctl-farbe'); z.style.removeProperty('--ctl-led'); } continue; }
    z.dataset.ctlFarbe = String(i);
    z.style.setProperty('--ctl-led', CTL_LED[i]);
    const s = z.closest?.('.fp-sektion');
    if (s && s.dataset.ctlBox === undefined) { s.dataset.ctlBox = '1'; s.style.setProperty('--ctl-led', CTL_LED[i]); s.style.setProperty('--ctl-ledtext', CTL_LED_TEXT[i]); }
  }
}
