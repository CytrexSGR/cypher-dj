// The front panel of a plugin as the page server serves it (ADR 049): the automatic panel of the parameter rows (public/production/plugin_description.js), or, for a
// plugin the box schema library knows (schemas/<machine>.json with a `plugin` key), the curated panel: the boxes of the machine file, each control bound to the parameter
// by the plugin's symbol, described from the box schema like any other panel (panel_schemata.ts beschreibePanel). Parameters the mapping does not name follow in boxes of
// their own. Outputs and read-only parameters are no controls. Pure; the stored plugin state and the parameter indices are never touched.
import { autoPanelAusListe } from '../public/production/plugin_panel.js';
import { reglerVon, reglerZeilen, gruppiere, BOX_MAX } from '../public/production/plugin_description.js';
import { beschreibePanel, elementTafel, type Elementtafel } from '../panel_schemata.ts';

type Obj = Record<string, unknown>;
export type PluginKennung = { format: string; pfad?: string; uid?: string };
type PluginMapping = { match: { format: string; uid?: string; pfad?: string }; parameter: Record<string, { box: string; element: string }> };

/** the machine of the library that describes this plugin, or null */
export function pluginMaschine(plugin: PluginKennung | null | undefined, t: (Elementtafel & { plugins?: Record<string, PluginMapping> }) | null = elementTafel()): string | null {
  const plugins = t?.plugins;
  if (!plugin || !plugins) return null;
  for (const [m, p] of Object.entries(plugins)) {
    if (p.match.format !== plugin.format) continue;
    if ((p.match.uid && p.match.uid === plugin.uid) || (p.match.pfad && p.match.pfad === plugin.pfad)) return m;
  }
  return null;
}

const kuerze = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, n).trimEnd());

/** The panel of a plugin: {panel, maschine} where `maschine` names the curated mapping that was used (null: the automatic panel). */
export function pluginPanel(zeilen: Obj[], plugin: PluginKennung | null, titel: string, t: (Elementtafel & { plugins?: Record<string, PluginMapping> }) | null = elementTafel()): { panel: Obj; maschine: string | null } {
  const maschine = pluginMaschine(plugin, t);
  if (!maschine || !t) return { panel: autoPanelAusListe(zeilen, titel) as Obj, maschine: null };
  const abbild = t.plugins![maschine].parameter, boxen = t.machines[maschine];
  const rows = reglerZeilen(zeilen) as Obj[];
  const bekannt = new Set<number>();
  const sektionen: Obj[] = [];
  for (const [box, b] of Object.entries(boxen)) {
    const controls: Obj[] = [];
    for (const el of b.elements) {
      const sym = Object.keys(abbild).find((s) => abbild[s].box === box && abbild[s].element === el.id);
      const q = sym ? rows.find((r) => r.symbol === sym) : undefined;
      if (!q) continue;
      bekannt.add(q.index as number);
      const c = reglerVon(q, { id: el.id }) as Obj;
      for (const f of ['steps', 'display', 'role', 'prio', 'short']) delete c[f];   // the box schema says these
      controls.push(c);
    }
    if (controls.length) sektionen.push({ id: box, title: kuerze(box.toUpperCase(), 24), cols: Math.min(4, controls.length), schema: b.schema, controls });
  }
  const rest = rows.filter((r) => !bekannt.has(r.index as number));
  gruppiere(rest).forEach((g, i) => {
    const controls = g.rows.map((q: Obj) => { const c = reglerVon(q, { id: `p${String(q.index)}` }) as Obj; return c; });
    sektionen.push({ id: `x${i + 1}`, title: kuerze(String(g.titel), 24), cols: Math.min(4, controls.length), role: 'setup', controls });
  });
  const name = kuerze(titel || 'Plugin', 40);
  const roh = { format: 'cypherdj-panel/2', geraet: { art: 'plugin', name }, title: name, sections: sektionen };
  const panel = beschreibePanel(roh, maschine, t) as Obj;
  const da = new Set((panel.sections as Obj[]).map((s) => s.id));
  for (const s of panel.sections as Obj[]) if (Array.isArray(s.with)) { s.with = (s.with as string[]).filter((w) => da.has(w) && w !== s.id); if (!(s.with as string[]).length) delete s.with; }
  void BOX_MAX;
  return { panel, maschine };
}
