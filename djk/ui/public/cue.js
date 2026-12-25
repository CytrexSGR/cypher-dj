// CUE on the page: preview on the headphones instead of starting. A head that can start something carries a CUE key; while it is latched, a click on a
// cell or a pattern asks POST /cue (areas/cue/area.ts) and the same click again ends it. The state of the one running CUE comes from the server
// (event `cue`, GET /cue after a reconnect), so a CUE an agent started shows too. While a CUE runs, the key of its area counts as latched on every page (a
// second window, a reload, the agent's CUE): one click stops it, and a click on the marked cell never starts it. Marks are data attributes on the nodes,
// so no view has to redraw:
//   [data-cue-taste="<area>"]  a CUE key: .an while latched, .wartend (blinking) while the audio of its area is computed
//   [data-cue-ziel="<key>"]    a cell or pattern: data-cue="rendering|waiting|playing" while it is the one being previewed
// Areas: 'loop' (small and large loop player), 'seq:<place>', 'maschine:<place>'.
import { el, melde, postJson } from './page_state.js';

const TITEL = 'CUE: while on, a click on a cell or a pattern plays it on the headphones on the next bar instead of starting it';
const gesetzt = new Set();   // areas latched on this page
let cue = null;              // {ziel, name, phase, bpm, beats} as the server says it

const bereichVon = (z) => (z.loop ? 'loop' : z.seq ? `seq:${z.seq.platz}` : `maschine:${z.maschine.platz}`);
const schluessel = (z) => (z.loop ? `loop:${z.loop.track}:${z.loop.zelle}`
  : z.seq ? `seq:${z.seq.platz}:${z.seq.spur_id}` : `maschine:${z.maschine.platz}:${z.maschine.spur ?? 0}:${z.maschine.muster}`);
const alle = (auswahl) => globalThis.document?.querySelectorAll?.(auswahl) ?? [];

const laeuftIn = (bereich) => !!cue && bereichVon(cue.ziel) === bereich;
export const cueAn = (bereich) => gesetzt.has(bereich) || laeuftIn(bereich);

function male(k) {
  const bereich = k.dataset.cueTaste;
  k.classList.toggle('an', cueAn(bereich));
  k.classList.toggle('wartend', laeuftIn(bereich) && cue.phase === 'rendering');
  k.setAttribute('aria-pressed', String(cueAn(bereich)));
}
function markiere(k) {
  if (cue && k.dataset.cueZiel === schluessel(cue.ziel)) k.setAttribute('data-cue', cue.phase);
  else k.removeAttribute?.('data-cue');
}

/** Marks `knoten` as the cell or pattern `ziel` (the body of POST /cue). Cheap to repeat from a draw: it only acts when the target changes. */
export function cueMarke(knoten, ziel) {
  const k = schluessel(ziel);
  if (knoten.dataset.cueZiel === k) return;
  knoten.dataset.cueZiel = k;
  markiere(knoten);
}

/** The CUE hooks of one track column of the loop player (session/spalte.js, `opt.vorhoeren`). */
export const cueZellen = (track) => ({
  an: () => cueAn('loop'),
  klick: (zelle) => cueKlick({ loop: { track, zelle } }),
  marke: (knoten, zelle) => cueMarke(knoten, { loop: { track, zelle } }),
});

/** A click on a pattern key of a machine face (`ctx` of the face, 1-based `spur`): in CUE mode a plain click on a filled key previews it; true = the click
 *  is taken. A face without a DJ place (`ctx.keinCue`, the workbench) never previews. */
export function cueMusterKlick(e, ctx, muster, zustand, spur) {
  if (ctx.keinCue || !cueAn(`maschine:${ctx.platz}`) || e?.shiftKey || zustand === 'leer') return false;
  cueKlick({ maschine: { platz: ctx.platz, muster, spur } });
  return true;
}

/** CUE mode of a SEQ place: a click on the head of a pattern (not on one of its keys) previews that pattern; the lanes stay editable. */
export function bindeCueSeq(feld, platz) {
  feld.addEventListener('click', (e) => {
    if (!cueAn(`seq:${platz}`) || e.target?.closest?.('button')) return;
    const id = e.target?.closest?.('.sq-folgenkopf, .sq-folge.fremd')?.closest?.('.sq-folge')?.dataset.folge;
    if (id) cueKlick({ seq: { platz, spur_id: id } });
  });
}

/** The CUE key of a head. */
export function cueTaste(bereich, klasse = '') {
  const k = el('button', `cue-taste tb tb-klein tb-cue${klasse ? ` ${klasse}` : ''}`, 'CUE');
  k.type = 'button'; k.title = TITEL; k.dataset.cueTaste = bereich;
  male(k);
  k.addEventListener('click', () => {
    if (!cueAn(bereich)) gesetzt.add(bereich);
    else { gesetzt.delete(bereich); if (laeuftIn(bereich)) sende({ aus: true }); }
    for (const t of alle(`[data-cue-taste="${bereich}"]`)) male(t);
    male(k);
  });
  return k;
}

export function cueEreignis(f) {
  cue = f && f.ziel ? f : null;
  for (const k of alle('[data-cue-taste]')) male(k);
  for (const k of alle('[data-cue-ziel]')) markiere(k);
}

async function sende(koerper) {
  try {
    const r = await postJson('/cue', koerper);
    if (r.j?.ok) { cueEreignis(r.j.cue); return; }
    if (r.j?.grund !== 'ueberholt') melde(r.j?.text ?? 'The preview was refused.', true);
  } catch { melde('The page server does not answer: nothing was previewed.', true); }
}

/** A click on a cell or pattern in CUE mode: preview it, or end the preview when it is the running one. */
export function cueKlick(ziel) {
  return sende(cue && schluessel(cue.ziel) === schluessel(ziel) ? { aus: true } : ziel);
}

/** The running CUE from the server (page start and reconnect). */
export async function ladeCue() {
  try {
    const r = await fetch('/cue');
    if (r.ok) cueEreignis((await r.json()).cue);
  } catch { /* the event stream reconnects and asks again */ }
}

/** For tests: no latch, no running CUE. */
export function cueZuruecksetzen() { gesetzt.clear(); cue = null; }
