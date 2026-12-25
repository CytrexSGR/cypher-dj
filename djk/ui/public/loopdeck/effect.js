// Loop deck effect slot of one lane (strip row of loopdeck/view.js): a menu with the effect graphs the loop deck can use ("NO FX" removes the
// effect) and an on/off key (bypass). Routes: GET /loopdeck/effekte (the list), POST /loopdeck/effekt {track, graph} or {track, an}.
// The slot itself is `effekt: { id, graph, an } | null` of the lane in GET /loopdeck/stand. This module owns the list and the two controls; the
// requests and the stand stay with view.js (the `haken` it passes in).
import { el } from '../page_state.js';
import { deviceShort, deviceTip } from '../device_names.js';

const KEIN_FX = 'NO FX';
const kurzVon = (name) => deviceShort(name);   // a graph the effect list does not carry

// The list is read once when the first deck shows and again when a menu is opened (the graph folder may have changed); `null` = never read.
let liste = null, ladend = false, versucht = false;
const faecher = new Set();
export function zuruecksetzenEffekte() { liste = null; ladend = false; versucht = false; faecher.clear(); }
// `einmal`: only when no read was tried yet (the places redraw often); without it, always (a menu opens)
export async function ladeEffekte({ einmal = false } = {}) {
  if (ladend || (einmal && versucht)) return;
  ladend = true; versucht = true;
  try {
    const r = await fetch('/loopdeck/effekte');
    const j = r.ok ? await r.json() : null;
    if (Array.isArray(j?.graphen)) {
      const neu = j.graphen.filter((g) => g && typeof g.name === 'string').map((g) => ({ name: g.name, kurz: g.kurz || kurzVon(g.name), latenz: g.latenz ?? null }));
      if (!liste || JSON.stringify(neu) !== JSON.stringify(liste)) { liste = neu; for (const f of faecher) f.baueOptionen(); }
    }
  } catch { /* the menu keeps what it has: NO FX and the lane's own graph */ } finally { ladend = false; }
}

// haken: { effekt: () => the lane's slot or null (the live object of the stand), setze: (slot | null) => void (writes it into the stand and redraws),
//          sende: (daten) => Promise<{ ok, j }> }
export function baueEffektFach(haken) {
  const knoten = el('div', 'ld-effektfach');
  const wahl = el('select', 'ld-effektwahl'); wahl.title = 'Effect of this lane: choose a graph, NO FX removes it';
  wahl.setAttribute('aria-label', 'Lane effect');
  const taste = el('button', 'ld-effektan tb tb-klein', 'FX'); taste.type = 'button'; taste.disabled = true; taste.setAttribute('aria-pressed', 'false');
  taste.title = 'Effect on / off (bypass)';
  knoten.append(wahl, taste);
  let wartet = false;   // a graph change is in flight: the menu keeps the new choice until the server answered
  let zeigt = '';       // the graph of the slot as last drawn (the option of a graph that left the list is added for it)

  const option = (wert, text, titel) => { const o = el('option', '', text); o.value = wert; if (titel) o.title = titel; return o; };
  function baueOptionen() {
    const bekannt = new Set((liste ?? []).map((g) => g.name));
    const o = [option('', KEIN_FX, 'Remove the effect from this lane')];
    for (const g of liste ?? []) o.push(option(g.name, g.kurz, g.latenz ? `${deviceTip(g.name)} (latency ${g.latenz})` : deviceTip(g.name)));
    if (zeigt && !bekannt.has(zeigt)) o.push(option(zeigt, kurzVon(zeigt), deviceTip(zeigt)));
    wahl.replaceChildren(...o);
    wahl.value = zeigt;
  }
  function zeichne(slot) {
    const graph = slot?.graph ?? '';
    const neuOption = graph !== zeigt;
    zeigt = graph;
    if (neuOption) baueOptionen();   // the lane holds a graph the list does not know (yet): its own option
    if (!wartet) wahl.value = graph;
    wahl.classList.toggle('an', !!slot?.an);
    taste.disabled = !slot;
    taste.classList.toggle('an', !!slot?.an);
    taste.setAttribute('aria-pressed', String(!!slot?.an));
  }

  wahl.addEventListener('pointerdown', () => { ladeEffekte(); });
  wahl.addEventListener('change', async () => {
    const graph = wahl.value, alt = haken.effekt();
    wartet = true;
    try {
      const r = await haken.sende({ graph });
      if (r.ok) haken.setze(r.j.effekt ?? null);
      else haken.setze(alt);   // refused: the menu goes back
    } finally { wartet = false; zeichne(haken.effekt()); }
  });
  taste.addEventListener('click', async () => {
    const alt = haken.effekt();
    if (!alt) return;
    const neu = !alt.an;
    haken.setze({ ...alt, an: neu });
    const r = await haken.sende({ an: neu });
    if (!r.ok) { const jetzt = haken.effekt(); if (jetzt && jetzt.an === neu) haken.setze({ ...jetzt, an: alt.an }); }
    else if (r.j.effekt) haken.setze(r.j.effekt);
  });

  const fach = { knoten, wahl, taste, zeichne, baueOptionen };
  faecher.add(fach);
  baueOptionen();
  return fach;
}
