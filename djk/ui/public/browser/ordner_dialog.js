// Folder picker of the browser (browser plan 2, task 6): a modal over GET /dateisystem/ordner. The page cannot read a folder path from the desktop,
// so a folder is chosen here (spec B7). `a.in` (optional element, default document.body) is where the overlay is appended: a caller that sits in a modal
// <dialog> (top layer) passes that dialog, because an overlay on the body would lie behind it and be inert. Top level = the roots the server offers; a refused path (403) shows the server's own text in the dialog.
// `a.art`: 'ordner' (default, directories only), 'datei' (a file row is selectable), 'programm' (like datei, executables only).
export const ART_VORGABE = 'ordner';
export const abfragePfad = (art, pfad) => `/dateisystem/ordner?pfad=${encodeURIComponent(pfad)}${art === 'datei' || art === 'programm' ? '&dateien=1' : ''}${art === 'programm' ? '&art=programm' : ''}`;
/** The note under the list when the server cut it off (`mehr`: more than 2000 folders or files), else null. */
export const mehrHinweis = (j) => (j?.mehr === true ? 'More entries exist than are shown. Open a subfolder to narrow the list down.' : null);
export const dateiZeilen = (art, dateien) => (art === 'datei' ? (dateien ?? []) : art === 'programm' ? (dateien ?? []).filter((d) => d.ausfuehrbar) : []);
export function waehleOrdner(a) {
  const art = a.art ?? ART_VORGABE, dateiModus = art !== ART_VORGABE;
  return new Promise((fertig) => {
    const huelle = document.createElement('div');
    huelle.className = 'b-dialog-huelle';
    const dlg = document.createElement('div');
    dlg.className = 'b-dialog'; dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-label', a.titel);
    const titel = document.createElement('div'); titel.className = 'b-dialog-titel'; titel.textContent = a.titel;
    const krumen = document.createElement('div'); krumen.className = 'b-dialog-krumen';
    const meldung = document.createElement('div'); meldung.className = 'b-dialog-meldung'; meldung.setAttribute('role', 'status');
    const liste = document.createElement('div'); liste.className = 'b-dialog-liste';
    const fuss = document.createElement('div'); fuss.className = 'b-dialog-fuss';
    const waehle = document.createElement('button'); waehle.type = 'button'; waehle.textContent = 'CHOOSE'; waehle.disabled = true;
    const abbruch = document.createElement('button'); abbruch.type = 'button'; abbruch.textContent = 'CANCEL';
    fuss.append(abbruch, waehle);
    dlg.append(titel, krumen, meldung, liste, fuss);
    huelle.append(dlg);
    let aktuell = '';
    const zu = (wert) => { document.removeEventListener('keydown', taste, true); huelle.remove(); fertig(wert); };
    const taste = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); zu(null); } };
    const knopf = (text, pfad, klasse) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = klasse; b.textContent = text;
      b.addEventListener('click', () => lade(pfad));
      return b;
    };
    async function lade(pfad) {
      meldung.textContent = 'Loading…';
      const r = await a.host.holeGet(abfragePfad(art, pfad));
      if (r.status !== 200) { meldung.textContent = r.j?.text || `The folder list failed (${r.status || 'no connection'})`; meldung.classList.add('fehler'); return; }
      meldung.textContent = ''; meldung.classList.remove('fehler');
      const j = r.j ?? {};
      aktuell = j.pfad ?? pfad;
      waehle.disabled = dateiModus || aktuell === '';   // in a file mode only a file row chooses
      krumen.textContent = '';
      krumen.append(knopf('Roots', '', 'b-krume'));
      let teil = '';
      for (const s of aktuell.split('/').filter(Boolean)) { teil += `/${s}`; krumen.append(knopf(s, teil, 'b-krume')); }
      liste.textContent = '';
      if (aktuell !== '' && j.eltern !== undefined && j.eltern !== null) liste.append(knopf('..', j.eltern, 'b-dialog-zeile'));
      const eintraege = aktuell === '' ? (j.wurzeln ?? []) : (j.ordner ?? []);
      for (const o of eintraege) liste.append(knopf(o.name, o.pfad, 'b-dialog-zeile'));
      const dateien = aktuell === '' ? [] : dateiZeilen(art, j.dateien);
      for (const d of dateien) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'b-dialog-zeile b-dialog-datei'; b.textContent = d.name;
        b.addEventListener('click', () => zu(d.pfad));
        liste.append(b);
      }
      const mehr = mehrHinweis(j);
      if (mehr) { const l = document.createElement('div'); l.className = 'b-dialog-leer'; l.textContent = mehr; liste.append(l); }
      if (eintraege.length + dateien.length === 0) { const l = document.createElement('div'); l.className = 'b-dialog-leer'; l.textContent = dateiModus ? 'No files or folders here' : 'No folders here'; liste.append(l); }
    }
    abbruch.addEventListener('click', () => zu(null));
    waehle.addEventListener('click', () => zu(aktuell));
    huelle.addEventListener('click', (e) => { if (e.target === huelle) zu(null); });
    document.addEventListener('keydown', taste, true);
    (a.in ?? document.body).append(huelle);
    lade(a.start ?? '');
  });
}
