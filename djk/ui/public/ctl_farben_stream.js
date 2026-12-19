// The knobs of the Strudel streams in the colours of the Launch Control LEDs (Andreas 2026-12-18: „wenn es geht würde ich mich an den farben
// orientieren können“). A knob that a controller place drives right now (an entry of GET /lernen with a `box`) takes the LED colour of its box, by the
// rank of that box among the boxes the place drives (lc3.py box_raenge, device_window.js markiere); every other knob keeps the colour of its stream.
// So only the stream in front of the controller is coloured, and the colours on the screen are the ones on the device.
// ADR 047: an assignment on a box with a schema carries a FIXED colour (`farbe`, one per schema family, from GET /lernen); that colour wins. The rank rule
// above stays as the fallback for a box without a schema and for a server that does not give the field.
import { CTL_LED, CTL_LED_TEXT } from './device_window.js';
import { lernen } from './learn_view.js';
import { festeFarbe } from './ctl_farbe.js';
import { grundfarbenVon, beiGrundfarben, beiGehaeuse } from './ctl_grundfarbe.js';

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

/** Pure: pfad -> { schluessel, led, text } the page paints: the fixed colour of the box schema when the assignment has one, else the rank colour (index into CTL_LED, key = the index as a string). */
export function ctlFarben(zuordnungen) {
  const rang = ctlFarbIndex(zuordnungen), aus = new Map();
  for (const z of (Array.isArray(zuordnungen) ? [...zuordnungen] : []).sort((a, b) => (a?.platz ?? 1) - (b?.platz ?? 1))) {   // the first place that names a pfad wins, as in ctlFarbIndex
    if (typeof z?.pfad !== 'string' || aus.has(z.pfad)) continue;
    const fest = festeFarbe(z);
    if (fest) { aus.set(z.pfad, fest); continue; }
    const i = rang.get(z.pfad);
    if (i !== undefined) aus.set(z.pfad, { schluessel: String(i), led: CTL_LED[i], text: CTL_LED_TEXT[i], lesbar: null });
  }
  return aus;
}

let schluessel = '', index = new Map();
/** Colours every `.knopf[data-ctl-pfad]` below `wurzel` (called with the 250 ms follow-up of the sound columns; cheap when nothing changed). */
export function faerbeStromKnoepfe(wurzel = document) {
  const z = lernen?.zuordnungen ?? [];
  const s = JSON.stringify(z.map((x) => [x.pfad, x.platz, x.box, x.farbe]));
  if (s !== schluessel) { schluessel = s; index = ctlFarben(z); }
  for (const el of wurzel.querySelectorAll?.('.knopf[data-ctl-pfad]') ?? []) {
    const f = index.get(el.dataset.ctlPfad);
    if (f === undefined) { if (el.dataset.ctlFarbe !== undefined) { delete el.dataset.ctlFarbe; el.style.removeProperty('--farbe'); el.removeAttribute('data-ctl-titel'); } continue; }
    if (el.dataset.ctlFarbe === f.schluessel) continue;
    el.dataset.ctlFarbe = f.schluessel;
    el.style.setProperty('--farbe', f.led);   // the arc of the knob: the colour of the LED of the encoder that drives it
  }
}

/** The front panel of an instrument channel k (INSTRUMENTS area and its window, Andreas 2026-12-19: the LEDs of the controller are red, green, yellow, blue
 *  and pink, the wobble bass panel did not show them): a knob a controller place drives takes the LED colour of its box on its arc, and the section that
 *  holds it shows the colour on its title, the same index as the Strudel columns and the device window of a track. Cheap; called with every learn update. */
export function faerbePlatte(liste, k, zuordnungen = lernen?.zuordnungen ?? []) {
  const index = ctlFarben(zuordnungen);
  for (const s of liste?.querySelectorAll?.('.fp-sektion[data-ctl-box]') ?? []) { s.removeAttribute('data-ctl-box'); s.style.removeProperty('--ctl-led'); s.style.removeProperty('--ctl-ledtext'); }
  for (const z of liste?.querySelectorAll?.('.fp-zelle[data-param]') ?? []) {
    const m = /^k(\d+)$/.exec(z.dataset.param ?? ''), f = m ? index.get(`${k}/bk/${m[1]}`) : undefined;
    if (f === undefined) { if (z.dataset.ctlFarbe !== undefined) { z.removeAttribute('data-ctl-farbe'); z.style.removeProperty('--ctl-led'); } continue; }
    z.dataset.ctlFarbe = f.schluessel;
    z.style.setProperty('--ctl-led', f.led);
    const s = z.closest?.('.fp-sektion');
    if (s && s.dataset.ctlBox === undefined) { s.dataset.ctlBox = '1'; s.style.setProperty('--ctl-led', f.led); s.style.setProperty('--ctl-ledtext', f.text); }
  }
}

