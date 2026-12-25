// Under the eight knobs of a hardware instrument (geraet art `external`): what only matters when something does not fit, folded until opened. Channel, transpose,
// offset in ms, program and bank sent with the pattern, and the controller numbers of the knobs. Every change is one spur_aendern with the whole device.
// Above it, always visible: one line when the track cannot be heard on this computer (not set up, no MIDI cable, its input on no place) or is not aligned,
// and one line that says where the sound comes back and that the track's own strip (fader, pan, inserts, sends) does not reach the hardware.
import { platzWort } from '../slots.js';

/** The controller numbers of k1..k8 unless the track names its own; = EXTERN_CC of project/external.ts (a page file cannot import the .ts; tests/external_instrument.test.mjs pins them). */
export const EXTERN_CC = [74, 71, 79, 5, 75, 91, 10, 7];

export const EXTERN_TEXT = {
  summary: 'MIDI',
  channel: 'Channel', channelAuto: 'as set up',
  transpose: 'Transpose', offset: 'Offset ms', program: 'Program', bank: 'Bank', none: 'none',
  offsetTitle: 'Negative plays earlier. On top of what ALIGN measured for this input.',
  programTitle: 'Program change (0 to 127) sent when the pattern starts to be heard. Empty: the instrument keeps its sound.',
  controllers: 'Controller numbers of the knobs (-1: none)',
  notSetUp: (name) => `${name} is not set up on this computer: the track is silent. INPUTS, new device.`,
  noCable: (name) => `${name} has no MIDI cable: the track is silent. INPUTS, choose its MIDI cable.`,
  noPlace: (name, k) => `${name} comes back on input ${k}, which is on no place: you will not hear it here. Put it on a place and press ALIGN.`,
  notAligned: (place) => `Press ALIGN on place ${place} once, so that it lands on the beat.`,
  onPlace: (place, k) => `Its sound comes back on place ${place} (input ${k}): set level, EQ and effects there.`,
  onTrack: (k) => `Its sound comes back on the audio track that monitors input ${k}: set level and effects there.`,
  somewhere: 'Set level, EQ and effects where its sound comes back.',
  strip: 'This track’s fader, pan, inserts and sends do not reach it.',
};

// The input assignment a hardware track plays: of the entries of this name the one that sits on a place, else the first with a MIDI cable.
function eingangVon(eingaenge, device) {
  if (!Array.isArray(eingaenge)) return null;
  const wired = eingaenge.filter((e) => e?.name === device && e.audio && e.midi_out);
  return wired.find((e) => e.plaetze?.length) ?? wired[0] ?? null;
}

// An audio track that lets input `k` through: monitor IN always, AUTO while it is armed.
const hoertSpur = (spuren, k) => (spuren ?? []).some((s) => {
  const a = s?.aufnahme;
  return a?.eingang?.art === 'extern' && a.eingang.paar === k && (a.monitor === 'ein' || (a.monitor === undefined && a.scharf === true));
});

/** What is wrong with the way to a hardware instrument on this computer, from `eingaenge` of GET /geraete and the tracks of the project; '' when nothing is. */
export function externHinweis(eingaenge, device, spuren) {
  if (!Array.isArray(eingaenge)) return '';
  if (!eingaenge.some((e) => e?.name === device && e.audio)) return EXTERN_TEXT.notSetUp(device);
  const e = eingangVon(eingaenge, device);
  if (!e) return EXTERN_TEXT.noCable(device);
  if (!Array.isArray(e.plaetze) || hoertSpur(spuren, e.k)) return '';   // without the list of places nothing is claimed
  if (!e.plaetze.length) return EXTERN_TEXT.noPlace(device, e.k);
  return e.lead ? '' : EXTERN_TEXT.notAligned(platzWort(e.plaetze[0]));
}

/** Where the sound of a hardware instrument comes back, and that the strip of the track does not reach it: true of every hardware track. */
export function externWeg(eingaenge, device, spuren) {
  const e = eingangVon(eingaenge, device);
  const where = e?.plaetze?.length ? EXTERN_TEXT.onPlace(platzWort(e.plaetze[0]), e.k)
    : e && hoertSpur(spuren, e.k) ? EXTERN_TEXT.onTrack(e.k) : EXTERN_TEXT.somewhere;
  return `${where} ${EXTERN_TEXT.strip}`;
}

