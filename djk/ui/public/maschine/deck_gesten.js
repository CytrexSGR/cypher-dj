// Step edits of the compact deck (pure, no DOM): what a click, a vertical drag and a shift / alt click do to the cell of a step. Every function returns a NEW cell
// (or null when nothing changes) built with the readers and writers of the large faces (takt_modell, rb_schritte, lowline, rawline), so the compact deck writes
// the same cells as the large view. `typ` is the machine type of the place ('takt16' | 'frei' | 'rb338' | 'lowline' | 'rawline'); `i` the 0-based step of the
// ROW (its own step), `slot` the pattern 1..16 (names a new cell).
//   schalte(typ, zelle, i, slot, { ton })     click: the step on or off (roll: at the pitch `ton`; a click on another pitch of a used step moves the note)
//   setzeWert(typ, zelle, i, slot, wert)      drag: TAKT velocity 1..127, RB accent (wert >= 111), roll pitch; a missing step is created
//   markiere(typ, zelle, i, slot, art)        shift = 'akzent', alt = 'slide': marks of a used step (TAKT: accent = velocity 127 or 100; no slide)
//   zugWert(typ, start, dy, pxProTon)         the value of a drag of `dy` px (negative = up) from the value `start`
//   rolleTreffer(rect, x, y, fenster)         pointer position in the roll to { i, ton }
import { trigsAusZelle, setzeTrig, trigVorgabe, TRIG_VORGABE } from './bar_model.js';
import * as RB from './rb_schritte.js';
import * as LL from './lowline.js';
import * as RW from './rawline.js';
import { zellSchritte } from './schritt_grid.js';
import { TAKT_MAX, RB_MAX } from './sequenz_model.js';

export const ZUG_SCHWELLE = 4;       // px of vertical movement before a press is a drag and no longer a click
const TAKT_ZUG = 80;                 // px of a drag that spans the whole velocity range of a trig
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const rolleMotor = (typ) => (typ === 'lowline' ? LL : typ === 'rawline' ? RW : null);
const istTakt = (typ) => typ === 'takt16' || typ === 'frei';
const neueMidi = (slot) => ({ name: `P${slot}`, farbe: slot - 1, art: 'midi', laenge_beats: 4, noten: [] });
const vorgabe = (slot) => ({ name: `P${slot}`, farbe: slot - 1 });

// ---- TAKT ----
const taktLaenge = (z) => zellSchritte(z, TAKT_MAX);
function taktTon(z) { return trigsAusZelle(z, taktLaenge(z)).find(Boolean)?.ton ?? TRIG_VORGABE.ton; }
// a trig at step i: the cell with it (an existing one is kept), `felder` applied
function mitTrig(z0, i, slot, felder) {
  const z = z0 ?? neueMidi(slot);
  return setzeTrig(z, i, felder, { ...trigVorgabe(z), ton: taktTon(z) });
}

// ---- the machine types ----
export function schalte(typ, zelle, i, slot, opt = {}) {
  if (istTakt(typ)) {
    const z = zelle ?? neueMidi(slot);
    if (i < 0 || i >= taktLaenge(z)) return null;
    return trigsAusZelle(z, taktLaenge(z))[i] ? setzeTrig(z, i, null) : mitTrig(zelle, i, slot, {});
  }
  if (typ === 'rb338') {
    const L = zellSchritte(zelle, RB_MAX);
    if (i < 0 || i >= L) return null;
    const s = RB.schritteAusZelle(zelle, L);
    return RB.zelleAusSchritten(RB.setzeSchritt(s, i, { gate: s[i].gate === 'note' ? 'pause' : 'note' }), zelle, vorgabe(slot));
  }
  const M = rolleMotor(typ);
  if (!M) return null;
  const L = M.zellenLaenge(zelle);
  if (i < 0 || i >= L) return null;
  const s = M.schritteAusZelle(zelle, L), ton = Number.isFinite(opt.ton) ? opt.ton : undefined;
  let aenderung;
  if (s[i].an) aenderung = ton === undefined || ton === s[i].ton ? { an: false } : { ton };
  else aenderung = ton === undefined ? { an: true } : { an: true, ton };
  return M.zelleAusSchritten(M.setzeSchritt(s, i, aenderung), zelle, vorgabe(slot));
}

