// Arrangement comments (project field `kommentare`, commands kommentar_setzen / kommentar_erledigt / kommentar_loeschen): the limits, the pure helpers and the
// DOM of the comment flags. A comment is a note Andreas leaves at a beat while listening; the AI instance reads it over the hand tool proj_kommentare and
// marks it done. The flags sit in the marker strip above the ruler (marker_operation.js binds this module); Alt + click on the empty strip adds one.
// The helpers have no DOM and no imports, so the server (project/kommentar.ts) reads the limits from here.
import { beatZuX, xZuBeat, rasten, rasterBeats, beatsProTakt } from './timeline.js';
import { oeffneMenue } from './context_menu.js';

export const KOMMENTAR_MAX = 256;       // comments per project
export const KOMMENTAR_TEXT_MAX = 280;  // characters of a text (code points)
export const KOMMENTAR_FARBE = '#e0a030';   // the flag colour, apart from the marker accents
const STEUER = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;   // C0, DEL, C1, line and paragraph separator: a comment is one line
const ZEIT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Error text for a comment text, or null when it is valid (1..280 characters, one line, not only blanks). */
export function kommentarTextFehler(text) {
  if (typeof text !== 'string') return `text: text of 1 to ${KOMMENTAR_TEXT_MAX} characters expected`;
  const n = Array.from(text).length;
  if (n < 1 || n > KOMMENTAR_TEXT_MAX) return `text: text of 1 to ${KOMMENTAR_TEXT_MAX} characters expected`;
  if (STEUER.test(text)) return 'text: no control characters (line breaks included) allowed';
  return text.trim() === '' ? 'text: not only blanks allowed' : null;
}

/** True for the UTC ISO time stamp the commands write (Date.toISOString). */
export const kommentarZeitOk = (z) => typeof z === 'string' && ZEIT.test(z) && !Number.isNaN(Date.parse(z));

/** How many comments of the list are still open (not marked done). */
export const kommentareOffen = (liste) => (liste ?? []).filter((k) => k.erledigt !== true).length;

/** The label of a flag: the text, a done comment gets a check mark in front. */
export const kommentarBeschriftung = (k) => (k.erledigt === true ? `✓ ${k.text}` : k.text);

export const KOMMENTAR_LIVE_TEXT = 'The live container has no comments';

