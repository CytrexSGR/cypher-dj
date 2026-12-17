// Scene heads of the loop deck pop-up (gross.js): one head per row of the session grid with a start key, the colour, name and tempo of the scene,
// and the row actions + SCENE, CAPTURE, DUPLICATE and DELETE at the top. BARS and the follow action are part of the scene data (the model keeps them)
// but the engine does not act on them yet (slice S5): the head builds those two fields only with the option `mitFolge`, so no dead control is offered. A scene is a row over every column of BOTH loop decks, so
// the heads read GET /session/stand (`szenen`, the columns) and write through POST /session/szene_aendern, _neu, _fangen, _doppeln, _loeschen; the start
// key is POST /session/szene (all starts and stops of the row at ONE grid point of the session grid, plus the scene tempo ramp).
// The deck number key of the row (`.ld-szene`, POST /loopdeck/szene) stays: it starts the row for this deck only, on the deck grid, without tempo.
//
// Live rule (owner, 2026-11): what plays is never taken away by accident. A scene start stops the tracks whose cell in that row is empty (that is
// what a scene is), so the key says in its title and by a mark how many playing tracks it would stop; a start that would also stop a playing track
// because a cell of the row is still decoding is not sent at all; a delete asks first and names the tracks that play a cell of the row. A voice whose
// cell was deleted or replaced keeps playing (an orphan); the route stops it like any other playing track, so it counts here too.
//
// A pure view: `senden(pfad, daten)` posts and answers the parsed JSON or null (it shows a refusal's text itself), `melde(text, fehler)` shows a text,
// `frage(text)` is the confirmation dialog (Promise<boolean>), `nachSchreiben()` reads the stand again, `beiDeckZeile(zeile)` is the deck number key.
import { el } from '../page_state.js';
import { FARBEN, rasterText } from './model.js';

const ZEILEN = 8, NAME_MAX = 32, TEMPO_MIN = 60, TEMPO_MAX = 200, TAKTE_MAX = 256;
const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.type = 'button'; b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const setzeText = (e, t) => { if (e.textContent !== t) e.textContent = t; };
const setzeKlasse = (e, k, an) => { if (e.classList.contains(k) !== an) e.classList.toggle(k, an); };
const mehrzahl = (n, eins, viele) => `${n} ${n === 1 ? eins : viele}`;

// ---- pure helpers (exported for the tests) ----------------------------------------------------------------------------------------------------

// The follow action list: '' = none, the three words, and a jump to row 1..8. `folge` of a scene is a word or { sprung }.
export const FOLGEN = [['', '-'], ['loop', 'LOOP'], ['weiter', 'NEXT'], ['stopp', 'STOP'], ...Array.from({ length: ZEILEN }, (_, i) => [`sprung${i + 1}`, `JUMP ${i + 1}`])];
export function folgeWert(f) {
  if (typeof f === 'string') return f;
  if (f && typeof f === 'object' && Number.isInteger(f.sprung)) return `sprung${f.sprung}`;
  return '';
}
export function folgeDaten(w) {
  const m = /^sprung(\d)$/.exec(w);
  if (m) return { sprung: Number(m[1]) };
  return w === '' ? null : w;
}

// every column of the session: the loop deck columns of the places and the parked decks (the route starts and stops both decks)
export const alleSpalten = (stand) => [...(stand?.container ?? []).flatMap((c) => c.spalten ?? []), ...(stand?.geparkt ?? []).flat()];
const klingt = (s) => !!s?.lauf && Number.isInteger(s.lauf.zelle) && s.lauf.zelle > 0;   // a voice sounds, its cell may be gone (orphan)
const spieltZelle = (s) => klingt(s) && !s.lauf.verwaist;                                   // it plays a cell that still exists
const istHalten = (z) => !!z && typeof z === 'object' && z.halten === true;
const istZelle = (z) => !!z && typeof z === 'object' && !istHalten(z);

