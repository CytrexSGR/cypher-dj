// Rack drop (plan 2026-12-16, W1-E): a one-shot of the library, dragged onto a pad cell of the drum rack, becomes that pad's sound.
//
// Drag side: a library row (LIBRARY list in browse_table.js, ONE-SHOTS of the browser section in browser/sektion_library.js) calls
// `oneshotZiehbar(row, entry)`; the drag then also carries `djk/oneshot` = JSON { sha, name? }, next to whatever else the row already carries (the
// clip drag of PRODUCTION, the loop deck source). Only a one-shot whose file is on disk and that is not Live-only is offered.
// Drop side: `bindePadRaster(grid, opt)` makes every cell of the grid that matches `opt.zelle` (default `[data-note]`, the note is its `data-note`)
// a drop target. One delegated listener, so a grid that is drawn again (page of 16, kit change) keeps working. A drop posts POST /rack/pad_setzen
// { strom, note, sha } (ui/areas/rack/contract.ts PadSetzenAnfrage; the server names the sound, the page sends no name) and on success tells the
// page with the document event KIT_EREIGNIS that the kit changed, so the chips under the Strudel editor read the kit again (strudel_gross_help.js).
// The rack (W1-D) fires the same event after a kit pick; its detail is { strom, kit?, note? }.
// Style: the hovered cell wears the class `ablage` (session/spalte.css has the rule for the loop deck cell; rack.css styles `.ablage` for a pad).
import { melde as meldeSeite } from '../page_state.js';

export const ONESHOT_TYP = 'djk/oneshot';
export const KIT_EREIGNIS = 'djk:rack-kit';

const SHA = /^[0-9a-f]{64}$/;

/** Pure: the drag payload of a library row, or null when the row is no one-shot the rack can take. `t` is a row of GET /stoebern?typ=oneshot. */
export function oneshotNutzlast(t) {
  if (!t || t.typ !== 'oneshot' || typeof t.sha !== 'string' || !SHA.test(t.sha)) return null;
  if (t.pfad_da !== true || t.nur_live === true) return null;
  const name = typeof t.name === 'string' ? t.name.trim().slice(0, 80) : '';
  return { sha: t.sha, ...(name ? { name } : {}) };
}

/** Makes a library row a drag source for the rack when `t` is a one-shot the rack can take; returns whether it did. Never removes what the row already has. */
export function oneshotZiehbar(knoten, t) {
  const n = oneshotNutzlast(t);
  if (!n) return false;
  knoten.draggable = true;
  knoten.setAttribute?.('draggable', 'true');
  knoten.addEventListener('dragstart', (e) => {
    e.dataTransfer?.setData(ONESHOT_TYP, JSON.stringify(n));
    if (e.dataTransfer && (e.dataTransfer.effectAllowed === 'uninitialized' || !e.dataTransfer.effectAllowed)) e.dataTransfer.effectAllowed = 'copy';
  });
  return true;
}

const typen = (e) => [...(e?.dataTransfer?.types ?? [])];
/** Is the drag in flight a one-shot (a dragover has the types only, no data yet)? */
export const istOneshot = (e) => typen(e).includes(ONESHOT_TYP);
/** What a drop carries: { sha, name? } or null (something else, or malformed). */
export function leseOneshot(e) {
  try {
    const v = JSON.parse(e?.dataTransfer?.getData(ONESHOT_TYP) ?? '');
    return v && typeof v === 'object' && typeof v.sha === 'string' && SHA.test(v.sha) ? { sha: v.sha, ...(typeof v.name === 'string' ? { name: v.name } : {}) } : null;
  } catch { return null; }
}

const GRUND_TEXT = {
  kit_voll: 'The kit has no free pad (128 sounds)',
  quelle_unlesbar: 'The sound file could not be read',
  kit_unbekannt: 'The kit of this stream is not known',
};
const fehlerText = (r, j) => (typeof j?.text === 'string' && j.text !== '' ? j.text : null) ?? GRUND_TEXT[j?.grund] ?? `The pad was not set (${r?.status ?? 'no connection'})`;

/** POST /rack/pad_setzen for one drop: { ok: true, antwort } or { ok: false, text }. */
export async function setzePad({ strom = 1, note, sha }, holen = globalThis.fetch) {
  let r, j = null;
  try {
    r = await holen('/rack/pad_setzen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ strom, note, sha }) });
    j = await r.json();
  } catch { return { ok: false, text: 'The page server is not reachable, the pad stays as it was' }; }
  if (!r.ok || j?.ok === false) return { ok: false, text: fehlerText(r, j) };
  return { ok: true, antwort: j };
}

/** Tells the page that the kit of `strom` changed (a pad was set, a kit was picked). */
export function meldeKitGeaendert(detail = {}) {
  const doc = globalThis.document;
  if (!doc?.dispatchEvent) return;
  try { doc.dispatchEvent(new CustomEvent(KIT_EREIGNIS, { detail })); } catch { /* no CustomEvent in a bare host */ }
}

/**
 * Makes the cells of `wurzel` that match `opt.zelle` drop targets for library one-shots.
 *   opt.zelle   selector of a cell, default `[data-note]`; its `data-note` is the MIDI note of the pad
 *   opt.strom   () => stream number, default 1
 *   opt.melde   (text, fehler) => void, default the toast of the page
 *   opt.beiErfolg (antwort, note) => void   after the server took the sound
 * Returns a function that removes the listeners.
 */
export function bindePadRaster(wurzel, opt = {}) {
  const wahl = opt.zelle ?? '[data-note]';
  const strom = opt.strom ?? (() => 1);
  const melde = opt.melde ?? meldeSeite;
  let heiss = null;
  const zelleVon = (e) => { const z = e.target?.closest?.(wahl); return z && wurzel.contains(z) && Number.isInteger(Number(z.dataset?.note)) && z.dataset.note !== '' ? z : null; };
  const aus = () => { heiss?.classList.remove('ablage'); heiss = null; };
  const ueber = (e) => {
    if (!istOneshot(e)) return;
    const z = zelleVon(e);
    if (!z) { aus(); return; }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    if (heiss !== z) { aus(); heiss = z; z.classList.add('ablage'); }
  };
  const ab = (e) => { if (heiss && !heiss.contains(e.relatedTarget)) aus(); };
  const drop = async (e) => {
    if (!istOneshot(e)) return;
    const z = zelleVon(e);
    aus();
    if (!z) return;
    e.preventDefault();
    const n = leseOneshot(e);
    if (!n) { melde('This drag is not a sound of the library', true); return; }
    const note = Number(z.dataset.note), s = strom();
    const r = await setzePad({ strom: s, note, sha: n.sha });
    if (!r.ok) { melde(r.text, true); return; }
    const name = typeof r.antwort?.name === 'string' ? r.antwort.name : undefined;
    meldeKitGeaendert({ strom: s, note, ...(name ? { name } : {}) });
    opt.beiErfolg?.(r.antwort, note);
  };
  const arten = [['dragenter', ueber], ['dragover', ueber], ['dragleave', ab], ['drop', drop]];
  for (const [art, f] of arten) wurzel.addEventListener(art, f);
  return () => { for (const [art, f] of arten) wurzel.removeEventListener(art, f); aus(); };
}
