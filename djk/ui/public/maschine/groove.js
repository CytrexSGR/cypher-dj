// GROOVE at the end of the LIFE row of a machine: which feel lies over the hats and percussion (a factory groove, the feel of one track of this
// machine, or what the DRUM PATTERN menu lifted from a loop) and how much of it. The patterns and the kick stay as written; 0 = the original.
import { el } from '../page_state.js';
import { knopf as drehknopf } from '../session/strip.js';
import { gesteEnde } from './write.js';

/** The factory grooves, the names of project/groove.ts GROOVES. */
export const FACTORY = ['straight', 'light-swing', 'shuffle', 'pushed-hats', 'late-clap', 'rolling-conga', 'broken-2step', 'dub-steppers'];
const KNOB_STEP = 5;
const words = (name) => name.replaceAll('-', ' ');

const option = (value, text) => { const o = el('option', '', text); o.value = value; return o; };

/** Builds the control. `opt.sende(path, data)` is the write chain of the place. Returns `{knoten, zeichne(ansicht)}`. */
export function baueGroove(platz, opt = {}) {
  const root = el('div', 'ma-groove');
  const pick = el('select', 'ma-groove-pick');
  pick.title = 'GROOVE: the feel on hats and percussion; the kick and the written pattern stay as they are';
  pick.setAttribute('aria-label', 'Groove');
  let setting = null, turned = null, built = '';
  const write = (groove) => opt.sende?.('/maschine/befehle', { platz, label: 'Groove', befehle: [{ befehl: 'maschine_aendern', platz, groove }] });
  const flush = () => {
    if (turned === null) return;
    const amount = turned;
    turned = null;
    if (amount !== (setting?.amount ?? 0)) write({ amount });
  };
  const readout = el('span', 'ma-groove-value', '0%');
  const text = el('span', 'ma-life-text');
  text.append(el('span', '', 'GROOVE'), readout);
  const knob = drehknopf(0, (v) => { turned = Math.round(v); readout.textContent = `${turned}%`; }, {
    klasse: 'knopf ma-knopf ma-life-knob', label: 'GROOVE', min: 0, max: 100, neutral: 0, schritt: KNOB_STEP, rund: 1,
    titel: 'GROOVE amount, 0 = plays as written (double click: 0)',
    beiDoppelklick: () => { knob.setze(0); turned = 0; flush(); },
  });
  gesteEnde(knob.knoten, flush);
  pick.addEventListener('change', () => {
    const v = pick.value;
    pick.blur?.();   // the pad and arrow keys of the page go on to the machine
    if (v === '') write(null);
    else if (v.startsWith('track:')) write({ from: v.slice(6) });
    else if (FACTORY.includes(v)) write({ name: v });
  });
  root.append(knob.knoten, text, pick);   // knob and word first, like LIFE

  function zeichne(a) {
    setting = a?.groove ?? null;
    const tracks = (a?.spuren ?? []).filter((s) => s.spur_id);
    const own = setting && !FACTORY.includes(setting.name) ? setting.name : null;
    const want = JSON.stringify([tracks.map((s) => [s.spur_id, s.name]), own]);
    if (want !== built) {
      built = want;
      const from = el('optgroup', '');
      from.label = 'feel of a track';
      from.append(...tracks.map((s) => option(`track:${s.spur_id}`, s.label ?? s.name ?? `T${s.nr}`)));
      pick.replaceChildren(option('', 'no groove'), ...FACTORY.map((n) => option(n, words(n))), ...(own ? [option(own, own)] : []), from);
    }
    pick.value = setting?.name ?? '';
    if (!knob.gegriffen() && turned === null) { knob.setze(setting?.amount ?? 0); readout.textContent = `${setting?.amount ?? 0}%`; }
    root.classList.toggle('an', (setting?.amount ?? 0) > 0);
  }
  return { knoten: root, zeichne };
}