// What starting scene `zeile` (1..8) does with these columns, the way the route (loopdeck.zeileStarten) works: a filled and decoded cell starts, a hold slot
// is left alone, an empty cell (or one that is still decoding) stops its track, a column without any cell is not touched.
// stoppen = sounding tracks that stop (orphaned voices too); laedtSpielt = filled cells that still decode on a track that sounds (the route would stop it);
// spielend = tracks that play a cell of this very row.
export function zeilenWirkung(spalten, zeile) {
  const w = { starten: 0, stoppen: 0, halten: 0, laedt: 0, laedtSpielt: 0, spielend: 0 };
  for (const s of spalten) {
    const z = s.zellen?.[zeile - 1] ?? null, spielt = klingt(s);
    if (spieltZelle(s) && s.lauf.zelle === zeile) w.spielend++;
    if (istHalten(z)) { w.halten++; continue; }
    if (istZelle(z) && z.frames !== null) { w.starten++; continue; }
    if (istZelle(z)) { w.laedt++; if (spielt) w.laedtSpielt++; }
    if (!(s.zellen ?? []).some(istZelle)) continue;   // no cell at all: unknown to the launcher, nothing to stop
    if (spielt) w.stoppen++;
  }
  return w;
}

// The row lit by the stand: the one row every playing cell is in; the one row every pending start points at (a pending stop is none).
export function szenenLage(spalten) {
  const eine = (zeilen) => { const s = new Set(zeilen); return s.size === 1 ? [...s][0] : null; };
  const laeuft = spalten.filter(spieltZelle).map((s) => s.lauf.zelle);
  const wartet = spalten.map((s) => s.lauf?.wartend?.zelle).filter((z) => Number.isInteger(z) && z > 0);
  return { spielt: eine(laeuft), wartet: eine(wartet) };
}

// ---- the heads ----------------------------------------------------------------------------------------------------------------------------------

