// The confirm dialog of the dock (delete a card or a strip). It replaces the native browser confirm(): a small modal in the style of the page.
// Keyboard: focus starts on CANCEL, Enter confirms, Escape cancels, Tab stays inside the two buttons. A click on the backdrop cancels.
// bestaetige(text, opt) -> Promise<boolean>; opt.in is the element the overlay is appended to (default document.body), opt.ok the label of the confirm button.
const offen = new WeakSet();   // documents that show a dialog right now
export function bestaetige(text, opt = {}) {
  const doc = opt.doc ?? globalThis.document;
  if (!doc?.createElement) return Promise.resolve(false);
  if (offen.has(doc)) return Promise.resolve(false);   // one dialog at a time: a second ask while one is open answers no (a double click must not delete twice)
  offen.add(doc);
  return new Promise((fertig) => {
    const mk = (tag, klasse, t) => { const e = doc.createElement(tag); e.className = klasse; if (t !== undefined) e.textContent = t; return e; };
    const huelle = mk('div', 'w-frage-huelle');
    const dlg = mk('div', 'w-frage');
    dlg.setAttribute('role', 'alertdialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-label', text);
    const satz = mk('div', 'w-frage-text', text);
    const fuss = mk('div', 'w-frage-fuss');
    const nein = mk('button', 'w-frage-knopf', 'CANCEL'); nein.type = 'button'; nein.dataset.frage = 'nein';
    const ja = mk('button', 'w-frage-knopf w-frage-ja', opt.ok ?? 'DELETE'); ja.type = 'button'; ja.dataset.frage = 'ja';
    fuss.append(nein, ja);
    dlg.append(satz, fuss); huelle.append(dlg);
    const vorher = doc.activeElement;
    const zu = (wert) => {
      doc.removeEventListener('keydown', taste, true); huelle.remove(); offen.delete(doc);
      try { vorher?.focus?.(); } catch { /* the opener is gone */ }
      fertig(wert);
    };
    const taste = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); zu(false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) zu(true); }   // a held Enter that opened the dialog must not confirm it
      else if (e.key === 'Tab') { e.preventDefault(); (doc.activeElement === nein ? ja : nein).focus(); }
    };
    nein.addEventListener('click', () => zu(false));
    ja.addEventListener('click', () => zu(true));
    huelle.addEventListener('click', (e) => { if (e.target === huelle) zu(false); });
    doc.addEventListener('keydown', taste, true);
    (opt.in ?? doc.body).append(huelle);
    nein.focus();
  });
}
