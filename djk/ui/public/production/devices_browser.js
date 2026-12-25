// PRODUCTION (package 1.16 rest, S3): the DEVICES list of the browser column, from GET /presets/katalog. Instruments (RB-338, Surge, one entry
// per instrument graph) and effects (Compressor active; EQ, Saett, Hall shown greyed with their reason). Every row is draggable with
// the type application/x-djk-geraet (drag.js geraetNutzlast); storage.js turns a drop into spur_neu or insert_setzen.
import { GERAET_TYP, geraetNutzlast, instrumentBefehl, effektBefehl } from './drag.js';
import { wahlAbschnitte, passtSuche, anzeigeVon, nebenText, sortiere, leseAchse, merkeAchse, beiAchse, offenLesen, merkeOffen, istOffen, zuletztLesen, merkeZuletzt } from '../instrument_groups.js';
import { FAVORITEN_SLUG as FAVORITEN, ZULETZT_SLUG } from '../usage.js';
import { esc as html } from '../util.js';

const FILTER_SPEICHER = 'djk-geraete-filter';   // the chosen filter chip, per browser (a convenience)

/** The instruments in display order: RB-338 and Surge (the rows without a graph) first, then EVERY graph row grouped by the axis (hidden and sample rows included, so that a row keeps its
 *  index whatever is searched, folded away or hidden behind "Show all"; inside a group by the other axis, then by name). */
export function instrumenteGeordnet(k, achse = 'prinzip') {
  const alle = k?.instrumente ?? [];
  return [...alle.filter((e) => !e.graph), ...sortiere(alle.filter((e) => e.graph), achse)];
}
/** Every entry in one fixed order: the index of a row (data-geraet-i) is its index here, so a drag, a double click and a right click find their entry however the list is filtered or folded. */
export const eintraege = (k, achse = 'prinzip') => [...instrumenteGeordnet(k, achse), ...(k?.effekte ?? [])];

/** The key of a device in a collection (collections: {art:'geraet', geraet}): bk:<graph> for a graph, else the device name; null for none. Pure. */
export const geraetKey = (e) => (!e || typeof e.geraet !== 'string' ? null : e.geraet === 'bk' ? (typeof e.graph === 'string' ? `bk:${e.graph}` : null) : e.geraet);

/** The head of the DEVICES list, drawn once (the list under it is redrawn, the search field keeps the focus): the search field and the Type / Role switch. */
export const GERAETE_KOPF_HTML = '<div class="geraete-kopf"><input type="search" class="geraete-suche" placeholder="Search instruments" aria-label="Search instruments" autocomplete="off" spellcheck="false">'
  + '<span class="geraete-achse" role="group" aria-label="Group by"><button type="button" class="geraete-achse-knopf" data-achse="prinzip">Type</button><button type="button" class="geraete-achse-knopf" data-achse="rolle">Role</button></span></div>';
/** Marks the pressed key of the Type / Role switch inside `kopf` (any element holding the buttons). */
export function markiereAchse(kopf, achse) {
  for (const k of kopf?.querySelectorAll?.('[data-achse]') ?? []) { const an = k.dataset?.achse === achse; k.classList?.toggle('an', an); k.setAttribute?.('aria-pressed', String(an)); }
}

/** The list of the instruments and effects.
 *  `opt.zeigen(e)` -> whether the row is listed (a collection filter); hidden rows keep their index, so data-geraet-i still points into eintraege().
 *  `opt.favoriten` = Set of device keys with a star; `opt.stern` = whether rows carry the star button.
 *  `opt.suche` = the search text, `opt.zeigeAlle` = the hidden entries too, `opt.offen` = {group id: boolean} of the axis, `opt.zuletzt` = the names last chosen (newest first).
 *  The instruments are grouped as in the picker (Recent, Favourites, Flagship, the groups of the axis, Samples) with a count; a group is folded by a click on its head. */
