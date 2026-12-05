// The step map in the large Strudel view (wave 28 U2): the pure rules. GET /schritte answers the onsets of one bar on the grid per voice and the findings
// on them (`tief_auf_tief`, `ohne_loch`, `oben_dicht`); this turns an answer into the rows the panel draws and says when the panel asks again.
// No DOM here; schritte_map.js draws.

/** The panel asks again when a pattern changed, and at most once per bar (the map is an evaluation in a child process). */
export function karteFrageJetzt({ zeichen, gefragt, letzteMs, jetzt, takteMs, unterwegs }) {
  if (unterwegs || zeichen === gefragt) return false;
  return jetzt - letzteMs >= takteMs;   // `letzteMs` starts at -Infinity: the first look asks at once; a failed ask also counts, so a dead server is asked once per bar
}

/** The length of one bar in ms from the beats per bar and the clock rate (beats per ms); a stopped clock counts 4 beats at 128 BPM. */
export function takteMsVon(proTakt, rate) { return Math.round(proTakt / (rate > 0 ? rate : 128 / 60000)); }

/** What the pattern texts of the rows are, as one string: the same string means the same patterns (an empty text and `silence` are the same). */
export function musterZeichen(texte, proTakt) {
  return `${proTakt}|${texte.map(([n, t]) => { const x = String(t ?? '').trim(); return `${n}:${x === 'silence' ? '' : x}`; }).join('\n')}`;
}

const stroemeVon = (wer) => (Array.isArray(wer) ? wer : []).map((w) => Number(/^strom (\d+)\b/.exec(w)?.[1])).filter(Number.isFinite);

/**
 * The model of an answer: { takt, raster, reihen, gesamt, einsaetze, befund }.
 * A row is one voice: { strom, name, ton, tief, loch, einsaetze, zellen: [{ an, klash, dicht }] }.
 * A cell of a LOW voice clashes when its step is a step of `tief_auf_tief` that names the voice's stream; a cell of a voice above the low end is
 * `dicht` when its step is one of the dense steps of `oben_dicht`. Steps are counted from 1. `ton` is the lowest note of the voice (a kit sound has none).
 */
export function karteModell(a) {
  const n = Number.isInteger(a?.raster) && a.raster > 0 ? a.raster : 16;
  const stoss = new Map();   // step -> streams that take part in a low clash on it
  for (const t of Array.isArray(a?.tief_auf_tief) ? a.tief_auf_tief : []) stoss.set(t.schritt, new Set(stroemeVon(t.wer)));
  const dicht = new Set(Array.isArray(a?.oben_dicht?.dichte_schritte) ? a.oben_dicht.dichte_schritte : []);
  const loecher = Array.isArray(a?.ohne_loch) ? a.ohne_loch : [];
  const reihen = [];
  for (const s of Array.isArray(a?.stroeme) ? a.stroeme : []) {
    for (const v of Array.isArray(s.stimmen) ? s.stimmen : []) {
      const an = new Set(v.schritte ?? []);
      const zellen = Array.from({ length: n }, (_, i) => {
        const st = i + 1, da = an.has(st);
        return { an: da, klash: da && v.tief === true && (stoss.get(st)?.has(s.strom) ?? false), dicht: da && v.tief !== true && dicht.has(st) };
      });
      reihen.push({
        strom: s.strom, name: String(v.name ?? ''), ton: typeof v.ton === 'string' ? v.ton : null, tief: v.tief === true,
        loch: loecher.some((l) => l.strom === s.strom && l.name === v.name), einsaetze: (v.schritte?.length ?? 0) + (v.abseits?.length ?? 0), zellen,
      });
    }
  }
  const befund = [];
  if (stoss.size > 0) befund.push(`low hits together: step ${[...stoss.keys()].sort((x, y) => x - y).join(', ')}`);
  if (loecher.length > 0) befund.push(`no hole: ${loecher.map((l) => `stream ${l.strom} ${l.name}`).join(', ')}`);
  if (a?.oben_dicht) befund.push(`dense: ${a.oben_dicht.einsaetze_je_takt} hits per bar`);
  return { takt: a?.takt ?? null, raster: n, reihen, gesamt: Array.isArray(a?.gesamt?.je_schritt) ? a.gesamt.je_schritt : [], einsaetze: a?.gesamt?.einsaetze_je_takt ?? 0, befund };
}
