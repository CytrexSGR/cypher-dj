// MASTER TAB KEYS: which tab a key moves to in a tab row (ArrowRight/ArrowLeft wrap, Home, End). Pure, no DOM: chip.js (chipGruppe, art 'reiter') and the
// static tab strips that are built as markup (INSTRUMENTS) use the same rule, so every tab row answers the same keys.
/** Index of the tab `taste` moves to from tab i of n, or undefined when the key is no tab key. */
export function reiterZiel(taste, i, n) {
  const ziel = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: n - 1 }[taste];
  return ziel === undefined || n < 1 ? undefined : (ziel + n) % n;
}
