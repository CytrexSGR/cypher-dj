// PRESETS (browser plan 2, task 11): the real preset panel (public/presets.js) in the browser column, with PREVIEW, EXPORT and five stars on every row,
// IMPORT PRESET, and the save form folded behind SAVE AS PRESET. Routes of the sibling plan answer 404 in older builds: that disables only the key.
import { baueAbschnitt } from './abschnitt.js';
import { bestaetige } from '../dock/bestaetigen.js';
import { PresetPanel, registerId, presetId, filtere as filterPresets } from '../presets.js';
import { oeffneHoerbank } from './hoerbank.js';
import { benchIds, newDrafts } from './hoerbank_logic.js';
import { baueZucht } from './zucht.js';
import { FAVORITEN_SLUG } from '../usage.js';
import { postenVonPreset } from '../collections.js';
import { zeigeKollektionsMenue } from './kollektion_menue.js';
import { esc } from '../util.js';

export const NICHT_DA = 'Not available in this build yet';
const ok2 = (r) => r.status >= 200 && r.status < 300;

export const STERNE = 5;
/** The five stars of one row. `wert`: 1 to 5 = the rating, 0 = in the favourites without a rating, undefined = neither. A click on the star that is the rating takes it back. */
export function sterneHtml(id, wert, nicht = {}) {
  const i = esc(id), aus = nicht.stern ? ' disabled' : '';
  const knopf = (n) => {
    const titel = nicht.stern ? NICHT_DA : n === wert ? 'Remove the rating' : `Rate ${n} of ${STERNE}`;
    return `<button type="button" class="preset-stern${n <= (wert ?? 0) ? ' an' : ''}" data-preset-aktion="stern" data-preset-id="${i}" data-preset-sterne="${n}" aria-label="${n} of ${STERNE} stars" aria-pressed="${n === wert}"${aus} title="${titel}">${n <= (wert ?? 0) ? '★' : '☆'}</button>`;
  };
  return `<span class="preset-sterne${wert === 0 ? ' favorit' : ''}" role="group" aria-label="${wert ? `Rating: ${wert} of ${STERNE}` : wert === 0 ? 'Favourite, not rated' : 'Not rated'}">${Array.from({ length: STERNE }, (_, k) => knopf(k + 1)).join('')}</span>`;
}

/** The keys PREVIEW and EXPORT of one row (HTML, appended to its action group). `id` is the register id; `nicht` = {vorschau, export, stern}: the route answered 404.
 *  `rendert` marks a preview that is still being made. A damaged file (e.fehler) can be neither previewed nor exported. */
export function presetZusatzHtml(e, id, nicht = {}, rendert = false) {
  const kaputt = !!e?.fehler, i = esc(id);
  const vor = nicht.vorschau ? ' disabled' : kaputt || rendert ? ' disabled' : '';
  const vorTitel = nicht.vorschau ? NICHT_DA : 'Play a short preview on the cue output';
  const expAus = kaputt || nicht.export;
  const exp = expAus
    ? `<a class="preset-export tb tb-klein" data-preset-aktion="export" data-preset-id="${i}" aria-disabled="true" disabled title="${esc(nicht.export ? NICHT_DA : 'This file is damaged')}">EXPORT</a>`
    : `<a class="preset-export tb tb-klein" data-preset-aktion="export" data-preset-id="${i}" href="/presets/export?id=${encodeURIComponent(id)}" download title="Download this preset as a file">EXPORT</a>`;
  const weg = e?.verworfen_bank ? '<span class="preset-verworfen" title="Discarded on the listening bench: hidden from the normal lists, still on disk">DISCARDED</span>' : '';
  return `${weg}<button type="button" class="tb tb-klein" data-preset-aktion="vorschau" data-preset-id="${i}"${vor} title="${esc(vorTitel)}">${rendert ? 'Rendering…' : 'PREVIEW'}</button>${exp}`;
}

const FEHLER = (r) => r.j?.text || `The request failed (${r.status || 'no connection'})`;
// every action answers {status: 'ok'|'nicht_da'|'fehler', text?}
export async function vorschau(host, id) {
  const r = await host.holeJson('/presets/vorhoeren', { id });
  if (r.status === 404 && !(r.j?.grund ?? r.j?.fehler)) return { status: 'nicht_da' };   // only a missing route; an unknown preset has a code
  if (!ok2(r) || r.j?.ok === false) { const text = FEHLER(r); host.melde(text, true); return { status: 'fehler', text }; }
  return { status: 'ok', aus_cache: r.j?.aus_cache === true };
}
/** The presets in the favourites collection: Map id → rating (0 = without one). A store that never had a star has no such collection: the list says so, and the collection is not asked for
 *  (its 404 showed up as a console error at every load). A list that cannot be read falls back to asking for the collection itself. */
