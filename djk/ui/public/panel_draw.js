// Drawing across a row of faders (panel controls with `draw: <group>`, panel_bauer.js): one stroke of the mouse or a finger sets every fader
// of the group it passes, at the height where it passes. A step pattern is drawn like this.

const clamp = (v) => Math.min(1, Math.max(0, v));

/** What one move of a stroke writes. bars: [{nr, left, right, top, height}] in page pixels; from, to: {x, y}. Returns [[nr, 0..1]] in the order of the bars:
 *  the bar under `to` takes its height, a bar whose middle the stroke passed takes the height of the line there. */
export function strokeValues(bars, from, to) {
  const lo = Math.min(from.x, to.x), hi = Math.max(from.x, to.x), out = [];
  for (const b of bars) {
    const middle = (b.left + b.right) / 2;
    let y;
    if (to.x >= b.left && to.x < b.right) y = to.y;
    else if (middle > lo && middle < hi) y = from.y + ((to.y - from.y) * (middle - from.x)) / (to.x - from.x);
    else continue;
    out.push([b.nr, clamp(1 - (y - b.top) / (b.height || 1))]);
  }
  return out;
}

/** The draw groups of one panel. `join(group, nr, element)` adds a fader and returns its stroke: start(e) on the press, move(e) while it is held.
 *  A stroke writes only the row it was pressed in (rows that stand one above the other share their x places); the places of the faders are
 *  read once per stroke, at the press. */
export function strokeGroups(setze) {
  const groups = new Map();
  return {
    join(group, nr, element) {
      const bars = groups.get(group) ?? [];
      groups.set(group, bars);
      const mine = bars.push({ nr, element }) - 1;
      let places = [], last = null;
      const write = (e) => {
        const to = { x: e.clientX, y: e.clientY };
        for (const [n, v] of strokeValues(places, last ?? to, to)) setze(n, v);
        last = to;
      };
      return {
        start(e) {
          places = bars.map((b) => { const r = b.element.getBoundingClientRect(); return { nr: b.nr, left: r.left, right: r.right, top: r.top, height: r.height }; });
          const own = places[mine];
          places = places.filter((p) => Math.abs(p.top - own.top) < own.height / 2);
          last = null;
          write(e);
        },
        move: write,
      };
    },
  };
}
