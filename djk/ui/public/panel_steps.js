// A panel section with `stepgrid` drawn as a click matrix (panel.js): one column per control (a step), one button per stage above the first
// (the first stage is the empty step), the stage names once at the left. A click sets the action, a click on the lit cell clears it, a drag
// across columns paints the same. The parameters stay the knobs of the panel, so presets, learning and the agent do not change.
// `stepgrid: { play?: {of, at}, rate?: {of, beats} }`: the grid plays while control `of` stands at stage `at` (else it says so), and one step
// lasts `beats[stage of rate.of]`. With a host clock (opt.beat() -> master beat or null) the column that plays is marked.
import { diskretIndex, diskretWert } from './panel_skala.js';
import { neueSchleife } from './mod_display.js';

const stages = (c) => (c.type === 'selector' ? c.options.length : c.scale.labels.length);
const stageName = (c, i) => String(c.type === 'selector' ? c.options[i] : c.scale.labels[i]);

/** The builder of one step grid: `knob(c, cell)` draws a column, `finish(section element)` closes the grid once every column stands.
 *  ctx: the helpers of baueFrontplatte; `gitter` is the grid element of the section. */
export function stepGrid(ctx, section, gitter) {
  const { d, opt, el, k, zeiger, setze, fertig, lernAn, lernHaken, parameterVon, alle, aufraeumen } = ctx;
  const rows = section.controls[0].scale.labels.slice(1);
  const n = rows.length + 1;
  const columns = [];   // [{ cell, nr }]
  const heads = el('div', 'fp-steprows');
  heads.append(el('span', 'fp-stepnr', ' '), ...rows.map((t) => el('span', 'fp-steprow', t)));
  gitter.append(heads);
  gitter.style.setProperty('--schritte', String(section.controls.length));
  gitter.classList.add('sz-vars');   // the variables of the page's step look
  const stageOf = (i) => diskretIndex(k[columns[i].nr], n);
  const put = (i, stage) => setze(columns[i].nr, diskretWert(stage, n));

  // one stroke: the press decides what is painted (the row, or nothing when the cell was lit), the move carries it over the columns
  let stroke = null;
  const columnAt = (x) => stroke.places.findIndex((r) => x >= r.left && x < r.left + r.width);
  gitter.style.touchAction = 'none';
  gitter.addEventListener('pointerdown', (e) => {
    const { column, stage } = e.target?.dataset ?? {};
    if (column === undefined || stage === undefined || lernAn() || (e.button !== undefined && e.button !== 0)) return;
    e.preventDefault();
    const i = Number(column), paint = stageOf(i) === Number(stage) ? 0 : Number(stage);
    try { gitter.setPointerCapture(e.pointerId); } catch { /* synthetic or lost pointer */ }
    stroke = { id: e.pointerId, paint, last: i, places: columns.map((c) => c.cell.getBoundingClientRect()) };   // the places are read once per stroke
    put(i, paint);
  });
  gitter.addEventListener('pointermove', (e) => {
    if (!stroke || e.pointerId !== stroke.id) return;
    const i = columnAt(e.clientX);
    if (i < 0 || i === stroke.last) return;
    for (let j = stroke.last; j !== i;) { j += Math.sign(i - j); put(j, stroke.paint); }   // a fast move skips columns: they are painted too
    stroke.last = i;
  });
  const lift = (e) => { if (!stroke || e.pointerId !== stroke.id) return; stroke = null; fertig(); };
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) gitter.addEventListener(end, lift);

  return {
    knob(c, cell) {
      const nr = parameterVon(c)[0], i = columns.length;
      columns.push({ cell, nr });
      cell.append(el('span', 'fp-stepnr', c.label ?? String(i + 1)));
      const buttons = rows.map((t, r) => {
        const b = el('button', 'fp-step sz');
        b.type = 'button';
        b.dataset.column = String(i);
        b.dataset.stage = String(r + 1);
        b.setAttribute('aria-label', `Step ${c.label ?? i + 1}: ${t}`);
        b.setAttribute('title', t);
        // the keyboard (a click without a pointer); mouse and finger act on the press above
        b.addEventListener('click', (e) => { if (e.detail !== 0 || lernAn()) return; put(i, stageOf(i) === r + 1 ? 0 : r + 1); fertig(); });
        cell.append(b);
        return b;
      });
      lernHaken(cell, c);
      zeiger.push(() => {
        const s = stageOf(i);
        buttons.forEach((b, r) => { const on = s === r + 1; b.classList.toggle('an', on); b.setAttribute('aria-pressed', String(on)); });
      });
    },
    finish(sek) {
      const { play, rate } = section.stepgrid;
      const find = (id) => alle.find((c) => c.id === id);
      const position = (c) => diskretIndex(k[parameterVon(c)[0]], stages(c));
      const player = play ? find(play.of) : null, clock = rate ? find(rate.of) : null;
      const playing = () => !player || position(player) === play.at;
      if (player) {
        const note = el('p', 'fp-stepnote', `${player.label ?? player.id} ${stageName(player, play.at)} plays this grid`);
        sek.append(note);
      }
      let marked = -1;
      const mark = (i) => {
        if (i === marked) return;
        columns[marked]?.cell.classList.toggle('lauf', false);
        columns[i]?.cell.classList.toggle('lauf', true);
        marked = i;
      };
      const step = () => {
        if (gitter.isConnected === false || !playing()) { mark(-1); return false; }
        const beat = opt.beat();
        mark(Number.isFinite(beat) ? ((Math.floor(beat / rate.beats[position(clock)] + 1e-9) % columns.length) + columns.length) % columns.length : -1);
        return true;
      };
      const loop = opt.beat && clock ? neueSchleife(step, { rahmen: opt.rahmen, abbrechen: opt.rahmenAbbrechen, sichtbar: opt.sichtbar, jetzt: opt.jetzt }) : null;
      zeiger.push(() => {
        const on = playing();
        sek.classList.toggle('fp-stepruht', !on);
        if (!on) mark(-1); else loop?.an();
      });
      const shown = () => { if (!d.hidden && playing()) loop?.an(); };
      d.addEventListener?.('visibilitychange', shown);
      aufraeumen.push(() => { loop?.aus(); d.removeEventListener?.('visibilitychange', shown); });
    },
  };
}