export async function ladeFavoritenIds(host) {
  const liste = await host.holeGet('/kollektionen');
  if (liste.status === 200 && Array.isArray(liste.j) && !liste.j.some((k) => k?.slug === FAVORITEN_SLUG)) return new Map();
  const r = await host.holeGet(`/kollektionen/${FAVORITEN_SLUG}`);
  const ids = new Map();
  for (const p of r.status === 200 ? (r.j?.posten ?? []) : []) if (p?.art === 'preset' && typeof p.id === 'string') ids.set(p.id, Number.isInteger(p.sterne) ? p.sterne : 0);
  return ids;
}
/** Writes the rating of one preset; 0 takes the preset out of the favourites. `statt`: the id it had before a rename: that one
 *  goes and the new one takes its place in the same request, also when it was a favourite without a rating. */
export async function setzeSterne(host, id, wert, statt) {
  const hinzu = wert || statt ? [{ art: 'preset', id, ...(wert ? { sterne: wert } : {}) }] : null;
  const weg = statt ? [{ art: 'preset', id: statt }] : wert ? null : [{ art: 'preset', id }];
  const r = await host.holeJson(`/kollektionen/${FAVORITEN_SLUG}/posten`, { ...(hinzu ? { hinzu } : {}), ...(weg ? { weg } : {}) });
  if (!ok2(r)) { const text = r.j?.text ?? 'The rating could not be saved'; host.melde(text, true); return { status: r.status === 404 ? 'nicht_da' : 'fehler', text }; }
  return { status: 'ok' };
}
/** IMPORT PRESET: the file's text goes as the raw body (Content-Type application/json, nothing else). A refusal shows the server's sentence. */
export async function importiere(host, text, opt = {}) {
  const f = opt.fetchFn ?? globalThis.fetch.bind(globalThis);
  let r;
  try { r = await f('/presets/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: text }); } catch (e) { const t = `The import failed: ${e.message}`; host.melde(t, true); return { status: 'fehler', text: t }; }
  let j = null; try { j = await r.json(); } catch { /* no JSON */ }
  if (r.status === 404 && !(j?.grund ?? j?.fehler)) return { status: 'nicht_da' };
  if (r.status < 200 || r.status >= 300 || j?.ok === false) { const t = j?.text || `The import failed (${r.status})`; host.melde(t, true); return { status: 'fehler', text: t }; }
  const schonDa = j?.schon_da === true;
  host.melde(schonDa ? 'That preset is already there: nothing was added' : 'Preset imported', false);
  return { status: 'ok', id: j?.id, schon_da: schonDa };
}
export async function ladeExport(host, id, opt = {}) {
  const f = opt.fetchFn ?? globalThis.fetch.bind(globalThis);
  let r;
  try { r = await f(`/presets/export?id=${encodeURIComponent(id)}`); } catch (e) { const t = `The export failed: ${e.message}`; host.melde(t, true); return { status: 'fehler', text: t }; }
  if (r.status === 404) { let j = null; try { j = await r.json(); } catch { /* none */ } if (!(j?.grund ?? j?.fehler)) return { status: 'nicht_da' }; const t = j.text || 'The preset was not found'; host.melde(t, true); return { status: 'fehler', text: t }; }
  if (r.status !== 200) { const t = `The export failed (${r.status})`; host.melde(t, true); return { status: 'fehler', text: t }; }
  (opt.speichere ?? speichereBlob)(await r.blob(), `${String(id).split('/').pop() || 'preset'}.json`);
  return { status: 'ok' };
}
function speichereBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text !== undefined) e.textContent = text; return e; };
const UNHEARD_STORE = 'cypherdj.bench.unheard';   // on until somebody turns it off: a round on the bench is about what has no verdict yet
const liesUnheard = () => { try { return globalThis.localStorage?.getItem(UNHEARD_STORE) !== '0'; } catch { return true; } };
const MERKER = { tagsOffen: false };   // the column is built anew on a change of view; the unfolded tag bar stays unfolded

