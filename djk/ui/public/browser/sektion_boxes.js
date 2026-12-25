// BOXES (groovebox plan 1 task 9): the saved grooveboxes (workbench modules that hold a machine), newest first, from GET /maschine/boxen. LOAD A..D
// copies a box onto that DJ place like a track (POST /maschine/modul {slug, platz}); the copy carries patterns, units and strips and takes the place of a
// machine that is there (ersetzen: one undo step; an open strip or a running deck refuses). A refusal (platz_belegt,
// deck_laeuft, kanal_offen, zu_viele_bk) shows the server's own sentence. A route that answers 404 gives the honest state "not available".
// Under the saved boxes stand the factory boxes by genre (GET /maschine/werkboxen), loaded onto a place the same way (POST /maschine/modul {werk}).
import { baueAbschnitt, holeAbschnitt } from './abschnitt.js';
import { zeigeKollektionsMenue } from './kollektion_menue.js';
import { containerName, pfadVonPlatz } from '../kanaele.js';
import { WAHL_PLAETZE } from '../slots.js';

const FEHLER = (r) => r.j?.text || `The request failed (${r.status || 'no connection'})`;
/** The four load keys: place number and letter (the letter of the place's container). */
export const LADE_PLAETZE = WAHL_PLAETZE.map((platz) => ({ platz, text: `LOAD ${containerName(pfadVonPlatz(platz))}` }));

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

/** The factory boxes this computer can load (GET /maschine/werkboxen), grouped by genre: [[genre, rows]]; [] when there are none. */
export async function ladeGenres(host) {
  const r = await holeAbschnitt(host, '/maschine/werkboxen');
  const nach = new Map();
  for (const b of r.zustand === 'inhalt' && Array.isArray(r.j?.boxes) ? r.j.boxes : []) {
    const zeile = { werk: b.id, name: b.name, text: `${b.name}${b.bpm ? `, ${b.bpm} BPM` : ''}${b.typ === 'takt16' ? ', TAKT-16' : ''}` };
    nach.set(b.genre || 'other', [...(nach.get(b.genre || 'other') ?? []), zeile]);
  }
  return [...nach];
}

// LOAD: one POST; the answer is {status: 'ok'|'fehler'|'nicht_da', text?, grund?}. A saved box names its `slug`, a factory box `werk`.
export async function ladeBox(host, box, platz) {
  const r = await host.holeJson('/maschine/modul', { ...(box.werk ? { werk: box.werk } : { slug: box.slug }), platz, ersetzen: true });
  if (r.status === 404 && !(r.j?.grund ?? r.j?.fehler)) return { status: 'nicht_da' };
  if (r.status < 200 || r.status >= 300 || r.j?.ok === false) {
    const text = FEHLER(r);
    host.melde(text, true);
    return { status: 'fehler', text, grund: r.j?.grund ?? r.j?.fehler };
  }
  host.melde(`Loaded ${box.name} onto place ${containerName(pfadVonPlatz(platz))}${r.j?.tempo_note ? `. ${r.j.tempo_note}` : ''}`, false);
  return { status: 'ok' };
}

/** The words for the answer of POST /maschine/werkboxen: how many boxes were made and how many were there already. */
export function werkboxenText(j) {
  const neu = j?.angelegt?.length ?? 0, da = j?.vorhanden?.length ?? 0;
  if (neu === 0 && da === 0) return 'No factory boxes found for RAWLINE';
  if (neu === 0) return `All ${da} factory boxes are there already`;
  return `Made ${neu} factory box${neu === 1 ? '' : 'es'}${da ? `, ${da} were there already` : ''}`;
}
// FACTORY BOXES: one box per factory preset of the RAWLINE voice (sound and patterns); a box that is there is never written again
export async function legeWerkboxen(host, typ = 'rawline') {
  const r = await host.holeJson('/maschine/werkboxen', { typ });
  if (r.status < 200 || r.status >= 300) {
    const text = FEHLER(r);
    host.melde(text, true);
    return { status: 'fehler', text };
  }
  host.melde(werkboxenText(r.j), false);
  return { status: 'ok', angelegt: r.j?.angelegt?.length ?? 0 };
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
    const kopf = el('div', 'b-zeile');
    const werk = el('button', 'b-taste tb tb-klein', 'FACTORY BOXES');
    werk.type = 'button'; werk.dataset.werkboxen = 'rawline'; werk.title = 'Make one box per factory preset of the RAWLINE voice (sound and patterns); boxes that are there stay as they are';
    werk.addEventListener('click', async () => { werk.disabled = true; const w = await legeWerkboxen(host); werk.disabled = false; if (w.angelegt) laden(); });
    kopf.append(werk);
    a.rumpf.append(kopf);
    if (x.zeilen.length === 0) a.rumpf.append(el('div', 'b-zeile b-leer', 'No boxes yet: SAVE BOX in a machine pop-up'));
    for (const b of x.zeilen) {
      const r = zeile(b);
      r.addEventListener('contextmenu', (e) => {   // add to collection
        e.preventDefault();
        zeigeKollektionsMenue(host, { art: 'box', slug: b.slug }, e.clientX, e.clientY);
      });
      a.rumpf.append(r);
    }
    // the factory boxes, by genre
    for (const [genre, zeilen] of await ladeGenres(host)) {
      a.rumpf.append(el('div', 'b-zeile b-leer b-genre', genre.toUpperCase()));
      for (const b of zeilen) a.rumpf.append(zeile(b));
    }
  }
  function zeile(b) {
    const r = el('div', 'b-zeile b-box');
    r.append(el('span', 'b-text', b.text));
    for (const k of LADE_PLAETZE) {
      const t = el('button', 'b-taste tb tb-klein', k.text);
      t.type = 'button'; t.title = `Copy this box onto place ${k.text.slice(5)} (patterns and strips)`;
      t.addEventListener('click', (e) => { e.stopPropagation(); t.disabled = true; ladeBox(host, b, k.platz).finally(() => { t.disabled = false; }); });
      r.append(t);
    }
    return r;
  }
  return { wurzel: a.wurzel, laden };
}