export function geraeteHtml(k, achse = 'prinzip', opt = {}) {
  if (!k) return '<p class="geraete-leer">Loading…</p>';
  const zeigen = opt.zeigen ?? (() => true), fav = opt.favoriten ?? new Set(), suche = String(opt.suche ?? '').trim(), gefiltert = typeof opt.zeigen === 'function';
  const nr = new Map(eintraege(k, achse).map((e, i) => [e, i]));
  const zeile = (e) => {
    // a disabled effect stays draggable: its drop gives no command, only its reason (T6.5 drags EQ for that)
    const n = nr.get(e), ziehbar = !!geraetNutzlast(e), aus = e.aktiv === false;
    const neben = e.graph && e.ziel === 'spur_neu' ? nebenText(e, achse) : '';
    const key = geraetKey(e), an = key !== null && fav.has(key);
    const stern = opt.stern && key !== null ? `<button type="button" class="geraete-stern${an ? ' an' : ''}" data-stern="${html(key)}" aria-pressed="${an}" title="${an ? 'Remove from favourites' : 'Mark as favourite'}">${an ? '★' : '☆'}</button>` : '';
    const name = e.graph ? anzeigeVon(e) : e.titel, dateiname = e.graph && name !== e.graph ? `${e.graph} · ` : '';   // the file name stays readable in the tooltip
    return `<li data-geraet-i="${n}" class="geraete-zeile${aus ? ' aus' : ''}"${e.grund ? ` title="${html(e.grund)}"` : e.ziel === 'spur_neu' ? ` title="${html(dateiname)}Double-click or drag to add as a track"` : ''} draggable="${ziehbar}">`
      + `${stern}<span class="geraete-name">${html(name)}</span>${neben ? `<span class="geraete-neben">· ${html(neben)}</span>` : ''}</li>`;
  };
  const inst = instrumenteGeordnet(k, achse).filter((e) => zeigen(e));
  let reihen = inst.filter((e) => !e.graph && passtSuche(e, suche)).map(zeile).join('');
  const favNamen = new Set([...fav].filter((x) => typeof x === 'string' && x.startsWith('bk:')).map((x) => x.slice(3)));
  const r = wahlAbschnitte(inst.filter((e) => e.graph), { achse, suche, zuletzt: gefiltert ? [] : opt.zuletzt ?? [], favoriten: gefiltert ? [] : favNamen, zeigeAlle: opt.zeigeAlle === true, offen: opt.offen ?? {} });
  for (const g of r.abschnitte) {
    reihen += `<li class="geraete-gruppe${g.offen ? '' : ' zu'}" data-gruppe="${html(g.id)}" role="button" tabindex="0" aria-expanded="${g.offen}"><h5>${html(g.name)}</h5><span class="geraete-zahl">${g.anzahl}</span></li>`;
    if (g.offen) reihen += g.eintraege.map(zeile).join('');
  }
  const eff = (k.effekte ?? []).filter((e) => zeigen(e) && passtSuche(e, suche)).map(zeile).join('');
  const leer = '<li class="geraete-zeile geraete-leer">None in this filter</li>';
  const alle = r.ausgeblendet > 0 || opt.zeigeAlle === true
    ? `<p class="geraete-fuss"><button type="button" class="geraete-alle" data-alle>${opt.zeigeAlle === true ? 'Hide extras' : `Show all (${r.ausgeblendet})`}</button></p>` : '';
  return `<h4>INSTRUMENTS</h4><p class="geraete-hinweis">Double-click or drag an instrument to add it as a track</p><ul class="geraete-liste">${reihen || (suche ? '<li class="geraete-zeile geraete-leer">No instrument matches</li>' : leer)}</ul>${alle}`
    + `<h4>EFFECTS</h4><ul class="geraete-liste">${eff || leer}</ul>`;
}

