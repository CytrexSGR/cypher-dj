// Listening bench (Hoerbank): a modal over the page that plays the presets of a list one after the other with a phrase that fits them, and takes a
// verdict with one key. The queue, the previews and the verdicts live on the server (presets/hoerbank.ts); this file only shows the state and sends keys.
//   Space play / stop · → ↓ next · ← ↑ previous · 1 keep · 2 rework · 3 discard (the next one starts at once) · U take the verdict back · N comment, saved with the verdict · Esc close
//   D (effects only): dry or through the effect, the running loop switches in place; the card says which side sounds.
// U on the shown preset takes ITS verdict back and stays on it; right after a verdict the shown preset is already the next one, so U then takes back the LAST verdict and jumps to that preset.
// A click on a place of the queue chips jumps there.
import { karteHtml, ausgangHtml, tasteAktion, notizTaste, notizZiel, startKoerper, befoerdertText } from './hoerbank_logic.js';

const API = '/presets/hoerbank';
const FEHLER = (r) => r.j?.text || r.j?.fehler || `The request failed (${r.code || 'no connection'})`;

/** Opens the bench for `ids`. anhaengen: a bench that is already running (the hand queued drafts on it) is joined as it is; only without one the bench starts with `ids`. host = {holen(pfad), senden(pfad, daten)} answering {code, j}. Returns {schliesse, taste, notizTaste, stand, element}. */
export function oeffneHoerbank(host, { ids, nurUngehoert = false, anhaengen = false, ausgang, doc = globalThis.document, pollMs = 800, beiZu = () => {} } = {}) {
  const mk = (tag, klasse, text) => { const e = doc.createElement(tag); e.className = klasse; if (text !== undefined) e.textContent = text; return e; };
  const huelle = mk('div', 'hb-huelle'), dlg = mk('div', 'hb');
  dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-label', 'Listening bench');
  const kopf = mk('div', 'hb-kopf'), titel = mk('div', 'hb-titel', 'LISTENING BENCH'), ausgangFeld = mk('div', 'hb-ausgaenge'), zu = mk('button', 'hb-zu', 'CLOSE');
  zu.type = 'button'; zu.title = 'Close the bench (Esc)';
  kopf.append(titel, ausgangFeld, zu);
  const karte = mk('div', 'hb-karte');
  const notizZeile = mk('div', 'hb-notiz'), notizFeld = mk('input', 'hb-notiz-feld'), notizHinweis = mk('div', 'hb-notiz-hinweis');
  notizFeld.type = 'text'; notizFeld.maxLength = 500; notizFeld.placeholder = 'Comment (N): saved with your verdict'; notizFeld.setAttribute('aria-label', 'Comment');
  notizZeile.append(notizFeld, notizHinweis);
  const tasten = mk('div', 'hb-tasten', 'Space play/stop · ← → previous/next · 1 keep · 2 rework · 3 discard · U take back · D dry/wet (effects) · N comment · Esc close');
  dlg.append(kopf, karte, notizZeile, tasten); huelle.append(dlg);

  const z = { s: null, zuletzt: null, notizId: null, texte: new Map(), fehler: '', hinweis: '', warnung: '', busy: false, offen: true, zeit: null, vorher: doc.activeElement };
  const zeige = () => {
    karte.innerHTML = karteHtml(z.s, { fehler: z.fehler, hinweis: z.hinweis, warnung: z.warnung, busy: z.busy });
    ausgangFeld.innerHTML = ausgangHtml(z.s);
    const a = z.s?.aktuell ?? null, id = a?.id ?? null;
    notizZeile.hidden = !a || !!a.fehler;
    if (id !== z.notizId) {   // another preset: its own comment, never the text written for the one before; an unsaved text waits here until the way back
      if (z.notizId !== null) { if (notizFeld.value.trim()) z.texte.set(z.notizId, notizFeld.value); else z.texte.delete(z.notizId); }
      z.notizId = id; z.warnung = ''; notizFeld.value = z.texte.get(id) ?? a?.urteil?.notiz ?? ''; notizHinweis.textContent = '';
    }
  };
  const uebernimm = (r) => {
    if (!z.offen) return r;
    if (r.code === 200 && r.j?.ok !== false) { z.s = r.j; z.fehler = ''; } else if (r.j?.grund === 'keine_sitzung') z.fehler = 'The bench is not running any more: close it and start it again.';
    else z.fehler = FEHLER(r);
    zeige(); return r;
  };
  const aktion = async (name, daten = {}) => uebernimm(await host.senden(`${API}/${name}`, daten));

  async function urteil(v) {
    if (z.busy || z.s?.aktuell == null) return;
    const notiz = notizFeld.value.trim();
    z.busy = true; notizFeld.blur?.(); zeige();
    const id = z.s.aktuell.id, platz = z.s.index;   // the server refuses the verdict when it has moved on since this card was drawn (a key pressed right after an arrow)
    try {
      z.hinweis = ''; z.warnung = '';
      z.texte.delete(id); notizFeld.value = '';   // the comment travels with this verdict; a refused one is put back below
      const r = await aktion('urteil', { urteil: v, id, ...(notiz === '' ? {} : { notiz }) });
      if (r.code !== 200 || r.j?.ok === false) { if (z.notizId === id) notizFeld.value = notiz; else if (notiz) z.texte.set(id, notiz); }
      z.hinweis = befoerdertText(r.j);
      if (r.code === 200 && r.j?.ok !== false && r.j?.grund == null) z.zuletzt = { id: r.j?.befoerdert?.nach ?? id, index: platz };   // U can take this one back although the card has moved on (a kept draft: the verdict now sits on the new library preset)
      if (r.j?.grund === 'preset_geaendert') z.warnung = r.j.text;   // the line stays; the poll would clear an error
      if (r.j?.grund === 'preset_gewechselt' || r.j?.grund === 'preset_geaendert') { z.fehler = ''; const g = await host.holen(`${API}/stand`); if (z.offen && g.code === 200) z.s = g.j; }
    } finally { z.busy = false; zeige(); }
  }
  /** Takes the verdict of the shown preset back (the route answers {entfernt}, not the state: read it again). It stays on the preset. */
  async function zuruecknehmen() {
    const a = z.s?.aktuell;
    if (z.busy) return;
    if ((a == null || !a.urteil) && z.zuletzt) return zuruecknehmenLetztes();
    if (a == null || !a.urteil) return;
    z.busy = true; zeige();
    try {
      // ui-ruft: POST /presets/hoerbank/zuruecknehmen
      const r = await host.senden(`${API}/zuruecknehmen`, { id: a.id });
      if (!z.offen) return;
      if (r.code !== 200 || r.j?.ok === false) { z.fehler = FEHLER(r); return; }
      const g = await host.holen(`${API}/stand`);
      if (z.offen && g.code === 200 && g.j?.ok !== false) { z.s = g.j; z.fehler = ''; }
    } finally { z.busy = false; zeige(); }
  }
  /** The verdict just given moved the card on: take that one back and go to its preset (it plays again, ready for a new verdict). */
  async function zuruecknehmenLetztes() {
    const { id, index } = z.zuletzt;
    z.zuletzt = null; z.busy = true; zeige();
    try {
      // ui-ruft: POST /presets/hoerbank/zuruecknehmen
      const r = await host.senden(`${API}/zuruecknehmen`, { id });
      if (!z.offen) return;
      if (r.code !== 200 || r.j?.ok === false) { z.fehler = FEHLER(r); return; }
      z.busy = false;
      await aktion('gehe', { index });
    } finally { z.busy = false; zeige(); }
  }
  /** Dry or wet of the shown effect: `dry` names the side (a button), without it the other one (key D). Nothing for an instrument. */
  async function side(dry) {
    if (z.busy || !z.s?.aktuell?.effect) return;
    // ui-ruft: POST /presets/hoerbank/dry
    await aktion('dry', dry === undefined ? {} : { dry });
  }
  function oeffneNotiz() { if (z.s?.aktuell != null && !notizZeile.hidden) notizFeld.focus(); }
  /** Enter in the comment field: a rated preset gets the comment at once and stays; an unrated one keeps the text in the field until 1, 2 or 3 saves both. */
  async function notizFertig() {
    notizFeld.blur?.();
    if (notizZiel(z.s) === 'warten') { notizHinweis.textContent = notizFeld.value.trim() ? 'Comment ready: 1 keep, 2 rework or 3 discard saves it.' : ''; return; }
    if (z.busy) return;
    z.busy = true; zeige();
    try {
      // ui-ruft: POST /presets/hoerbank/notiz
      const r = await aktion('notiz', { notiz: notizFeld.value.trim() });
      if (r.code === 200 && r.j?.ok !== false) notizHinweis.textContent = 'Comment saved.';
    } finally { z.busy = false; zeige(); }
  }

  async function taste(ev) {
    const t = tasteAktion(ev);
    if (!t) return false;
    ev.preventDefault?.(); ev.stopPropagation?.();
    if (t.aktion === 'schliessen') { await schliesse(); return true; }
    if (t.aktion === 'notiz_oeffnen') { oeffneNotiz(); return true; }
    if (t.aktion === 'zuruecknehmen') { if (!t.wiederholt) await zuruecknehmen(); return true; }
    if (t.aktion === 'urteil') { if (!t.wiederholt) await urteil(t.urteil); return true; }
    if (t.aktion === 'dry') { if (!t.wiederholt) await side(); return true; }
    // The route is API + the key's action name, so the guard (tests/ui_aufrufer_pflicht.test.mjs) cannot see it:
    // ui-ruft: POST /presets/hoerbank/umschalten
    // ui-ruft: POST /presets/hoerbank/weiter
    // ui-ruft: POST /presets/hoerbank/zurueck
    await aktion(t.aktion);   // umschalten | weiter | zurueck
    return true;
  }
  async function notizTasteAus(ev) {
    const t = notizTaste(ev, notizFeld.value);
    if (!t) return false;
    ev.preventDefault?.(); ev.stopPropagation?.();
    if (t.aktion === 'notiz_verlassen') { notizFeld.blur?.(); return true; }
    if (t.aktion === 'urteil') { if (!ev.repeat) await urteil(t.urteil); return true; }
    await notizFertig();
    return true;
  }
  const imDok = (ev) => (ev.target === notizFeld ? notizTasteAus(ev) : taste(ev));
  const keyup = (ev) => { if (ev.key === ' ' && ev.target !== notizFeld) ev.preventDefault?.(); };   // a focused button must not click on the release of Space
  const klick = async (ev) => {
    const b = ev.target?.closest?.('[data-hb-urteil],[data-hb-ausgang],[data-hb-zuruecknehmen],[data-hb-gehe],[data-hb-lauf],[data-hb-dry]');
    if (ev.target === huelle) return void schliesse();
    if (!b || b.disabled) return;
    b.blur?.();
    if (b.dataset.hbUrteil) await urteil(b.dataset.hbUrteil);
    else if (b.dataset.hbDry !== undefined) await side(b.dataset.hbDry === '1');
    else if (b.dataset.hbLauf !== undefined) { if (!z.busy) await aktion(b.dataset.hbLauf); }   // umschalten | weiter | zurueck, the same routes as the keys
    else if (b.dataset.hbAusgang !== undefined) await aktion('ausgang', { ausgang: b.dataset.hbAusgang });
    else if (b.dataset.hbZuruecknehmen !== undefined) await zuruecknehmen();
    else if (b.dataset.hbGehe !== undefined) {
      if (z.busy) return;
      // ui-ruft: POST /presets/hoerbank/gehe
      await aktion('gehe', { index: Number(b.dataset.hbGehe) });
    }
  };
  const pagehide = () => { try { globalThis.fetch?.(`${API}/ende`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', keepalive: true }); } catch { /* page is gone */ } };

  async function schliesse() {
    if (!z.offen) return;
    z.offen = false; clearInterval(z.zeit);
    doc.removeEventListener('keydown', imDok, true); doc.removeEventListener('keyup', keyup, true);
    globalThis.removeEventListener?.('pagehide', pagehide);
    huelle.remove();
    try { z.vorher?.focus?.(); } catch { /* the opener is gone */ }
    try { await host.senden(`${API}/ende`, {}); } catch { /* the server is gone: nothing to end */ }
    beiZu();
  }

  zu.addEventListener('click', () => void schliesse());
  huelle.addEventListener('click', klick);
  doc.addEventListener('keydown', imDok, true); doc.addEventListener('keyup', keyup, true);
  globalThis.addEventListener?.('pagehide', pagehide);
  doc.body.append(huelle);
  zeige();

  (async () => {
    let r = anhaengen ? await host.holen(`${API}/stand`) : null;
    if (!(r && r.code === 200 && r.j?.aktiv === true)) r = await host.senden(`${API}/start`, { ...startKoerper(ids, nurUngehoert), ...(ausgang ? { ausgang } : {}) });
    if (!z.offen) return;
    if (r.code === 200 && r.j?.ok !== false) { z.s = r.j; zeige(); }
    else { z.fehler = FEHLER(r); zeige(); return; }
    z.zeit = setInterval(async () => {   // follows the server: a render that finished, the headphones that were unplugged, a set that started
      if (!z.offen || z.busy) return;
      const g = await host.holen(`${API}/stand`);
      if (z.offen && !z.busy && g.code === 200 && g.j?.ok !== false) { z.s = g.j; z.fehler = ''; zeige(); }   // a good answer ends an old error (a short network gap must not hide the card for good)
    }, pollMs);
    z.zeit?.unref?.();
  })();

  return { schliesse, taste, notizTaste: notizTasteAus, stand: () => z.s, element: huelle, zustand: z };
}
