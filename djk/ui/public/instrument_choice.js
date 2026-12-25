// The ONE instrument picker surface (a popover) for every place that chooses an instrument: SEQ and workbench menus, the live dock, the INSTRUMENTS area, the strip
// pickers and the preset save panel. The logic (search, sections, recent, hidden entries) lives in instrument_groups.js; this file only draws it and handles the keys.
//   oeffneInstrumentWahl({ eintraege, zusatz, behalte, x, y, beiWahl })
//   eintraege: the instruments as GET /graphen lists them ({name, anzeige?, text?, tags?, kategorie, prinzip, stufe, verborgen, sample}); they carry the star.
//   zusatz:    extra sections `[{id, name, oben?, zu?, nachSuche?, eintraege: [{name, text, ...}]}]` (Off and Host above, kits and the drum machine below); no star, no Recent.
//   behalte:   the name of the instrument loaded at this place: marked as current, and kept even when hidden.
//   beiWahl:   `beiWahl(entry)` with the chosen entry object exactly as it was passed in. The popover closes first.
//   texte:     another thing than instruments is chosen (effects): {search, title, list, noMatch, none} replace the wording, `axis: false` hides Type/Role.
// Keys: Up/Down over the rows and group heads, Right/Left open and close a group head, Enter chooses (or toggles a head), Esc clears the search first and closes the second time.
import { wahlAbschnitte, passtSuche, ohneVerborgene, anzeigeVon, tooltipVon, istOffen, offenLesen, merkeOffen, zuletztLesen, merkeZuletzt, leseAchse, merkeAchse } from './instrument_groups.js';
import { FAVORITEN_SLUG } from './usage.js';
import { esc } from './util.js';

const AUSWAHL_TEXT = 'Search instruments';
const nameVon = (e) => String(e?.name ?? '');
/** The key of an instrument in the collection `favourites` (the same as the device browsers: `bk:<graph>`). */
export const favoritenKey = (name) => `bk:${name}`;

/** The favourites of the page server: the collection `favourites`, entries `{art: 'geraet', geraet: 'bk:<graph>'}`. `lies()` gives the Set of graph names, `setze(name, an)` gives
 *  `{ok, text?}` and never throws. The device browsers write the same collection, so a star set there shows here. */
export const serverFavoriten = {
  async lies() {
    try {
      const r = await fetch(`/kollektionen/${FAVORITEN_SLUG}`);
      if (!r.ok) return new Set();
      const j = await r.json();
      return new Set((j?.posten ?? []).filter((p) => p?.art === 'geraet' && typeof p.geraet === 'string' && p.geraet.startsWith('bk:')).map((p) => p.geraet.slice(3)));
    } catch { return new Set(); }
  },
  async setze(name, an) {
    const p = { art: 'geraet', geraet: favoritenKey(name) };
    try {
      const r = await fetch(`/kollektionen/${FAVORITEN_SLUG}/posten`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(an ? { hinzu: [p] } : { weg: [p] }) });
      if (r.ok) return { ok: true };
      let text = '';
      try { text = (await r.json())?.text ?? ''; } catch { /* no body */ }
      return { ok: false, text: text || 'The favourites could not be changed' };
    } catch { return { ok: false, text: 'The favourites could not be changed' }; }
  },
};

let schliesser = null;
/** Closes the open picker, if any. */
export function schliesseInstrumentWahl() { if (schliesser) { const f = schliesser; schliesser = null; f(); } }
export const instrumentWahlOffen = () => schliesser !== null;

const INSTRUMENT_TEXTS = { search: AUSWAHL_TEXT, title: 'Choose an instrument', list: 'Instruments', noMatch: 'No instrument matches', none: 'No instruments', axis: true };