/** The filter chips above the DEVICES list: All, the favourites (star) and every other collection that holds a device. `koll` = [{slug, name, keys:Set}]. Pure. */
export function filterHtml(koll, filter) {
  const chip = (wert, text, titel) => `<button type="button" class="geraete-chip${filter === wert ? ' an' : ''}" data-filter="${html(wert)}" aria-pressed="${filter === wert}" title="${html(titel)}">${html(text)}</button>`;
  return `<div class="geraete-filter">${chip('alle', 'All', 'Every device')}${chip(FAVORITEN, '★', 'Only the devices with a star')}`
    + koll.filter((c) => c.slug !== FAVORITEN && c.keys.size).map((c) => chip(c.slug, c.name, `Only the devices in the collection ${c.name} (right click a row: Add to, New collection)`)).join('') + '</div>';
}

// ---- plan 1.11 task 11: the group PLUGINS (foreign plugins from the index, GET /plugins) ----
// A blocked entry is greyed with its reason as the tooltip and is not draggable. An effect drags as {art: 'host', plugin_id}; an instrument is listed and marked,
// its drop and click come with a later task. The head (search, format, RESCAN) stays; only the list under it is redrawn.
export const PLUGIN_GRUND_TEXT = {
  abgestuerzt: 'The plugin crashed while it was scanned', zeit: 'The plugin took too long while it was scanned', ungueltig: 'The plugin file is not a valid plugin',
  mehrklassen: 'The file holds several plugins; the shim that loads them one by one is not built (run vst3_klasse/build.sh)',
};
export const pluginGrund = (e) => (e.status === 'blockiert' ? (e.text ?? PLUGIN_GRUND_TEXT[e.grund] ?? 'Blocked') : '');
export const pluginNutzlast = (e) => {
  if (!e || e.status !== 'ok' || typeof e.id !== 'string') return null;
  if (e.art === 'effekt') return { art: 'host', plugin_id: e.id, titel: e.name };
  return e.art === 'instrument' ? { art: 'instrument', plugin_id: e.id, titel: e.name } : null;   // plan 1.11 task 17: an instrument makes a track
};
// the command that creates the plugin instrument track (no slot: the server takes the first free host slot; slot_belegt when both are used)
export const pluginSpurBefehl = (n) => ({ label: `Add ${n.titel ?? 'plugin'} track`,
  befehl: { befehl: 'spur_neu', art: 'instrument', name: String(n.titel ?? 'Plugin').slice(0, 80), geraet: { art: 'wirt', name: 'plugin', plugin_id: n.plugin_id } } });
// POST /plugins/rescan answers when the scan STARTS; GET /plugins carries {scan: {laeuft}}. While a scan runs the list is read again after
// SCAN_NACHLESEN_MS, or it stays the one from before the scan (2026-12-06: RESCAN showed "No plugins found" while the scan found 393)
export const SCAN_NACHLESEN_MS = 1000;
export const nachlesenNach = (r, verbunden) => (verbunden && r?.status === 200 && r.j?.scan?.laeuft === true ? SCAN_NACHLESEN_MS : 0);
export function pluginZeilenHtml(liste) {
  if (!liste.length) return '<li class="geraete-leer">No plugins found</li>';
  return liste.map((e, n) => {
    const aus = e.status === 'blockiert', inst = e.art === 'instrument', ziehbar = !!pluginNutzlast(e);
    const titel = aus ? pluginGrund(e) : inst ? 'Click or drag onto the arrangement to add an instrument track' : `${e.name}${e.hersteller ? ` by ${e.hersteller}` : ''}`;
    return `<li data-plugin-i="${n}" class="geraete-zeile plugin-zeile${aus ? ' aus' : ''}${inst ? ' instrument' : ''}" title="${html(titel)}" draggable="${ziehbar}">`
      + `<span class="geraete-name">${html(e.name)}</span><span class="geraete-art plugin-format">${html(e.format)}</span>`
      + (inst ? '<span class="geraete-art plugin-instrument">instrument</span>' : '') + (aus ? `<span class="plugin-grund">${html(pluginGrund(e))}</span>` : '') + '</li>';
  }).join('');
}

