// The chip row of an effect chain on a dock card: four cells in playing order (chain_model.js chainOf). A filled cell carries the chip (power dot, number,
// name) and a small mix knob, a free one the + key. Every cell has one fixed size and the elements stay: a refresh writes only what changed, so nothing
// moves, a drag survives it and the keyboard focus stays. Pointer events carry mouse, pen and finger alike.
import { neuerDrehknopf } from '../dock/drehknopf.js';
import { mk, knopfEl } from '../dock/blocks.js';
import { chipLabel, cellTitle } from './chain_model.js';
import { deviceName } from '../device_names.js';

/** Pixels a pointer travels before a press on a chip is a drag. */
export const DRAG_PX = 6;
/** Holding a chip this long with a finger or pen opens its menu. */
export const HOLD_MS = 500;

const PROTECTED_TEXT = 'too heavy: off';
const TAIL_TEXT = 'ringing out';

/** opt: { farbe, lies() -> { strip, order, cells }, aktionen: { open(cell, anker), add(cell, anker), power(cell), mix(cell, 0..1), menu(cell, x, y),
 *  remove(cell), move(chain, from, to) }, lauf?(cell) -> { phase, bars, fill } | null (a Build Up of the slot, build_run.js chipView) }.
 *  Returns the row element with `frisch()`. Positions are 0-based in `from`/`to`. */
