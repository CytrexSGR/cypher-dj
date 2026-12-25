// The core slot of a Baukasten (bk) track, for the browser pages. The same rule as bkSlot / gruppeGeparkt in project/model_types.ts (the page server
// cannot be imported here): the core numbers the bk tracks of the PLAYBACK by ascending nr, and the playback leaves out the tracks of a parked group
// (a live project, top group that no place holds). Counting every bk track would give a parked track in front a slot the core never sees: the
// controller rows spur/<slot>/bk/<k> then drive another track or none.

/** True when the group sits below a top group of a live project that no place holds (it is left out of the playback). */
export function gruppeGeparkt(projekt, gruppeId) {
  if (projekt?.live !== true) return false;
  const gl = projekt.gruppen ?? [];
  let spitze;
  for (let g = gl.find((x) => x.id === gruppeId), n = 0; g && n <= gl.length; n++) {
    if (!g.ausgang) { spitze = g.id; break; }
    g = gl.find((x) => x.id === g.ausgang.id);
  }
  return spitze !== undefined && !(projekt.plaetze ?? []).some((x) => 'gruppe' in x && x.gruppe === spitze);
}

/** The bk tracks the core numbers, in slot order (slot n is entry n - 1). An external instrument counts too: its eight controller knobs are such rows. `spuren` defaults to the tracks of the project. */
export function bkSpuren(projekt, spuren = projekt?.spuren) {
  const zaehlt = (g) => (g?.art === 'intern' && g.name === 'bk') || g?.art === 'external';
  return (spuren ?? []).filter((s) => zaehlt(s?.geraet) && !gruppeGeparkt(projekt, s.ausgang?.id)).sort((a, b) => a.nr - b.nr);
}