export function bindeGeraeteBrowser(ctx) {
  const wurzel = document.getElementById('geraete-browser');
  if (!wurzel) return;
  let katalog = null, geladen = false, achse = leseAchse(), suchText = '', zeigeAlle = false;   // achse: the grouping the rows were drawn with (a drag looks its entry up in the same order)
  let plugins = [], pluginsGeladen = false, pluginTimer = null, scanTimer = 0;
  wurzel.innerHTML = GERAETE_KOPF_HTML + '<div data-teil="geraete">' + geraeteHtml(null) + '</div>'
    + '<div class="plugin-gruppe" data-teil="plugins"><h4>PLUGINS</h4><div class="plugin-kopf">'
    + '<input type="search" class="plugin-suche" placeholder="Search plugins" aria-label="Search plugins">'
    + '<select class="plugin-format" aria-label="Plugin format"><option value="">All</option><option value="vst3">VST3</option><option value="lv2">LV2</option></select>'
    + '<button class="plugin-rescan tb tb-klein" title="Scan the plugin folders again">Rescan</button></div>'
    + '<div class="plugin-stand" aria-live="polite"></div><ul class="geraete-liste plugin-liste"></ul></div>';
  const teilG = wurzel.querySelector('[data-teil="geraete"]'), kopf = wurzel.querySelector('.geraete-kopf'), geraeteSuche = wurzel.querySelector('.geraete-suche'), suche = wurzel.querySelector('.plugin-suche'), format = wurzel.querySelector('.plugin-format');
  const knopf = wurzel.querySelector('.plugin-rescan'), stand = wurzel.querySelector('.plugin-stand'), pl = wurzel.querySelector('.plugin-liste');
  // favourites and own groups (Andreas 2026-11-18: "ein favoritensternchen ... nur nach fav filtern ... eigene gruppen anlegen und zuordnen"): the collections
  // of the server (/kollektionen) that hold devices; the star writes the collection `favourites`, a right click on a row adds to any other (collections.js)
  markiereAchse(kopf, achse);
  let koll = [];   // [{slug, name, keys: Set of device keys}]
  let filter = 'alle';
  try { filter = globalThis.localStorage?.getItem(FILTER_SPEICHER) || 'alle'; } catch { /* no storage: All */ }
  const favoriten = () => koll.find((c) => c.slug === FAVORITEN)?.keys ?? new Set();
  const zeichne = () => {
    if (!geladen) return;
    if (filter !== 'alle' && !koll.some((c) => c.slug === filter)) filter = 'alle';   // a deleted collection
    const keys = filter === 'alle' ? null : koll.find((c) => c.slug === filter)?.keys ?? new Set();
    teilG.innerHTML = filterHtml(koll, filter) + geraeteHtml(katalog, achse, { zeigen: keys ? (e) => keys.has(geraetKey(e)) : undefined, favoriten: favoriten(), stern: true,
      suche: suchText, zeigeAlle, offen: offenLesen(achse), zuletzt: zuletztLesen() });
    markiereAchse(kopf, achse);
  };
  async function ladeKoll() {
    const r = await ctx.holeGet('/kollektionen');
    if (r.status !== 200 || !Array.isArray(r.j)) return;
    const neu = [];
    for (const c of r.j.filter((x) => x.slug !== ZULETZT_SLUG)) {
      const d = await ctx.holeGet(`/kollektionen/${encodeURIComponent(c.slug)}`);
      const keys = new Set((d.j?.posten ?? []).filter((p) => p?.art === 'geraet' && typeof p.geraet === 'string').map((p) => p.geraet));
      neu.push({ slug: c.slug, name: c.name ?? c.slug, keys });
    }
    if (!neu.some((c) => c.slug === FAVORITEN)) neu.unshift({ slug: FAVORITEN, name: 'Favourites', keys: new Set() });
    const abdruck = (l) => JSON.stringify(l.map((c) => [c.slug, c.name, [...c.keys].sort()]));
    if (abdruck(neu) === abdruck(koll)) return;   // unchanged: no redraw (a redraw under the pointer would cancel a drag that just started)
    koll = neu;
    zeichne();
  }
  async function lade() {
    const r = await ctx.holeGet('/presets/katalog');
    if (r.status === 200) { katalog = r.j; geladen = true; achse = leseAchse(); zeichne(); ladeKoll(); }
    else teilG.innerHTML = `<p class="geraete-leer">Devices: ${html(ctx.antwortText?.(r) ?? r.j?.text ?? 'not available')}</p>`;
  }
  teilG.addEventListener('click', async (e) => {
    const chip = e.target.closest?.('[data-filter]');
    if (chip) { filter = chip.dataset.filter; try { globalThis.localStorage?.setItem(FILTER_SPEICHER, filter); } catch { /* only now */ } zeichne(); return; }
    const gruppe = e.target.closest?.('[data-gruppe]');
    if (gruppe && !e.target.closest?.('[data-stern]')) {   // fold a group (while searching every group with a hit is open)
      if (suchText.trim() === '') { const id = gruppe.dataset.gruppe; merkeOffen(achse, id, !istOffen(offenLesen(achse), id)); zeichne(); }
      return;
    }
    if (e.target.closest?.('[data-alle]')) { zeigeAlle = !zeigeAlle; zeichne(); return; }
    const stern = e.target.closest?.('[data-stern]');
    if (!stern) return;
    e.stopPropagation();
    const key = stern.dataset.stern, an = !favoriten().has(key);
    const r = await ctx.holeJson(`/kollektionen/${FAVORITEN}/posten`, an ? { hinzu: [{ art: 'geraet', geraet: key }] } : { weg: [{ art: 'geraet', geraet: key }] });
    if (r.status !== 200) { ctx.melde(ctx.antwortText?.(r) ?? 'The favourites could not be changed', true); return; }
    const f = koll.find((c) => c.slug === FAVORITEN);
    if (f) { if (an) f.keys.add(key); else f.keys.delete(key); }
    zeichne();
  });
  teilG.addEventListener('keydown', (e) => {   // Enter or Space on a group head folds it
    const gruppe = e.target.closest?.('[data-gruppe]');
    if (gruppe && (e.key === 'Enter' || e.key === ' ') && suchText.trim() === '') { e.preventDefault(); const id = gruppe.dataset.gruppe; merkeOffen(achse, id, !istOffen(offenLesen(achse), id)); zeichne(); }
  });
  geraeteSuche?.addEventListener('input', () => { suchText = geraeteSuche.value; zeichne(); });
  geraeteSuche?.addEventListener('keydown', (e) => { if (e.key === 'Escape' && geraeteSuche.value !== '') { e.preventDefault(); geraeteSuche.value = ''; suchText = ''; zeichne(); } });
  kopf?.addEventListener('click', (e) => { const k = e.target.closest?.('[data-achse]'); if (k) merkeAchse(k.dataset.achse); });   // the page-wide listener below redraws
  teilG.addEventListener('mouseenter', () => { if (geladen) ladeKoll(); });   // a right click elsewhere may have changed a collection
  async function ladePlugins() {
    const q = new URLSearchParams({ text: suche.value.trim(), art: '', format: format.value });
    const r = await ctx.holeGet(`/plugins?${q}`);
    const liste = Array.isArray(r.j) ? r.j : r.j?.plugins;   // GET /plugins answers {plugins, scan}
    if (r.status === 200 && Array.isArray(liste)) { plugins = liste; pluginsGeladen = true; pl.innerHTML = pluginZeilenHtml(plugins); stand.textContent = ''; }
    else { stand.textContent = `Plugins: ${ctx.antwortText?.(r) ?? 'not available'}`; }
    clearTimeout(scanTimer);
    const nach = nachlesenNach(r, wurzel.isConnected);
    if (nach) { stand.textContent = 'Scanning…'; scanTimer = setTimeout(ladePlugins, nach); }
  }
  suche.addEventListener('input', () => { clearTimeout(pluginTimer); pluginTimer = setTimeout(ladePlugins, 200); });
  format.addEventListener('change', ladePlugins);
  knopf.addEventListener('click', async () => {
    knopf.disabled = true; stand.textContent = 'Scanning…';
    const r = await ctx.holeJson('/plugins/rescan', {});
    knopf.disabled = false;
    if (r.status === 200 || r.status === 202) { stand.textContent = ''; await ladePlugins(); } else { stand.textContent = ''; ctx.melde(ctx.antwortText(r), true); }
  });
  const zeileHost = (li) => pluginNutzlast(plugins[Number(li?.dataset.pluginI)]);
  pl.addEventListener('dragstart', (e) => {
    const n = zeileHost(e.target.closest?.('[data-plugin-i]'));
    if (!n) { e.preventDefault(); return; }
    e.dataTransfer.setData(GERAET_TYP, JSON.stringify(n)); e.dataTransfer.effectAllowed = 'copy';
  });
  // a click puts an effect on the first selected strip's chain (the same path as the drop: ctx.fuegePluginEin from storage.js)
  pl.addEventListener('click', (e) => {
    const li = e.target.closest?.('[data-plugin-i]');
    if (!li) return;
    const el = plugins[Number(li.dataset.pluginI)];
    if (el.status === 'blockiert') { ctx.melde(pluginGrund(el), true); return; }
    const n = pluginNutzlast(el);
    if (n?.art === 'instrument') { const r = pluginSpurBefehl(n); ctx.aendere(r.label, [r.befehl]); return; }
    if (n) ctx.fuegePluginEin?.(n);
  });
  // a double click does what the drop does (Andreas 2026-11-18: "machen wir es mit doppelclick anstatt ziehen"): an instrument adds a new track, an effect goes
  // to the end of the chain of the first selected strip (none selected: the reason, nothing sent)
  teilG.addEventListener('dblclick', (e) => {
    const li = e.target.closest?.('[data-geraet-i]');
    if (!li || !katalog || e.target.closest?.('[data-stern]')) return;
    const eintrag = eintraege(katalog, achse)[Number(li.dataset.geraetI)], n = geraetNutzlast(eintrag);
    if (!n) return;
    if (n.ziel === 'spur_neu') { if (eintrag.graph) merkeZuletzt(eintrag.graph); const r = instrumentBefehl(n); ctx.aendere(r.label, [r.befehl]); return; }
    const strang = [...(ctx.st?.spurWahl ?? [])][0];
    if (!strang) { ctx.melde('Select a track first (click its head), then double click the effect', true); return; }
    const r = effektBefehl(ctx.st.projekt, strang, n);
    if (r.fehler) { ctx.melde(r.text, true); return; }
    ctx.aendere(r.label, [r.befehl]);
  });
  teilG.addEventListener('dragstart', (e) => {
    const li = e.target.closest?.('[data-geraet-i]');
    const eintrag = eintraege(katalog, achse)[Number(li?.dataset.geraetI)], n = geraetNutzlast(eintrag);
    if (!n) { e.preventDefault(); return; }
    if (n.ziel === 'spur_neu' && eintrag.graph) merkeZuletzt(eintrag.graph);
    e.dataTransfer.setData(GERAET_TYP, JSON.stringify(n)); e.dataTransfer.effectAllowed = 'copy';
  });
  beiAchse((neu) => { achse = neu; markiereAchse(kopf, neu); if (geladen) zeichne(); });   // the page-wide grouping changed: redraw, send nothing
  // the list is hidden while the browser component is docked (browser.css); then its own section loads catalogue and plugins and this one stays still
  ctx.beimSichtwechsel.push((an) => { if (!an || wurzel.getClientRects?.().length === 0) return; if (!geladen) lade(); if (!pluginsGeladen) ladePlugins(); });
}
