// PRODUCTION (1.12 automation slice 4, plan PLAN-1.12-slices4-5-7.md D3 to D5): the lane editor tools, pure (browser and node).
// The single source of dehne, neige, formPunkte and setzeForm: the server imports them through project/lane_tools.ts, so the draft of a
// stretch, skew or shape gesture (draft.js) is what the server stores. laneWert comes from lanes.js. Simplify is server only.
// A point's `form` is the form of the segment INTO the point (lane.ts). Inputs are never changed; every function returns a new list.
import { laneWert, bereich, istKettenZiel, istDbZiel } from './lanes.js';

export const FORMEN_EINFUEGEN = ['rampe_auf', 'rampe_ab', 'sinus', 'dreieck', 'rechteck'];
// D5: the default value range of an inserted shape (the lane's display range)
export function formBereich(ziel) {
  if (istDbZiel(ziel)) return { unten: -60, oben: 0 };   // the fader and the send levels
  if (ziel === 'pan') return { unten: -1, oben: 1 };
  if (istKettenZiel(ziel)) { const { min, max } = bereich(ziel); return { unten: min, oben: max }; }   // slice 6: a chain lane's shape spans the parameter's range
  return { unten: 0, oben: 1 };
}

const kopie = (p) => p.map((q) => ({ ...q }));
// A point at `beat` carrying the lane value there, with the form of the segment it splits (the form of the next point after it), so the lane
// keeps its values on both sides (exact for linear and sprung segments; an s segment split in two is close, not exact).
function anker(p, beat, ziel) {
  const naechster = p.find((q) => q.beat > beat);
  const a = { beat, wert: laneWert(p, beat, ziel) };
  if (naechster?.form !== undefined) a.form = naechster.form;
  return a;
}
// Inserts an anchor at `beat` if no point sits there and points lie on both sides (else the lane is constant there and needs none)
function mitAnker(p, beat, ziel) {
  if (p.some((q) => q.beat === beat) || !p.some((q) => q.beat < beat) || !p.some((q) => q.beat > beat)) return p;
  const a = anker(p, beat, ziel);
  const i = p.findIndex((q) => q.beat > beat);
  return [...p.slice(0, i), a, ...p.slice(i)];
}

// D3: points in (von, bis] map linearly to (von, neuBis]; points of the target span that are not part of the source go; after
// m = max(bis, neuBis) the lane keeps its values (a jump pair at m holds the old value where the stretched end differs).
export function dehne(punkte, von, bis, neuBis, ziel) {
  if (neuBis === bis) return kopie(punkte);
  const alt = mitAnker(mitAnker(kopie(punkte), von, ziel), bis, ziel);
  const m = Math.max(bis, neuBis), k = (neuBis - von) / (bis - von);
  const wertM = laneWert(alt, m, ziel);
  const links = alt.filter((q) => q.beat <= von);
  // the end maps exactly onto neuBis (floating point would put it one ulp beside it and break the rising order); nothing moves past m (Audit U13)
  const bewegt = alt.filter((q) => q.beat > von && q.beat <= bis).map((q) => ({ ...q, beat: q.beat === bis ? neuBis : Math.min(m, von + (q.beat - von) * k) }));
  const rechts = alt.filter((q) => q.beat > m);
  const neu = [...links, ...bewegt];
  const ende = laneWert(neu, m, ziel);
  const amEnde = neu.filter((q) => q.beat === m);
  if (amEnde.length > 0) {
    if (ende !== wertM) {
      if (amEnde.length === 2) neu.pop();         // of a moved jump pair only its first point stays in front of the hold point
      neu.push({ beat: m, wert: wertM, form: 'sprung' });
    }
  } else if (rechts.length > 0 || ende !== wertM) {
    neu.push({ beat: m, wert: ende });
    if (ende !== wertM) neu.push({ beat: m, wert: wertM, form: 'sprung' });
  }
  return [...neu, ...rechts];
}

