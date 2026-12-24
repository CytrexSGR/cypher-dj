// The instrument part of an input place (spec 2026-12-23 3.2; plan slices 3 and 4): RUN, how early the studio sends to the instrument with - and +, ALIGN
// (the studio measures it), and for an instrument set up without one the MIDI cable. What it shows comes from GET /lage (`inputs[].instrument`); what a press
// answers is said in one line. Routes: POST /instrument/run, /lead, /align and /geraete/midi_out.
import { el, zustand } from './page_state.js';

// loaded at the press: plaetze_ansicht draws the places with this file, and it needs a page (the tests import this file without one)
const readPlaces = async () => (await import('./slots_view.js')).holeLage();

export const LISTENING_TEXT = 'Listening to the instrument, about ten seconds …';
const STEP_MS = 1, LEAD_MS_MAX = 500;
const short = (port) => port.replace(/^Midi-Bridge:/, '').replace(/\s*\((playback|capture)\)$/, '');

/** What the place says about an instrument of /lage: the lead in words, and one line when there is something to say. */
export function instrumentText(i) {
  const lead = i.lead_ms === null ? '– ms' : `${i.lead_ms} ms early`;
  const note = i.run === 'waiting' ? 'Starts on the next bar one.' : i.outdated ? 'Measured at another block size: press ALIGN again.'
    : i.lead_ms === null ? 'Put a hit on step 1, stop the instrument, then press ALIGN once: the studio measures how early to send.' : '';
  return { lead, note };
}

const parts = new WeakMap();   // the body of a place -> its nodes and what the last press answered
const key = (klasse, text, label) => {
  const b = el('button', klasse, text);
  b.setAttribute('type', 'button');
  if (label) b.setAttribute('aria-label', label);
  return b;
};

async function post(p, weg, body) {
  const r = await fetch(weg, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.text ?? j.fehler ?? `HTTP ${r.status}`);
  return j;
}
// one press: the answer of the studio in the line, then the places are read again
async function press(p, weg, body, busy = '') {
  if (p.busy) return;
  p.busy = true;
  p.said = busy;
  draw(p);
  try { await post(p, weg, body); p.said = ''; } catch (e) { p.said = e.message; }
  p.busy = false;
  await readPlaces();
  draw(p);
}

async function fillCables(p) {
  p.cables = 'loading';
  try {
    const r = await fetch('/geraete');
    const j = await r.json();
    const list = j.quellen?.midi_out ?? [];
    p.cable.textContent = '';
    const first = el('option', '', list.length ? 'MIDI cable to this instrument: choose …' : 'No MIDI socket found');
    first.value = '';
    p.cable.append(first);
    for (const m of list) {
      const o = el('option', '', short(m.port));
      o.value = m.port;
      p.cable.append(o);
    }
    p.cables = 'loaded';
  } catch { p.cables = ''; }
}

function build(k, n) {
  const box = el('div', 'in-instrument');
  const keys = el('div', 'in-instrument-keys');
  const run = key('tb in-run', 'RUN'), align = key('tb in-align', 'ALIGN');
  const lead = el('span', 'in-lead');
  const minus = key('tb tb-klein in-lead-minus', '−', 'Send 1 ms later'), plus = key('tb tb-klein in-lead-plus', '+', 'Send 1 ms earlier');
  const value = el('span', 'in-lead-wert');
  lead.append(minus, value, plus);
  keys.append(run, align, lead);
  const cable = el('select', 'in-cable');
  cable.setAttribute('aria-label', 'MIDI cable to this instrument');
  const note = el('p', 'in-instrument-note');
  note.setAttribute('role', 'status');
  box.append(keys, cable, note);
  k.append(box);
  const p = { n, box, keys, run, align, minus, plus, value, cable, note, entry: null, device: '', said: '', busy: false, cables: '' };
  run.addEventListener('click', () => press(p, '/instrument/run', { platz: n, an: p.entry?.instrument?.run === 'stopped' }));
  align.addEventListener('click', () => press(p, '/instrument/align', { platz: n }, LISTENING_TEXT));
  for (const [b, step] of [[minus, -STEP_MS], [plus, STEP_MS]]) {
    b.addEventListener('click', () => {
      const ms = Math.round(Math.min(LEAD_MS_MAX, Math.max(0, (p.entry?.instrument?.lead_ms ?? 0) + step)) * 10) / 10;
      press(p, '/instrument/lead', { platz: n, ms });
    });
  }
  cable.addEventListener('change', () => { if (cable.value && p.entry?.pair) press(p, '/geraete/midi_out', { k: p.entry.pair, to: cable.value }); });
  parts.set(k, p);
  return p;
}

function draw(p) {
  const e = p.entry, i = e?.instrument;
  const missing = !i && e?.kind === 'instrument' && e.pair !== null;   // set up without a cable
  p.box.hidden = !i && !missing;
  p.keys.hidden = !i;
  p.cable.hidden = !missing;
  if (missing && p.cables === '') fillCables(p);
  if (!missing) p.cables = '';
  const words = i ? instrumentText(i) : { lead: '', note: '' };
  p.value.textContent = words.lead;
  const on = !!i && i.run !== 'stopped';
  p.run.setAttribute('aria-pressed', String(on));
  p.run.classList.toggle('an', on);
  for (const b of [p.run, p.align, p.minus, p.plus, p.cable]) b.disabled = p.busy;
  p.note.textContent = p.said || words.note;
  p.note.hidden = p.note.textContent === '';
}

/** Draws the instrument part of the body `k` of place `n` from the entry of /lage for that place (undefined: none). */
export function zeichneInstrument(k, n) {
  const p = parts.get(k) ?? build(k, n);
  const e = (zustand.inputs ?? []).find((x) => x.platz === n) ?? null;
  if ((e?.device ?? '') !== p.device) { p.device = e?.device ?? ''; p.said = ''; p.cables = ''; }   // another device: nothing of the old one stays
  // what a press answered was about the run and the link of that moment
  const stand = `${e?.instrument?.run}/${typeof e?.pair === 'number' && typeof zustand.einMaske === 'number' ? (zustand.einMaske >> (e.pair - 1)) & 1 : ''}`;
  if (stand !== p.stand) { p.stand = stand; if (!p.busy) p.said = ''; }
  p.entry = e;
  draw(p);
}
