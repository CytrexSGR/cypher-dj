// RAWLINE housing, page BANDS: the band graph (20 Hz..20 kHz, -15..+15 dB: drag an edge = k62/k63, drag a centre = the gain k59..k61), the three drive
// knobs with solo and glow bar, Resonator/Character/Input/Mix, and Generate / Undo / Init / Redo with the history of the band values.
// Pure parts first (tested without a DOM): the axis laws, the curve, `baenderZufall(seed)` [D21] and the history.
// baueBaenderSeite(slot, kontext) -> { zeichne(), schliesse(), wurzel }; kontext as in rawline_controls.js.
import { el } from '../page_state.js';
import { setzeBalken } from '../bedien/meter.js';
import { RAWLINE_K, baueRegler, positionVon, wertVon, klemme01, stufenPos, stufeVon, vorgabePos } from './rawline_controls.js';

export const GRAPH_HZ = [20, 20000], GRAPH_DB = 15, GRAPH_BREITE = 600, GRAPH_HOEHE = 220;
// the knobs of the page and the order of the history (13 values: k52..k64)
export const BAND_KNOEPFE = [52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64];
export const GAIN_K = [59, 60, 61], DRIVE_K = [56, 57, 58], KANTE_K = [62, 63];
// [D21] Generate: uniform from the seed within these ranges (a mirror of GENERATE_D21 in rawline_vorgaben.py)
export const GENERATE_D21 = { charakter: [0, 1], antrieb_db: [0, 30], gain_db: [-9, 9], resonator: [0, 0.7] };
const HISTORIE_MAX = 60;

// ---------- axes ----------
const LOG = Math.log(GRAPH_HZ[1] / GRAPH_HZ[0]);
/** Frequency (Hz) <-> x in 0..GRAPH_BREITE, gain (dB) <-> y in 0..GRAPH_HOEHE. */
export const xVonHz = (hz) => Math.log(Math.max(GRAPH_HZ[0], Math.min(GRAPH_HZ[1], hz)) / GRAPH_HZ[0]) / LOG * GRAPH_BREITE;
export const hzVonX = (x) => GRAPH_HZ[0] * Math.exp(Math.max(0, Math.min(GRAPH_BREITE, x)) / GRAPH_BREITE * LOG);
export const yVonDb = (db) => (1 - (Math.max(-GRAPH_DB, Math.min(GRAPH_DB, db)) + GRAPH_DB) / (2 * GRAPH_DB)) * GRAPH_HOEHE;
export const dbVonY = (y) => (1 - Math.max(0, Math.min(GRAPH_HOEHE, y)) / GRAPH_HOEHE) * 2 * GRAPH_DB - GRAPH_DB;

/** The centre of the three bands in Hz (geometric mean of the edges; the outer bands reach to the display limits). */
export const bandMitten = (kante1, kante2) => [Math.sqrt(GRAPH_HZ[0] * kante1), Math.sqrt(kante1 * kante2), Math.sqrt(kante2 * GRAPH_HZ[1])];
/** The band weights at `hz`: low-pass and high-pass of fourth order around the edges, the middle is what is left (they sum to 1). */
export function bandGewichte(hz, kante1, kante2) {
  const lo = 1 / (1 + (hz / kante1) ** 4), hi = 1 / (1 + (kante2 / hz) ** 4);
  const mid = Math.max(0, 1 - lo - hi), s = lo + mid + hi;
  return [lo / s, mid / s, hi / s];
}
/** The curve of the three gains (dB) as `n` points [x, y] over the graph. */
export function bandKurve(gains, kante1, kante2, n = 96) {
  const punkte = [];
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1) * GRAPH_BREITE, g = bandGewichte(hzVonX(x), kante1, kante2);
    punkte.push([x, yVonDb(g[0] * gains[0] + g[1] * gains[1] + g[2] * gains[2])]);
  }
  return punkte;
}

