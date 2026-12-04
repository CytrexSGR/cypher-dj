// INSTRUMENT MAP: the grid of an instrument as pure functions (no DOM, no canvas). Keys run across, velocity 1..127 runs up.
// One cell per distinct (lo, hi, vlo, vhi); zones with equal ranges (round robin, release) share a cell. The drawing only paints what these return.
import { tonName } from '../noten/view.js';

const MIN_TASTEN = 12;
const VEL = 127;
const basename = (p) => String(p ?? '').split(/[\\/]/).pop();
const istRelease = (z) => z.art === 'release';
const schneidet = (a, b) => a.lo <= b.hi && b.lo <= a.hi && a.vlo <= b.vhi && b.vlo <= a.vhi;

// Fractional root key -> nearest key and the cents the root lies below it (the SFZ sign: 59.88 is key 60, +12 ct).
export function grundText(grund) {
  const taste = Math.round(grund);
  return { taste, cent: Math.round((taste - grund) * 100) + 0 };
}

export function rasterVon(zonen) {
  let lo = Infinity, hi = -Infinity;
  const karte = new Map();
  for (const z of zonen) {
    lo = Math.min(lo, z.lo); hi = Math.max(hi, z.hi);
    const k = `${z.lo}|${z.hi}|${z.vlo}|${z.vhi}`;
    let c = karte.get(k);
    if (!c) { c = { lo: z.lo, hi: z.hi, vlo: z.vlo, vhi: z.vhi, nr: [], gespielt: 0, release: 0, rr: false, teilweise: false }; karte.set(k, c); }
    c.nr.push(z.nr);
    if (istRelease(z)) c.release += 1; else c.gespielt += 1;
    if (z.rr != null) c.rr = true;
  }
  if (!zonen.length) { lo = 60; hi = 60; }
  const fehlt = MIN_TASTEN - (hi - lo + 1);
  if (fehlt > 0) {
    lo -= Math.floor(fehlt / 2); hi = lo + MIN_TASTEN - 1;
    if (lo < 0) { lo = 0; hi = MIN_TASTEN - 1; }
    if (hi > 127) { hi = 127; lo = 127 - MIN_TASTEN + 1; }
  }
  const zellen = [...karte.values()];
  for (const c of zellen) {
    c.rr = c.rr && c.nr.length > 1;
    c.teilweise = zellen.some((o) => o !== c && schneidet(c, o));
  }
  return { lo, hi, zellen };
}

// Pixel rectangle of a cell (or of a zone: any {lo, hi, vlo, vhi}). Key k spans [(k - lo) / n, (k + 1 - lo) / n) of the width.
export function zellRechteck(z, raster, breite, hoehe) {
  const n = raster.hi - raster.lo + 1;
  const y = (1 - z.vhi / VEL) * hoehe;
  return { x: (z.lo - raster.lo) / n * breite, y, b: (z.hi + 1 - z.lo) / n * breite, h: (1 - z.vlo / VEL) * hoehe + hoehe / VEL - y };
}

// Zone numbers whose rectangle holds the point: played before release, then stored order.
export function treffer(zonen, raster, x, y, breite, hoehe) {
  const drin = [];
  zonen.forEach((z, i) => {
    const r = zellRechteck(z, raster, breite, hoehe);
    if (x >= r.x && x < r.x + r.b && y >= r.y && y < r.y + r.h) drin.push({ nr: z.nr ?? i, rel: istRelease(z) ? 1 : 0, i });
  });
  return drin.sort((a, b) => a.rel - b.rel || a.i - b.i).map((d) => d.nr);
}

// Cycling through a hit list: the one after `vorher`, wrapping; `vorher` not in the list starts at the first.
export function naechste(vorher, liste) {
  if (!liste.length) return null;
  const i = liste.indexOf(vorher);
  return i < 0 ? liste[0] : liste[(i + 1) % liste.length];
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export function kopfText(karte) {
  const zonen = karte.zonen ?? [];
  const rel = zonen.filter(istRelease).length;
  const teile = [plural(zonen.length - rel, 'zone')];   // the played zones, as the shelf row counts them (GET /sampler/instrumente `zonen`); release zones come after
  if (rel) teile.push(`${rel} release`);
  const rr = Math.max(0, ...rasterVon(zonen).zellen.filter((c) => c.rr).map((c) => c.gespielt));
  if (rr > 1) teile.push(`round robin x${rr}`);
  const b = karte.blenden;
  if (b) teile.push(`KEY XFADE ${b.taste_blende}`, `VEL XFADE ${b.vel_blende}`, `HOLD ${b.frei_halte} s`);
  return teile.join(' · ');
}

// The count mark of a cell with several zones: a small plate {text, b, h} in CSS pixels, or null where the cell has no room for it (the detail line says the count).
export function zahlMarke(c, r) {
  if (c.nr.length < 2) return null;
  const text = String(c.nr.length), b = 8 + 7 * text.length, h = 15;
  return r.b >= b + 6 && r.h >= h + 6 ? { text, b, h } : null;
}

// Heights of the grid and the wave slot in a window whose body overflows by `ueber` px: the grid gives up the overflow first, down to its minimum; what is
// still too much comes off the wave, down to its minimum. Nothing overflowing (or no number): the nominal heights.
export function hoehen(ueber, o = {}) {
  const { raster = 220, rasterMin = 60, welle = 90, welleMin = 50 } = o;
  if (!Number.isFinite(ueber) || ueber <= 0) return { raster, welle };
  const r = Math.max(rasterMin, raster - Math.ceil(ueber)), rest = Math.ceil(ueber) - (raster - r);
  return { raster: r, welle: rest > 0 ? Math.max(welleMin, welle - rest) : welle };
}

// The detail line of the selected zone; a cell that several zones share says how many.
export function detailText(z, raster) {
  const c = raster.zellen.find((q) => q.nr.includes(z.nr));
  return zonenText(z) + (c && c.nr.length > 1 ? ` · ${c.nr.length} zones in this cell` : '');
}

export function zonenText(z) {
  const g = grundText(z.grund);
  const teile = [basename(z.datei), `root ${tonName(g.taste)}${g.cent ? ` ${g.cent > 0 ? '+' : ''}${g.cent} ct` : ''}`];
  teile.push(`keys ${z.lo === z.hi ? tonName(z.lo) : `${tonName(z.lo)}–${tonName(z.hi)}`}`, `vel ${z.vlo}–${z.vhi}`);
  teile.push(`${Number(z.gain_db).toFixed(1)} dB`, `pan ${z.pan}`);
  if (z.rr != null) teile.push(`RR ${z.rr}`);
  if (istRelease(z)) teile.push('release');
  if (z.loop) teile.push(`loop ${z.loop[0]}–${z.loop[1]}`);
  return teile.join(' · ');
}