/** The full view (housing) of a RAWLINE, LOWLINE or TAKT-16 track (the TAKT face: the knob boxes `.tk-knopf-box` of its pages, the sections `.tk-sektion` are its boxes): `basis` is the learn path of the track without the knob, "spur/<slot>/bk/" (the housing keeps it in `data-ctl-basis`).
 *  Like the front panel above: a knob a controller place drives takes the LED colour of its box on its arc, the title of the section that holds it is filled with
 *  the colour, the EQ handles of the band graph (gain and split edges) carry it too. The sections of the housing are the boxes of the panel, so this is the colour
 *  the encoder shows. Cheap; called with every learn update and when the housing found its track. */
export function faerbeGehaeuse(wurzel, basis, zuordnungen = lernen?.zuordnungen ?? []) {
  const index = typeof basis === 'string' && basis !== '' ? ctlFarben(zuordnungen) : new Map();
  // ADR 048: a box nobody drives still shows the fixed colour of its schema family: the housing names its panel (`data-ctl-grund`), the server's colours of it are in ctl_grundfarbe.js
  const grund = grundfarbenVon(wurzel?.dataset?.ctlGrund);
  const nrVon = (el, attr) => { const m = /^k(\d+)$/.exec(el.dataset?.[attr] ?? ''); return m ? m[1] : null; };
  for (const s of wurzel?.querySelectorAll?.('[data-ctl-box]') ?? []) { s.removeAttribute('data-ctl-box'); s.style.removeProperty('--ctl-led'); s.style.removeProperty('--ctl-ledtext'); }
  const getrieben = (nr) => (nr === null ? undefined : index.get(`${basis}${nr}`));
  const farbeVon = (nr) => getrieben(nr) ?? (nr === null ? undefined : grund?.get(`k${nr}`));
  const nurGrund = new Set();   // sections whose title shows the colour of the panel only: a knob a controller drives takes the title over
  for (const b of wurzel?.querySelectorAll?.('.rw-knopf-box[data-regler], .rl-regler[data-regler], .ll-knopf-box[data-regler], .tk-knopf-box[data-regler]') ?? []) {
    const nr = nrVon(b, 'regler'), f = farbeVon(nr), knopf = b.querySelector?.('.knopf') ?? null;
    if (f === undefined) { if (b.dataset.ctlFarbe !== undefined) { b.removeAttribute('data-ctl-farbe'); knopf?.style.removeProperty('--farbe'); } continue; }
    b.dataset.ctlFarbe = f.schluessel;
    knopf?.style.setProperty('--farbe', f.led);   // the arc of the knob
    const s = b.closest?.('.rw-sektion, .rl-sektion, .rl-band, .ll-sektion, .tk-sektion'), faellt = getrieben(nr) === undefined;
    if (s && (s.dataset.ctlBox === undefined || (nurGrund.has(s) && !faellt))) {
      s.dataset.ctlBox = '1'; s.style.setProperty('--ctl-led', f.led); s.style.setProperty('--ctl-ledtext', f.text);
      if (faellt) nurGrund.add(s); else nurGrund.delete(s);
    }
  }
  for (const h of wurzel?.querySelectorAll?.('.rl-griff[data-griff], .rl-kante[data-kante]') ?? []) {   // the EQ handles of the band graph
    const f = farbeVon(nrVon(h, h.dataset.griff !== undefined ? 'griff' : 'kante'));
    if (f === undefined) { if (h.dataset.ctlFarbe !== undefined) { h.removeAttribute('data-ctl-farbe'); h.style.removeProperty('--ctl-led'); } continue; }
    h.dataset.ctlFarbe = f.schluessel; h.style.setProperty('--ctl-led', f.led);
  }
}

/** Every housing on the page (`.rw-gehaeuse`, `.ll-gehaeuse`, `.tg-gehaeuse`, each with `data-ctl-basis`); called by learn_view.js with every learn update (the controller moved to another program or track). */
export function faerbeGehaeuseAlle(zuordnungen = lernen?.zuordnungen ?? [], wurzel = document) {
  for (const g of wurzel?.querySelectorAll?.('.rw-gehaeuse, .ll-gehaeuse, .tg-gehaeuse') ?? []) faerbeGehaeuse(g, g.dataset.ctlBasis ?? '', zuordnungen);
}
beiGrundfarben(() => faerbeGehaeuseAlle());   // the colours of a panel arrived: paint the housings that have been waiting for them
beiGehaeuse((g) => faerbeGehaeuse(g, g.dataset.ctlBasis ?? ''));   // a housing built its knob boxes (after the colours arrived, or from a cached panel): paint that housing
// the housing reports that it found its track (or lost it): it paints once at once, without waiting for the next learn update
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('ctl-gehaeuse', (e) => { const g = e.target; if (g?.dataset) faerbeGehaeuse(g, g.dataset.ctlBasis ?? ''); });
}
