// INHALT (content lane, C13): geometry of the lane as pure functions of the view. x is px from the left edge (`von_beat`), three rows from the top:
// ticks, key segments, chords. `index` always points into the entry list of the view's kind, so a host can find the entry again.
import { AKKORD_KONF_SCHWELLE } from './contract.js';

export const TREFFER_PX = 4;         // distance within which a click hits a bar line
const REIHEN = [0.34, 0.33, 0.33];   // share of the height of the ticks, key and chord row

const GRAD_RANG = { initial: 0, erkannt: 1, justiert: 2, bestaetigt: 3 };
export const istKorrigiert = (grad) => (GRAD_RANG[grad] ?? 0) >= 2;
const liste = (sicht, art) => sicht.arten?.[art]?.eintraege ?? [];

/** Tuning text in cents from 440 Hz, "+12 ct", "-3 ct", "+0 ct". */
export function stimmungText(a4Hz) {
  const ct = Math.round(1200 * Math.log2(a4Hz / 440));
  return `${ct < 0 ? '-' : '+'}${Math.abs(ct)} ct`;
}

/** The three rows as [y0, y1) from the lane height. */
export function zeilen(hoehe) {
  const h1 = Math.round(hoehe * REIHEN[0]), h2 = Math.round(hoehe * (REIHEN[0] + REIHEN[1]));
  return { ticks: [0, h1], tonart: [h1, h2], akkord: [h2, hoehe] };
}

function segmente(sicht, art, x, bisX, ohneLuecken, schwelle = null) {
  const e = liste(sicht, art), aus = [];
  for (let i = 0; i < e.length; i++) {
    const x0 = x(e[i].beat), x1 = i + 1 < e.length ? x(e[i + 1].beat) : bisX;
    if (x1 <= 0 || x0 >= bisX || x1 <= x0) continue;
    if (ohneLuecken && Array.isArray(e[i].intervalle) && e[i].intervalle.every((v) => v === 0)) continue;   // "undefined chord": a gap, nothing to draw or click
    const unsicher = schwelle !== null && typeof e[i].konf === 'number' && e[i].konf < schwelle && !istKorrigiert(e[i].grad);
    aus.push({ x0, x1, name: e[i].name ?? '', grad: e[i].grad, index: i, ...(unsicher ? { unsicher: true } : {}) });
  }
  return aus;
}

/**
 * @param {import('./contract.js').InhaltSicht} sicht
 * @returns {{ breite: number, hoehe: number, zeilen: ReturnType<typeof zeilen>,
 *   ticks: { x: number, art: 'beat' | 'takt', nr?: number, index: number, grad?: string }[],
 *   tonarten: { x0: number, x1: number, name: string, grad: string, index: number }[],
 *   akkorde: { x0: number, x1: number, name: string, grad: string, index: number, unsicher?: true }[],   unsicher: konf under AKKORD_KONF_SCHWELLE, not corrected
 *   stimmung: { text: string, grad: string } | null }}
 */
export function baueLane(sicht) {
  const x = (beat) => (beat - sicht.von_beat) * sicht.px_je_beat;
  const breite = (sicht.bis_beat - sicht.von_beat) * sicht.px_je_beat;
  const ticks = [];
  const beats = liste(sicht, 'beats'), takte = liste(sicht, 'takte');
  if (beats.length) {
    let nr = 0;
    beats.forEach((b, index) => {
      if (b.eins) nr++;                                    // bar numbers count the downbeats of the whole list, also those left of the view
      const px = x(b.beat);
      if (px < 0 || px > breite) return;
      ticks.push(b.eins ? { x: px, art: 'takt', nr, index, grad: b.grad } : { x: px, art: 'beat', index, grad: b.grad });
    });
  } else {
    takte.forEach((t, index) => {
      const px = x(t.beat);
      if (px >= 0 && px <= breite) ticks.push({ x: px, art: 'takt', nr: index + 1, index, grad: t.grad });
    });
  }
  const st = liste(sicht, 'stimmung')[0];
  return {
    breite, hoehe: sicht.hoehe, zeilen: zeilen(sicht.hoehe), ticks,
    tonarten: segmente(sicht, 'tonarten', x, breite, false),
    akkorde: segmente(sicht, 'akkorde', x, breite, true, AKKORD_KONF_SCHWELLE),
    stimmung: st ? { text: stimmungText(st.a4_hz), grad: st.grad } : null,
  };
}

const zwischen = (y, [y0, y1]) => y >= y0 && y < y1;

/** What lies under (x, y): a bar line (`takt`, nearest within TREFFER_PX), a key segment (`tonart`) or a chord (`akkord`); null on nothing. */
export function trefferBei(lane, x, y) {
  if (zwischen(y, lane.zeilen.ticks)) {
    let best = null, abstand = TREFFER_PX + 1e-9;
    for (const t of lane.ticks) {
      if (t.art !== 'takt') continue;
      const d = Math.abs(t.x - x);
      if (d <= abstand) { best = { art: 'takt', index: t.index }; abstand = d; }
    }
    return best;
  }
  const reihe = zwischen(y, lane.zeilen.tonart) ? ['tonart', lane.tonarten] : zwischen(y, lane.zeilen.akkord) ? ['akkord', lane.akkorde] : null;
  if (!reihe) return null;
  const s = reihe[1].find((g) => x >= g.x0 && x < g.x1);
  return s ? { art: reihe[0], index: s.index } : null;
}
