// TRACKER view, TEXT (UI gap: GET and POST /tracker/text): the section the cursor is in as text, to read, copy and write back. A key in the bar opens a
// window with the text form of the section (GET /tracker/text?abschnitt=<id>); APPLY sends the edited text (POST /tracker/text {text, rev}), which the server
// turns into ONE history step; a line that does not parse comes back with its number and the text stays as typed. The project is not changed by reading.
// Every item carries data-t: text (the key), text-fenster, text-feld, text-lesen, text-kopieren, text-anwenden, text-meldung.
export const TEXT_TEXT = {
  knopf: 'TEXT', knopfTitel: 'The section as text: read it, copy it, change it and write it back in one undo step',
  lesen: 'READ', lesenTitel: 'Read the section again (drops what you typed)',
  kopieren: 'COPY', kopierenTitel: 'Copy the text to the clipboard',
  anwenden: 'APPLY', anwendenTitel: 'Write the text into the project: the rows and tracks it names change, one undo step',
  keinAbschnitt: 'No section is selected', leer: 'The text is empty: read the section first',
  keineAenderung: 'The text changes nothing',
};

/** The request path of the text of one section. Pure. */
export const textPfad = (abschnittId) => `/tracker/text?abschnitt=${encodeURIComponent(abschnittId)}`;

/** A refusal in plain words: the line of the text when the server names one, else its own text or reason. Pure. */
export function textFehler(r, antwortText = (x) => x?.j?.text ?? x?.j?.fehler ?? `status ${x?.status}`) {
  const j = r?.j ?? {};
  if (j.fehler === 'argument_ungueltig' && j.text) return j.zeile > 0 ? `Line ${j.zeile}: ${j.text}` : j.text;
  if (j.fehler === 'rev_veraltet') return 'The project changed meanwhile: read the section again and repeat the change';
  if (j.fehler === 'tracker_live' || j.fehler === 'tracker_werkbank') return 'This project has no tracker view (live container or workbench module)';
  return antwortText(r);
}

/** What APPLY answered, in one line. Pure. */
export const anwendenText = (j) => (j?.ohne_aenderung ? TEXT_TEXT.keineAenderung : `Applied: the project is at revision ${j?.rev ?? '?'} (one undo step)`);

