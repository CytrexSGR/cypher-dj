// INSTRUMENTS area: one tab per instrument channel, below it the graph picker and the front panel (or the sliders) of the chosen one.
// Pure markup here; app.js supplies the knob binding (bindeBkKnobs), the picker fill (zeigeGraphWahl) and the loaded graphs (graphVon).
import { htmlText } from './effects.js';
import { deviceShort, deviceTip } from './device_names.js';
import { geraeteknopfHtml } from './panel_kopf.js';
import { containerName, stromAbgriff, stromVonKanal } from './kanaele.js';
import { reiterZiel } from './bedien/reiter_tasten.js';
import { createScope } from './scope/view.js';
import { createWave } from './scope/wave.js';

/** Whether a learn path (<channel>/bk/<n>) belongs to channel k. */
export const lernPfadVon = (pfad, k) => typeof pfad === 'string' && pfad.startsWith(`${k}/bk/`);
/** Tab label of an instrument channel: the container letter, or I<n> for stream n. */
export const instrumentLabel = (k) => containerName(k) ?? (stromVonKanal(k) ? `I${stromVonKanal(k)}` : k);

/** The body classes of the device page (the INSTRUMENTS element enlarged as a fixed layer): none while closed. PRODUCTION adds its own class because the narrow
 *  production browser hides the children of a collapsed library (panel.css lifts that for the open page). */
export function geraeteseiteKlasse(an, produktion) {
  return an ? (produktion ? ['geraeteseite', 'geraeteseite-produktion'] : ['geraeteseite']) : [];
}

/** The point the oscilloscope of an instrument channel listens to: the raw stream, or the strip tap of the place; null: a channel without one. */
export function instrumentTap(k) {
  const s = stromVonKanal(k);
  if (s !== null) return { tap: stromAbgriff(s), label:`STREAM ${s} · THE INSTRUMENT, BEFORE THE CHANNEL STRIP` };
  const place = containerName(k);
  return place !== null && k.split('/').length === 2 ? { tap: k, label: `PLACE ${place} · AFTER THE CHANNEL STRIP, BEFORE THE FADER` } : null;
}

/** kanaele = instrument channels in order, gewaehlt = chosen channel, geladen = channel -> loaded graph name (the tab shows its short title, the tooltip title
 *  and file name), hosts = channel -> host name shown while no graph is loaded (erz/2, erz/3). */
export function instrumentReiterHtml(kanaele, gewaehlt, geladen = {}, hosts = {}, geraeteseite = false) {
  const tabs = kanaele.map((k) => {
    const an = k === gewaehlt;
    const tip = geladen[k] ? ` title="${htmlText(deviceTip(geladen[k]))}"` : '';
    return `<button type="button" role="tab" tabindex="${an ? 0 : -1}" class="chip chip-tab${an ? ' an' : ''}" data-instrument="${htmlText(k)}" aria-selected="${an}"${tip}>${htmlText(instrumentLabel(k))} · ${geladen[k] ? htmlText(deviceShort(geladen[k])) : hosts[k] ? htmlText(hosts[k]) : 'empty'}</button>`;
  }).join('');
  // while the device page is open the strip carries its closer: the page has an exit whatever the body shows (no plate, sliders, empty channel, host text)
  return `<div class="instrument-reiter chip-gruppe chip-reiter" role="tablist" aria-label="Instrument channels">${tabs}${geraeteseite ? geraeteknopfHtml(true) : ''}</div>`
    + `<div class="instrument-koerper" data-kanal="${htmlText(gewaehlt)}"><div class="graphplatz" data-graphplatz="${htmlText(gewaehlt)}"></div>`
    // the live picture of the chosen stream, on the open device page only
    + `${geraeteseite ? `<div class="instrument-scope" data-scope="${htmlText(gewaehlt)}"></div>` : ''}<div class="bkliste"></div></div>`;
}

/** ctx = { kanaele, graphVon, hostNameVon?(k), bindeKnobs(d, k), zeigeGraphWahl(), beiWechsel?(alt, neu), beiReiter?(k) (a click on the tab that is chosen already), beiBedienung?(k) (a knob of the panel pressed), wurzel?, dokument?, speicher? }. Returns { baue, neuBauen, aktualisiere, gewaehlt, waehle }.
 *  neuBauen() rebuilds at once, or after pointerup when a pointer is down inside the area (no teardown under a pointer capture). */
