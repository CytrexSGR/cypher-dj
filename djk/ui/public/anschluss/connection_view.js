// NEXT TRACK at a deck (UI gap: GET /mediathek/anschluss): a key in the deck's key row opens a window that ranks the library tracks that fit after the track on
// this deck (tempo, genre, Camelot move, energy). The energy chips (KEEP, RAISE, LOWER) re-rank; LOAD puts a track on the other deck of the pair. The model is
// connection_model.js; the structure comes from the bedien masters (chip, .tb keys), connection.css only places the window.
import { el } from '../page_state.js';
import { chipGruppe } from '../bedien/chip.js';
import { standardRuf } from '../util.js';
import { ENERGIEN, ZIEL_DECK, anschlussPfad, anschlussAnsicht, fehlerText, zeilenMeta } from './connection_model.js';

const sicher = async (f) => { try { return await f(); } catch { return { code: 0, j: { fehler: 'netz' } }; } };

/**
 * Binds the window of one deck. ruf(method, path) -> {code, j}; laden(zielDeck, materialId) -> Promise<{ok, text}> puts the track on that deck (the page knows the
 * working set); buchstabe(deck) names a deck in words. doc takes the page-wide listeners. Returns {oeffne, schliesse, offen}.
 */
export function bindeAnschluss({ knopf, fenster, deck, ruf = standardRuf, laden, buchstabe = (d) => String(d), doc = document }) {
  let istOffen = false, marke = 0, energie = 'halten', beschaeftigt = false;
  fenster.setAttribute('role', 'dialog');
  fenster.setAttribute('aria-label', `Tracks that fit after the track on deck ${buchstabe(deck)}`);
  const kopf = el('p', 'an-kopf');
  const wahl = chipGruppe(ENERGIEN.map((e) => ({ wert: e.wert, text: e.text, titel: e.titel })),
    { wert: energie, klein: true, datenName: 'anEnergie', beschriftung: 'Energy wish for the next track', beiWahl: (w) => { energie = w; lade(); } });
  const liste = el('ul', 'an-liste');
  const meldungsKnoten = el('p', 'an-meldung');
  meldungsKnoten.setAttribute('role', 'status');
  fenster.replaceChildren(kopf, wahl.knoten, liste, meldungsKnoten);
  const meldung = (text, fehler = false) => { meldungsKnoten.textContent = text; meldungsKnoten.classList.toggle('fehler', fehler); };
  const gueltig = (m) => istOffen && m === marke;

  function zeichne(a) {
    kopf.textContent = a.kopf ? `AFTER ${a.kopf.titel}${a.kopf.bpm ? ` · ${Math.round(a.kopf.bpm * 10) / 10} BPM` : ''}${a.kopf.camelot ? ` · ${a.kopf.camelot}` : ''}` : '';
    liste.replaceChildren();
    if (a.leer) liste.append(el('li', 'an-leer', 'Nothing in the library fits after this track with this wish.'));
    for (const z of a.zeilen) {
      const li = el('li', 'an-zeile');
      li.dataset.material = z.materialId ?? '';
      const text = el('span', 'an-text', z.kuenstler ? `${z.titel} — ${z.kuenstler}` : z.titel);
      text.title = z.titel;
      const meta = el('span', 'an-meta', zeilenMeta(z));
      const b = el('button', 'tb tb-klein', 'LOAD');
      b.setAttribute('type', 'button'); b.dataset.aktion = 'laden';
      b.dataset.bereit = z.bereit ? '1' : '';
      b.disabled = !z.bereit || beschaeftigt;
      b.title = z.bereit ? `Load it on deck ${buchstabe(ZIEL_DECK[deck])}` : z.vorbereitung ? 'Being prepared: it can be loaded when that is done' : 'Not in the working set yet: prepare it in the library first';
      b.addEventListener('click', () => ladeZeile(z));
      li.append(text, meta, b);
      liste.append(li);
    }
  }
  async function lade() {
    const m = ++marke;
    meldung('');
    const r = await sicher(() => ruf('GET', anschlussPfad(deck, energie)));
    if (!gueltig(m)) return;
    if (r.code !== 200) { liste.replaceChildren(); kopf.textContent = ''; return meldung(fehlerText(r), true); }
    zeichne(anschlussAnsicht(r.j));
  }
  async function ladeZeile(z) {
    if (beschaeftigt || !z.bereit) return;
    beschaeftigt = true;
    for (const b of liste.querySelectorAll('button')) b.disabled = true;
    try {
      let r;
      try { r = await laden(ZIEL_DECK[deck], z.materialId); } catch { r = { ok: false, text: 'Loading failed: the studio did not answer.' }; }
      meldung(r?.text ?? '', r?.ok === false);
    } finally {
      beschaeftigt = false;
      for (const b of liste.querySelectorAll('button')) b.disabled = !b.dataset.bereit;
    }
  }

  function platz() {
    const r = knopf.getBoundingClientRect();
    const breite = fenster.offsetWidth || 480, rand = 8, voll = globalThis.innerWidth || 1920;
    fenster.style.left = `${Math.max(rand, Math.min(r.left, voll - breite - rand))}px`;
    fenster.style.top = `${r.bottom + 4}px`;
  }
  function oeffne() {
    istOffen = true; energie = 'halten'; wahl.setze(energie);
    liste.replaceChildren(el('li', 'an-leer', 'Reading the library …')); kopf.textContent = ''; meldung('');
    fenster.hidden = false; knopf.setAttribute('aria-expanded', 'true'); platz();
    lade();
  }
  function schliesse(fokus = false) {
    if (!istOffen) return;
    istOffen = false; marke++; fenster.hidden = true; knopf.setAttribute('aria-expanded', 'false');
    if (fokus) knopf.focus?.();
  }
  knopf.addEventListener('click', () => (istOffen ? schliesse() : oeffne()));
  doc.addEventListener('keydown', (e) => { if (istOffen && e.key === 'Escape') schliesse(true); });
  doc.addEventListener('click', (e) => { if (istOffen && !fenster.contains(e.target) && !knopf.contains(e.target)) schliesse(); }, true);
  globalThis.addEventListener?.('resize', () => { if (istOffen) platz(); });
  return { oeffne, schliesse, offen: () => istOffen };
}
