// SNAP (live head bar): a popover with two tabs. SNAPSHOTS keep the live set as it is (streams, graphs, controls, Beat FX, instrument patches, loops, groove machines) inside
// the open live project (POST /szene); SETUPS keep tempo, the four container faders and the graphs outside any project (POST /aufbau). Each tab lists,
// saves, replaces, deletes, previews and loads. A load changes what plays, so while anything plays the window first lists what will change and asks.
// The structure comes from the bedien masters (chip tabs, .tb keys, field.css input); snap.css only places the window.
import { el } from '../page_state.js';
import { chipGruppe } from '../bedien/chip.js';
import { STROEME } from '../kanaele.js';
import { standardRuf } from '../util.js';
import {
  namePruefen, szenenZeilen, aufbauZeilen, grundText, spielt, aenderungen, ergebnisText, gesichertText, inhaltZeilen, vorLadenSatz,
} from './snap_model.js';

const ARTEN = {
  szene: {
    reiter: 'SNAPSHOTS', platzhalter: 'snapshot name', zeilen: szenenZeilen,
    hinweis: 'A snapshot keeps the live set as it is now: streams, graphs, controls, Beat FX, instrument patches, loops and groove machines. LOAD moves the studio back to it from the next bar.',
    leer: 'No snapshots yet. Name one and press SAVE.',
    ersetzeFrage: (n) => `Replace "${n}" with the studio as it is now?`,
    loescheFrage: (n) => `Delete "${n}"? The snapshot is removed from the live set for good and cannot be undone.`,
    gesendet: { loeschen: (j) => `Deleted "${j.name}"` },
  },
  aufbau: {
    reiter: 'SETUPS', platzhalter: 'setup name', zeilen: aufbauZeilen,
    hinweis: 'A session setup keeps the tempo, the four container faders and the graphs, outside any project. LOAD opens the live container if it is not open.',
    leer: 'No setups yet. Name one and press SAVE.',
    ersetzeFrage: (n) => `Replace setup "${n}" with the tempo, faders and graphs as they are now?`,
    loescheFrage: (n) => `Delete setup "${n}"? It moves to the trash folder next to your setups and can be fetched back by hand.`,
    gesendet: { loeschen: (j) => `Moved setup "${j.name}" to the trash folder` },
  },
};

const sicher = async (f) => { try { return await f(); } catch { return { code: 0, j: { fehler: 'netz' } }; } };
const ok = (r) => r?.code === 200 && r.j?.ok !== false;

/** Binds the window. ruf(methode, pfad, body?) -> {code, j} (default: fetch); lage() -> {regler, decks, bpm, liveOffen, seq} (what the page reads now);
 *  lage may answer a promise; its `seq` is {place: true} for a SEQ place that plays. doc takes the page-wide listeners (Escape, a click outside).
 *  Returns {oeffne, schliesse, offen}. */
