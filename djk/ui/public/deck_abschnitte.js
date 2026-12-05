// Section bands and suggested cues of a loaded deck (track structure task 4): fetch the route answer, keep the draw lists.
import { $, deckAnsicht } from './page_state.js';

// Route answer to {baender, vorschlaege}: only sections with a colour give a band, only suggestions not yet set (da false) give a mark.
export function abschnittMarken(j) {
  const ab = Array.isArray(j?.abschnitte) ? j.abschnitte : [], vs = Array.isArray(j?.vorschlaege) ? j.vorschlaege : [];
  return {
    baender: ab.filter((s) => s.farbe).map((s) => ({ frame: s.von_frame, bis: s.bis_frame, farbe: s.farbe, text: s.name })),
    vorschlaege: vs.filter((v) => !v.da).map((v) => ({ frame: v.frame, farbe: v.farbe, text: v.name })),
  };
}

// The CUES button: the count of suggestions still to place; off when there is nothing to take over.
export function cuesTaste(j) {
  const ab = Array.isArray(j?.abschnitte) ? j.abschnitte : [], vs = Array.isArray(j?.vorschlaege) ? j.vorschlaege : [];
  const zahl = ab.length ? vs.filter((v) => !v.da).length : 0;
  return { zahl, aus: zahl === 0 };
}

// Pad tooltip: a cue taken from the analysis names its section; an unnamed cue keeps the plain text.
export function padTitel(nr, e) {
  if (!e) return `Cue ${nr}: empty · click = set here (while a loop runs: store that loop)`;
  const hinweis = ' · click = play · shift+click = SHOT/LOOP · right click = delete';
  if (e.name) return `Cue ${nr}: ${e.name}${e.von === 'analyse' ? ' (from the analysis)' : ''}${hinweis}`;
  return `Cue ${nr}: ${e.art.toUpperCase()}${e.art === 'loop' ? ` ${e.laenge}` : ''}${hinweis}`;
}

function zeigeTaste(n, j) {
  const b = $(`.deck[data-deck="${n}"] [data-cuesvorschlag]`);
  if (!b) return;
  const t = cuesTaste(j);
  b.textContent = t.zahl ? `CUES ${t.zahl}` : 'CUES'; b.disabled = t.aus;
}

// A failed fetch leaves the lists null (the deck draws as before) and logs nothing. A stale answer (another version loaded meanwhile) is dropped.
export async function holeAbschnitte(n) {
  const a = deckAnsicht[n], schluessel = a.id;
  try {
    const r = await fetch(`/deck/abschnitte?deck=${n}`);
    if (!r.ok || a.id !== schluessel) return;
    const j = await r.json();
    if (a.id !== schluessel) return;
    a.flaechen = abschnittMarken(j); a.abschnittStand = j.stand; zeigeTaste(n, j);
  } catch { /* the next load or the next pad change asks again */ }
}