// ---------- Generate [D21], Init, history ----------
function zufallsquelle(seed) {   // mulberry32
  let a = (Number(seed) >>> 0) || 1;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const zwischen = (r, [lo, hi]) => lo + r() * (hi - lo);
/** Generate: Character, the three drives, the three gains and the Resonator from `seed` (same seed, same values), in the units of the knobs. */
export function baenderZufall(seed) {
  const r = zufallsquelle(seed), d = GENERATE_D21;
  const runde = (x) => Math.round(x * 1000) / 1000;
  return {
    52: runde(zwischen(r, d.resonator)), 53: runde(zwischen(r, d.charakter)),
    56: runde(zwischen(r, d.antrieb_db)), 57: runde(zwischen(r, d.antrieb_db)), 58: runde(zwischen(r, d.antrieb_db)),
    59: runde(zwischen(r, d.gain_db)), 60: runde(zwischen(r, d.gain_db)), 61: runde(zwischen(r, d.gain_db)),
  };
}
/** Init: every band value at its default of the knob table (values in the unit of the knob). */
export const baenderInit = () => Object.fromEntries(BAND_KNOEPFE.map((nr) => [nr, RAWLINE_K[nr].vorgabe]));
/** Values (units) -> positions, for the write. */
export const alsPositionen = (werte) => Object.fromEntries(Object.entries(werte).map(([nr, w]) => [nr, positionVon(Number(nr), w)]));

/** The history of the band values of the page: `neu(stand)` starts with the state before the first action; push / undo / redo move through it. */
export function baenderVerlauf(start) {
  const liste = [{ ...start }];
  let i = 0;
  return {
    push(stand) {
      if (JSON.stringify(stand) === JSON.stringify(liste[i])) return false;
      liste.length = i + 1; liste.push({ ...stand });
      if (liste.length > HISTORIE_MAX) liste.shift();
      i = liste.length - 1;
      return true;
    },
    undo() { if (i > 0) i--; return { ...liste[i] }; },
    redo() { if (i < liste.length - 1) i++; return { ...liste[i] }; },
    kannUndo: () => i > 0, kannRedo: () => i < liste.length - 1, stand: () => ({ ...liste[i] }), laenge: () => liste.length,
  };
}

// ---------- the page ----------
const svgEl = (tag, attr = {}) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k,
  v] of Object.entries(attr)) n.setAttribute(k, String(v)); return n; };