/** The device with one option set or, for '' and null, removed (a fresh object). */
export function externMit(geraet, key, value) {
  const next = { ...geraet };
  if (value === '' || value === null || value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

const FIELDS = [
  { key: 'transpose', label: EXTERN_TEXT.transpose, min: -48, max: 48, step: 1, empty: '0' },
  { key: 'offset_ms', label: EXTERN_TEXT.offset, min: -50, max: 50, step: 0.5, empty: '0', title: EXTERN_TEXT.offsetTitle },
  { key: 'program', label: EXTERN_TEXT.program, min: 0, max: 127, step: 1, empty: EXTERN_TEXT.none, title: EXTERN_TEXT.programTitle },
  { key: 'bank', label: EXTERN_TEXT.bank, min: 0, max: 16383, step: 1, empty: EXTERN_TEXT.none },
];

let offen = false;   // the fold stays as the hand left it, also across a rebuild (another controller number builds the panel anew)

export function baueExternMidi(d, ctx, spurId) {
  const track = () => (ctx.st?.projekt?.spuren ?? []).find((s) => s.id === spurId && s.geraet?.art === 'external') ?? null;
  const el = (tag, cls, text) => { const e = d.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const node = el('div', 'fp-extern');
  const note = el('div', 'fp-extern-note'); note.hidden = true;   // no <p>: the window greys its paragraphs, this line has to stand out
  const way = el('div', 'fp-extern-way', externWeg(undefined, ''));
  const device = track()?.geraet.device;
  let inputs_ = null, gefragt = 0;   // the last answer of GET /geraete, and when it was asked
  const zeige = () => {
    const spuren = ctx.st?.projekt?.spuren;
    const text = externHinweis(inputs_, device, spuren);
    note.textContent = text; note.hidden = text === '';
    way.textContent = externWeg(inputs_, device, spuren);
  };
  const frage = () => {   // a place chosen or ALIGN pressed while the panel is open: asked again, at most every 2 s
    if (Date.now() - gefragt < 2000) return;
    gefragt = Date.now();
    Promise.resolve(ctx.holeGet?.('/geraete')).then((r) => { inputs_ = r?.j?.eingaenge ?? inputs_; zeige(); })
      .catch(() => { /* without the list nothing is claimed */ });
  };
  const fold = el('details', 'fp-extern-fold'); fold.open = offen;
  fold.addEventListener('toggle', () => { offen = fold.open; });
  fold.append(el('summary', '', EXTERN_TEXT.summary));
  const row = el('div', 'fp-extern-row'), ccRow = el('div', 'fp-extern-row');
  const inputs = [];   // {input, read(geraet)}

  const write = (change) => {
    const rechne = (p) => {
      const s = (p?.spuren ?? []).find((x) => x.id === spurId);
      if (!s || s.geraet?.art !== 'external') return null;
      return { label: `${s.name}: MIDI`, befehle: [{ befehl: 'spur_aendern', spur_id: spurId, geraet: change(s.geraet) }] };
    };
    if (typeof ctx.aendereAus === 'function') return ctx.aendereAus(rechne);
    const x = rechne(ctx.st?.projekt);
    return x ? ctx.aendere(x.label, x.befehle) : false;
  };
  const refresh = () => {
    const g = track()?.geraet;
    if (!g) return;
    for (const i of inputs) if (d.activeElement !== i.input) i.input.value = i.read(g);
    zeige();
    frage();
  };
  const field = (label, input, read, title, parent) => {
    const wrap = el('label', 'fp-extern-field'); if (title) wrap.title = title;
    wrap.append(el('span', '', label), input);
    inputs.push({ input, read });
    parent.append(wrap);
  };
  const number = (min, max, step, placeholder) => {
    const i = el('input'); i.type = 'number'; i.min = String(min); i.max = String(max); i.step = String(step); i.placeholder = placeholder;
    return i;
  };
  // a value outside its range or not a number is not sent: the field shows the stored one again
  const valueOf = (input, min, max, step) => {
    if (input.value.trim() === '') return '';
    const v = Number(input.value);
    return Number.isFinite(v) && v >= min && v <= max && (step !== 1 || Number.isInteger(v)) ? v : null;
  };

  const channel = el('select');
  for (const [value, text] of [['', EXTERN_TEXT.channelAuto], ...Array.from({ length: 16 }, (_, i) => [String(i + 1), String(i + 1)])]) {
    const o = el('option', '', text); o.value = value; channel.append(o);
  }
  channel.addEventListener('change', () => write((g) => externMit(g, 'channel', channel.value === '' ? '' : Number(channel.value))));
  field(EXTERN_TEXT.channel, channel, (g) => (g.channel ? String(g.channel) : ''), '', row);
  for (const f of FIELDS) {
    const input = number(f.min, f.max, f.step, f.empty);
    input.addEventListener('change', () => {
      const v = valueOf(input, f.min, f.max, f.step);
      if (v === null) { input.blur(); refresh(); return; }
      write((g) => externMit(g, f.key, v));
    });
    field(f.label, input, (g) => (g[f.key] === undefined ? '' : String(g[f.key])), f.title, row);
  }
  for (let k = 0; k < EXTERN_CC.length; k++) {
    const input = number(-1, 119, 1, String(EXTERN_CC[k]));
    input.addEventListener('change', () => {
      const v = valueOf(input, -1, 119, 1);
      if (v === null) { input.blur(); refresh(); return; }
      write((g) => {
        const cc = [...(g.cc ?? EXTERN_CC)];
        cc[k] = v === '' ? EXTERN_CC[k] : v;
        return externMit(g, 'cc', cc.every((c, i) => c === EXTERN_CC[i]) ? '' : cc);
      });
    });
    field(`k${k + 1}`, input, (g) => String((g.cc ?? EXTERN_CC)[k]), '', ccRow);
  }
  fold.append(row, el('p', 'fp-extern-head', EXTERN_TEXT.controllers), ccRow);
  node.append(note, way, fold);
  refresh();
  return { node, refresh };
}