export function setzeWert(typ, zelle, i, slot, wert) {
  if (istTakt(typ)) {
    if (i < 0 || i >= taktLaenge(zelle)) return null;
    return mitTrig(zelle, i, slot, { vel: wert });
  }
  if (typ === 'rb338') {
    const L = zellSchritte(zelle, RB_MAX);
    if (i < 0 || i >= L) return null;
    const s = RB.schritteAusZelle(zelle, L), akzent = wert >= RB.AKZENT_AB;
    return RB.zelleAusSchritten(RB.setzeSchritt(s, i, s[i].gate === 'note' ? { akzent } : { gate: 'note', akzent }), zelle, vorgabe(slot));
  }
  const M = rolleMotor(typ);
  if (!M) return null;
  const L = M.zellenLaenge(zelle);
  if (i < 0 || i >= L) return null;
  return M.zelleAusSchritten(M.setzeSchritt(M.schritteAusZelle(zelle, L), i, { an: true, ton: wert }), zelle, vorgabe(slot));
}

export function markiere(typ, zelle, i, slot, art) {
  if (art !== 'akzent' && art !== 'slide') return null;
  if (istTakt(typ)) {
    const t = i >= 0 && i < taktLaenge(zelle) ? trigsAusZelle(zelle, taktLaenge(zelle))[i] : null;
    if (!t || art !== 'akzent') return null;
    return setzeTrig(zelle, i, { vel: t.vel >= RB.AKZENT_AB ? TRIG_VORGABE.vel : RB.RB_AKZENT_VEL });
  }
  if (typ === 'rb338') {
    const L = zellSchritte(zelle, RB_MAX), s = RB.schritteAusZelle(zelle, L);
    if (i < 0 || i >= L || s[i].gate !== 'note') return null;
    return RB.zelleAusSchritten(RB.setzeSchritt(s, i, art === 'akzent' ? { akzent: !s[i].akzent } : { slide: !s[i].slide }), zelle, vorgabe(slot));
  }
  const M = rolleMotor(typ);
  if (!M) return null;
  const L = M.zellenLaenge(zelle), s = M.schritteAusZelle(zelle, L);
  if (i < 0 || i >= L || !s[i].an) return null;
  const feld = art === 'akzent' ? 'acc' : 'slide';
  return M.zelleAusSchritten(M.setzeSchritt(s, i, { [feld]: s[i][feld] > 0 ? 0 : 1 }), zelle, vorgabe(slot));
}

/** The value of a drag: `start` is the value at the press, `dy` the vertical distance in px (negative = up = more). */
export function zugWert(typ, start, dy, pxProTon = 10) {
  if (istTakt(typ)) return klemme(Math.round(start + (-dy * 127) / TAKT_ZUG), 1, 127);
  if (typ === 'rb338') return dy <= -ZUG_SCHWELLE ? RB.RB_AKZENT_VEL : dy >= ZUG_SCHWELLE ? RB.RB_VEL : start;
  return klemme(start + Math.round(-dy / pxProTon), 0, 127);
}

/** The step and pitch under a pointer position of the roll (`rect` = its box, `fenster` = { ab, n, lo, hi }: first step, steps shown, lowest and highest pitch). */
export function rolleTreffer(rect, x, y, { ab, n, lo, hi }) {
  const spalte = klemme(Math.floor(((x - rect.left) / rect.width) * n), 0, n - 1);
  const reihen = Math.max(1, hi - lo + 1), reihe = klemme(Math.floor(((y - rect.top) / rect.height) * reihen), 0, reihen - 1);
  return { i: ab + spalte, ton: hi - reihe };
}