export function oeffneInstrumentWahl({ eintraege = [], zusatz = [], behalte, x = 0, y = 0, beiWahl = () => {}, favoriten = serverFavoriten, texte = INSTRUMENT_TEXTS, doc = document, fenster = window } = {}) {
  schliesseInstrumentWahl();
  const wurzel = doc.createElement('div');
  wurzel.className = 'iw'; wurzel.setAttribute('role', 'dialog'); wurzel.setAttribute('aria-label', texte.title);
  wurzel.innerHTML = `<div class="iw-kopf"><input type="search" class="iw-suche" placeholder="${texte.search}" aria-label="${texte.search}" autocomplete="off" spellcheck="false">`
    + (texte.axis ? '<div class="iw-achse" role="group" aria-label="Group by"><button type="button" class="iw-achse-knopf" data-achse="prinzip">Type</button><button type="button" class="iw-achse-knopf" data-achse="rolle">Role</button></div>' : '') + '</div>'
    + `<ul class="iw-liste" role="listbox" aria-label="${texte.list}"></ul>`
    + '<div class="iw-fuss"><span class="iw-text" aria-live="polite"></span><button type="button" class="iw-alle" hidden></button></div>';
  const eingabe = wurzel.querySelector('.iw-suche'), liste = wurzel.querySelector('.iw-liste'), textFeld = wurzel.querySelector('.iw-text'), alleKnopf = wurzel.querySelector('.iw-alle');
  let behalteOffen = true;   // the group of the current instrument opens with the picker (Samples included); a toggle of that group hands it back to the stored choice
  let zeigeAlle = false, favSet = new Set(), cursor = -1, zeilen = [];   // zeilen: [{art: 'kopf'|'zeile', key, el?, eintrag?, abschnitt}] in display order; `key` is stable across redraws
  const startZuletzt = zuletztLesen();   // Recent as it was when the picker opened: a choice made in it closes it, so it never reorders under the pointer

  const sektionen = () => {
    const achse = leseAchse(), suche = eingabe.value;
    const r = wahlAbschnitte(eintraege, { achse, suche, zuletzt: startZuletzt, favoriten: favSet, zeigeAlle, offen: offenLesen(achse), behalte, behalteOffen });
    const offen = offenLesen(achse);
    let zusatzAus = 0;
    const extra = (zusatz ?? []).map((z) => {
      const treffer = (z.eintraege ?? []).filter((e) => passtSuche(e, suche));
      zusatzAus += treffer.filter((e) => ohneVerborgene([e], behalte, nameVon).length === 0).length;
      const liste_ = ohneVerborgene(treffer, behalte, nameVon, zeigeAlle);
      // `zu`: closed until opened; `nachSuche`: with a search text it goes behind the others, so Enter still takes the first effect or instrument
      const zuerst = typeof offen?.[z.id] === 'boolean' || !z.zu ? istOffen(offen, z.id) : false;
      return { id: z.id, name: z.name, anzahl: liste_.length, offen: suche.trim() !== '' || zuerst, eintraege: liste_, oben: z.oben === true, nachSuche: z.nachSuche === true, zusatz: true };
    }).filter((s) => s.anzahl > 0);
    if (suche.trim() !== '') extra.sort((a, b) => Number(a.nachSuche) - Number(b.nachSuche));
    const oben = extra.filter((s) => s.oben), unten = extra.filter((s) => !s.oben);
    const samples = r.abschnitte.find((s) => s.id === 'samples');
    const rest = r.abschnitte.filter((s) => s !== samples);
    return { abschnitte: [...oben, ...rest, ...unten, ...(samples ? [samples] : [])], ausgeblendet: r.ausgeblendet + zusatzAus, achse };
  };

  function zeichne(wahl = null) {
    const { abschnitte, ausgeblendet, achse } = sektionen();
    zeilen = [];
    let h = '';
    for (const s of abschnitte) {
      const kopfKey = `k|${s.id}`;
      zeilen.push({ art: 'kopf', key: kopfKey, abschnitt: s });
      h += `<li class="iw-gruppe${s.offen ? '' : ' zu'}" id="iw-${zeilen.length}" role="option" aria-selected="false" aria-expanded="${s.offen}" data-key="${esc(kopfKey)}" data-gruppe="${esc(s.id)}"><span class="iw-pfeil">${s.offen ? '▾' : '▸'}</span> ${esc(s.name)} <span class="iw-anzahl">(${s.anzahl})</span></li>`;
      if (!s.offen) continue;
      for (const e of s.eintraege) {
        const schluessel = nameVon(e), sternbar = !s.zusatz && schluessel !== '';
        const rowKey = `z|${s.id}|${schluessel !== '' ? schluessel : e.text ?? ''}`, an = sternbar && favSet.has(schluessel);
        zeilen.push({ art: 'zeile', key: rowKey, eintrag: e, abschnitt: s });
        h += `<li class="iw-zeile${e.verborgen === true || (e.kit === true && ohneVerborgene([e]).length === 0) ? ' iw-verborgen' : ''}${behalte && schluessel === behalte ? ' aktuell' : ''}" id="iw-${zeilen.length}" role="option" aria-selected="false" data-key="${esc(rowKey)}" title="${esc(s.zusatz ? (e.text ?? schluessel) : tooltipVon(e, achse))}">`
          + (sternbar ? `<button type="button" class="iw-stern${an ? ' an' : ''}" data-stern="${esc(schluessel)}" tabindex="-1" aria-pressed="${an}" aria-label="${an ? 'Remove from favourites' : 'Mark as favourite'}" title="${an ? 'Remove from favourites' : 'Mark as favourite'}">${an ? '★' : '☆'}</button>` : '<span class="iw-stern-platz"></span>')
          + `<span class="iw-name${s.zusatz ? ' iw-umbruch' : ''}">${esc(s.zusatz ? (e.text ?? schluessel) : anzeigeVon(e))}</span></li>`;
      }
    }
    if (zeilen.length === 0) h = `<li class="iw-leer" role="presentation">${eingabe.value.trim() ? texte.noMatch : texte.none}</li>`;
    liste.innerHTML = h;
    const els = liste.querySelectorAll('li[data-key]');
    for (const [n, z] of zeilen.entries()) z.el = els[n] ?? null;
    for (const k of wurzel.querySelectorAll('.iw-achse-knopf')) { const an = k.dataset.achse === achse; k.classList.toggle('an', an); k.setAttribute('aria-pressed', String(an)); }
    alleKnopf.hidden = ausgeblendet === 0 && !zeigeAlle;
    alleKnopf.textContent = zeigeAlle ? 'Hide extras' : `Show all (${ausgeblendet})`;
    // the cursor: the row named by `wahl`, else the current instrument, else the first instrument row, else the first head
    const nach = (f) => zeilen.findIndex(f);
    let i = wahl ? nach((z) => z.key === wahl) : -1;
    if (i < 0 && !wahl) i = eingabe.value.trim() === '' && behalte ? nach((z) => z.art === 'zeile' && nameVon(z.eintrag) === behalte) : -1;
    if (i < 0) i = nach((z) => z.art === 'zeile');
    if (i < 0) i = zeilen.length ? 0 : -1;
    setzeCursor(i);
  }

  function setzeCursor(i) {
    cursor = zeilen.length === 0 ? -1 : Math.max(0, Math.min(zeilen.length - 1, i));
    for (const [n, z] of zeilen.entries()) { z.el?.classList.toggle('fokus', n === cursor); z.el?.setAttribute('aria-selected', String(n === cursor)); }
    const z = zeilen[cursor];
    if (z?.el) { eingabe.setAttribute('aria-activedescendant', z.el.id); z.el.scrollIntoView?.({ block: 'nearest' }); } else eingabe.removeAttribute('aria-activedescendant');
    textFeld.textContent = z?.art === 'zeile' ? (z.eintrag.card_line ?? z.eintrag.text ?? '') : '';   // the device card's line says what it is for
  }

  const meldung = (t) => { textFeld.textContent = t; };
  function schalteGruppe(z, an) {
    const achse = leseAchse();
    if (eingabe.value.trim() !== '') return;   // while searching every group with a hit is open
    const offen = z.abschnitt.offen;
    if (an === offen) return;
    if (behalte && z.abschnitt.eintraege.some((e) => nameVon(e) === behalte)) behalteOffen = false;   // the user decides about the group of the current instrument now
    merkeOffen(achse, z.abschnitt.id, an);
    zeichne(z.key);
  }
  function waehle(z) {
    if (!z || z.art !== 'zeile') return;
    const e = z.eintrag, istInstrument = !z.abschnitt.zusatz;
    schliesseInstrumentWahl();
    if (istInstrument) merkeZuletzt(nameVon(e));
    beiWahl(e);
  }
  async function stern(name, knopf) {
    const an = !favSet.has(name);
    if (an) favSet.add(name); else favSet.delete(name);
    const halt = zeilen[cursor]?.key ?? null;
    zeichne(halt);
    const r = await favoriten.setze(name, an);
    if (!r?.ok) {   // the server refused: the row shows the old state again and says so
      if (an) favSet.delete(name); else favSet.add(name);
      zeichne(halt);
      meldung(r?.text || 'The favourites could not be changed');
    }
  }

  eingabe.addEventListener('input', () => zeichne());
  eingabe.addEventListener('keydown', (e) => {
    const z = zeilen[cursor];
    if (e.key === 'ArrowDown') { e.preventDefault(); setzeCursor(cursor + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setzeCursor(cursor - 1); }
    else if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); setzeCursor(0); }
    else if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); setzeCursor(zeilen.length - 1); }
    else if (e.key === 'ArrowRight' && z?.art === 'kopf') { e.preventDefault(); schalteGruppe(z, true); }
    else if (e.key === 'ArrowLeft' && z?.art === 'kopf') { e.preventDefault(); schalteGruppe(z, false); }
    else if (e.key === 'ArrowLeft' && z?.art === 'zeile' && eingabe.value === '') {   // from a row to its head (the caret has nowhere to go in an empty field)
      const k = zeilen.findIndex((q) => q.art === 'kopf' && q.abschnitt.id === z.abschnitt.id);
      if (k >= 0) { e.preventDefault(); setzeCursor(k); }
    } else if (e.key === 'Enter') { e.preventDefault(); if (z?.art === 'kopf') schalteGruppe(z, !z.abschnitt.offen); else waehle(z); }
    else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation?.();
      if (eingabe.value !== '') { eingabe.value = ''; zeichne(); } else schliesseInstrumentWahl();
    }
  });
  liste.addEventListener('click', (e) => {
    const st = e.target?.closest?.('[data-stern]');
    if (st) { e.stopPropagation?.(); stern(st.dataset.stern, st); eingabe.focus?.({ preventScroll: true }); return; }
    const kopf = e.target?.closest?.('[data-gruppe]');
    if (kopf) { const z = zeilen.find((q) => q.art === 'kopf' && q.abschnitt.id === kopf.dataset.gruppe); if (z) { schalteGruppe(z, !z.abschnitt.offen); eingabe.focus?.({ preventScroll: true }); } return; }
    const zeile = e.target?.closest?.('[data-key]');
    if (zeile) waehle(zeilen.find((q) => q.art === 'zeile' && q.key === zeile.dataset.key));
  });
  wurzel.addEventListener('click', (e) => {
    const k = e.target?.closest?.('[data-achse]');
    if (k) { merkeAchse(k.dataset.achse); zeichne(); eingabe.focus?.({ preventScroll: true }); return; }
    if (e.target?.closest?.('.iw-alle')) { zeigeAlle = !zeigeAlle; zeichne(); eingabe.focus?.({ preventScroll: true }); }
  });

  doc.body.append(wurzel);
  favoriten.lies().then((s) => { if (schliesser && s instanceof Set) { favSet = s; zeichne(zeilen[cursor]?.key ?? null); } }).catch(() => {});
  zeichne();
  // position: at the pointer, pushed into the window; the list scrolls inside the popover (CSS max-height from the room below the top edge)
  const hoch = fenster.innerHeight ?? 800, breit = fenster.innerWidth ?? 1200;
  const platz = Math.min(420, Math.round(hoch * 0.55)), oben = Math.max(8, Math.min(y, hoch - platz));   // near the bottom edge the popover moves up instead of showing only a few rows
  wurzel.style.top = `${oben}px`;
  wurzel.style.setProperty?.('--iw-max', `${Math.max(240, hoch - oben - 12)}px`);
  wurzel.style.left = `${Math.max(8, Math.min(x, breit - 340))}px`;
  const r = wurzel.getBoundingClientRect?.();
  if (r && r.bottom > hoch - 8) wurzel.style.top = `${Math.max(8, hoch - r.height - 8)}px`;
  const zu = (e) => { if (e.type === 'pointerdown' && !wurzel.contains(e.target)) schliesseInstrumentWahl(); };
  fenster.addEventListener('pointerdown', zu, true);
  schliesser = () => { fenster.removeEventListener('pointerdown', zu, true); wurzel.remove(); };
  eingabe.focus?.({ preventScroll: true });
  return { wurzel, schliesse: schliesseInstrumentWahl };
}
