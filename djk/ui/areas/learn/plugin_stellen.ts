// The box of the plugin parameter a knob row `plug/<slot>/k<m>` drives right now (ADR 049): the controller follow tells it with the page assignment (the program of the
// plugin's generated pages in front), GET /lernen and the learn colours read it. Volatile like the page assignment itself (plugins/controls_weiterleitung.ts): nothing here is
// stored; without an assignment a plug row has no box, as before. `box` is the position of the box in the panel, `schema` the box schema of a curated plugin (its family
// gives the fixed colour), `variante` the rank of the box among the boxes of the same family (the shade).
export type PluginStelle = { box: number; schema?: string; variante: number; graph: string; lesung?: PluginLesung };
/** How the position 0..1 of a parameter reads as the plugin prints it (the fields of the parameter row: art, min, max, einheit, kurve, stufen, punkte). */
export type PluginLesung = { art: string; min: number; max: number; einheit: string; kurve?: string; stufen?: readonly string[]; punkte?: readonly number[] };

const reihen = new Map<string, readonly (PluginStelle | undefined)[]>();   // `plug/<slot>` (host stage) or `plugi/<slot>` (plugin instrument host, ADR 052)
const ZEILE = /^(plug\/[1-8]|plugi\/[1-2])\/k([1-9]|1[0-6])$/;

/** The boxes of the 16 knob rows of host stage `slot` (index m-1), or null: the stage has no assignment. `art` `plugi`: the rows of a plugin instrument host (ADR 052). */
export function setzePluginStellen(slot: number, stellen: readonly (PluginStelle | undefined)[] | null, art: 'plug' | 'plugi' = 'plug'): void {
  if (stellen === null) reihen.delete(`${art}/${slot}`); else reihen.set(`${art}/${slot}`, stellen);
}

/** The box of a row path like plug/1/k3 or plugi/1/k3, or undefined (not a plug row, no assignment, a row without a parameter). */
export function pluginStelle(pfad: string): PluginStelle | undefined {
  const m = ZEILE.exec(pfad);
  return m ? reihen.get(m[1])?.[Number(m[2]) - 1] : undefined;
}

const zahl = (v: number): string => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));

/** The value a position (0..1) of a described plugin parameter stands for, printed: a stage name, an integer, a switch state, or the real value with its unit (the same
 *  mapping the host applies to a page's knob, hosts/carla/parameter_description.py). Without a range the position in percent. */
export function pluginText(l: PluginLesung, position: number): string {
  const x = Math.min(Math.max(position, 0), 1);
  if (l.art === 'schalter') return x >= 0.5 ? 'On' : 'Off';
  if (l.art === 'liste' && (l.punkte?.length ?? 0) >= 2) {
    const i = Math.min(l.punkte!.length - 1, Math.max(0, Math.round(x * (l.punkte!.length - 1))));
    return l.stufen?.[i] ?? String(l.punkte![i]);
  }
  if (!Number.isFinite(l.min) || !Number.isFinite(l.max) || l.max === l.min) return `${Math.round(x * 100)} %`;
  const v = l.art === 'ganzzahl' ? Math.round(l.min + x * (l.max - l.min)) : l.kurve === 'log' && l.min > 0 && l.max > l.min ? l.min * Math.pow(l.max / l.min, x) : l.min + x * (l.max - l.min);
  const t = l.art === 'ganzzahl' ? String(v) : zahl(v);
  return l.einheit ? `${t} ${l.einheit}` : t;
}
