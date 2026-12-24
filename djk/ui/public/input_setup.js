// Setting up an audio input once (spec 2026-12-23 3.1, plan slice 2): the dialog behind "New device" in the INPUT choice of a place head. Three choices: what
// it is, where it arrives (every free input with its running level; the one that moves is picked already) and save, with a name that is filled in. A switch
// in the wrong position shows in the level and is named. The levels are asked only while the dialog is open (POST /geraete/lauschen). The inputs of the
// studio's card and the sockets an instrument can hang on are shown; the rest is folded behind "other inputs" and "other sockets", and the inputs there are
// listened to only while unfolded.
import { el, melde } from './page_state.js';

export const KIND_CHOICES = Object.freeze([['turntable', 'Turntable'], ['instrument', 'Synth or drum machine'], ['mic', 'Microphone'], ['guitar', 'Guitar'],
  ['line', 'Something else']]);
const HEARD_DB = -65;   // above the noise of the converters (about -92 dB on the S8)
const CLIP_DB = -0.5, QUIET_DB = -34, LOUDER_DB = 6, ASK_MS = 150;
// the bar reaches lower than a channel meter: a weak signal on the wrong switch has to show
const BAR_FLOOR_DB = -72;
const barWidth = (db) => Math.max(0, Math.min(100, Math.round((1 - db / BAR_FLOOR_DB) * 100)));
export const FULL_TEXT = 'Every input of the studio carries a device: forget one to set this one up.';
export const THRU_TEXT = 'Heard twice later? Light the TRAKTOR button of that channel on the S8: it turns the direct way off.';
export const NONE_TEXT ='The sound card shows no free input. If nothing is listed at all, start the studio again while nothing else plays on the card.';
export const NO_CABLE_TEXT = 'No MIDI socket found: the instrument is heard, but the studio cannot start it.';
export const NO_SOCKET_TEXT = 'No MIDI socket for an instrument found: it is heard, but the studio cannot start it. Controllers and software ports are under “other sockets”.';
export const SHARE_TEXT = 'Every MIDI socket left carries an instrument: pick one marked “in use” to share it over a MIDI Thru box, or save without a cable.';
export const ELSEWHERE_TEXT = 'On another card, such as a USB microphone? Open “other inputs”.';
export const MOVES_TEXT = 'Click the input whose bar moves.';
export const twinText = (card) => `Two sound cards are called “${card}”: the studio cannot tell them apart and offers neither. Unplug one.`;

const RESTART = 'If it is, start the studio again while nothing else plays on it.';
export const noCardText = (s8) => `No sound card input found. Is ${s8 ? 'the S8' : 'the sound card'} plugged in and switched on? ${RESTART}`;
/** The card of the studio has no input, but other cards do: `listed` whether their rows are unfolded. */
export function otherCardsText(s8, listed) {
  const what = s8 ? `The S8 offers no input: is it plugged in and switched on? ${RESTART}` : 'The card the studio plays on offers no input.';
  return `${what} ${listed ? 'The inputs listed are on other cards.' : 'Inputs of other cards are under “other inputs”.'}`;
}

/** The input a device arrives on: the loudest one that is more than noise; the current pick stays while no other is clearly louder. An input that may be a room
 *  microphone or a headset (`auto` false, the page server says which) is never picked by itself. */
export function movingInput(inputs, current) {
  const heard = inputs.filter((i) => i.auto !== false && i.max_db > HEARD_DB);
  const best = heard.reduce((a, b) => (b.max_db > (a?.max_db ?? -Infinity) ? b : a), null);
  const kept = heard.find((i) => i.id === current);
  if (kept && best.max_db - kept.max_db <= LOUDER_DB) return current;
  return best?.id ?? (inputs.some((i) => i.id === current) ? current : null);
}