/** DOM: the comment flags in `leiste` (the marker strip). `ctx` is the production page context (st, aendere, melde, springeZu, breite, beimBild). */
export function bindeKommentare(ctx, leiste) {
  const { st } = ctx;
  const flaggen = new Map();     // comment id -> button
  let gezeichnet = null;         // JSON of the list the buttons show
  let lage = null;               // key of the last positioning (view, width)
  let feld = null;               // the open text field

  const schritt = () => rasterBeats(st.raster, beatsProTakt(st.projekt?.taktart));
  const liste = () => (st.projekt && !st.projekt.live ? st.projekt.kommentare ?? [] : []);
  const erledigt = (k) => ctx.aendere(k.erledigt === true ? 'Reopen comment' : 'Comment done', [{ befehl: 'kommentar_erledigt', id: k.id, erledigt: k.erledigt !== true }]);
  const loesche = (id) => ctx.aendere('Delete comment', [{ befehl: 'kommentar_loeschen', id }]);

  function schliesse() { if (!feld) return; const f = feld; feld = null; f.remove(); }
  function oeffne(beat) {
    schliesse();
    const f = document.createElement('input');
    f.setAttribute('type', 'text'); f.className = 'p-kommentar-feld'; f.setAttribute('maxlength', String(KOMMENTAR_TEXT_MAX));
    f.setAttribute('aria-label', 'Comment');
    Object.assign(f.style, { position: 'absolute', top: '0', height: '15px', width: '220px', boxSizing: 'border-box', margin: '0', padding: '0 4px', fontSize: '10px', zIndex: '4' });
    f.addEventListener('keydown', (e) => {
      e.stopPropagation();   // typing never reaches the page shortcuts
      if (e.key === 'Escape') { e.preventDefault(); schliesse(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const text = f.value.trim(), fehler = kommentarTextFehler(text);
      if (fehler) { ctx.melde(fehler, true); return; }   // the field stays open: the typed text is not lost
      schliesse();
      ctx.aendere('Add comment', [{ befehl: 'kommentar_setzen', beat, text }]);
    });
    f.addEventListener('blur', () => { if (feld === f) schliesse(); });
    f.style.left = `${beatZuX(st.ansicht, beat)}px`;
    leiste.append(f);
    feld = f;
    f.focus();
  }

  function baueFlagge(k) {
    const b = document.createElement('button');
    b.setAttribute('type', 'button'); b.className = 'p-kommentar'; b.setAttribute('data-p', 'kommentar'); b.setAttribute('data-id', k.id);
    Object.assign(b.style, { position: 'absolute', top: '0', height: '15px', margin: '0', padding: '0 5px 0 4px', maxWidth: '240px', overflow: 'hidden',
      textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '10px', lineHeight: '14px', background: 'transparent', color: 'inherit', cursor: 'pointer',
      border: '0', borderLeft: `3px solid ${KOMMENTAR_FARBE}` });
    const id = k.id, hole = () => liste().find((x) => x.id === id);
    b.addEventListener('click', () => { const x = hole(); if (x) ctx.springeZu(x.beat, { exakt: true }); });
    b.addEventListener('keydown', (e) => {
      const x = hole();
      if (!x) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); loesche(id); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); erledigt(x); }
      else if (e.key === ' ') e.preventDefault();   // Space belongs to the library preview
    });
    b.addEventListener('keyup', (e) => { if (e.key === ' ') e.preventDefault(); });
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const x = hole();
      if (!x) return;
      oeffneMenue([{ text: x.erledigt === true ? 'Reopen' : 'Mark done', aktion: () => erledigt(x) }, { text: 'Delete comment', aktion: () => loesche(id) }], e.clientX, e.clientY);
    });
    return b;
  }
  function beschrifte(b, k) {
    b.textContent = kommentarBeschriftung(k);   // text, never markup
    b.title = `${k.text} (${k.quelle}, ${k.zeit})`;
    b.style.opacity = k.erledigt === true ? '0.45' : '1';
    b.style.textDecoration = k.erledigt === true ? 'line-through' : '';
  }
  function zeichne() {
    const l = liste();
    const json = JSON.stringify(l);
    if (json !== gezeichnet) {
      gezeichnet = json; lage = null;
      const ids = new Set(l.map((k) => k.id));
      for (const [id, b] of flaggen) if (!ids.has(id)) { b.remove(); flaggen.delete(id); }
      for (const k of l) {
        let b = flaggen.get(k.id);
        if (!b) { b = baueFlagge(k); flaggen.set(k.id, b); leiste.append(b); }
        beschrifte(b, k);
      }
    }
    const a = st.ansicht, breite = ctx.breite(), schluessel = `${a.beat0}|${a.pxProBeat}|${breite}`;
    if (schluessel === lage) return;
    lage = schluessel;
    for (const k of l) {
      const b = flaggen.get(k.id), px = beatZuX(a, k.beat);
      b.style.left = `${px}px`;
      b.hidden = !(px <= breite && px >= -240);
    }
    if (feld) feld.hidden = false;
  }

  // Alt + click on the empty strip: a new comment at the snapped beat (a plain double click adds a marker, see marker_operation.js)
  leiste.addEventListener('click', (e) => {
    if (e.target !== leiste || !e.altKey || !st.projekt) return;
    if (st.projekt.live) { ctx.melde(KOMMENTAR_LIVE_TEXT, true); return; }
    oeffne(Math.max(0, rasten(xZuBeat(st.ansicht, e.offsetX), schritt())));
  });
  ctx.beimBild.push(zeichne);
}
