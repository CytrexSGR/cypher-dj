// RAWLINE housing, page STACK: Layer (level, tune, detune), Unison (voices, spread, retrig), Echo (time, mix, feedback, low cut, width, high cut), Amp envelope
// (attack, decay, release), Mod 1 and Mod 2 (rate, depth, phase, shape with a form preview, sync, mode, target and a status line "Mod 1 > Cutoff").
// Modulation rings sit on the knobs a modulator targets where the page knows the value (display only: a ring never changes a knob).
// baueStackSeite(slot, kontext) -> { zeichne(), schliesse(), wurzel }; kontext as in rawline_controls.js.
import { el } from '../page_state.js';
import { baueRegler, RAWLINE_K, LFO_ZIELE, formWert, stufeVon, klemme01, wertVon } from './rawline_controls.js';

// section id -> [title, knobs]; the LFO sections are built from `MOD`
export const STACK_ABSCHNITTE = [
  ['layer', 'LAYER', [18, 19, 20]],
  ['unison', 'UNISON', [21, 22, 27]],
  ['echo', 'ECHO', [28, 29, 30, 32, 33, 34]],
  ['amp', 'AMP ENVELOPE', [35, 36, 37]],
];
// the knobs of one LFO: rate, depth, phase, shape, sync, mode, target
export const MOD = [{ n: 1, k: [38, 39, 40, 41, 42, 43, 44] }, { n: 2, k: [45, 46, 47, 48, 49, 50, 51] }];
// which knobs the target stages of an LFO move (stage -> knobs); stage 2 (pitch) has no knob
const ZIEL_KNOEPFE = { 1: [9], 3: [1], 4: [10], 5: [23], 6: [56, 57, 58] };

/**
 * The rings of the modulators: `{ [knob nr]: [{ mod, tiefe }] }` from the LFO knobs (depth -1..1) of `kontext`. Mod 1 target 7 is Echo mix (k29),
 * Mod 2 target 7 is Mod 1 depth (k39). A modulator with target off or depth 0 gives no ring.
 */
export function modRinge(kontext) {
  const ringe = {};
  for (const m of MOD) {
    const [, tiefeNr, , , , , zielNr] = m.k;
    const tiefe = wertVon(tiefeNr, kontext.wert(tiefeNr) ?? 0.5), ziel = stufeVon(kontext.wert(zielNr) ?? 0, 8);
    if (ziel === 0 || Math.abs(tiefe) < 1e-3) continue;
    const knoepfe = ziel === 7 ? (m.n === 1 ? [29] : [39]) : ZIEL_KNOEPFE[ziel] ?? [];
    for (const nr of knoepfe) (ringe[nr] ??= []).push({ mod: m.n, tiefe });
  }
  return ringe;
}
/** The status line of one LFO: "Mod 1 > Cutoff". */
export const modStatus = (n, zielStufe) => `Mod ${n} › ${LFO_ZIELE[n - 1][Math.max(0, Math.min(7, zielStufe))]}`;

const svgEl = (tag, attr = {}) => { const x = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k,
  v] of Object.entries(attr)) x.setAttribute(k, String(v)); return x; };

/** The points of the form preview (display only) for a stage of the shape knob. */
export function formPunkte(stufe, spiegel = false, n = 64, b = 80, h = 28) {
  const p = [];
  for (let i = 0; i < n; i++) { const phi = i / (n - 1) * 0.9999; p.push([i / (n - 1) * b, (1 - (formWert(stufe, phi, spiegel) + 1) / 2) * (h - 4) + 2]); }
  return p;
}

export function baueStackSeite(slot, kontext) {
  let zu = false;
  const wurzel = el('div', 'rl-seite rl-stack'); wurzel.dataset.seite = 'stack';
  slot.append(wurzel);
  const regler = {};
  const sektion = (id, titel) => {
    const s = el('div', 'gruppe-box rl-sektion'); s.dataset.sektion = id;
    s.append(el('span', 'gruppe-name rl-sektion-name', titel));
    const reihe = el('div', 'rl-sektion-reihe'); s.append(reihe); wurzel.append(s);
    return [reihe, s];
  };
  for (const [id, titel, nrs] of STACK_ABSCHNITTE) {
    const [reihe] = sektion(id, titel);
    for (const nr of nrs) { regler[nr] = baueRegler(nr, kontext); reihe.append(regler[nr].box); }
  }
  // the LFOs stand in a row of their own
  const umbruch = el('div', 'rl-umbruch'); wurzel.append(umbruch);
  const mods = MOD.map((m) => {
    const [reihe, kasten] = sektion(`mod${m.n}`, `MOD ${m.n}`), [rate, tiefe, phase, form, sync, modus, ziel] = m.k;
    for (const nr of [rate, tiefe, phase]) { regler[nr] = baueRegler(nr, kontext); reihe.append(regler[nr].box); }
    regler[form] = baueRegler(form, kontext);
    const vor = svgEl('svg', { class: 'rl-form', viewBox: '0 0 80 28' }); vor.dataset.vorschau = String(m.n);
    const kurve = svgEl('polyline', { fill: 'none', class: 'rl-form-kurve' }); vor.append(kurve);
    regler[form].box.append(vor);
    for (const nr of [sync, modus, ziel]) regler[nr] = baueRegler(nr, kontext);
    reihe.append(regler[form].box, regler[sync].box, regler[modus].box, regler[ziel].box);
    const status = el('span', 'rl-mod-status', modStatus(m.n, 0)); status.dataset.status = String(m.n);
    kasten.append(status);
    return { m, kurve, status };
  });

  function zeichne() {
    if (zu) return;
    const ringe = modRinge(kontext);
    for (const [nr, r] of Object.entries(regler)) {
      r.zeichne();
      const mine = ringe[nr] ?? [];
      r.ring.hidden = mine.length === 0;
      if (mine.length) {
        r.ring.dataset.ring = mine.map((q) => `${q.mod}:${q.tiefe.toFixed(2)}`).join(' ');
        r.ring.title = mine.map((q) => `Mod ${q.mod} depth ${q.tiefe >= 0 ? '+' : ''}${Math.round(q.tiefe * 100)} %`).join(', ');
        r.ring.style.setProperty?.('--tiefe', String(Math.min(1, Math.abs(mine[0].tiefe))));
      } else r.ring.dataset.ring = '';
    }
    for (const { m, kurve, status } of mods) {
      const [rate, , , form, sync, modus, ziel] = m.k, an = stufeVon(kontext.wert(sync) ?? 0, 2) === 1;
      regler[rate].setzeSync(an);
      const spiegel = stufeVon(kontext.wert(modus) ?? 0, 4) >= 2;
      kurve.setAttribute('points', formPunkte(stufeVon(kontext.wert(form) ?? 0, 10), spiegel).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
      status.textContent = modStatus(m.n, stufeVon(kontext.wert(ziel) ?? 0, 8));
      status.classList.toggle('aus', stufeVon(kontext.wert(ziel) ?? 0, 8) === 0);
    }
  }
  zeichne();
  return { zeichne, schliesse() { if (zu) return; zu = true; wurzel.remove(); }, wurzel, regler,
    ausgabeAnker: umbruch };   // the housing puts its OUTPUT box in front of the LFOs
}
