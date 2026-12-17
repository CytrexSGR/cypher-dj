// Strudel large view, task 7: help where the hands are. Under the action row of a column: the sound names of the kit the stream plays (chips, a
// click inserts the name at the cursor) and the patterns saved from this stream (a click puts the text into the editor; unplayed text is asked about first). Both only fill the
// editor and fire `input`, exactly as typing does (CHANGED, AUTO off); nothing is sent. Hidden by CSS outside `.gross`; nothing is fetched while
// the large view is off.
import { $, $$ } from './page_state.js';
import { instanzen } from './instanzen.js';
import { bestaetige } from './dock/bestaetigen.js';
import { KIT_EREIGNIS } from './rack/rack_storage.js';

const GESPEICHERT_MAX = 12;
const VARIANTEN_MAX = 16;   // chips per sound name: a recordings kit can hold hundreds of one name

/** Pure: the chips of a kit, in kit order. `klaenge` is the `klaenge` array of GET /kits/klaenge (for a stream that plays `kit:a+b`: the arrays of both
 *  kits one after the other). A sound name with one sound is one chip, its bare name ("hh"); a name with several variants (kit names "sd:0", "sd:1" ...)
 *  is one chip per variant ("sd:0" .. "sd:k", numeric order, at most 16), which is what the pattern writes to pick one: s("sd:2"). The same full name in both
 *  kits is one chip. */
export function chipNamen(klaenge) {
  const baenke = new Map();   // bank name -> [{ voll, n }] distinct variants
  for (const k of Array.isArray(klaenge) ? klaenge : []) {
    const voll = String(k?.name ?? '');
    const [bank, rest] = voll.split(':');
    if (bank === '') continue;
    const n = rest === undefined ? 0 : Number(rest);
    const liste = baenke.get(bank) ?? baenke.set(bank, []).get(bank);
    if (!liste.some((v) => v.voll === voll)) liste.push({ voll, n: Number.isFinite(n) ? n : 0 });
  }
  const aus = [];
  for (const [bank, liste] of baenke) {
    if (liste.length === 1) { aus.push(liste[0].voll.includes(':') ? bank : liste[0].voll); continue; }
    liste.sort((a, b) => a.n - b.n);
    for (const v of liste.slice(0, VARIANTEN_MAX)) aus.push(v.voll);
  }
  return aus;
}

/** Pure: the own library patterns saved from stream `strom`, newest `gespeichert` first, at most 12.
 *  `eintraege` are the `treffer` of GET /stoebern?typ=strudel. */
export function gespeicherte(eintraege, strom) {
  return (Array.isArray(eintraege) ? eintraege : [])
    .filter((e) => e?.quelle === 'eigen' && e.strom === strom)
    .sort((a, b) => String(b.gespeichert ?? '').localeCompare(String(a.gespeichert ?? '')))
    .slice(0, GESPEICHERT_MAX);
}

export const SEITE_GROESSE = 200, SEITEN_MAX = 50;   // the server caps a page at 200; at most 50 requests per reading (10 000 patterns; the server sorts by name, so every page must be read to find the newest)

/** The own patterns of the library, page by page: `holeSeite(seite, limit)` answers the JSON of GET /stoebern for that page. Pages are read while the
 *  server says there are more (`gesamt`), at most SEITEN_MAX requests (the server sorts by name, not by save time); returns the treffer read, or null when the first page failed. */
export async function leseEigene(holeSeite) {
  let alle = null;
  for (let seite = 0; seite < SEITEN_MAX; seite++) {
    let j;
    try { j = await holeSeite(seite, SEITE_GROESSE); } catch { break; }
    if (!Array.isArray(j?.treffer)) break;
    alle = [...(alle ?? []), ...j.treffer];
    const je = Number.isInteger(j.limit) && j.limit > 0 ? j.limit : SEITE_GROESSE;
    if (j.treffer.length === 0 || !Number.isFinite(j.gesamt) || (seite + 1) * je >= j.gesamt) break;
  }
  return alle;
}

/** The help part of stream n (appended inside `.instanz-editor` by baueStromZeile, after the key row). */
export function baueGrossHilfe(n) {
  const s = document.createElement('div');
  s.className = 'sg-hilfe'; s.dataset.hilfe = String(n);
  s.innerHTML = '<div class="sg-chips" aria-label="Kit sounds" hidden></div>'
    + '<div class="sg-gespeichert" aria-label="Saved patterns of this stream" hidden></div>';
  return s;
}

const kits = new Map();   // kit name -> its `klaenge`, or null while asked / after a failure (asked once per kit name until the view closes or the rack says the kit changed)
let gespeichertAlle = null;   // treffer of the last GET /stoebern, null before the first answer
let warGross = false;
let frage = 0;

const feldVon = (z) => $('.muster-feld', z);
function eintragen(z, text, ersetzen) {
  const f = feldVon(z);
  if (!f) return;
  if (ersetzen) f.value = text;
  else if (typeof f.setRangeText === 'function') f.setRangeText(text, f.selectionStart ?? f.value.length, f.selectionEnd ?? f.value.length, 'end');
  else f.value += text;
  f.dispatchEvent(new Event('input'));
}

// A saved pattern replaces the text. Text that was not played is not overwritten silently (same rule as the library loader inEditor;
// a programmatic value also clears the field's undo stack and REVERT only brings back the running text).
async function ladeInEditor(z, n, e) {
  const f = feldVon(z), text = e.text ?? '';
  if (!f) return;
  if (instanzen.get(n)?.schmutzig && f.value !== text
    && !(await bestaetige(`The editor of this stream has text that was not played. Replace it with “${e.name}”?`, { ok: 'REPLACE' }))) return;
  eintragen(z, text, true);
}