export function bindeSnap({ knopf, fenster, ruf = standardRuf, lage = () => ({}), doc = document }) {
  const post = (art, body) => sicher(() => (art === 'szene' ? ruf('POST', '/szene', body) : ruf('POST', '/aufbau', body)));
  let art = 'szene', istOffen = false, beschaeftigt = false, gesperrt = false, geladen = false, marke = 0, zeilen = [];   // geladen: the list has arrived

  // ---- structure ----
  fenster.setAttribute('role', 'dialog');
  fenster.setAttribute('aria-label', 'Snapshots and session setups');
  const reiter = chipGruppe(Object.entries(ARTEN).map(([wert, a]) => ({ wert, text: a.reiter, ausbau: (b) => b.setAttribute('data-snap-reiter', wert) })),
    { art: 'reiter', wert: art, beschriftung: 'Snapshots or session setups', beiWahl: (w) => waehleReiter(w) });
  const hinweis = el('p', 'snap-hinweis');
  const name = el('input', 'snap-name');
  name.setAttribute('type', 'text'); name.setAttribute('maxlength', '40'); name.setAttribute('autocomplete', 'off'); name.setAttribute('spellcheck', 'false');
  name.setAttribute('aria-label', 'Name');
  const sichern = knopfNeu('SAVE', 'sichern', 'Save the studio as it is now under this name');
  sichern.className = 'tb tb-play';
  const speichern = el('div', 'snap-speichern'); speichern.append(name, sichern);
  const liste = el('ul', 'snap-liste');
  const meldungsKnoten = el('p', 'snap-meldung'); meldungsKnoten.setAttribute('role', 'status');
  const detail = el('div', 'snap-detail');
  fenster.replaceChildren(reiter.knoten, hinweis, speichern, liste, meldungsKnoten, detail);

  function knopfNeu(text, aktion, titel, klasse = 'tb tb-klein') {
    const b = el('button', klasse, text);
    b.setAttribute('type', 'button'); b.setAttribute('data-aktion', aktion); if (titel) b.title = titel;
    return b;
  }
  const meldung = (text, fehler = false) => { meldungsKnoten.textContent = text; meldungsKnoten.classList.toggle('fehler', fehler); };
  const leereDetail = () => detail.replaceChildren();
  const gueltig = (m) => istOffen && m === marke;

  function setzeBusy() {
    for (const b of fenster.querySelectorAll('.snap-liste button, .snap-detail button')) b.disabled = beschaeftigt;
    sichern.disabled = beschaeftigt || gesperrt;
    name.disabled = gesperrt;
  }
  async function mitBusy(f) {
    if (beschaeftigt) return;
    beschaeftigt = true; setzeBusy();
    try { await f(); } finally { beschaeftigt = false; setzeBusy(); }
  }

  // ---- list ----
  function zeichneListe() {
    liste.replaceChildren();
    if (!zeilen.length && !gesperrt) liste.append(el('li', 'snap-leer', geladen ? ARTEN[art].leer : 'Loading…'));
    for (const z of zeilen) {
      const li = el('li', z.automatisch ? 'snap-zeile snap-auto' : 'snap-zeile');
      li.dataset.name = z.name;
      const text = el('span', 'snap-text', z.anzeige); text.title = z.automatisch ? `${z.name} (kept by the studio)` : z.name;
      const meta = el('span', 'snap-meta', [z.meta, z.zeit !== '-' ? z.zeit : ''].filter(Boolean).join(' · '));
      const tasten = el('span', 'snap-tasten');
      tasten.append(knopfNeu('PREVIEW', 'zeige', 'Show what is inside'), knopfNeu('LOAD', 'laden', 'Load it: shows what changes first when something plays'));
      if (!z.automatisch) tasten.append(knopfNeu('REPLACE', 'ersetzen', 'Overwrite it with the studio as it is now'), knopfNeu('DELETE', 'loeschen', 'Remove it', 'tb tb-klein tb-gefahr'));
      li.append(text, meta, tasten);
      liste.append(li);
    }
    for (const b of liste.querySelectorAll('button')) b.addEventListener('click', () => zeilenAktion(b.getAttribute('data-aktion'), b.closest('.snap-zeile').dataset.name));
    setzeBusy();
  }
  async function ladeListe() {
    const m = marke;
    const r = await post(art, { aktion: 'liste' });
    if (!gueltig(m)) return;
    geladen = true;
    if (ok(r)) { zeilen = ARTEN[art].zeilen(r.j); gesperrt = false; } else { zeilen = []; gesperrt = r.j?.fehler === 'kein_liveprojekt'; meldung(grundText(r), true); }
    zeichneListe();
  }

  function waehleReiter(w) {
    if (!ARTEN[w]) return;
    art = w; marke++; gesperrt = false; geladen = false; zeilen = [];
    hinweis.textContent = ARTEN[art].hinweis; name.placeholder = ARTEN[art].platzhalter; name.value = '';
    meldung(''); leereDetail(); zeichneListe();
    ladeListe();
  }

  // ---- detail area: an inline question, a preview, a result ----
  /** Shows a question with two keys. `zeilenListe` = optional rows under the text; `tun` runs on the yes key (as its own busy call). */
  function frage({ text, ja, zeilenListe, notiz, tun }) {
    leereDetail();
    const p = el('p', 'snap-frage', text);
    detail.append(p);
    if (zeilenListe) detail.append(zeilenElement(zeilenListe, 'snap-aenderungen'));
    if (notiz) detail.append(el('p', 'snap-notiz', notiz));
    const tasten = el('div', 'snap-frage-tasten');
    const yes = knopfNeu(ja, 'bestaetigen', '', 'tb tb-klein tb-bestaetigen'), nein = knopfNeu('CANCEL', 'abbrechen');
    yes.addEventListener('click', () => { leereDetail(); mitBusy(tun); });
    nein.addEventListener('click', () => leereDetail());
    tasten.append(yes, nein);
    detail.append(tasten);
    setzeBusy();
  }
  function zeilenElement(rows, klasse) {
    const ul = el('ul', klasse);
    for (const z of rows) { const li = el('li', `snap-eintrag snap-${z.art ?? 'text'}`, z.text); if (z.titel) li.title = z.titel; ul.append(li); }
    return ul;
  }
  function zeigeNotizen(texte, klasse) {
    leereDetail();
    if (texte.length) detail.append(zeilenElement(texte.map((t) => ({ text: t })), klasse));
  }

  // ---- actions ----
  function zeilenAktion(aktion, ziel) {
    const a = ARTEN[art];
    if (aktion === 'zeige') return mitBusy(() => vorschau(ziel));
    if (aktion === 'laden') return mitBusy(() => ladenPruefen(ziel));
    if (aktion === 'ersetzen') return frage({ text: a.ersetzeFrage(ziel), ja: 'REPLACE', tun: () => sichere('ersetzen', ziel) });
    if (aktion === 'loeschen') return frage({ text: a.loescheFrage(ziel), ja: 'DELETE', tun: () => loesche(ziel) });
  }

  async function vorschau(ziel) {
    const m = marke;
    meldung(''); leereDetail();
    const r = await post(art, { aktion: 'zeige', name: ziel });
    if (!gueltig(m)) return;
    if (!ok(r)) return meldung(grundText(r), true);
    const inhalt = inhaltZeilen(art, r.j);
    leereDetail();
    detail.append(el('p', 'snap-frage', `${ziel}: ${inhalt.kopf}`));
    detail.append(inhalt.zeilen.length ? zeilenElement(inhalt.zeilen, 'snap-aenderungen') : el('p', 'snap-notiz', 'Nothing in it.'));
    const zu = knopfNeu('CLOSE', 'abbrechen'); zu.addEventListener('click', () => leereDetail());
    detail.append(zu);
    setzeBusy();
  }

  async function sichere(aktion, ziel) {
    const m = marke;
    meldung('');
    const r = await post(art, { aktion, name: ziel });
    if (!gueltig(m)) return;
    if (!ok(r)) return meldung(grundText(r), true);
    const t = gesichertText(art, r.j);
    meldung(t.text);
    zeigeNotizen(t.warnungen, 'snap-warnungen');
    name.value = '';
    await ladeListe();
  }

  async function loesche(ziel) {
    const m = marke;
    meldung('');
    const r = await post(art, { aktion: 'loeschen', name: ziel });
    if (!gueltig(m)) return;
    if (!ok(r)) return meldung(grundText(r), true);
    meldung(ARTEN[art].gesendet.loeschen({ ...r.j, name: r.j.name ?? ziel }));
    await ladeListe();
  }

  async function leseJetzt() {
    const l = (await lage()) ?? {};
    const [teile, g, schleifen, maschinen] = await Promise.all([
      Promise.all(STROEME.map((n) => sicher(() => ruf('GET', `/strudel?strom=${n}`)))),
      sicher(() => ruf('GET', '/graphen')),
      sicher(() => ruf('GET', '/loopdeck/stand')),
      sicher(() => ruf('GET', '/maschine/stand')),
    ]);
    const muster = {};
    STROEME.forEach((n, i) => { muster[n] = teile[i].code === 200 && typeof teile[i].j?.text === 'string' ? teile[i].j.text : ''; });
    // a part the page could not read leaves the answer unsure: then the question is asked to be safe
    const unsicher = teile.some((t) => t.code !== 200) || [g, schleifen, maschinen].some((x) => x.code !== 200);
    return {
      muster, graphen: g.code === 200 ? g.j?.geladen ?? {} : {}, regler: l.regler ?? {}, decks: l.decks ?? {}, bpm: l.bpm ?? null, liveOffen: l.liveOffen !== false, unsicher,
      seq: l.seq ?? {}, loopdeck: schleifen.code === 200 ? schleifen.j : null, maschinen: maschinen.code === 200 ? maschinen.j : null,
    };
  }

  async function ladenPruefen(ziel) {
    const m = marke;
    meldung(''); leereDetail();
    const z = await post(art, { aktion: 'zeige', name: ziel });
    if (!gueltig(m)) return;
    if (!ok(z)) return meldung(grundText(z), true);
    const inhalt = art === 'szene' ? { szene: z.j.szene } : { szene: z.j.aufbau?.szene, aufbau: z.j.aufbau?.aufbau };
    const jetzt = await leseJetzt();
    if (!gueltig(m)) return;
    const spielend = spielt(jetzt).an;
    if (!spielend && !jetzt.unsicher) return ladeAus(ziel);
    // the streams the server would send again come from the server's own plan (it knows phase offset, label and fades); without an answer the list says so
    const plan = await post(art, { aktion: 'plan', name: ziel });
    if (!gueltig(m)) return;
    const a = aenderungen(inhalt, jetzt, ok(plan) ? plan.j : null);
    frage({
      text: jetzt.unsicher && !spielend
        ? `The studio state could not be read completely, so it is asked to be safe. Load "${ziel}" from the next bar?`
        : `Something is playing. Loading "${ziel}" changes it from the next bar:`,
      zeilenListe: a.leer ? [{ art: 'text', text: 'Nothing differs from what the studio shows right now.' }] : a.zeilen,
      notiz: vorLadenSatz(ziel), ja: 'LOAD NOW', tun: () => ladeAus(ziel),
    });
  }

  async function ladeAus(ziel) {
    const m = marke;
    meldung('');
    // the person pressed LOAD (after the question, when one was asked): a setup may open the live container for him, so the page sends his confirm
    const r = await post(art, { aktion: 'laden', name: ziel, ...(art === 'aufbau' ? { bestaetigt: true } : {}) });
    if (!gueltig(m)) return;
    const aus = Array.isArray(r.j?.ausgelassen) ? r.j.ausgelassen : [];
    if (!ok(r)) {
      meldung(grundText(r), true);
      zeigeNotizen(ergebnisText(art, { ...r.j, name: ziel, ausgelassen: aus }).ausgelassen, 'snap-ausgelassen');
      return;
    }
    const e = ergebnisText(art, r.j);
    meldung(e.text);
    zeigeNotizen([...e.ausgelassen.map((t) => `Left out: ${t}`), vorLadenSatz(ziel)], 'snap-ausgelassen');
    await ladeListe();
  }

  sichern.addEventListener('click', () => mitBusy(async () => {
    const n = namePruefen(name.value);
    if (!n.ok) return meldung(n.grund, true);
    if (zeilen.some((z) => z.name === n.name)) return frage({ text: ARTEN[art].ersetzeFrage(n.name), ja: 'REPLACE', tun: () => sichere('ersetzen', n.name) });
    leereDetail();
    await sichere('sichern', n.name);
  }));
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault?.(); sichern.click(); } });

  // ---- window ----
  function platz() {
    const r = knopf.getBoundingClientRect();
    const breite = fenster.offsetWidth || 540, rand = 8, voll = globalThis.innerWidth || 1920;
    fenster.style.left = `${Math.max(rand, Math.min(r.left, voll - breite - rand))}px`;
    fenster.style.top = `${r.bottom + 4}px`;
  }
  function oeffne() {
    istOffen = true; marke++; art = 'szene'; reiter.setze(art); gesperrt = false; zeilen = [];
    hinweis.textContent = ARTEN[art].hinweis; name.placeholder = ARTEN[art].platzhalter; name.value = '';
    meldung(''); leereDetail(); zeichneListe();
    fenster.hidden = false; knopf.setAttribute('aria-expanded', 'true'); platz();
    ladeListe();
    name.focus?.();
  }
  function schliesse(fokus = false) {
    if (!istOffen) return;
    istOffen = false; marke++; fenster.hidden = true; knopf.setAttribute('aria-expanded', 'false');
    if (fokus) knopf.focus?.();
  }
  knopf.addEventListener('click', () => (istOffen ? schliesse() : oeffne()));
  doc.addEventListener('keydown', (e) => { if (istOffen && e.key === 'Escape') schliesse(true); });
  // capture phase: a key inside the window may redraw (and so detach) its own button before the event bubbles up to the document
  doc.addEventListener('click', (e) => { if (istOffen && !fenster.contains(e.target) && !knopf.contains(e.target)) schliesse(); }, true);
  globalThis.addEventListener?.('resize', () => { if (istOffen) platz(); });
  return { oeffne, schliesse, offen: () => istOffen };
}
