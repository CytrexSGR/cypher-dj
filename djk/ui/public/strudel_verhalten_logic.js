// Behaviour layer of the Strudel view (spec 2026-12-19-channel-behaviour): the pure part. No DOM, no fetch.
// The state body is the one of GET /verhalten: { an, kopplung, ritt, seed, takt, stroeme: [{ strom, rolle, eigensinn, an, stufe, mikro, zustand, grund?, basis }] }.

export const ROLLEN = ['aus', 'folgt', 'anker', 'frei'];   // the cycle of naechsteRolle
export const ROLLEN_TEXT = { aus: 'off', anker: 'anchor', folgt: 'follows', frei: 'free' };
export const RITT_TAKTE = [1, 4, 8, 16, 32, 64];
const MINUS = '\u2212';

const GRUND_TEXT = {
  auto_aus: 'AUTO off: the human holds this stream',
  nicht_umhuellbar: 'the pattern cannot be shifted (several statements)',
  kein_muster: 'no pattern yet',
};

/** The offset in 16ths as text: +1, −2 (U+2212), 0. */
export function stufeText(stufe) {
  const s = Math.round(Number(stufe));
  if (!Number.isFinite(s) || s === 0) return '0';
  return s > 0 ? `+${s}` : `${MINUS}${-s}`;
}

/** The state word of a stream row with its reason as title: paused (reason), locked, off, or nothing. */
export function zustandText(s) {
  if (!s) return { text: '', titel: '' };
  if (s.zustand === 'pausiert') return { text: 'paused', titel: GRUND_TEXT[s.grund] ?? 'the layer waits on this stream' };
  if (s.zustand === 'gekoppelt') return { text: 'locked', titel: 'locked on the grid: offset 0' };
  if (s.zustand === 'aus') return { text: 'off', titel: 'the stream plays its own pattern' };
  return { text: '', titel: '' };
}

/** aus → folgt → anker → frei → aus. An unknown role starts at aus. */
export function naechsteRolle(r) {
  const i = Math.max(0, ROLLEN.indexOf(r));
  return ROLLEN[(i + 1) % ROLLEN.length];
}

/** The base text the editor of a stream shows: the base while the layer holds a role there, else null (the server text stands). */
export function basisFuer(lage, n) {
  const s = lage?.stroeme?.find((x) => x.strom === n);
  return s && s.rolle !== 'aus' && typeof s.basis === 'string' ? s.basis : null;
}

/** One call per `ms`, the last value always sent: the first value goes at once, later ones within the window replace each other and the newest is sent when the
 *  window ends. Returns the function to call with a value; `sende(wert)` does the work. `jetzt` and `plane` are for tests. */
export function drossel(ms, sende, jetzt = () => Date.now(), plane = (f, t) => setTimeout(f, t)) {
  let letzte = -Infinity, offen = false, wert;
  const los = () => { offen = false; letzte = jetzt(); sende(wert); };
  return (w) => {
    wert = w;
    if (offen) return;
    const warte = letzte + ms - jetzt();
    if (warte <= 0) { los(); return; }
    offen = true; plane(los, warte);
  };
}

/** Text of the coupling read-out: "0.50", "0.50 → 1 in 12 bars" while a ride moves, "1.00, settling 8 bars" while it holds its target. */
export function kopplungText(lage) {
  const k = Number(lage?.kopplung);
  const t = Number.isFinite(k) ? k.toFixed(2) : '–';
  const r = lage?.ritt;
  if (!r) return t;
  const bars = `${r.takte_rest} bar${r.takte_rest === 1 ? '' : 's'}`;
  return k === r.ziel ? `${t}, settling ${bars}` : `${t} \u2192 ${r.ziel} in ${bars}`;
}
