// GRAPH view (wave 4, D6): a small layered layout, pure (no DOM). Longest-path layers from the sources, left to right; one barycentre pass orders the
// boxes inside each layer to cut crossings. Cycles (a feedback edge of a Baukasten graph) are cut by dropping the edges that close a loop in a depth first
// walk, so every node gets a layer. Returns the box of every node; the view draws edges from box to box.

export const BOX = { b: 150, h: 40, lueckeX: 70, lueckeY: 22 };

/** Edges that point backwards in a depth first walk from the sources (iterative: a block graph has hundreds of nodes). */
function rueckKanten(ids, ausgehend) {
  const farbe = new Map();   // 1 = on the stack, 2 = done
  const zurueck = new Set();
  const eingehend = new Set();
  for (const l of ausgehend.values()) for (const n of l) eingehend.add(n);
  const starts = [...ids.filter((i) => !eingehend.has(i)), ...ids];   // sources first, the rest catches pure loops
  for (const s of starts) {
    if (farbe.has(s)) continue;
    const stapel = [{ id: s, i: 0 }];
    farbe.set(s, 1);
    while (stapel.length) {
      const top = stapel[stapel.length - 1];
      const nach = ausgehend.get(top.id) ?? [];
      if (top.i >= nach.length) { farbe.set(top.id, 2); stapel.pop(); continue; }
      const n = nach[top.i++];
      if (farbe.get(n) === 1) zurueck.add(`${top.id}\u0000${n}`);
      else if (!farbe.has(n)) { farbe.set(n, 1); stapel.push({ id: n, i: 0 }); }
    }
  }
  return zurueck;
}

/**
 * knoten: [{id}], kanten: [{von, nach}] (ends that are no node are ignored). Returns { knoten: [{id, x, y, b, h, schicht}], breite, hoehe }.
 * Deterministic: the same input gives the same boxes (the view redraws on every poll and must not jump).
 */
export function layoutSchichten(knoten, kanten, opt = {}) {
  const b = opt.b ?? BOX.b, h = opt.h ?? BOX.h, lx = opt.lueckeX ?? BOX.lueckeX, ly = opt.lueckeY ?? BOX.lueckeY;
  const ids = knoten.map((k) => k.id);
  const da = new Set(ids);
  const ausgehend = new Map(ids.map((i) => [i, []]));
  const gesehen = new Set();
  for (const k of kanten) {
    if (!da.has(k.von) || !da.has(k.nach) || k.von === k.nach) continue;
    const s = `${k.von}\u0000${k.nach}`;
    if (gesehen.has(s)) continue;
    gesehen.add(s);
    ausgehend.get(k.von).push(k.nach);
  }
  const zurueck = rueckKanten(ids, ausgehend);
  const vor = new Map(ids.map((i) => [i, []]));   // predecessors over the kept edges
  const eingang = new Map(ids.map((i) => [i, 0]));
  const weiter = new Map(ids.map((i) => [i, []]));
  for (const [v, liste] of ausgehend) for (const n of liste) {
    if (zurueck.has(`${v}\u0000${n}`)) continue;
    vor.get(n).push(v); weiter.get(v).push(n); eingang.set(n, eingang.get(n) + 1);
  }
  // longest path layering (Kahn order over the acyclic remainder)
  const schicht = new Map(ids.map((i) => [i, 0]));
  const rest = new Map(eingang);
  const warte = ids.filter((i) => rest.get(i) === 0);
  for (let q = 0; q < warte.length; q++) {
    const v = warte[q];
    for (const n of weiter.get(v)) {
      schicht.set(n, Math.max(schicht.get(n), schicht.get(v) + 1));
      rest.set(n, rest.get(n) - 1);
      if (rest.get(n) === 0) warte.push(n);
    }
  }
  const anzahl = ids.length ? Math.max(...schicht.values()) + 1 : 0;
  const spalten = Array.from({ length: anzahl }, () => []);
  for (const i of ids) spalten[schicht.get(i)].push(i);
  // one barycentre pass, left to right: a node sits at the mean position of its predecessors in the layer before
  const pos = new Map();
  spalten[0]?.forEach((i, p) => pos.set(i, p));
  for (let s = 1; s < anzahl; s++) {
    const bary = (i) => {
      const p = vor.get(i).filter((v) => pos.has(v)).map((v) => pos.get(v));
      return p.length ? p.reduce((a, c) => a + c, 0) / p.length : Infinity;
    };
    const orig = new Map(spalten[s].map((i, n) => [i, n]));
    spalten[s].sort((a, c) => {
      const d = bary(a) - bary(c);
      return d === 0 || Number.isNaN(d) ? orig.get(a) - orig.get(c) : d;   // Infinity - Infinity is NaN: keep the input order
    });
    spalten[s].forEach((i, p) => pos.set(i, p));
  }
  const hoechste = spalten.reduce((m, l) => Math.max(m, l.length), 0);
  const hoehe = hoechste ? hoechste * h + (hoechste - 1) * ly : 0;
  const boxen = [];
  spalten.forEach((liste, s) => {
    const spaltenHoehe = liste.length * h + (liste.length - 1) * ly;
    const y0 = (hoehe - spaltenHoehe) / 2;   // every layer centred on the tallest one
    liste.forEach((id, p) => boxen.push({ id, x: s * (b + lx), y: y0 + p * (h + ly), b, h, schicht: s }));
  });
  return { knoten: boxen, breite: anzahl ? anzahl * b + (anzahl - 1) * lx : 0, hoehe };
}
