// The MIDI FX section of an instrument track (wave 23 M1): a collapsible section titled MIDI FX below the device, closed by default, with a mark on the head
// while a stage is on. It carries the strip of midi_stufe_operation.js unchanged. Mounted where the instrument of a track is edited: the instrument window of the
// dock (dock/window.js) and the device window (device_window.js). `ctx` needs `st.projekt` (live) and `aendere(label, befehle)`.
import { bindeMidiStufe } from './midi_stufe_operation.js';
import { MIDI_STUFE_TEXT as T, kannMidiStufe, midiFxMarke } from './midi_stufe.js';

export const MIDI_FX_TEXT = {
  titel: T.titel,
  zeigen: 'Show the MIDI FX of this track: arpeggiator, chord, scale, velocity, chance, groove',
  verbergen: 'Hide the MIDI FX of this track',
};

/** Builds the section. Returns { el, zeige(spur | null), aktualisiere(), offen() }: zeige(spur) shows it for an instrument track and hides it otherwise. */
export function baueMidiFxAbschnitt(ctx, opt = {}) {
  const d = opt.dokument ?? globalThis.document;
  const el = (tag, cls, text) => { const e = d.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const wurzel = el('section', 'w-mfx');
  const kopf = el('button', 'w-mfx-kopf'), pfeil = el('span', 'w-mfx-pfeil', '▸'), marke = el('span', 'w-mfx-marke');
  kopf.type = 'button';
  kopf.append(pfeil, el('b', 'w-mfx-titel', MIDI_FX_TEXT.titel), marke);
  const koerper = el('div', 'w-mfx-koerper'), streifenWurzel = el('div', 'p-midistufe');
  koerper.append(streifenWurzel);
  wurzel.append(kopf, koerper);
  const streifen = bindeMidiStufe(ctx, streifenWurzel, { dokument: d });
  let offen = opt.offen === true, spurId = null;

  const spurJetzt = () => (spurId === null ? null : ctx.st?.projekt?.spuren?.find((x) => x.id === spurId) ?? null);
  const zeigeAlles = () => {
    const s = spurJetzt();
    if (!s || !kannMidiStufe(s)) { wurzel.hidden = true; streifen.zeige(null); return; }
    wurzel.hidden = false;
    const m = midiFxMarke(s);
    marke.hidden = m.text === ''; marke.textContent = m.text;
    marke.classList.toggle('an', m.art === 'an'); marke.classList.toggle('aus', m.art === 'aus');
    koerper.hidden = !offen; wurzel.dataset.offen = offen ? 'ja' : 'nein';
    kopf.setAttribute('aria-expanded', String(offen)); kopf.title = offen ? MIDI_FX_TEXT.verbergen : MIDI_FX_TEXT.zeigen;
    pfeil.textContent = offen ? '▾' : '▸';
    streifen.zeige(s);
  };
  kopf.addEventListener('click', () => { offen = !offen; zeigeAlles(); });
  return {
    el: wurzel,
    zeige(spur) { spurId = spur?.id ?? null; zeigeAlles(); },
    aktualisiere: zeigeAlles,
    offen: () => offen,
  };
}
