// PRODUCTION (front panels task 12): an automatic front panel for a plugin (host insert or instrument), built on the page from the parameter list
// the host answers (plugin_parameter.js). Pure: autoPanelAusListe / parameterAusListe make data, pluginAdapter sends through the list's own send path.
// A list row: {index, name, wert (0..1), min?, max?, einheit?, stufen?: [names] | schritte?: n, and the host's description: symbol?, gruppe?, typ?, hints?, art?, kurve?}. Parameters are addressed by their index (a string).
import { PANEL_MAX, stufenVon, abschnitte } from './plugin_description.js';
export { stufenVon };
export const PANEL_MAX_REGLER = PANEL_MAX;   // controls on the panel; the rest stays reachable through the list
const kuerze = (s, n) => { const t = String(s ?? ''); return t.length <= n ? t : t.slice(0, n).trimEnd(); };
const endlich = (x) => typeof x === 'number' && Number.isFinite(x);
/** The value of a row in the position of the described mapping (what the panel's stage selectors and log readouts mean): `position` where it differs from `wert`, else `wert`. The list and its lanes read `wert`. */
export const positionVon = (q) => (endlich(q?.position) ? q.position : q?.wert);
const label = (q) => kuerze(String(q.name ?? '').trim() || `Param ${q.index}`, 24);

/** The list -> a cypherdj-panel/2 for geraet {art:'plugin', name}. The element description (ADR 049, plugin_description.js): a selector or switch where the
 *  host says the parameter is stepped, a knob with steps/select display for longer lists, a role and prio for the eight that play, sections by the plugin's
 *  groups, else blocks of 8; at most 64 controls, outputs and read-only parameters are left out. */
export function autoPanelAusListe(liste, titel) {
  const sections = abschnitte(liste);
  const name = kuerze(titel || 'Plugin', 40);
  return { format: 'cypherdj-panel/2', geraet: { art: 'plugin', name }, title: name, sections };
}

/** {param: Parameter entry} for the readouts of baueFrontplatte (panel_display.js): the list's real range and unit when it states one (the same text as the
 *  list's own value text, plugin_parameter.js paramWertText), else 0..1 shown as percent. Stepped rows carry their options. */
export function parameterAusListe(liste) {
  const aus = {};
  for (const q of Array.isArray(liste) ? liste : []) {
    if (q?.index === undefined || q.index === null) continue;
    const spanne = endlich(q.min) && endlich(q.max) && q.max !== q.min;
    const st = stufenVon(q);
    aus[String(q.index)] = { name: String(q.index), label: label(q), min: spanne ? q.min : 0, max: spanne ? q.max : 1, log: !!(spanne && q.kurve === 'log' && q.min > 0), ...(spanne && q.einheit ? { einheit: q.einheit } : {}),
      vorgabe: endlich(positionVon(q)) ? positionVon(q) : 0.5, ...(st ? { stufen: st } : {}) };
  }
  return aus;
}

/** The adapter of baueFrontplatte over the list's send path: set() collects and sends ONE sende(werte) with the latest values every `entprellMs` (30 ms, a
 *  fixed-interval throttle: the timer is not restarted by a further set(), so a long turn sends while it goes on), ende() sends at once. sende(werte): Promise<{status, j}> of POST .../param {werte: {<index>: 0..1}, abbildung: 1} (positions of the described mapping); the server's answer {werte} corrects the shown values. */
export function pluginAdapter(liste, { sende, fehler, entprellMs = 30, zeitgeber = globalThis } = {}) {
  const wert = {}, offen = {};
  for (const q of Array.isArray(liste) ? liste : []) if (q?.index !== undefined && endlich(positionVon(q))) wert[String(q.index)] = positionVon(q);
  let timer = null;
  const schicke = async () => {
    if (timer !== null) { zeitgeber.clearTimeout(timer); timer = null; }
    const werte = { ...offen };
    for (const p of Object.keys(werte)) delete offen[p];
    if (!Object.keys(werte).length) return;
    const r = await sende(werte);
    if (r && r.status === 200 && r.j?.werte) { for (const [p, v] of Object.entries(r.j.werte)) if (!(p in offen) && endlich(v)) wert[p] = v; }
    else if (r && r.status !== 200) fehler?.(r);
  };
  return {
    get: (p) => wert[String(p)],
    set: (p, v) => { wert[String(p)] = v; offen[String(p)] = v; if (timer === null) timer = zeitgeber.setTimeout(schicke, entprellMs); },
    ende: schicke,
  };
}