export function bindeInstrumente(ctx) {
  const wurzel = ctx.wurzel ?? document.querySelector('#instrumente');
  const dok = ctx.dokument ?? document;
  const speicher = ctx.speicher === undefined ? (() => { try { return localStorage; } catch { return null; } })() : ctx.speicher;
  let gewaehlt = ctx.kanaele[0];
  try { const s = speicher?.getItem('djk-instrument'); if (s && ctx.kanaele.includes(s)) gewaehlt = s; } catch { /* without storage: first channel */ }
  let gedrueckt = false, offen = false, scope = null, wave = null;
  const geladen = () => Object.fromEntries(ctx.kanaele.map((k) => [k, ctx.graphVon(k)?.name]).filter(([, n]) => n));
  function baue() {
    wurzel.innerHTML = instrumentReiterHtml(ctx.kanaele, gewaehlt, geladen(), Object.fromEntries(ctx.kanaele.map((k) => [k, ctx.hostNameVon?.(k)]).filter(([, n]) => n)), !!ctx.geraeteseite?.());
    const d = wurzel.querySelector('.instrument-koerper');
    scope?.destroy(); scope = null;
    wave?.destroy(); wave = null;
    const slot = ctx.geraeteseite?.() ? wurzel.querySelector('.instrument-scope') : null;
    if (typeof slot?.append === 'function') {
      const at = instrumentTap(gewaehlt);
      if (at) wave = createWave(slot, { tap: at.tap, label: at.label, front: true });
      scope = createScope(slot, { large: true }); scope.set(gewaehlt);
    }
    if (d) ctx.bindeKnobs(d, gewaehlt);
    ctx.zeigeGraphWahl();
  }
  function neuBauen() { if (gedrueckt) offen = true; else baue(); }
  function waehle(k) {
    if (!ctx.kanaele.includes(k)) return;
    const alt = gewaehlt;
    gewaehlt = k;
    if (alt !== k) ctx.beiWechsel?.(alt, k);
    try { speicher?.setItem('djk-instrument', k); } catch { /* without storage: only now */ }
    neuBauen();
  }
  // Only a gesture that starts inside the knob area (.bkliste) is guarded. A native select popup swallows its pointerup, so a press on a picker must never set
  // the flag. A select's change also releases it. blur/focusout do not: the flag is knob-only now, and a knob drag that starts while a select still has focus
  // fires focusout right after its pointerdown.
  const frei = () => { gedrueckt = false; if (offen) { offen = false; baue(); } };
  wurzel.addEventListener('pointerdown', (e) => { if (e?.target?.closest?.('.bkliste')) gedrueckt = true; });
  dok.addEventListener('pointerup', frei);
  dok.addEventListener('pointercancel', frei);
  wurzel.addEventListener('change', (e) => { if (e?.target?.closest?.('select')) frei(); });
  wurzel.addEventListener('click', (e) => { const t = e.target.closest?.('[data-instrument]'); if (t) { const schon = t.dataset.instrument === gewaehlt; waehle(t.dataset.instrument); if (schon) ctx.beiReiter?.(t.dataset.instrument); } });   // beiReiter: only the tab that is chosen already (a change reports through beiWechsel; both would send twice)
  // the tab strip is markup, not a chipGruppe: it answers the keys of the tab master (bedien/reiter_tasten.js), one tab stop (the chosen tab), the focus follows the rebuild
  wurzel.addEventListener('keydown', (e) => {
    const t = e?.target?.closest?.('[data-instrument]');
    if (!t) return;
    const tabs = [...wurzel.querySelectorAll('.instrument-reiter [data-instrument]')], ziel = reiterZiel(e.key, tabs.indexOf(t), tabs.length);
    if (ziel === undefined) return;
    e.preventDefault?.();
    waehle(tabs[ziel].dataset.instrument);
    if (!offen) wurzel.querySelector('.instrument-reiter [aria-selected="true"]')?.focus?.();
  });
  wurzel.addEventListener('pointerdown', (e) => { if (e?.target?.closest?.('.bkliste')) ctx.beiBedienung?.(gewaehlt); });   // a knob of the panel in your hand: its channel is in front
  return { baue, neuBauen, waehle, gewaehlt: () => gewaehlt, aktualisiere: () => wurzel.querySelector('.bkliste')?._fp?.aktualisiere() };
}
