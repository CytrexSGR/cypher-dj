// LIFE in the head of a machine: how much the pattern changes by itself (one knob), how often a new variation comes (1, 2, 4 or 8 passes), KEEP, and
// which steps differ from the stored pattern right now: up to four tracks one line each, more tracks one line for all and a numbered key per track
// below it. A line or a key is also the opt-out of its track (click); while AGAIN holds, a click on them releases it. The changes are computed by the
// server (GET /maschine/life, contract INTERFACES 20.42); here only the running pass is picked from the clock.
// Nothing is fetched and no timer runs while LIFE is at 0.
import { el, melde as meldeStandard } from '../page_state.js';
import { knopf as drehknopf } from '../session/strip.js';
import { gesteEnde } from './write.js';

const EVERY = [1, 2, 4, 8];
const FETCH_REST_MS = 250;   // several events in a row cost one read
const TICK_MS = 100;         // the running pass is looked up ten times a second
const KNOB_STEP = 5;
const LINES = 4;             // above this many tracks with notes one line stands for all of them

const button = (cls, text, title) => { const b = el('button', cls, text); b.setAttribute('type', 'button'); b.title = title; return b; };

/** The variation a track plays at `beat`, or null while it does not play. */
export function playingVariation(track, every, beat) {
  if (!track || track.ab_beat === null || !(track.pass_beats > 0) || !(track.period > 0) || !Number.isFinite(beat)) return null;
  if (typeof track.hold === 'number') return track.hold;
  const n = Math.max(0, Math.floor((beat - track.ab_beat) / track.pass_beats + 1e-9));
  // `by_beat`: the pass is counted on the song, not from the launch (the core does the same)
  const m = track.by_beat ? Math.floor((track.ab_beat + n * track.pass_beats) / track.pass_beats + 1e-9) : n;
  return Math.floor((m % track.period) / every);
}

/**
 * Builds the LIFE row under the head of a machine. `opt.sende(path, data)` is the write chain of the place, `opt.beat()` the running beat,
 * `opt.muster()` the edit pattern (shown for tracks that do not play), `opt.melde` shows a refusal or a note.
 * Returns `{knoten, zeichne(ansicht)}`.
 */
