// The rows the page server hands the panel for a recorded plugin fixture (hosts/carla/tests/data/plugins_beschreibung): info joined with the host description.
/** the rows the server hands the page: info (name, range, unit) joined with the host's description */
export function zeilenAus(f) {
  return f.zeilen.map((z) => {
    const p = f.parameter[z.index] ?? f.parameter.find((x) => x.data?.index === z.index);
    return { index: z.index, name: p.info.name, min: p.ranges.min, max: p.ranges.max, vorgabe: p.ranges.def, einheit: p.info.unit, wert: 0.5, ...z };
  });
}
