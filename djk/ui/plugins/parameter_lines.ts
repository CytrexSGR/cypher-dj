// Joins the three host answers about a plugin's parameters into the rows the panel gets (ADR 049):
// `info` (index, name, min, max, vorgabe, einheit), `beschreibung` (kind, steps, groups, curve) and `params` (current value 0..1).
// The description is additive: a host that does not know the command (older host) simply gives rows without it, and the info fields are never overwritten.

type Zeile = Record<string, unknown>;

const INFO_FELDER = ['index', 'name', 'min', 'max', 'vorgabe', 'einheit'];

/** `positionen`: the same current values in the position of the described mapping (host `params` with `abbildung: 1`); a row whose position differs from its `wert`
 *  (an LV2 stage list or log curve) carries it as `position`, the row of a page (panel, controller) reads `position ?? wert`; list, lanes and agents read `wert`. */
export function parameterZeilen(info: unknown, beschreibung: unknown, werte: Record<string, number>, positionen: Record<string, number> | null = null): Zeile[] {
  const liste = Array.isArray(info) ? info as Zeile[] : [];
  const nach = new Map<number, Zeile>();
  if (Array.isArray(beschreibung)) {
    for (const b of beschreibung as Zeile[]) if (b && Number.isInteger(b.index)) nach.set(b.index as number, b);
  }
  return liste.map((x) => {
    const b = nach.get(x.index as number);
    const extra: Zeile = {};
    if (b) for (const [k, v] of Object.entries(b)) if (!INFO_FELDER.includes(k)) extra[k] = v;
    const wert = werte[String(x.index)] ?? null, pos = positionen?.[String(x.index)];
    return { ...extra, ...x, wert, ...(typeof pos === 'number' && typeof wert === 'number' && Math.abs(pos - wert) > 1e-6 ? { position: pos } : {}) };
  });
}
