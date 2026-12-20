// The box of a row of a mixer strip (ADR 050): grp/<n>/send/<r>, ret/<n>/hall/<field>, spur/<n>/fader, pm/fader ... Every strip row sits in a box with a schema, so a
// controller shows the fixed colour of its family and the page the same one (ADR 047, 048). The grammar hangs on the row, not on what is in front: a group, a return, a
// track and the project master all give their rows to the same three boxes (sends, hall, level) of the machine `strip` in schemas/strip.json, and the element of a
// row is the one whose knob id is the row's suffix (send/2, hall/decay, fader). `box` is the position of the box in the machine file. Pure; reads the element table only.
import { elementTafel, type Elementtafel } from '../../panel_schemata.ts';

export type StreifenStelle = { schema: string; variante: number; box: number; graph: string };

const ZEILE = /^(?:(?:spur|grp|ret)\/[1-9][0-9]*\/(.+)|pm\/(fader))$/;
const STREIFEN_GRAPH = 'strip';   // no graph: the key under which the boxes of the strips are told apart from the boxes of an effect graph at one place

const nachSuffix = new WeakMap<Elementtafel, Map<string, { schema: string; box: number }>>();
function suffixe(t: Elementtafel): Map<string, { schema: string; box: number }> {
  let m = nachSuffix.get(t);
  if (m) return m;
  m = new Map();
  const boxen = Object.hasOwn(t.machines, STREIFEN_GRAPH) ? Object.values(t.machines[STREIFEN_GRAPH]) : [];
  boxen.forEach((b, box) => { for (const e of b.elements) if (!m!.has(e.id)) m!.set(e.id, { schema: b.schema, box }); });
  nachSuffix.set(t, m);
  return m;
}

/** The box schema, shade (always 0: no family twice on one strip card), box index and graph of a strip row, or undefined (not a strip row, a suffix no element has, no table). */
export function streifenStelle(pfad: string, tafel: Elementtafel | null = elementTafel()): StreifenStelle | undefined {
  const m = ZEILE.exec(pfad);
  if (!m || !tafel) return undefined;
  const st = suffixe(tafel).get(m[1] ?? m[2]);
  return st ? { schema: st.schema, variante: 0, box: st.box, graph: STREIFEN_GRAPH } : undefined;
}
