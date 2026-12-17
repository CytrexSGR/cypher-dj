// The hand edit of the sequence window (DOM events): ties the pointer gestures of a step cell (TAKT, RB-338) and of the roll (LOWLINE, RAWLINE) to the pure
// step edits (deck_gesten.js) and to the cell writer (deck_bearbeiten.js).
//   click                a step on or off (roll: a note at the pitch under the pointer; on a note of the same step: off, or moved when the pitch differs)
//   shift-click / alt    the accent / the slide of a used step
//   vertical drag        TAKT: velocity, RB-338: accent, roll: pitch of the note; the value is shown while dragging, ONE write when the pointer is lifted
// Not edited: a unit with a take where the large view does not edit either (RB-338, LOWLINE, RAWLINE: `aufnahme` in the stand), a TAKT cell with a euclid row
// (its trigs are made by the generator), a step beyond the pattern length.
// baueBindung({ ed, ansicht() -> view model | null, a() -> machine view (typ), bau() -> the drawn nodes ({ ab, n, lo, hi, box }), stand(), melde?(text, fehler) })
//   -> { zelle(c, nr, j, spanne), rolle(box), fest() -> { lo, hi } | null (the pitch range held while a roll drag runs),
//        beende() -> true when a gesture was still running (it is cancelled: preview dropped, nothing written; the window calls it before it rebuilds the grid) }
import { bindeZeiger } from './deck_zeiger.js';
import { schalte, setzeWert, markiere, zugWert, rolleTreffer } from './deck_gesten.js';
import { trigsAusZelle } from './bar_model.js';
import { schritteAusZelle as rbSchritte } from './rb_schritte.js';
import { euklidSchluessel } from './bar_euklid.js';
import { zellSchritte } from './schritt_grid.js';
import { TAKT_MAX, RB_MAX } from './sequenz_model.js';

const istTakt = (t) => t === 'takt16' || t === 'frei';
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export function baueBindung(o) {
  let fest = null;
  const laufend = new Set();   // the cancel functions of the gestures that are running (a rebuilt grid takes the pointer element away from under them)
  const spur = (nr) => o.ansicht()?.zeilen.find((z) => z.nr === nr) ?? null;
  // a take on the unit: the large faces of RB-338, LOWLINE and RAWLINE do not take hand edits then (the take writes), TAKT does
  const gesperrt = (typ, nr) => !istTakt(typ) && !!o.stand()?.spuren?.[nr - 1]?.aufnahme;
  const meldeEuklid = () => { try { o.melde?.('Euclid is on for this track: switch it off to edit trigs', true); } catch { /* the toast is a convenience */ } };

  // what a gesture needs: the cell before it, the pattern, the machine type
  function kontext(nr, e) {
    const typ = o.a()?.typ, z = spur(nr);
    if (!typ || !z || gesperrt(typ, nr)) return null;
    const alt = o.ed.zelle(nr, z.slot);
    if (istTakt(typ) && euklidSchluessel(alt) !== null) { meldeEuklid(); return null; }
    return { typ, nr, slot: z.slot, alt, laenge: z.laenge, shift: !!e.shiftKey, alt_: !!e.altKey };
  }
  const markeArt = (g) => (g.shift ? 'akzent' : g.alt_ ? 'slide' : null);
  function schreibeNeu(g, neu) { if (neu) o.ed.schreibe(g.nr, g.slot, neu, { alt: g.alt }); }

  // the value of the step at the press: where a drag starts
  function startWert(g) {
    if (istTakt(g.typ)) return trigsAusZelle(g.alt, zellSchritte(g.alt, TAKT_MAX))[g.i]?.vel ?? 100;
    if (g.typ === 'rb338') return rbSchritte(g.alt, zellSchritte(g.alt, RB_MAX))[g.i]?.akzent ? 127 : 100;
    return g.ton;
  }

  function zelle(c, nr, j, spanne) {
    bindeZeiger(c, {
      start(e) {
        const g = kontext(nr, e), b = o.bau();
        if (!g || !b) return null;
        g.i = Math.floor(b.ab / spanne) + j;
        if (g.i >= g.laenge) return null;
        g.start = startWert(g);
        return g;
      },
      klick(g) {
        const art = markeArt(g);
        schreibeNeu(g, art ? markiere(g.typ, g.alt, g.i, g.slot, art) : schalte(g.typ, g.alt, g.i, g.slot));
      },
      zug(g, dy) {
        g.neu = setzeWert(g.typ, g.alt, g.i, g.slot, zugWert(g.typ, g.start, dy));
        if (g.neu) o.ed.vorschau(g.nr, g.slot, g.neu);
      },
      ende(g) { if (g.neu) schreibeNeu(g, g.neu); else o.ed.verwirfVorschau(g.nr); },
      abbruch(g) { o.ed.verwirfVorschau(g.nr); },
    }, laufend);
  }

  // the roll: the step and the pitch under the pointer; a note of that STEP (a bar covers its steps) is the target of a mark, a drag and a click on its pitch
  function rolle(box) {
    bindeZeiger(box, {
      start(e) {
        const g = kontext(1, e), b = o.bau(), z = spur(1);
        if (!g || !b || !z?.rolle) return null;
        const r = box.getBoundingClientRect(), lo = b.lo ?? z.rolle.lo, hi = b.hi ?? z.rolle.hi;
        const t = rolleTreffer(r, e.clientX, e.clientY, { ab: b.ab, n: b.n, lo, hi });
        const nota = z.rolle.noten.find((x) => t.i >= x.i && t.i < x.i + Math.max(1, Math.ceil(x.len)));
        Object.assign(g, { i: nota ? nota.i : t.i, ton: nota ? nota.ton : t.ton, klickTon: t.ton, nota: !!nota, lo, hi, px: r.height / Math.max(1, hi - lo + 1) });
        if (g.i >= g.laenge) return null;
        fest = { lo, hi };
        return g;
      },
      klick(g) {
        fest = null;
        const art = markeArt(g);
        if (art) { if (g.nota) schreibeNeu(g, markiere(g.typ, g.alt, g.i, g.slot, art)); else o.ed.verwirfVorschau(1); return; }
        schreibeNeu(g, schalte(g.typ, g.alt, g.i, g.slot, { ton: g.klickTon }));
      },
      zug(g, dy) {
        g.neu = setzeWert(g.typ, g.alt, g.i, g.slot, klemme(zugWert(g.typ, g.ton, dy, g.px), g.lo, g.hi));
        if (g.neu) o.ed.vorschau(g.nr, g.slot, g.neu);
      },
      ende(g) { fest = null; if (g.neu) schreibeNeu(g, g.neu); else o.ed.verwirfVorschau(g.nr); },
      abbruch(g) { fest = null; o.ed.verwirfVorschau(g.nr); },
    }, laufend);
  }
  function beende() {
    const n = laufend.size;
    for (const f of [...laufend]) f();
    return n > 0;
  }
  return { zelle, rolle, fest: () => fest, beende };
}
