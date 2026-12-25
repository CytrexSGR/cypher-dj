// PRODUCTION (plan 1.11 task 17): the parameters and the window of the plugin instrument of a track. The same list module as a plugin effect stage
// (plugin_parameter.js); only the routes differ: /proj/spur/<spur_id>/geraet/{parameter,param,fenster}. The values live in the plugin host, not in the project.
import { baueParameterListe, alsListe } from './plugin_parameter.js';
import { baueFrontplatte } from '../panel.js';
import { autoPanelAusListe, parameterAusListe, pluginAdapter } from './plugin_panel.js';
export const GERAET_FENSTER_TEXT = { kein_fenster: 'This plugin has no window', keine_anzeige: 'The studio machine has no display for a plugin window',
  host_fehlt: 'The plugin host is not ready' };
export const geraetWeg = (spurId) => `/proj/spur/${encodeURIComponent(spurId)}/geraet`;
// The panel writes parameter positions of one plugin, and track ids repeat across projects: it closes when the project or the plugin on its track is
// another one. One project hook per page context looks after the open panel; a page whose context has no such hook (the SESSION dock) finds it out at
// the next write.
let offenesPanel = null;   // {ctx, el, gilt(projekt)}
const mitHaken = new WeakSet();
// a small panel under the page body; one at a time, closed by a second pick. Default view: the automatic front panel built from the parameter list;
// the "List" toggle shows the searchable list (and "Panel" brings the panel back). `bau` lets a test replace the two builders.
export function oeffnePluginGeraet(ctx, s, wurzel = document, bau = { liste: baueParameterListe, platte: baueFrontplatte }) {
  const alt = wurzel.querySelector('.p-ins-popover.p-geraet-plugin');
  if (alt) { const gleich = alt.dataset.spur === s.id; (alt.schliesse ?? (() => alt.remove()))(); if (gleich) return null; }
  const el = wurzel.createElement ? wurzel.createElement('div') : document.createElement('div');
  el.className = 'p-ins-popover p-geraet-plugin'; el.dataset.spur = s.id;
  const weg = geraetWeg(s.id);
  // The paths are built from `weg` (/proj/spur/<id>/geraet), so the guard (tests/ui_aufrufer_pflicht.test.mjs) cannot see them:
  // ui-ruft: GET /proj/spur/:spur/geraet/parameter
  // ui-ruft: POST /proj/spur/:spur/geraet/param
  const holeListe = async () => alsListe(await ctx.holeGet(`${weg}/parameter`));
  // the project (slug and name) and the plugin on the track, as far as the context tells; null: it tells nothing
  const wessen = (p) => (p ? JSON.stringify([ctx.st?.slug, p.name, p.spuren?.find((x) => x.id === s.id)?.geraet?.plugin]) : null);
  const beimOeffnen = wessen(ctx.st?.projekt);
  const gilt = (p) => beimOeffnen === null || wessen(p) === beimOeffnen;
  const schreibe = (koerper) => {
    if (!gilt(ctx.st?.projekt)) { el.schliesse(); return Promise.resolve(null); }
    return ctx.holeJson(`${weg}/param`, koerper);
  };
  const sende = (w) => schreibe({ werte: w });                       // the list: positions of the older mapping (its text and its lanes)
  const sendePanel = (w) => schreibe({ werte: w, abbildung: 1 });   // the panel: stage selectors and log knobs send the positions of the described mapping (ADR 049)
  const fehler = (r) => ctx.melde(ctx.antwortText(r), true);
  const d = wurzel.createElement ? wurzel : document;
  let listeAn = false, platte = null, stand = 0;
  const umschalter = d.createElement('button');
  umschalter.type = 'button'; umschalter.className = 'p-ins-liste';
  const inhalt = d.createElement('div');
  inhalt.className = 'p-geraet-inhalt';
  const zeige = async () => {
    const mein = ++stand;
    platte?.zerstoere?.(); platte = null;
    umschalter.textContent = listeAn ? 'Panel' : 'List';
    umschalter.setAttribute('aria-label', `${listeAn ? 'Show the front panel' : 'Show the parameter list'} of the plugin on ${s.name ?? s.id}`);
    inhalt.replaceChildren?.();
    if (listeAn) { bau.liste(inhalt, { holeListe, sende, fehler }); return; }
    // a host that is not ready (409 host_fehlt), an error answer or a thrown fetch leaves one line and a Retry in the area, never an empty one
    const zeile = (text) => {
      const p = d.createElement('p'), b = d.createElement('button');
      p.textContent = text; b.type = 'button'; b.className = 'p-geraet-neu'; b.textContent = 'Retry';
      b.addEventListener('click', () => { zeige(); });
      inhalt.replaceChildren?.(p, b);
    };
    let r;
    try { r = await holeListe(); } catch (e) { if (mein === stand) zeile(`The plugin parameters could not be read: ${e.message}`); return; }
    if (mein !== stand) return;   // toggled meanwhile
    if (r.status !== 200 || !Array.isArray(r.j)) { fehler(r); zeile(`The plugin parameters could not be read: ${GERAET_FENSTER_TEXT[r.j?.fehler] ?? ctx.antwortText(r)}`); return; }
    const titel = String(s.name ?? 'Plugin');
    // ADR 049: the page server builds the panel (the curated one for a plugin the schema library knows); the page's own automatic panel is the fallback
    const dasPanel = Array.isArray(r.panel?.sections) && r.panel.sections.length ? r.panel : autoPanelAusListe(r.j, titel);
    platte = bau.platte(inhalt, { panel: dasPanel, parameter: parameterAusListe(r.j), adapter: pluginAdapter(r.j, { sende: sendePanel, fehler }) });
  };
  umschalter.addEventListener('click', () => { listeAn = !listeAn; zeige(); });
  // a fixed overlay: a close button as first child and Esc close it; the Esc listener leaves together with the element
  const zu = d.createElement('button');
  zu.type = 'button'; zu.className = 'p-geraet-zu'; zu.textContent = '✕'; zu.setAttribute('aria-label', 'Close the plugin panel');
  const taste = (e) => { if (e.key === 'Escape') el.schliesse(); };
  el.schliesse = () => { platte?.zerstoere?.(); platte = null; stand++; el.remove(); d.removeEventListener?.('keydown', taste); };
  zu.addEventListener('click', () => el.schliesse());
  d.addEventListener?.('keydown', taste);
  el.append(zu, umschalter, inhalt);
  offenesPanel = { ctx, el, gilt };
  if (ctx.beimProjekt && !mitHaken.has(ctx)) {
    mitHaken.add(ctx);
    ctx.beimProjekt.push((p, wechsel) => { if (offenesPanel?.ctx === ctx && (wechsel || !p || !offenesPanel.gilt(p))) offenesPanel.el.schliesse(); });
  }
  zeige();
  (wurzel.body ?? document.body).append(el);
  return el;
}
let fensterAn = new Set();
// opens the window of the plugin in the host, or closes it when this page opened it before
export async function schaltePluginFenster(ctx, s) {
  const an = !fensterAn.has(s.id);
  // ui-ruft: POST /proj/spur/:spur/geraet/fenster
  const r = await ctx.holeJson(`${geraetWeg(s.id)}/fenster`, { an });
  if (r.status !== 200) { ctx.melde(GERAET_FENSTER_TEXT[r.j?.fehler] ?? ctx.antwortText(r), true); return false; }
  if (r.j?.fenster) fensterAn.add(s.id); else fensterAn.delete(s.id);
  return true;
}