export function bauePresetsAbschnitt(host) {
  const a = baueAbschnitt({ id: 'presets', titel: 'PRESETS', offen: false });
  const nicht = {}, rendert = new Set(), schreibt = new Set();
  const sterne = new Map();   // register id → 1 to 5, 0 = a favourite without a rating
  const prod = host.presetHost ?? {};
  const wurzel = el('div', 'presets b-presets');
  let zeigeVerworfene = false;   // the list asks for the presets discarded on the listening bench too
  // the rating stands on the entries of the list, so the filter of the panel and LISTENING BENCH see the same rows
  const zeichne = (liste) => { for (const e of Array.isArray(liste) ? liste : []) { const w = sterne.get(registerId(presetId(e))); if (w === undefined) delete e.sterne; else e.sterne = w; } };
  const holen = async (pfad) => {
    const r = await host.holeGet(pfad === '/presets' && zeigeVerworfene ? '/presets?verworfen=1' : pfad);
    if (pfad === '/presets' && r.status === 200) zeichne(r.j);
    return { code: r.status, j: r.j ?? {} };
  };
  const senden = async (pfad, daten) => { const r = await host.holeJson(pfad, daten); return { code: r.status, j: r.j ?? {} }; };
  const panel = new PresetPanel(wurzel, {
    ...prod, holen, senden, speichernFalten: true, sterneFilter: true, merker: MERKER,
    umbenannt: async (alt, neu) => {   // the rating belongs to the preset, so it follows the new id
      const wert = sterne.get(alt);
      if (wert === undefined || !neu || alt === neu) return;
      if ((await setzeSterne(host, neu, wert, alt)).status === 'ok') { sterne.delete(alt); sterne.set(neu, wert); }
    },
    bestaetige: (t) => bestaetige(t, { ok: 'OK' }), frage: (t, v) => globalThis.prompt?.(t, v) ?? null,
    zeilenSterne: (e, id) => { const rid = registerId(id) ?? id; return sterneHtml(rid, sterne.get(rid), nicht); },
    zeilenZusatz: (e, id) => { const rid = registerId(id) ?? id; return presetZusatzHtml(e, rid, nicht, rendert.has(rid)); },
  });
  const kopf = el('div', 'b-aktionen b-preset-kopf'), datei = el('input'), importKnopf = el('button', 'b-taste tb tb-klein', 'IMPORT PRESET');
  datei.type = 'file'; datei.accept = '.json,application/json'; datei.hidden = true;
  importKnopf.type = 'button'; importKnopf.title = 'Add a preset file (.json) from this computer';
  importKnopf.addEventListener('click', (e) => { e.stopPropagation(); datei.value = ''; datei.click(); });
  datei.addEventListener('change', async () => {
    const f = datei.files?.[0];
    if (!f) return;
    importKnopf.disabled = true;
    try {
      const x = await importiere(host, await f.text());
      if (x.status === 'nicht_da') { importKnopf.title = NICHT_DA; nicht.import = true; } else { importKnopf.disabled = false; if (x.status === 'ok') await panel.lade(); }
    } finally { if (!nicht.import) importKnopf.disabled = false; }
  });
  kopf.append(importKnopf, datei);

  // LISTENING BENCH: one key for everything there is to hear. The list as it is filtered on the page, one preset after the other (hoerbank.js); UNHEARD leaves
  // out what has a current verdict and puts the new drafts in front (sounds Cypher built or bred that are not in the library yet; 1 keeps one as a preset).
  // A bench that already runs is joined as it is: the hand queued something on it.
  const bankKnopf = el('button', 'b-taste tb tb-klein', 'LISTENING BENCH'), ungehoert = el('input'), ungehoertText = el('label', 'b-wahl'), neuZahl = el('span', '', ' unheard only'), verworfene = el('input'), verworfeneText = el('label', 'b-wahl');
  bankKnopf.type = 'button'; bankKnopf.title = 'Listen to the presets in the list below one after the other: 1 keep, 2 rework, 3 discard';
  ungehoert.type = 'checkbox'; ungehoert.checked = liesUnheard();
  ungehoert.title = 'Only sounds without your verdict: the new ones that are not in the library yet first, then the presets';
  ungehoertText.append(ungehoert, neuZahl); ungehoertText.title = ungehoert.title;
  ungehoert.addEventListener('change', () => { try { globalThis.localStorage?.setItem(UNHEARD_STORE, ungehoert.checked ? '1' : '0'); } catch { /* only now */ } });
  verworfene.type = 'checkbox'; verworfene.title = 'Show the presets discarded on the bench (hidden from the lists otherwise)';
  verworfeneText.append(verworfene, ' show discarded'); verworfeneText.title = verworfene.title;
  const zaehleNeu = async () => {   // how many new drafts wait, in the label of UNHEARD; an old server without the route shows no number
    const r = await holen('/presets/hoerbank/entwuerfe'), drafts = r.code === 200 ? newDrafts(r.j) : [];
    neuZahl.textContent = drafts.length ? ` unheard only (${drafts.length} new)` : ' unheard only';
    return drafts;
  };
  const nachBank = () => { void panel.lade(); void zaehleNeu(); };
  bankKnopf.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (bankKnopf.disabled) return;
    bankKnopf.disabled = true;
    try {
      const passend = (liste) => filterPresets(liste, panel.z.filter, panel.z.geraete ?? []).filter((x) => !x.fehler);
      const laeuft = (await holen('/presets/hoerbank/stand')).j?.aktiv === true;
      const neu = ungehoert.checked && !laeuft ? passend(await zaehleNeu()) : [];
      const ids = benchIds(passend(panel.z.liste ?? []).map((x) => registerId(presetId(x))).filter(Boolean), neu, ungehoert.checked);
      if (!ids.length && !laeuft) { host.melde('No presets in the list to listen to', true); return; }
      oeffneHoerbank({ holen, senden }, { ids, nurUngehoert: ungehoert.checked, anhaengen: laeuft, beiZu: nachBank });
    } finally { bankKnopf.disabled = false; }
  });
  verworfene.addEventListener('change', async () => { zeigeVerworfene = verworfene.checked; await panel.lade(); });
  const zucht = baueZucht({ holen, senden }, { melde: (t, f, s) => host.melde(t, f, s), line: () => host.meldungText?.() ?? '', oeffne: (ids) => oeffneHoerbank({ holen, senden }, { ids, beiZu: () => { nachBank(); void zucht.lade(); } }) });
  const bank = el('div', 'b-bank');
  bank.append(bankKnopf, ungehoertText, verworfeneText);
  kopf.append(zucht.element, bank);

  async function ladeSterne() {
    const ids = await ladeFavoritenIds(host);
    sterne.clear();
    for (const [id, wert] of ids) sterne.set(id, wert);
  }
  wurzel.addEventListener('click', async (ev) => {
    const b = ev.target?.closest?.('[data-preset-aktion]');
    const art = b?.dataset.presetAktion;
    if (!b || b.disabled || !['vorschau', 'stern', 'export'].includes(art)) return;
    const id = b.dataset.presetId;
    if (art === 'export') {
      ev.preventDefault();   // fetched here so that a missing route is seen; the link itself stays a plain download link
      if ((await ladeExport(host, id)).status === 'nicht_da') { nicht.export = true; panel.zeige(); }
    } else if (art === 'vorschau') {
      rendert.add(id); panel.zeige();
      let x; try { x = await vorschau(host, id); } finally { rendert.delete(id); }
      if (x.status === 'nicht_da') nicht.vorschau = true;
      panel.zeige();
    } else {
      if (schreibt.has(id)) return;   // one write per preset at a time, or two quick clicks could arrive in the wrong order
      const n = Number(b.dataset.presetSterne), wert = sterne.get(id) === n ? 0 : n;
      schreibt.add(id);
      let x; try { x = await setzeSterne(host, id, wert); } finally { schreibt.delete(id); }
      if (x.status === 'ok') { if (wert) sterne.set(id, wert); else sterne.delete(id); zeichne(panel.z.liste); } else if (x.status === 'nicht_da') nicht.stern = true;
      panel.zeige();
    }
  });
  // right click on a row: "Add to <collection>"
  wurzel.addEventListener('contextmenu', (e) => {
    const id = e.target?.closest?.('[data-preset-id]')?.dataset.presetId;
    const posten = id ? postenVonPreset((panel.z.liste ?? []).find((x) => `${x.herkunft}/${x.geraet}/${x.slug}` === id)) : null;
    if (!posten) return;
    e.preventDefault();
    zeigeKollektionsMenue(host, posten, e.clientX, e.clientY);
  });
  panel.binde();

  async function laden() {
    a.setze('inhalt');
    if (!wurzel.isConnected) { a.rumpf.textContent = ''; a.rumpf.append(kopf, wurzel); }
    await ladeSterne();
    panel.aktualisiereZiele?.();
    await panel.lade();
    await zucht.lade();
    await zaehleNeu();
  }
  // "Search everything": the panel picks its own rows, by the words of its own field (genre, character, device ...) and by the tag chips
  const filtere = (text, tags) => panel.setzeFilter({ alle: text.trim() || tags.length ? { text, tags } : null });
  return { wurzel: a.wurzel, laden, panel, filtere };
}