/** What the level of the picked input says about the cabling, or null: {text, warn}. kind null: the kind is not chosen yet. */
export function signalHint({ kind, s8, max_db }) {
  const warn = (text) => ({ text, warn: true });
  if (max_db >= CLIP_DB) {
    if (kind === 'mic') return warn('Distorting: turn the microphone down.');
    if (kind === 'guitar' || !s8) return warn('Distorting: turn it down.');
    return warn('Distorting: set the switch on the back of the S8 to LN.');
  }
  if (max_db <= HEARD_DB) {
    return { text: `Nothing yet: make a sound on the device.${s8 ? ' Also light the TRAKTOR button of its channel on the S8.' : ''}`, warn: false };
  }
  if (kind === 'turntable' && max_db < QUIET_DB) return warn(s8 ? 'Very quiet: check the PH switch on the back of the S8.' : 'Very quiet: a turntable needs a phono input.');
  return null;
}

const post = async (weg, body) => {
  const r = await fetch(weg, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.text ?? j.fehler ?? `HTTP ${r.status}`);
  return j;
};
const button = (klasse, text) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); return b; };
const step = (text) => el('h3', 'in-setup-step', text);

/** Opens the dialog for the place with the letter `place`; `onDone({device, pair})` puts the new device on it. */
export function openInputSetup({ place, onDone }) {
  const dialog = el('dialog', 'in-setup');
  dialog.setAttribute('aria-label', `New device on place ${place}`);
  let kind = null, picked = null, byHand = false, named = false, state = null, timer = 0, open = true, saving = false, failed = '';

  const kinds = el('div', 'chip-gruppe in-setup-kinds');
  for (const [id, words] of KIND_CHOICES) {
    const b = button('chip', words);
    b.dataset.kind = id;
    b.addEventListener('click', () => { kind = id; draw(); });
    kinds.append(b);
  }
  // an instrument also needs its MIDI cable (the S8's output is chosen already) and channel
  const cableStep = step('3 · MIDI cable');
  cableStep.classList.add('in-setup-cable-step');
  const cables = el('div', 'chip-gruppe in-setup-cables');
  const channel = el('select', 'in-setup-channel');
  channel.setAttribute('aria-label', 'MIDI channel');
  for (let c = 1; c <= 16; c++) { const o = el('option', '', `channel ${c}`); o.value = String(c); channel.append(o); }
  const noCable = el('p', 'in-setup-nocable', NO_CABLE_TEXT);
  // the two folds: `more.show(n)` names how many are behind it and hides itself at none
  const unfolded = { inputs: false, sockets: false };
  function fold(what) {
    const b = button('in-setup-more', '');
    b.dataset.more = what;
    b.addEventListener('click', () => { unfolded[what] = !unfolded[what]; draw(); });
    b.show = (n) => { b.hidden = n === 0; b.textContent = `${unfolded[what] ? 'hide ' : ''}other ${what} (${n})`; b.setAttribute('aria-expanded', String(unfolded[what])); };
    return b;
  }
  const moreInputs = fold('inputs'), moreSockets = fold('sockets');
  const cableRow = el('div', 'in-setup-cablerow');
  cableRow.append(cables, moreSockets, channel);
  const nameStep = step('3 · Name');
  let cable = null, cableByHand = false, cableKey = '';
  function drawCables(list) {
    const rest = (c) => c.socket === false;
    const k = JSON.stringify(list.map((c) => [c.to, c.label, rest(c), !!c.in_use, !!c.full]));
    if (k !== cableKey) {
      cableKey = k;
      cables.textContent = '';
      for (const c of [...list].sort((a, b) => rest(a) - rest(b))) {
        const b = button('chip', c.in_use ? `${c.label} · in use` : c.label);
        b.dataset.cable = c.to;
        b.disabled = !!c.full;
        if (c.full) b.title = 'Both MIDI outputs of the studio carry another cable.';
        b.addEventListener('click', () => { cable = c.to; cableByHand = true; draw(); });
        cables.append(b);
      }
    }
    if (!cableByHand || !list.some((c) => c.to === cable && !c.full)) { cableByHand = false; cable = list.find((c) => c.preset)?.to ?? null; }
    const folded = new Set(list.filter(rest).map((c) => c.to));
    for (const b of cables.children) {
      const on = b.dataset.cable === cable;
      b.classList.toggle('an', on);
      b.setAttribute('aria-pressed', String(on));
      b.hidden = folded.has(b.dataset.cable) && !unfolded.sockets && !on;
    }
    moreSockets.show(folded.size);
  }
  const list = el('div', 'in-setup-inputs'), others = el('div', 'in-setup-inputs in-setup-others');
  const none = el('p', 'in-setup-none');
  const hint = el('p', 'in-setup-hint');
  hint.setAttribute('role', 'status');
  const thru = el('p', 'in-setup-thru', THRU_TEXT);
  const name = el('input', 'in-setup-name');
  name.setAttribute('aria-label', 'Name of the device');
  name.setAttribute('maxlength', '40');
  name.addEventListener('input', () => { named = name.value.trim() !== ''; draw(); });
  const full = el('p', 'in-setup-full', FULL_TEXT);
  const save = button('tb in-setup-save', `SAVE AND PUT ON ${place}`);
  const cancel = button('tb in-setup-cancel', 'CANCEL');
  const known = el('div', 'in-setup-known');
  const keys = el('div', 'in-setup-keys');
  keys.append(save, cancel);
  // two columns where the window is wide enough, so that the dialog needs no scrolling
  const left = el('div', 'in-setup-col'), right = el('div', 'in-setup-col'), columns = el('div', 'in-setup-cols');
  left.append(step('1 · What is it?'), kinds, step('2 · Make a sound. Where does it arrive?'), list, moreInputs, others, none, hint, thru);
  right.append(cableStep, cableRow, noCable, nameStep, name, full, known);
  columns.append(left, right);
  dialog.append(el('h2', '', `New device on place ${place}`), columns, keys);

  const rows = new Map();
  function row(i) {
    const b = button('in-setup-input', '');
    b.dataset.input = i.id;
    const meter = el('div', 'meter waagrecht einfarbig');
    meter.append(el('i'));
    // the channel numbers stand beside the name and are never cut off; the full name is the tooltip
    b.title = [i.label, i.pair].filter(Boolean).join(', ');
    b.append(el('span', 'in-setup-label', i.label), el('small', 'in-setup-pair', i.pair ?? ''), meter);
    b.addEventListener('click', () => { picked = i.id; byHand = true; draw(); });
    rows.set(i.id, b);
    return b;
  }
  // the rows stand in the order of the answer, also one that comes back; only a row that is out of place is moved, so a click on the others is not lost
  function order(box, inputs) {
    inputs.forEach((i, n) => { const b = rows.get(i.id); if (box.children[n] !== b) box.insertBefore(b, box.children[n] ?? null); });
  }
  let knownKey = '';
  function drawKnown(devices) {
    const key = JSON.stringify(devices);
    if (key === knownKey) return;
    knownKey = key;
    known.textContent = '';
    if (!devices.length) return;
    known.append(step('Set up already'));
    for (const d of devices) {
      const line = el('div', 'in-setup-device'), b = button('tb tb-klein', 'FORGET');
      b.dataset.forget = String(d.k);
      b.setAttribute('aria-label', `Forget ${d.name}`);
      b.addEventListener('click', async () => {
        try { await post('/geraete/eingang', { k: d.k, profil: null }); } catch (e) { melde(`${d.name}: ${e.message}`, true); }
      });
      line.append(el('span', '', d.name), b);
      known.append(line);
    }
  }
  function draw() {
    for (const b of kinds.children) { const an = b.dataset.kind === kind; b.classList.toggle('an', an); b.setAttribute('aria-pressed', String(an)); }
    const inputs = (state?.inputs ?? []).filter((i) => !i.other || unfolded.inputs);
    const folded = unfolded.inputs ? 0 : (state?.other_inputs ?? 0);
    moreInputs.show(state?.other_inputs ?? 0);
    others.hidden = !unfolded.inputs;
    // a pick by hand holds while its row is there: folded away, the automatic goes on
    if (byHand && !inputs.some((i) => i.id === picked)) byHand = false;
    if (!byHand) picked = movingInput(inputs, picked);
    for (const [id, b] of rows) if (!inputs.some((i) => i.id === id)) { b.remove(); rows.delete(id); }
    for (const i of inputs) {
      const b = rows.get(i.id) ?? row(i);
      b.querySelector('.meter > i').style.width = `${barWidth(i.now_db)}%`;
      b.setAttribute('aria-pressed', String(i.id === picked));
    }
    order(list, inputs.filter((i) => !i.other));
    order(others, inputs.filter((i) => i.other));
    const twins = state?.twins ?? [];
    let missing = '';
    if (state?.card_missing) missing = state.other_inputs ? otherCardsText(state.master_s8, unfolded.inputs) : noCardText(state.master_s8);
    else if (state && !inputs.length && !twins.length) missing = NONE_TEXT;
    none.textContent = failed || [...twins.map(twinText), missing].filter(Boolean).join(' ');
    none.hidden = none.textContent === '';
    const chosen = inputs.find((i) => i.id === picked);
    const quiet = !chosen || chosen.max_db <= HEARD_DB;
    let h = null;
    if (quiet && inputs.some((i) => i.max_db > HEARD_DB)) h = { text: MOVES_TEXT, warn: false };
    else if (inputs.length) {
      h = signalHint({ kind, s8: chosen ? chosen.s8 : inputs.some((i) => i.s8), max_db: chosen?.max_db ?? -200 });
      if (quiet && folded && h) h = { ...h, text: `${h.text} ${ELSEWHERE_TEXT}` };
    }
    hint.textContent = h?.text ?? '';
    hint.classList.toggle('warn', !!h?.warn);
    thru.hidden = !chosen?.s8;   // only the S8 passes an input straight to its own outputs
    const instrument = kind === 'instrument', sockets = state?.cables ?? [];
    drawCables(sockets);
    cableStep.hidden = !instrument;
    cableRow.hidden = !instrument || !sockets.length;
    // an instrument that would be saved without a cable is said, with the reason
    noCable.hidden = !instrument || !state || cable !== null;
    if (!sockets.length) noCable.textContent = NO_CABLE_TEXT;
    else noCable.textContent = sockets.some((c) => c.socket !== false) ? SHARE_TEXT : NO_SOCKET_TEXT;
    nameStep.textContent = instrument ? '4 · Name' : '3 · Name';
    if (!named && kind && state) name.value = state.names[kind] ?? '';
    full.hidden = !state || state.slots > 0;
    save.disabled = saving || !kind || !chosen || !(state?.slots > 0);
    drawKnown(state?.devices ?? []);
  }
  async function ask() {
    if (!open) return;
    if (!document.hidden) {
      try { state = await post('/geraete/lauschen', { others: unfolded.inputs }); failed = ''; } catch (e) { failed = `The inputs could not be read: ${e.message}`; }
      if (!open) return;
      draw();
    }
    timer = setTimeout(ask, ASK_MS);
  }
  function close() {
    if (!open) return;
    open = false;
    clearTimeout(timer);
    dialog.close();
    dialog.remove();
  }
  cancel.addEventListener('click', close);
  dialog.addEventListener('close', close);   // Escape
  save.addEventListener('click', async () => {
    saving = true;
    draw();
    try {
      const j = await post('/geraete/neu', { input: picked, kind, ...(name.value.trim() ? { name: name.value.trim() } : {}),
        ...(kind === 'instrument' && cable ? { midi_to: cable, midi_channel: Number(channel.value) } : {}) });
      close();
      await onDone({ device: j.device, pair: j.k });
    } catch (e) { saving = false; melde(`New device: ${e.message}`, true); if (open) draw(); }
  });
  document.body.append(dialog);
  draw();
  dialog.showModal();
  ask();
}