export function baueLife(platz, opt = {}) {
  const say = opt.melde ?? meldeStandard;
  const root = el('div', 'ma-life');
  let setting = { amount: 0, every: 1, off: [], kept: [] }, data = null, view = null, fetchTimer = null, tick = null, asked = 0, signature = '', stale = false;
  const write = async (change) => {
    await opt.sende?.('/maschine/life', { platz, ...change });
    ask(true);
  };

  let turned = null;   // the value of the gesture in the hand, written when it ends
  // a kept pattern is released by any touch of the knob, also one that ends where it began
  const flush = () => {
    if (turned === null) return;
    const amount = turned;
    turned = null;
    if (amount !== setting.amount || setting.kept.length) { setting.amount = amount; write({ amount }); }
  };
  const label = () => (setting.kept.length && data?.kept ? 'kept' : setting.amount ? `${setting.amount}%` : 'off');
  const knob = drehknopf(0, (v) => { turned = Math.round(v); readout.textContent = `${turned}%`; }, {
    klasse: 'knopf ma-knopf ma-life-knob', label: 'LIFE', min: 0, max: 100, neutral: 0, schritt: KNOB_STEP, rund: 1,
    titel: 'LIFE: how much the pattern changes by itself, 0 = plays as written. The drums keep the kick, the beat and the offbeat hat '
      + 'below 60 %, from 60 % on they rearrange (double click: 0)',
    beiDoppelklick: () => { knob.setze(0); turned = 0; flush(); },
  });
  gesteEnde(knob.knoten, flush);
  const text = el('span', 'ma-life-text'), readout = el('span', 'ma-life-value', 'off');
  text.append(el('span', 'ma-life-name', 'LIFE'), readout);
  const every = button('ma-life-every tb tb-klein', 'x1', 'A new variation every pass (click: every 2, 4 or 8 passes)');
  every.addEventListener('click', () => write({ every: EVERY[(EVERY.indexOf(setting.every) + 1) % EVERY.length] }));
  const keep = button('ma-life-keep tb tb-klein', 'KEEP',
    'KEEP: write what was just heard into the pattern; it plays as written until you turn LIFE (Shift: into the next free pattern)');
  keep.addEventListener('click', async (e) => {
    const r = await opt.sende?.('/maschine/keep', { platz, ...(e?.shiftKey ? { next: true } : {}) });
    if (r?.ok && r.j?.text) say(String(r.j.text), false);
    else if (r?.ok && e?.shiftKey) say(`Kept into pattern ${r.j?.muster}`, false);
    ask(true);
  });
  const strip = el('div', 'ma-life-strip');
  strip.setAttribute('role', 'group'); strip.setAttribute('aria-label', 'Steps that differ from the stored pattern');
  root.append(knob.knoten, text, every, keep, strip);
  strip.addEventListener('click', async () => {
    if (!data?.again) return;
    await opt.sende?.('/maschine/again', { platz, an: 0 });
    ask(true);
  });

  const toggle = (nr) => {
    if (data?.again) return;   // the click releases AGAIN (the strip above)
    const off = new Set(setting.off);
    if (!off.delete(nr)) off.add(nr);
    write({ off: [...off].sort((a, b) => a - b) });
  };
  // the tracks with notes; `many`: one line for all of them and a key per track
  const filled = () => (data?.tracks ?? []).filter((t) => t.steps > 0);
  const lines = [];   // { nrs, steps: [i] }
  const keys = [];    // { nr, knoten }
  let shown = null;
  function buildRows(tracks) {
    const want = JSON.stringify(tracks.map((t) => [t.nr, t.steps, t.name, t.label]));
    if (want === signature) return;
    signature = want;
    strip.replaceChildren();
    lines.length = 0; keys.length = 0; shown = null;
    const many = tracks.length > LINES;
    strip.classList.toggle('many', many);
    const line = (nrs, count) => {
      const knoten = button('ma-life-row', '', '');
      const steps = Array.from({ length: count }, () => el('i'));
      knoten.append(...steps);
      strip.append(knoten);
      lines.push({ knoten, nrs, steps });
      return knoten;
    };
    if (!many) {
      for (const t of tracks) {
        const knoten = line([t.nr], t.steps);
        knoten.dataset.spur = String(t.nr);
        knoten.addEventListener('click', () => toggle(t.nr));
      }
      return;
    }
    line(tracks.map((t) => t.nr), Math.max(...tracks.map((t) => t.steps)));
    const row = el('div', 'ma-life-keys');
    for (const t of tracks) {
      const knoten = button('ma-life-key', '', '');
      const word = el('span', '', t.label ?? `T${t.nr}`);   // the word of its step row (T1.. without one), not to be taken for pattern numbers
      word.setAttribute('data-nr', `T${t.nr}`);   // what a key too narrow for the word shows instead
      knoten.append(word);
      knoten.dataset.spur = String(t.nr);
      knoten.addEventListener('click', () => toggle(t.nr));
      row.append(knoten);
      keys.push({ nr: t.nr, knoten });
    }
    strip.append(row);
  }
  // who keeps still and what a click does; read again after every fetch
  function describe() {
    const again = !!data?.again;
    const say2 = (t) => (again ? 'AGAIN holds this variation (click: release)'
      : setting.off.includes(t.nr) ? `${t.label ?? t.name ?? `Track ${t.nr}`} keeps still (click: let it live)`
        : `${t.label ?? t.name ?? `Track ${t.nr}`} lives (click: keep it still)`);
    const mark = (knoten, tracks) => {
      knoten.classList.toggle('still', tracks.every((t) => !t.lives));
      knoten.title = tracks.length === 1 ? say2(tracks[0]) : again ? say2(tracks[0]) : 'Steps that differ from the stored patterns right now';
      knoten.setAttribute('aria-label', knoten.title);
    };
    const by = new Map(filled().map((t) => [t.nr, t]));
    for (const l of lines) mark(l.knoten, l.nrs.map((nr) => by.get(nr)));
    for (const k of keys) {
      mark(k.knoten, [by.get(k.nr)]);
      k.knoten.setAttribute('aria-pressed', String(!setting.off.includes(k.nr)));
    }
  }

  // the marks of the running pass; only a change of a variation touches the page
  function paint() {
    if (!data) return;
    const beat = opt.beat?.() ?? NaN, tracks = filled();
    const at = tracks.map((t) => (t.lives ? playingVariation(t, data.every, beat) : null));
    const key = `${data.stamp}:${at.join(',')}`;
    if (shown === key) return;
    shown = key;
    const marks = new Map(tracks.map((t, k) => [t.nr, { steps: t.steps, marks: at[k] === null ? null : t.changed[at[k]] ?? null }]));
    for (const l of lines) {
      const notes = new Set(), level = new Set();
      for (const nr of l.nrs) {
        const m = marks.get(nr);
        // a shorter track comes round again inside the line
        for (let from = 0; m?.marks && from < l.steps.length; from += m.steps) {
          for (const i of m.marks.notes) notes.add(from + i);
          for (const i of m.marks.level) level.add(from + i);
        }
      }
      l.steps.forEach((s, i) => { s.className = notes.has(i) ? 'notes' : level.has(i) ? 'level' : ''; });
    }
    for (const k of keys) {
      const m = marks.get(k.nr).marks;
      k.knoten.classList.toggle('notes', !!m?.notes.length);
      k.knoten.classList.toggle('level', !m?.notes.length && !!m?.level.length);
    }
  }

  const visible = () => root.offsetParent !== null && !(typeof document !== 'undefined' && document.hidden === true);
  function stop() { if (tick !== null) { clearInterval(tick); tick = null; } }
  function start() {
    if (tick !== null) return;
    tick = setInterval(() => {
      if (root.isConnected === false) stop();
      else if (visible()) {
        if (stale) { stale = false; read(); }
        paint();
      }
    }, TICK_MS);
  }

  async function read() {
    const mine = ++asked;
    let j = null;
    try {
      const r = await fetch(`/maschine/life?platz=${platz}&muster=${opt.muster?.() ?? 1}`);
      j = r.ok ? await r.json() : null;
    } catch { j = null; }
    if (mine !== asked) return;
    data = j && Array.isArray(j.tracks) ? { ...j, stamp: mine } : null;
    root.classList.toggle('again', !!data?.again);
    root.classList.toggle('kept', !!data?.kept);
    keep.disabled = !data || data.amount <= 0;
    if (!knob.gegriffen() && turned === null) readout.textContent = label();
    readout.title = data?.kept ? 'The kept pattern plays as written; turn LIFE to let it live again' : '';
    buildRows(filled());
    describe();
    paint();
  }
  // at most one read per rest time; `soon` = a write of this row has just returned. A row nobody sees reads when it shows again (the tick).
  function ask(soon = false) {
    if (soon && fetchTimer !== null) { clearTimeout(fetchTimer); fetchTimer = null; }
    if (fetchTimer !== null) return;
    fetchTimer = setTimeout(() => {
      fetchTimer = null;
      if (visible()) read(); else stale = true;
    }, soon ? 0 : FETCH_REST_MS);
  }

  function zeichne(a) {
    view = a;
    root.hidden = !view?.da;
    const life = view?.life ?? null;
    setting = { amount: life?.amount ?? 0, every: life?.every ?? 1, off: life?.off ?? [], kept: life?.kept ?? [] };
    if (!knob.gegriffen() && turned === null) { knob.setze(setting.amount); readout.textContent = label(); }
    every.textContent = `x${setting.every}`;
    every.setAttribute('aria-label', `A new variation every ${setting.every} passes`);
    const on = !!view?.da && setting.amount > 0;
    root.classList.toggle('an', on);
    if (on) { start(); ask(); return; }
    stop();
    asked++; data = null; signature = '';
    strip.replaceChildren(); lines.length = 0; keys.length = 0;
    keep.disabled = true;
    root.classList.remove('again', 'kept');
  }
  keep.disabled = true;
  return { knoten: root, zeichne };
}