export function chainRow({ farbe, lies, aktionen, lauf = () => null }) {
  const row = mk('div', 'fx-row', 'chain-row');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Effect chain, in playing order');
  let chain = lies();
  let focusNext = null;   // 0-based position whose control takes the focus at the next refresh
  const cells = [];

  const cellAt = (i) => chain.cells[i];
  const move = (from, to) => {
    if (to === from || to < 0 || to >= cells.length) return;
    aktionen.move(chain, from, to);
  };
  const menu = (i, x, y) => aktionen.menu(cellAt(i), x, y);

  function build(i) {
    const el = mk('div', 'fx-cell', 'chain-cell');
    el.setAttribute('data-pos', String(i + 1));
    const chip = mk('div', 'fx-chip', 'chain-chip');
    const power = knopfEl('fx-power', 'chain-power', '');
    power.append(mk('i', 'fx-dot'));
    const name = knopfEl('fx-name', 'chain-name', '');
    const nr = mk('b', 'fx-nr'), label = mk('span', 'fx-label');
    name.append(nr, label);
    const bar = mk('i', 'fx-run'), left = mk('b', 'fx-run-n');   // Build Up: a bar along the lower edge and the bars left
    bar.hidden = true;
    left.hidden = true;
    chip.append(power, name, left, bar);
    const add = knopfEl('fx-add', 'chain-add', '+');
    const sub = mk('div', 'fx-sub');
    const mix = neuerDrehknopf({
      w: 'chain-mix', name: '', titel: 'Dry/wet of this effect', klein: true, nummer: '', farbe: farbe || undefined, vorgabe: 1,
      lies: () => cellAt(i).mix, setze: (k) => aktionen.mix(cellAt(i), k), text: (k) => `${Math.round(k * 100)} %`,
    });
    const mixName = mk('span', 'fx-mix-name', null, 'MIX');
    const note = mk('span', 'fx-note');
    sub.append(mix, mixName, note);
    el.append(chip, add, sub);

    // ---- pointer: a press is a click (open), a drag (reorder) or, with finger or pen, a hold (menu) ----
    let press = null, swallow = false;
    const endPress = () => {
      if (!press) return;
      clearTimeout(press.hold);
      if (press.drag) {
        el.classList.remove('dragging'); el.style.transform = '';
        for (const c of cells) c.el.classList.remove('drop');
      }
      press = null;
    };
    chip.addEventListener('pointerdown', (ev) => {
      swallow = false;
      endPress();
      if (ev.button > 0) return;
      // the slot under the finger now: the agent may reorder the chain before the press ends
      press = { id: ev.pointerId, slot: cellAt(i).slot, x: ev.clientX, y: ev.clientY, drag: false, to: i, rects: null, hold: null, power: power.contains(ev.target) };
      if (ev.pointerType && ev.pointerType !== 'mouse') {
        const { x, y } = press;
        press.hold = setTimeout(() => { endPress(); swallow = true; menu(i, x, y); }, HOLD_MS);
      }
    });
    chip.addEventListener('pointermove', (ev) => {
      if (!press || ev.pointerId !== press.id) return;
      const dx = ev.clientX - press.x, dy = ev.clientY - press.y;
      if (!press.drag) {
        if (Math.hypot(dx, dy) < DRAG_PX) return;
        clearTimeout(press.hold);
        if (press.power) { press = null; swallow = true; return; }   // a finger that slides off the dot switches nothing
        press.drag = true;
        press.rects = cells.map((c) => c.el.getBoundingClientRect());   // measured once, at the start of the drag
        chip.setPointerCapture?.(ev.pointerId);
        el.classList.add('dragging');
      }
      el.style.transform = `translateX(${dx}px)`;
      const hit = press.rects.findIndex((r) => ev.clientX < r.right);
      press.to = hit < 0 ? cells.length - 1 : hit;
      for (const [n, c] of cells.entries()) c.el.classList.toggle('drop', n === press.to && n !== i);
    });
    chip.addEventListener('pointerup', (ev) => {
      if (!press || ev.pointerId !== press.id) return;
      const { drag, to, slot } = press;
      endPress();
      if (drag) { swallow = true; setTimeout(() => { swallow = false; }, 0); move(chain.order.indexOf(slot), to); }   // only the click that ends this press is no click
    });
    chip.addEventListener('pointercancel', endPress);
    chip.addEventListener('contextmenu', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      if (press) { endPress(); swallow = true; }   // the browser's own hold: the lift that follows is no click
      else if (swallow) return;   // our hold opened it already
      const r = name.getBoundingClientRect();
      menu(i, ev.clientX || r.left, ev.clientY || r.bottom);
    });
    const click = (fn) => (ev) => { ev.stopPropagation(); if (swallow) { swallow = false; return; } fn(); };
    power.addEventListener('click', click(() => aktionen.power(cellAt(i))));
    name.addEventListener('click', click(() => aktionen.open(cellAt(i), name)));
    add.addEventListener('click', (ev) => { ev.stopPropagation(); aktionen.add(cellAt(i), add); });
    // keyboard: Alt + Left/Right moves the chip (the focus goes with it), Delete takes the effect out
    chip.addEventListener('keydown', (ev) => {
      swallow = false;
      const step = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0;
      if (ev.altKey && step) { ev.preventDefault(); ev.stopPropagation(); if (i + step >= 0 && i + step < cells.length) { focusNext = i + step; move(i, i + step); } return; }
      if (ev.key === 'Delete' && cellAt(i).graph) { ev.preventDefault(); ev.stopPropagation(); focusNext = i; aktionen.remove(cellAt(i)); }
    });

    cells.push({ el, chip, power, name, nr, label, add, sub, mix, mixName, note, bar, left, drawn: '' });
    row.append(el);
  }
  for (let i = 0; i < chain.cells.length; i += 1) build(i);

  const put = (e, key, value) => { if (e[key] !== value) e[key] = value; };
  const attr = (e, key, value) => { if (e.getAttribute(key) !== value) e.setAttribute(key, value); };

  row.frisch = () => {
    chain = lies();
    if (!chain) return;
    const active = document.activeElement;
    let held = -1;
    for (const [i, c] of cells.entries()) if (active === c.name || active === c.power || active === c.add) held = i;
    for (const [i, c] of cells.entries()) {
      const x = chain.cells[i];
      const filled = x.state !== 'empty';
      attr(c.el, 'data-state', x.state);
      attr(c.el, 'data-slot', String(x.slot));
      c.el.classList.toggle('has-tail', filled && x.state !== 'leaving' && x.leaving);
      c.el.classList.toggle('first', x.first);
      put(c.chip, 'hidden', !filled);
      put(c.add, 'hidden', filled);
      put(c.nr, 'textContent', String(x.pos));
      put(c.label, 'textContent', filled ? chipLabel(x.name) : '');
      const title = filled ? cellTitle(x) : '';
      put(c.name, 'title', title);
      attr(c.name, 'aria-label', filled ? `Effect ${x.pos}, ${deviceName(x.name)}${x.state === 'on' ? '' : `, ${x.state === 'protected' ? 'switched off by the overload protection' : x.state === 'leaving' ? TAIL_TEXT : x.state}`}: open` : '');
      const run = filled && x.state !== 'leaving' ? lauf(x) : null;
      const drawn = run ? `${run.phase} ${run.bars} ${run.fill.toFixed(3)}` : '';
      if (drawn !== c.drawn) {
        c.drawn = drawn;
        put(c.bar, 'hidden', !run);
        put(c.left, 'hidden', !run);
        c.el.classList.toggle('has-run', !!run);
        if (run) {
          c.bar.style.setProperty('--fill', run.fill.toFixed(3));
          put(c.left, 'textContent', String(run.bars));
          put(c.left, 'title', `Build Up: ${run.bars} bar${run.bars === 1 ? '' : 's'} to the drop`);
        }
      }
      const on = filled && x.on && x.state !== 'leaving';
      attr(c.power, 'aria-pressed', String(on));
      put(c.power, 'disabled', x.state === 'leaving');
      attr(c.power, 'aria-label', `Effect ${x.pos} on or off`);
      put(c.power, 'title', on ? 'Switch off (the tail rings out)' : 'Switch on');
      put(c.add, 'textContent', x.first ? '+ FX' : '+');
      put(c.add, 'title', `Add an effect here (position ${x.pos} of the chain)`);
      attr(c.add, 'aria-label', `Add an effect at position ${x.pos}`);
      const note = x.state === 'protected' ? PROTECTED_TEXT : x.state === 'leaving' ? TAIL_TEXT : '';
      put(c.note, 'textContent', note);
      put(c.note, 'title', note ? title : '');
      put(c.note, 'hidden', !note);
      const knob = filled && !note;
      put(c.mixName, 'hidden', !knob);
      c.mix.classList.toggle('gone', !knob);
      c.mix.tabIndex = knob ? 0 : -1;
      if (knob) c.mix.frisch();
    }
    // the focus stays with the cell it was in (or goes where a keyboard move took the chip), also when the control it sat on is gone
    const to = focusNext ?? (held >= 0 && (document.activeElement === document.body || document.activeElement?.hidden) ? held : null);
    focusNext = null;
    if (to !== null) (cells[to].chip.hidden ? cells[to].add : cells[to].name).focus({ preventScroll: true });
  };
  return row;
}