export function bindeText(ctx) {
  const { st, $ } = ctx;
  const kopf = $('kopf'), fenster = $('text-fenster');
  if (!kopf || !fenster) return;
  const el = (tag, klasse, t, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (t) e.setAttribute('data-t', t); if (text !== undefined) e.textContent = text; return e; };
  const knopf = (t, text, titel) => { const b = el('button', 't-knopf tb', t, text); b.setAttribute('type', 'button'); b.setAttribute('title', titel); return b; };
  const auf = knopf('text', TEXT_TEXT.knopf, TEXT_TEXT.knopfTitel);
  auf.setAttribute('aria-expanded', 'false'); auf.disabled = true;
  const feld = el('textarea', 't-text-feld', 'text-feld');
  feld.setAttribute('spellcheck', 'false'); feld.setAttribute('aria-label', 'Section as text');
  const lesen = knopf('text-lesen', TEXT_TEXT.lesen, TEXT_TEXT.lesenTitel);
  const kopieren = knopf('text-kopieren', TEXT_TEXT.kopieren, TEXT_TEXT.kopierenTitel);
  const anwenden = knopf('text-anwenden', TEXT_TEXT.anwenden, TEXT_TEXT.anwendenTitel);
  const meldung = el('div', 't-text-meldung', 'text-meldung');
  meldung.setAttribute('role', 'status');
  const tasten = el('div', 't-text-tasten');
  tasten.append(lesen, kopieren, anwenden);
  fenster.append(feld, tasten, meldung);
  const gruppe = el('span', 't-gruppe t-rechts');
  gruppe.append(auf);
  kopf.append(gruppe);

  let offen = false, marke = 0, beschaeftigt = false, geaendert = false, geladenFuer = null;
  let gelesen = null;   // {text, rev} of the last read: APPLY names this rev, so the server sees what others wrote since (audit PS-2)
  const sag = (t, fehler = false) => { meldung.textContent = t; meldung.classList.toggle('fehler', fehler); };
  const zeige = () => { auf.disabled = !st.projekt || st.abschnitt_id === null; for (const b of [lesen, kopieren, anwenden]) b.disabled = beschaeftigt || !st.projekt; };

  async function lese() {
    if (!st.projekt || st.abschnitt_id === null) { feld.value = ''; sag(TEXT_TEXT.keinAbschnitt, true); return false; }
    const m = ++marke, id = st.abschnitt_id, vorher = feld.value;
    sag('');
    const r = await ctx.holeGet(textPfad(id));
    if (m !== marke || !offen) return false;
    if (r.status !== 200 || typeof r.j?.text !== 'string') { sag(textFehler(r, ctx.antwortText), true); return false; }
    if (feld.value !== vorher) return false;   // typed while the answer was on its way: that text stays, with the rev it was read at
    feld.value = r.j.text; geaendert = false; geladenFuer = id; gelesen = { text: r.j.text, rev: r.j.rev ?? st.projekt.rev };
    return true;
  }
  function schliesse() { if (!offen) return; offen = false; marke++; fenster.hidden = true; auf.setAttribute('aria-expanded', 'false'); auf.classList.remove('an'); }
  function oeffne() {
    offen = true; fenster.hidden = false; auf.setAttribute('aria-expanded', 'true'); auf.classList.add('an');
    feld.value = ''; sag('');
    lese();
  }
  auf.addEventListener('click', () => (offen ? schliesse() : oeffne()));
  lesen.addEventListener('click', () => { lese(); });
  feld.addEventListener('input', () => { geaendert = true; });
  kopieren.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(feld.value); sag('Text copied'); } catch (e) { sag(`Copy failed: ${e.message}`, true); }
  });
  anwenden.addEventListener('click', async () => {
    if (beschaeftigt || !st.projekt) return;
    if (feld.value.trim() === '') { sag(TEXT_TEXT.leer, true); return; }
    beschaeftigt = true; zeige();
    try {
      const slug = st.slug, gesendet = feld.value;
      let rev = gelesen?.rev ?? st.projekt.rev;
      // the project moved on since the read: if the section still reads the same, nothing under the typed text changed and the write is safe
      if (rev !== st.projekt.rev && geladenFuer !== null) {
        const n = await ctx.holeGet(textPfad(geladenFuer));
        if (n.status === 200 && n.j?.text === gelesen.text) rev = n.j.rev;
      }
      const r = await ctx.holeJson('/tracker/text', { text: gesendet, rev });
      if (r.status !== 200) { sag(textFehler(r, ctx.antwortText), true); return; }
      if (r.j?.rev !== undefined) gelesen = { text: gelesen?.text, rev: r.j.rev };
      if (r.j?.projekt && slug === st.slug) ctx.uebernimm(slug, r.j.projekt); else if (!r.j?.ohne_aenderung) ctx.ladeAktuell();
      geaendert = feld.value !== gesendet;   // typed while APPLY was under way: not written yet, so no read may replace it
      sag(anwendenText(r.j));
    } finally { beschaeftigt = false; zeige(); }
  });
  ctx.beiAussen([fenster, auf], () => offen, schliesse);
  // another section selected or the project changed: the window follows, unless the typed text would be lost
  ctx.beimZeichnen.push(() => { zeige(); if (offen && !beschaeftigt && !geaendert && (st.abschnitt_id !== geladenFuer || (gelesen && gelesen.rev !== st.projekt?.rev))) lese(); });
  ctx.beimProjekt.push((p, wechsel) => { if (!p) schliesse(); else if (wechsel) { marke++; geaendert = false; geladenFuer = null; gelesen = null; feld.value = ''; sag(''); } zeige(); });
  fenster.hidden = true;
}
