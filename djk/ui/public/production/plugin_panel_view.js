// PRODUCTION (ADR 049): the front panel of a plugin on an effect stage, next to the parameter list. The page server builds the panel (the curated one for a plugin the
// schema library knows, else the automatic one of the plugin's own description) and answers it with the parameter list; this module draws it with the same adapter as the
// plugin instrument's panel (plugin_device.js): positions of the described mapping, `abbildung: 1`. The list keeps the older mapping, its lanes and its text.
import { baueFrontplatte } from '../panel.js';
import { alsListe } from './plugin_parameter.js';
import { autoPanelAusListe, parameterAusListe, pluginAdapter } from './plugin_panel.js';

/** Draws the panel of the list `holeListe()` answers into `ziel`. `sende(werte)` posts `{werte, abbildung: 1}`. Returns {zerstoere} or null (the answer was no list: `fehler` told). */
export async function zeigePluginPanel(ziel, { holeListe, sende, fehler, titel, bau = baueFrontplatte }) {
  const r = alsListe(await holeListe());
  if (r.status !== 200 || !Array.isArray(r.j)) { fehler?.(r); return null; }
  const panel = Array.isArray(r.panel?.sections) && r.panel.sections.length ? r.panel : autoPanelAusListe(r.j, titel);
  const platte = bau(ziel, { panel, parameter: parameterAusListe(r.j), adapter: pluginAdapter(r.j, { sende, fehler }) });
  return { zerstoere: () => platte?.zerstoere?.() };
}
