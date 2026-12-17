// BOXES (groovebox plan 1 task 9): the saved grooveboxes (workbench modules that hold a machine), newest first, from GET /maschine/boxen. LOAD A..D
// copies a box onto that DJ place like a track (POST /maschine/modul {slug, platz}); the copy carries patterns, units and strips. A refusal (platz_belegt,
// deck_laeuft, kanal_offen, zu_viele_bk) shows the server's own sentence. A route that answers 404 gives the honest state "not available".
import { baueAbschnitt, holeAbschnitt } from './abschnitt.js';
import { zeigeKollektionsMenue } from './kollektion_menue.js';
import { containerName, pfadVonPlatz } from '../kanaele.js';

const FEHLER = (r) => r.j?.text || `The request failed (${r.status || 'no connection'})`;
/** The four load keys: place number and letter (the letter of the place's container). */
export const LADE_PLAETZE = [1, 2, 3, 4].map((platz) => ({ platz, text: `LOAD ${containerName(pfadVonPlatz(platz))}` }));

export function boxenZeilen(a) {
  return (Array.isArray(a?.boxen) ? a.boxen : []).filter((b) => typeof b?.slug === 'string' && typeof b?.name === 'string').map((b) => ({
    slug: b.slug, name: b.name, text: `${b.name}, ${b.einheiten} unit${b.einheiten === 1 ? '' : 's'}`,
  }));
}

export async function ladeBoxen(host) {
  const r = await holeAbschnitt(host, '/maschine/boxen');
  if (r.zustand === 'nicht_da') return { status: 'nicht_da', zeilen: [] };
  if (r.zustand !== 'inhalt') return { status: 'fehler', text: r.text, zeilen: [] };
  return { status: 'ok', zeilen: boxenZeilen(r.j) };
}

// LOAD: one POST; the answer is {status: 'ok'|'fehler'|'nicht_da', text?, grund?}
export async function ladeBox(host, box, platz) {
  const r = await host.holeJson('/maschine/modul', { slug: box.slug, platz });
  if (r.status === 404 && !(r.j?.grund ?? r.j?.fehler)) return { status: 'nicht_da' };
  if (r.status < 200 || r.status >= 300 || r.j?.ok === false) {
    const text = FEHLER(r);
    host.melde(text, true);
    return { status: 'fehler', text, grund: r.j?.grund ?? r.j?.fehler };
  }
  host.melde(`Loaded ${box.name} onto place ${containerName(pfadVonPlatz(platz))}`, false);
  return { status: 'ok' };
}

const el = (tag, klasse, text) => {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function baueBoxenAbschnitt(host) {
  const a = baueAbschnitt({ id: 'boxen', titel: 'BOXES', offen: false });
  async function laden() {
    a.setze('laedt');
    const x = await ladeBoxen(host);
    if (x.status !== 'ok') return a.setze(x.status === 'nicht_da' ? 'nicht_da' : 'fehler', x.text);
    a.setze('inhalt');
    a.rumpf.textContent = '';
    if (x.zeilen.length === 0) { a.rumpf.append(el('div', 'b-zeile b-leer', 'No boxes yet: SAVE BOX in a machine pop-up')); return; }
    for (const b of x.zeilen) {
      const r = el('div', 'b-zeile b-box');
      r.append(el('span', 'b-text', b.text));
      for (const k of LADE_PLAETZE) {
        const t = el('button', 'b-taste tb tb-klein', k.text);
        t.type = 'button'; t.title = `Copy this box onto place ${k.text.slice(5)} (patterns and strips)`;
        t.addEventListener('click', (e) => { e.stopPropagation(); t.disabled = true; ladeBox(host, b, k.platz).finally(() => { t.disabled = false; }); });
        r.append(t);
      }
      r.addEventListener('contextmenu', (e) => {   // add to collection
        e.preventDefault();
        zeigeKollektionsMenue(host, { art: 'box', slug: b.slug }, e.clientX, e.clientY);
      });
      a.rumpf.append(r);
    }
  }
  return { wurzel: a.wurzel, laden };
}