function zeigeChips(z, namen) {
  const feld = $('.sg-chips', z);
  const sig = namen.join(',');
  feld.hidden = namen.length === 0;
  if (feld.dataset.sig === sig) return;
  feld.dataset.sig = sig;
  feld.replaceChildren();
  for (const name of namen) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip chip-klein sg-chip'; b.textContent = name; b.title = `Insert ${name} at the cursor`;
    b.addEventListener('click', () => eintragen(z, name, false));
    feld.append(b);
  }
}

const kurz = (iso) => (typeof iso === 'string' && iso.length >= 16 ? iso.slice(5, 10) + ' ' + iso.slice(11, 16) : '');
function zeigeGespeichert(z, n) {
  const feld = $('.sg-gespeichert', z);
  const liste = gespeicherte(gespeichertAlle, n);
  const sig = liste.map((e) => `${e.id}|${e.gespeichert ?? ''}`).join(',');
  feld.hidden = liste.length === 0;
  if (feld.dataset.sig === sig) return;
  feld.dataset.sig = sig;
  feld.replaceChildren();
  for (const e of liste) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip chip-klein sg-gesp'; b.textContent = e.name;
    b.title = `Put “${e.name}” into the editor${e.gespeichert ? ` (saved ${kurz(e.gespeichert)})` : ''}; nothing is sent`;
    b.addEventListener('click', () => ladeInEditor(z, n, e));
    feld.append(b);
  }
}

async function ladeGespeichert() {
  const mein = ++frage;
  try {
    const alle = await leseEigene(async (seite, limit) => (await fetch(`/stoebern?typ=strudel&feld=quelle&wert=eigen&limit=${limit}&seite=${seite}`)).json());
    if (mein === frage && alle !== null) gespeichertAlle = alle;   // gespeicherte() sorts by save time, newest first
  } catch { /* the list stays as it was */ }
}

let kitListe = null;   // promise of the global kit names (GET /kits), asked once per opening; GET /kits/klaenge only knows these (a project kit or the recordings kit answers 404)

function globaleKits() {
  kitListe ??= (async () => {
    try {
      const j = await (await fetch('/kits')).json();
      return new Set((Array.isArray(j?.kits) ? j.kits : []).filter((k) => k?.quelle === 'global').map((k) => k.name));
    } catch { kitListe = null; return null; }   // asked again on the next kit
  })();
  return kitListe;
}

const kitFrage = new Map();   // kit name -> number of the last question: only the newest answer counts
async function ladeKit(name, nachladen = false) {
  if (!nachladen) kits.set(name, null);   // a reread keeps the old chips until the new answer is there: no flicker
  const mein = (kitFrage.get(name) ?? 0) + 1;
  kitFrage.set(name, mein);
  try {
    const da = await globaleKits();
    if (da === null || !da.has(name)) return;   // no request that is known to fail (404 kit_unbekannt) in the console
    const j = await (await fetch(`/kits/klaenge?name=${encodeURIComponent(name)}`)).json();
    if (Array.isArray(j?.klaenge) && kitFrage.get(name) === mein) kits.set(name, j.klaenge);
  } catch { /* no chips for this kit until the view opens again */ }
}

// The rack changed a kit (a pad was set, a kit was picked): read every kit the view knows again, and the list of global kits too (a frozen version is new).
// Only while the large view is open; a closed view asks afresh on its next opening anyway.
function kitGeaendert() {
  if (!warGross) return;
  kitListe = null;
  for (const name of [...kits.keys()]) ladeKit(name, true);
}
globalThis.document?.addEventListener?.(KIT_EREIGNIS, kitGeaendert);

/** Follows the columns while the large view is open (250 ms follow-up of strudel_module.js); returns at once otherwise. */
export function auffrischeGrossHilfe() {
  if (!$('#deck-c')?.classList.contains('gross')) {
    if (warGross) { warGross = false; kits.clear(); kitFrage.clear(); kitListe = null; }   // a failed or stale answer is asked again on the next opening
    return;
  }
  if (!warGross) { warGross = true; ladeGespeichert(); }
  for (const z of $$('#deck-c .instanz')) {
    const n = Number(z.dataset.strom), i = instanzen.get(n), h = $('.sg-hilfe', z);
    if (!i || !h) continue;
    const ziel = String(i.server?.ziel ?? '');
    // a stream can play two kits at once (`kit:<name>+<extra>`, the extra one holds the recordings): the chips of both, the main kit first
    const kitNamen = ziel.startsWith('kit:') ? ziel.slice(4).split('+').filter(Boolean) : [];
    for (const kit of kitNamen) if (!kits.has(kit)) ladeKit(kit);
    zeigeChips(z, chipNamen(kitNamen.flatMap((kit) => kits.get(kit) ?? [])));
    zeigeGespeichert(z, n);
    // a SAVE shows as "saved as ..." in the row's message line: ask the library again once per such message
    const meldung = $('.muster-fehler', z)?.textContent ?? '';
    if (meldung.startsWith('saved as') && z.dataset.gespMeldung !== meldung) { z.dataset.gespMeldung = meldung; ladeGespeichert(); }
    else if (!meldung.startsWith('saved as')) delete z.dataset.gespMeldung;
  }
}