const taste = (klasse, text, titel) => { const b = el('button', `tb ${klasse}`, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const BAND_NAMEN = ['Low', 'Mid', 'High'];

export function baueBaenderSeite(slot, kontext) {
  let zu = false, seedZaehler = 1, verlauf = null, verlaufVon = '';
  const wurzel = el('div', 'rl-seite rl-baender'); wurzel.dataset.seite = 'bands';
  const oben = el('div', 'rl-reihe rl-baender-oben'), mitte = el('div', 'rl-baender-mitte'), unten = el('div', 'rl-reihe rl-baender-tasten');
  wurzel.append(oben, mitte, unten);
  slot.append(wurzel);

  const posJetzt = (nr) => kontext.wert(nr) ?? vorgabePos(nr);
  const wertJetzt = (nr) => wertVon(nr, posJetzt(nr));
  const alleWerte = () => Object.fromEntries(BAND_KNOEPFE.map((nr) => [nr, wertJetzt(nr)]));
  const schreibeWerte = (werte) => Promise.resolve(kontext.schreibe(alsPositionen(werte)));
  const zelleJetzt = () => kontext.schluessel?.() ?? '';
  const pruefeZelle = () => { if (verlauf && zelleJetzt() !== verlaufVon) verlauf = null; };   // another pattern: its values are not this history's
  const merke = () => { pruefeZelle(); if (!verlauf) { verlauf = baenderVerlauf(alleWerte()); verlaufVon = zelleJetzt(); } return verlauf; };   // the state before the first action
  const nachher = () => { zeichne(); };

  // a write of the page is one history step: the state before the first action is kept, the new state is pushed
  const buche = (p) => {
    merke();
    verlauf.push({ ...alleWerte(), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, wertVon(Number(k), v)])) });
    return Promise.resolve(kontext.schreibe(p));
  };
  // a knob moves its value (live) before it writes: the state before the gesture is kept at the first movement
  const kVerlauf = { ...kontext, live: (nr, p) => { merke(); kontext.live?.(nr, p); }, schreibe: buche };

  // knobs above the graph
  const regler = {};
  const resonator = el('div', 'gruppe-box rl-sektion'); resonator.dataset.sektion = 'resonator';
  const resonatorReihe = el('div', 'rl-sektion-reihe');
  resonator.append(el('span', 'gruppe-name rl-sektion-name', 'RESONATOR'), resonatorReihe); oben.append(resonator);
  for (const nr of [52, 53, 54, 55]) { const r = baueRegler(nr, kVerlauf, { name: RAWLINE_K[nr].name.replace('Band ', '') });
    regler[nr] = r; resonatorReihe.append(r.box); }

  // the graph
  const graphBox = el('div', 'rl-graph-box');
  const svg = svgEl('svg', { class: 'rl-graph', viewBox: `0 0 ${GRAPH_BREITE} ${GRAPH_HOEHE}`, preserveAspectRatio: 'none' });
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Band graph: drag the edges to move the splits, drag the centres to set the band gains');
  for (const db of [-15, -10, -5, 0, 5, 10, 15]) svg.append(svgEl('line', { class: db === 0 ? 'rl-null' : 'rl-raster', x1: 0, x2: GRAPH_BREITE,
    y1: yVonDb(db), y2: yVonDb(db) }));
  for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) svg.append(svgEl('line', { class: 'rl-raster', x1: xVonHz(hz), x2: xVonHz(hz), y1: 0,
    y2: GRAPH_HOEHE }));
  const kurve = svgEl('polyline', { class: 'rl-kurve', fill: 'none' });
  svg.append(kurve);
  const kanten = KANTE_K.map((nr, i) => { const l = svgEl('line', { class: 'rl-kante', y1: 0, y2: GRAPH_HOEHE }); l.dataset.kante = `k${nr}`;
    l.dataset.band = String(i); svg.append(l); return l; });
  const griffe = [0, 1, 2].map((b) => { const c = svgEl('circle', { class: 'rl-griff', r: 9 }); c.dataset.griff = `k${GAIN_K[b]}`; c.dataset.band = String(b);
    svg.append(c); return c; });
  const flaeche = el('div', 'rl-graph-flaeche');   // svg and dB labels share this box, so the percent positions match the grid lines
  flaeche.append(svg); graphBox.append(flaeche);
  // axis labels: HTML on top of the stretched svg (svg text would be distorted by preserveAspectRatio none), placed in percent
  const hzText = (hz) => (hz >= 1000 ? `${hz / 1000}k` : String(hz));
  const achseX = el('div', 'rl-achse-x');
  for (const hz of [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]) {
    const n = el('span', 'rl-achse-hz', hzText(hz)); n.style.left = `${(xVonHz(hz) / GRAPH_BREITE * 100).toFixed(2)}%`;
    n.setAttribute('aria-hidden', 'true'); achseX.append(n);
  }
  graphBox.append(achseX);
  for (const db of [15, 10, 5, 0, -5, -10, -15]) {
    const n = el('span', 'rl-achse-db', db > 0 ? `+${db}` : String(db)); n.style.top = `${(yVonDb(db) / GRAPH_HOEHE * 100).toFixed(2)}%`;
    if (db === 15) n.style.transform = 'none'; else if (db === -15) n.style.transform = 'translateY(-100%)';   // keep the outer labels inside the box
    n.setAttribute('aria-hidden', 'true'); flaeche.append(n);
  }
  mitte.append(graphBox);

  // per band: drive knob, solo, glow bar
  const baender = el('div', 'rl-reihe rl-baender-je');
  const bandBox = [0, 1, 2].map((b) => {
    const box = el('div', 'rl-band'); box.dataset.band = String(b);
    box.append(el('span', 'rl-band-name', BAND_NAMEN[b].toUpperCase()));
    const r = baueRegler(DRIVE_K[b], kVerlauf, { klasse: 'rl-band-drive', name: 'Drive' }); regler[DRIVE_K[b]] = r;
    const solo = taste('rl-solo tb-solo tb-klein', 'SOLO', `Solo the ${BAND_NAMEN[b].toLowerCase()} band`); solo.dataset.solo = String(b + 1);
    solo.addEventListener('click', () => {
      const an = stufeVon(posJetzt(64), 4) === b + 1, p = stufenPos(an ? 0 : b + 1, 4);
      kontext.live?.(64, p); Promise.resolve(kontext.schreibe({ 64: p })).then(nachher);
    });
    const glut = el('div', 'rl-glut meter waagrecht einfarbig'); glut.dataset.glut = String(b);   // the master meter (bedien/meter.js), one colour; the brightness is the drive
    const balken = el('i', 'rl-glut-balken'); glut.append(balken);
    box.append(r.box, solo, glut);
    baender.append(box);
    return { box, solo, glut, balken };
  });
  mitte.append(baender);

  // Generate / Undo / Init / Redo
  const gen = taste('rl-gen', 'GENERATE', 'Draw character, drives, gains and resonator from a new seed (the level match keeps the loudness)');
  const undo = taste('rl-undo', 'UNDO', 'Back to the previous band values'), init = taste('rl-init', 'INIT', 'All band values to their defaults');
  const redo = taste('rl-redo', 'REDO', 'Forward again');
  gen.addEventListener('click', () => {
    const v = merke(); seedZaehler++;
    const neu = { ...alleWerte(), ...baenderZufall(seedZaehler * 7919 + Math.floor(Math.random() * 1e6)) };
    v.push(neu); schreibeWerte(neu).then(nachher);
    zeichne();
  });
  init.addEventListener('click', () => { const v = merke(); const neu = { ...baenderInit() }; v.push(neu); schreibeWerte(neu).then(nachher); zeichne(); });
  undo.addEventListener('click', () => { const v = merke(); if (!v.kannUndo()) return; schreibeWerte(v.undo()).then(nachher); zeichne(); });
  redo.addEventListener('click', () => { const v = merke(); if (!v.kannRedo()) return; schreibeWerte(v.redo()).then(nachher); zeichne(); });
  unten.append(gen, undo, init, redo);
  wurzel.dataset.generieren = '';
  // test and controller hook: Generate with a given seed (the key itself draws a fresh one)
  const generiereMit = (seed) => { const v = merke(); const neu = { ...alleWerte(), ...baenderZufall(seed) }; v.push(neu);
    return schreibeWerte(neu).then(nachher); };

  // ---------- dragging ----------
  const lokal = (e) => { const r = svg.getBoundingClientRect(); const b = r.width || GRAPH_BREITE, h = r.height || GRAPH_HOEHE;
    return [((e.clientX ?? 0) - (r.left ?? 0)) / b * GRAPH_BREITE, ((e.clientY ?? 0) - (r.top ?? 0)) / h * GRAPH_HOEHE]; };
  function ziehe(ziel, art, nr) {   // art 'kante' | 'gain'
    let aktiv = false, letzte = null;
    ziel.addEventListener('pointerdown', (e) => { aktiv = true; merke(); ziel.setPointerCapture?.(e.pointerId); e.preventDefault?.(); });
    ziel.addEventListener('pointermove', (e) => {
      if (!aktiv) return;
      const [x, y] = lokal(e);
      const pos = art === 'kante' ? positionVon(nr, hzVonX(x)) : positionVon(nr, dbVonY(y));
      letzte = pos; hand[nr] = pos; kontext.live?.(nr, pos); zeichne();
    });
    const ende = () => {
      if (!aktiv) return; aktiv = false;
      if (letzte !== null) { const p = letzte; letzte = null; buche({ [nr]: p }).then(() => { delete hand[nr]; nachher(); }); }
    };
    for (const a of ['pointerup', 'pointercancel', 'lostpointercapture']) ziel.addEventListener(a, ende);
  }
  const hand = {};   // positions in the hand until the write is answered
  KANTE_K.forEach((nr, i) => ziehe(kanten[i], 'kante', nr));
  GAIN_K.forEach((nr, i) => ziehe(griffe[i], 'gain', nr));
  const pos = (nr) => hand[nr] ?? posJetzt(nr);

  // ---------- drawing ----------
  function zeichne() {
    if (zu) return;
    for (const r of Object.values(regler)) r.zeichne();
    const k1 = wertVon(62, pos(62)), k2 = Math.max(k1, wertVon(63, pos(63)));
    const gains = GAIN_K.map((nr) => wertVon(nr, pos(nr)));
    kurve.setAttribute('points', bandKurve(gains, k1, k2).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
    [k1, k2].forEach((hz, i) => { const x = xVonHz(hz).toFixed(1); kanten[i].setAttribute('x1', x); kanten[i].setAttribute('x2', x);
      kanten[i].setAttribute('aria-label', `Split ${i + 1}: ${Math.round(hz)} Hz`); });
    const mitten = bandMitten(k1, k2), solo = stufeVon(posJetzt(64), 4);
    const pegel = kontext.baenderPegel?.() ?? null;   // HOOK(rawline-band-pegel): no route delivers the `dreiband` outputs p1..p3 to the page yet
    mitten.forEach((hz, b) => {
      griffe[b].setAttribute('cx', xVonHz(hz).toFixed(1)); griffe[b].setAttribute('cy', yVonDb(gains[b]).toFixed(1));
      griffe[b].setAttribute('aria-label', `${BAND_NAMEN[b]} gain: ${gains[b] >= 0 ? '+' : ''}${gains[b].toFixed(1)} dB`);
      const bb = bandBox[b], antrieb = klemme01(wertVon(DRIVE_K[b], pos(DRIVE_K[b])) / RAWLINE_K[DRIVE_K[b]].hi);
      // glow bar: brightness = drive; with meter values the height follows the band level, without them it follows the drive
      const pegelB = Array.isArray(pegel) && Number.isFinite(pegel[b]) ? klemme01(pegel[b]) : null;
      bb.glut.dataset.quelle = pegelB === null ? 'regler' : 'pegel';
      bb.glut.style.setProperty?.('--helligkeit', antrieb.toFixed(3));
      setzeBalken(bb.balken, pegelB ?? antrieb);
      bb.balken.dataset.hoehe = ((pegelB ?? antrieb) * 100).toFixed(0);
      bb.solo.classList.toggle('an', solo === b + 1); bb.solo.setAttribute('aria-pressed', String(solo === b + 1));
      bb.box.classList.toggle('stumm', solo !== 0 && solo !== b + 1);
    });
    pruefeZelle();
    undo.disabled = !(verlauf?.kannUndo() ?? false); redo.disabled = !(verlauf?.kannRedo() ?? false);
  }
  zeichne();
  return { zeichne, schliesse() { if (zu) return; zu = true; wurzel.remove(); }, wurzel, ausgabeSlot: oben, generiereMit, verlauf: () => verlauf };
}