export function baueSzenen(wurzel, opt = {}) {
  const { senden, melde = () => {}, frage = async () => false, nachSchreiben = () => {}, beiDeckZeile = () => {}, mitFolge = false } = opt;
  const kopf = el('div', 'sn-kopf');
  const titel = el('span', 'sn-titel', 'SCENES'), raster = el('span', 'sn-raster', '');
  raster.title = 'The scene start key starts on this grid (the grid of the head above)';
  const aktion = (name, text, titelText) => { const b = taste('sn-aktion tb tb-klein', text, titelText); b.dataset.aktion = name; return b; };
  const neu = aktion('neu', '+ SCENE', 'Insert an empty scene row after the selected row (at the end when none is selected)');
  const fangen = aktion('fangen', 'CAPTURE', 'Insert a row after the selected one that copies the cells playing now');
  const doppeln = aktion('doppeln', 'DUPLICATE', 'Copy the selected row right below it, with its cells and its scene');
  const loeschen = aktion('loeschen', 'DELETE', 'Delete the selected row and its cells (asks first); the rows below move up');
  loeschen.classList.add('tb-gefahr');
  kopf.append(titel, raster, neu, fangen, doppeln, loeschen);
  const liste = el('div', 'sn-liste');
  wurzel.append(kopf, liste);

  let modell = Array.from({ length: ZEILEN }, () => ({}));
  let spalten = [], gridText = '', lage = { spielt: null, wartet: null };
  let wahl = null;       // the selected row: + SCENE and CAPTURE insert after it, DUPLICATE and DELETE act on it
  let palette = null;    // { zeile, knoten }
  const zeilen = [];

  const schliessePalette = () => { palette?.knoten.remove(); palette = null; };
  const waehle = (z) => { wahl = z; zeichneZeilen(); };

  async function aendere(zeile, felder) {
    const j = await senden('/session/szene_aendern', { zeile, ...felder });
    if (j) nachSchreiben(); else zeichneZeilen(true);   // a refusal puts the typed value back
    return j;
  }

  // ---- one head
  for (let i = 0; i < ZEILEN; i++) {
    const zeile = i + 1;
    const k = el('div', 'sn'); k.dataset.zeile = String(zeile);
    const deck = taste('ld-szene tb tb-klein', String(zeile), `Launch row ${zeile} of the tracks of this deck on the deck grid (the scene tempo is not used)`); deck.dataset.zeile = String(zeile);
    const start = taste('sn-start tb tb-klein tb-play', '▶', `Start scene ${zeile}`);
    const farbe = taste('sn-farbe', '', 'Scene colour: click to choose'); farbe.setAttribute('aria-label', `Scene ${zeile} colour`);
    const name = el('input', 'sn-name'); name.setAttribute('type', 'text'); name.setAttribute('maxlength', String(NAME_MAX));
    name.setAttribute('placeholder', `Scene ${zeile}`); name.setAttribute('aria-label', `Scene ${zeile} name`); name.title = 'Scene name';
    const bpm = el('input', 'sn-bpm'); bpm.setAttribute('type', 'number'); bpm.setAttribute('step', '0.1'); bpm.setAttribute('placeholder', 'BPM');
    bpm.setAttribute('aria-label', `Scene ${zeile} tempo`); bpm.title = `Scene tempo (${TEMPO_MIN} to ${TEMPO_MAX} BPM): the start key ramps the tempo here. Empty keeps the tempo.`;
    k.append(deck, start, farbe, name, bpm);
    let takte = null, folge = null;
    if (mitFolge) {   // slice S5: the engine does not act on BARS and the follow action yet, so the player is not offered them
      k.classList.add('sn-s5');
      takte = el('input', 'sn-takte'); takte.setAttribute('type', 'number'); takte.setAttribute('step', '1'); takte.setAttribute('placeholder', 'BARS');
      takte.setAttribute('aria-label', `Scene ${zeile} bars`); takte.title = 'Scene length in bars: stored with the scene for the follow action, which does not run yet';
      folge = el('select', 'sn-folge'); folge.setAttribute('aria-label', `Scene ${zeile} follow action`);
      folge.title = 'Follow action after the bars: stored with the scene, it does not run yet';
      for (const [w, t] of FOLGEN) { const o = el('option', '', t); o.value = w; o.setAttribute('value', w); folge.append(o); }
      k.append(takte, folge);
    }
    const z = { k, deck, start, farbe, name, bpm, takte, folge, cf: null };
    zeilen.push(z);

    k.addEventListener('click', (e) => { if (e?.target?.closest?.('.sn-start, .ld-szene')) return; if (wahl !== zeile) waehle(zeile); });   // a start key starts only, it does not select
    deck.addEventListener('click', () => beiDeckZeile(zeile));
    start.addEventListener('click', () => starte(zeile));
    farbe.addEventListener('click', () => oeffnePalette(zeile, z));

    name.addEventListener('change', () => {
      const w = name.value.trim().slice(0, NAME_MAX);
      if (w === (modell[i].name ?? '')) { zeichneZeilen(true); return; }
      aendere(zeile, { name: w });
    });
    bpm.addEventListener('change', () => {
      const t = bpm.value.trim().replace(',', '.');
      if (t === '') { if (Number.isFinite(modell[i].bpm)) aendere(zeile, { bpm: null }); return; }
      const n = Number(t);
      if (!Number.isFinite(n) || n < TEMPO_MIN || n > TEMPO_MAX) { melde(`The scene tempo must be between ${TEMPO_MIN} and ${TEMPO_MAX} BPM.`, true); zeichneZeilen(true); return; }
      const r = Math.round(n * 100) / 100;
      if (r !== modell[i].bpm) aendere(zeile, { bpm: r });
    });
    takte?.addEventListener('change', () => {
      const t = takte.value.trim();
      if (t === '') { if (Number.isFinite(modell[i].takte)) aendere(zeile, { takte: null }); return; }
      const n = Number(t);
      if (!Number.isInteger(n) || n < 1 || n > TAKTE_MAX) { melde(`The scene length must be a whole number of bars from 1 to ${TAKTE_MAX}.`, true); zeichneZeilen(true); return; }
      if (n !== modell[i].takte) aendere(zeile, { takte: n });
    });
    folge?.addEventListener('change', () => {
      if (folge.value === folgeWert(modell[i].folge)) return;
      aendere(zeile, { folge: folgeDaten(folge.value) });
    });
    liste.append(k);
  }

  function oeffnePalette(zeile, z) {
    const war = palette?.zeile === zeile;
    schliessePalette();
    if (war) return;
    const p = el('div', 'sn-palette'); p.setAttribute('role', 'group'); p.setAttribute('aria-label', `Scene ${zeile} colour`);
    FARBEN.forEach((f, i) => {
      const s = taste('sn-swatch', '', `Colour ${i + 1}`); s.dataset.farbe = String(i); s.style.setProperty('--cf', f);
      s.addEventListener('click', async (e) => { e?.stopPropagation?.(); schliessePalette(); await aendere(zeile, { farbe: i }); });
      p.append(s);
    });
    z.k.append(p); palette = { zeile, knoten: p };
  }

  // ---- the start key
  async function starte(zeile) {
    const w = zeilenWirkung(spalten, zeile);
    if (w.laedtSpielt > 0) {   // the route would stop that playing track: nothing is sent, the player tries again in a moment
      melde(`Scene ${zeile} not started: ${mehrzahl(w.laedtSpielt, 'cell is', 'cells are')} still loading on a track that plays, and the start would stop that track. Try again in a moment.`, true);
      return;
    }
    const j = await senden('/session/szene', { zeile });
    if (!j) return;
    if (j.tempo_abgelehnt) melde(j.tempo_text ?? `The scene tempo was not applied (${j.tempo_abgelehnt}); the cells started.`, true);
    else if (Array.isArray(j.abgelehnt) && j.abgelehnt.length) melde(`Scene ${zeile}: ${mehrzahl(j.abgelehnt.length, 'track refused', 'tracks refused')} the start.`, true);
    else if (Array.isArray(j.laedt) && j.laedt.length) melde(`Scene ${zeile} started; ${mehrzahl(j.laedt.length, 'cell', 'cells')} still loading (their tracks were skipped).`);
  }

  // ---- the row actions
  const nachArg = () => (wahl ? { nach: wahl } : {});   // after the selected row, row 8 too (the route says zeilen_voll when nothing fits)
  const einfuegen = (pfad, taste) => async () => {
    if (taste?.disabled) return;
    const j = await senden(pfad, nachArg());
    if (!j) return;
    if (Number.isInteger(j.zeile)) wahl = j.zeile;
    nachSchreiben(); zeichneZeilen();
  };
  neu.addEventListener('click', einfuegen('/session/szene_neu'));
  fangen.addEventListener('click', einfuegen('/session/szene_fangen', fangen));
  doppeln.addEventListener('click', async () => {
    if (!wahl) return;
    const j = await senden('/session/szene_doppeln', { zeile: wahl });
    if (!j) return;
    if (wahl < ZEILEN) wahl += 1;
    nachSchreiben(); zeichneZeilen();
  });
  loeschen.addEventListener('click', async () => {
    if (!wahl) return;
    const zeile = wahl, w = zeilenWirkung(spalten, zeile);
    const zellen = spalten.filter((s) => istZelle(s.zellen?.[zeile - 1])).length, nm = modell[zeile - 1].name;
    const text = `Delete scene ${zeile}${nm ? ` "${nm}"` : ''}? ${zellen ? `Its ${mehrzahl(zellen, 'cell leaves', 'cells leave')} the columns` : 'It holds no cells'} and the rows below move up.`
      + (w.spielend ? ` ${mehrzahl(w.spielend, 'track plays', 'tracks play')} a cell of this row: ${w.spielend === 1 ? 'it keeps' : 'they keep'} playing until stopped.` : '');
    if (!(await frage(text))) return;
    const j = await senden('/session/szene_loeschen', { zeile });
    if (!j) return;
    wahl = null; schliessePalette();
    nachSchreiben(); zeichneZeilen();
  });

  // ---- drawing: writes only what changed; a field that has the focus keeps what the player types (`erzwinge` puts the stored value back)
  const setzeWert = (feld, w, erzwinge) => { if (feld.value !== w && (erzwinge || globalThis.document?.activeElement !== feld)) feld.value = w; };
  function zeichneZeilen(erzwinge = false) {
    zeilen.forEach((z, i) => {
      const s = modell[i] ?? {}, nr = i + 1;
      setzeWert(z.name, s.name ?? '', erzwinge);
      setzeWert(z.bpm, Number.isFinite(s.bpm) ? String(s.bpm) : '', erzwinge);
      if (z.takte) setzeWert(z.takte, Number.isFinite(s.takte) ? String(s.takte) : '', erzwinge);
      if (z.folge) setzeWert(z.folge, folgeWert(s.folge), erzwinge);
      const f = String(Number.isInteger(s.farbe) ? s.farbe : 0);
      if (z.cf !== f) { z.cf = f; z.farbe.dataset.farbe = f; z.farbe.style.setProperty('--cf', FARBEN[Number(f)] ?? FARBEN[0]); }
      setzeKlasse(z.farbe, 'sn-ohne', !s.name && f === '0');   // an unnamed scene of the default colour shows a quiet swatch (it still opens the palette)
      setzeKlasse(z.k, 'sn-spielt', lage.spielt === nr);
      setzeKlasse(z.k, 'sn-wartet', lage.wartet === nr);
      setzeKlasse(z.k, 'sn-gewaehlt', wahl === nr);
      const w = zeilenWirkung(spalten, nr);
      setzeKlasse(z.start, 'sn-stoppt', w.stoppen > 0);
      setzeKlasse(z.start, 'tb-stop', w.stoppen > 0);    // the master STOP role marks a start that stops sounding tracks, PLAY is every other start
      setzeKlasse(z.start, 'tb-play', w.stoppen === 0);
      setzeKlasse(z.start, 'sn-laedt', w.laedtSpielt > 0);
      const t = `Start scene ${nr} on the grid${gridText ? ` (${gridText})` : ''}: all columns of both loop decks`
        + (Number.isFinite(s.bpm) ? `, tempo ramp to ${s.bpm} BPM` : '')
        + (w.stoppen ? `; stops ${mehrzahl(w.stoppen, 'playing track', 'playing tracks')} (empty cell)` : '')
        + (w.laedtSpielt ? `; ${mehrzahl(w.laedtSpielt, 'cell', 'cells')} still loading on a playing track, wait` : '');
      if (z.start.title !== t) z.start.title = t;
    });
    const spielend = spalten.some(spieltZelle);
    fangen.disabled = !spielend;
    doppeln.disabled = !wahl; loeschen.disabled = !wahl;
    setzeText(raster, gridText ? `grid ${gridText}` : '');
  }

  function zeichne(stand) {
    modell = Array.from({ length: ZEILEN }, (_, i) => ({ ...(stand?.szenen?.[i] ?? {}) }));
    spalten = alleSpalten(stand);
    lage = szenenLage(spalten);
    gridText = stand?.raster ? rasterText(stand.raster) : '';
    zeichneZeilen();
  }
  zeichneZeilen();

  return { zeichne, wahl: () => wahl, waehle, schliessePalette, istOffen: () => palette !== null, entferne: () => { schliessePalette(); } };
}