// D4: inside (von, bis) a point at u = (beat - von) / (bis - von) moves to u^(4^faktor); values, forms and order stay, the edges are fixed
export function neige(punkte, von, bis, faktor, ziel) {
  if (faktor === 0) return kopie(punkte);
  const e = 4 ** faktor;
  return mitAnker(mitAnker(kopie(punkte), von, ziel), bis, ziel)
    .map((q) => (q.beat > von && q.beat < bis ? { ...q, beat: von + ((q.beat - von) / (bis - von)) ** e * (bis - von) } : q));
}

// D5: the points of a shape over [von, bis] with `perioden` periods between `unten` and `oben` (first point without form).
// Ramps and triangle are linear, sine is s segments between its extremes (it starts at its lowest value), square uses sprung.
export function formPunkte(form, von, bis, perioden, unten, oben) {
  const P = (bis - von) / perioden, aus = [];
  for (let k = 0; k < perioden; k++) {
    const a = von + k * P, b = k === perioden - 1 ? bis : von + (k + 1) * P, mitte = von + (k + 0.5) * P;
    if (form === 'rampe_auf' || form === 'rampe_ab') {
      const [s, e] = form === 'rampe_auf' ? [unten, oben] : [oben, unten];
      aus.push(k === 0 ? { beat: a, wert: s } : { beat: a, wert: s, form: 'sprung' }, { beat: b, wert: e, form: 'linear' });
    } else if (form === 'dreieck' || form === 'sinus') {
      const f = form === 'sinus' ? 's' : 'linear';
      if (k === 0) aus.push({ beat: a, wert: unten });
      aus.push({ beat: mitte, wert: oben, form: f }, { beat: b, wert: unten, form: f });
    } else {
      aus.push(k === 0 ? { beat: a, wert: oben } : { beat: a, wert: oben, form: 'sprung' }, { beat: mitte, wert: unten, form: 'sprung' });
      if (k === perioden - 1) aus.push({ beat: b, wert: unten, form: 'sprung' });
    }
  }
  // the first point of a ramp's next period sits on the beat of the previous end: a jump pair (two points at one beat), as wanted
  return aus;
}

// D5: replaces the points in [von, bis] with the shape; at both edges a jump pair keeps the old value outside the range.
// A point already at `von` is the left edge as it is (its form is the segment into von, which stays); only without one an anchor is made.
export function setzeForm(punkte, von, bis, form, ziel) {
  const alt = kopie(punkte);
  const links = { ...(alt.find((q) => q.beat === von) ?? anker(alt, von, ziel)) }, rechtsWert = laneWert(alt, bis, ziel);
  const innen = form.map((q) => ({ ...q }));
  const erster = innen[0], letzter = innen[innen.length - 1];
  const vorne = [links];
  if (erster.wert === links.wert) innen.shift(); else erster.form = 'sprung';
  const hinten = letzter.wert === rechtsWert && innen.length > 0 ? [] : [{ beat: bis, wert: rechtsWert, form: 'sprung' }];
  return [...alt.filter((q) => q.beat < von), ...vorne, ...innen, ...hinten, ...alt.filter((q) => q.beat > bis)];
}

// The points of `lane` after one auto_dehnen, auto_neigen or auto_form command (defaults as on the server); other commands leave them.
// Like the server (normalisiereLane), a switch lane's points without form are jumps.
export function werkzeugNach(lane, b) {
  const z = lane.ziel;
  let p = lane.punkte;
  if (b.befehl === 'auto_dehnen') p = dehne(p, b.von_beat, b.bis_beat, b.neu_bis_beat, z);
  else if (b.befehl === 'auto_neigen') p = neige(p, b.von_beat, b.bis_beat, b.faktor, z);
  else if (b.befehl === 'auto_form') {
    const v = formBereich(z);
    p = setzeForm(p, b.von_beat, b.bis_beat, formPunkte(b.form, b.von_beat, b.bis_beat, b.perioden ?? 1, b.unten ?? v.unten, b.oben ?? v.oben), z);
  } else return p;
  return bereich(z).nurSprung ? p.map((q) => (q.form === undefined ? { ...q, form: 'sprung' } : q)) : p;
}
