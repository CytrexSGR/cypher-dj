// Workbench FIND MIX window (slice 1): the variant round of mix moves. The server holds the round (areas/proj/mix_runde.ts); the window shows what the
// server has: place A (the current mix) and up to three candidates B to D, each with its word, strength and level difference. Keys 1 to 4 (or a click) listen
// to a place, COMPARE (key c) alternates A and the selected place on the server, PICK writes the plan of the server as one undo step through ctx.aendere and
// then ends the round. The window has no start button: Cypher starts the round and the event `mix_runde` opens the window. Shapes: project/mix_runde_vertrag.ts.
// Rules: while the round measures the window reads GET /proj/mix/runde every 400 ms (one request in flight), otherwise every 2 s; closing the window ends the
// round. UI texts English.
import { pultPlaceIds } from '../pult.js';
const MISST_MS = 400, RUHE_MS = 2000;
const FENSTER_ID = 'mix';
const PLAETZE = [...pultPlaceIds];
const PEGEL_ANZEIGE_DB = 0.5;
const TEXT = {
  knopf: 'FIND MIX', knopfTitel: 'Compare mix moves that Cypher offers, listen to them and pick one', titel: 'FIND MIX',
  keineRunde: 'No mix round. Ask Cypher for one.', misst: 'measuring…', leer: '–', waehlen: 'PICK', vergleich: 'COMPARE', klingt: 'sounding',
  waehlenTitel: 'Write the chosen mix move into the project (one undo step)',
  vergleichTitel: 'Alternate between A and the selected place, one bar each, on the bar line (the transport must run; key c)',
  leise: 'not audible', gespielt: 'played',
  veraltet: 'The mix changed; ask for a new round.', befehl: 'command', gleichWie: 'sounds like',
  hinweise: { true_peak: 'peaks over -1 dBTP', mono_tief: 'bass out of phase', pegel_ungeglichen: 'not level matched', noten_ausserhalb: 'changed notes lie outside the range' },
  verworfen: 'The project changed meanwhile: the pick was not written. Ask Cypher for a new round.',
  abgelehnt: 'The project refused the pick: it was not written. The round stays open.',
};
const el = (tag, klasse, w, text) => {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (w) e.setAttribute('data-w', w);
  if (text !== undefined) e.textContent = text;
  return e;
};
const gueltig = (j) => !!j && typeof j === 'object' && Number.isFinite(j.runde) && Array.isArray(j.plaetze) && typeof j.zustand === 'string';
const pegelText = (db) => (Math.abs(db) >= PEGEL_ANZEIGE_DB ? `${db > 0 ? '+' : '-'}${Math.abs(db).toFixed(1)} dB` : '');
const ausgleichText = (db) => (Math.abs(db) >= 0.05 ? ` · ${TEXT.gespielt} ${db > 0 ? '+' : '-'}${Math.abs(db).toFixed(1)} dB` : '');
const diffText = (db) => `${db < 0 ? '-' : '+'}${Math.abs(db).toFixed(1)} dB`;
const streifenText = (s) => (s ? `${s.name} · ${s.wort} · ${staerkeText(s.staerke) || '0.0'} · ${diffText(s.pegel_db)}` : '');
const staerkeText = (s) => (Number.isFinite(s) && s > 0 ? s.toFixed(1) : '');

export function bindeMixRunde(ctx) {
  const { st, $ } = ctx;
  const knopf = el('button', 'w-export tb w-mix-auf', 'mix-auf', TEXT.knopf);
  knopf.type = 'button'; knopf.title = TEXT.knopfTitel; knopf.disabled = true;
  $('kopf').append(knopf);

  let offen = false, ui = null, lage = null, meldung = '', gen = 0, schreibt = false, liest = false, pollUhr = null, gewaehlt = null, verworfen = false, abgelehnt = false;
  let keineRunde = false;
  const refusalText = (r) => (typeof r?.j?.text === 'string' && r.j.text ? r.j.text : ctx.antwortText(r));
  const zeitgeber = (f, ms) => { const u = setTimeout(f, ms); u?.unref?.(); return u; };
  const platzVon = (name) => lage?.plaetze.find((p) => p.platz === name) ?? null;
  const vergleichAn = () => !!lage?.vergleich?.an;
  const hoerbarZu = (p) => !!p && !p.abgelehnt && lage?.zustand !== 'veraltet';
  const wahlPlatz = () => (gewaehlt && hoerbarZu(platzVon(gewaehlt)) && gewaehlt !== 'A' ? gewaehlt : null);
  // the place a PICK takes: during COMPARE the selected one (A may be the side that sounds), else the one that plays
  const pickPlatz = () => (vergleichAn() ? wahlPlatz() ?? lage.vergleich.platz : lage?.aktiv);

  // ---- drawing ------------------------------------------------------------------------------------------------------------------------------------
  function grundText(p) {
    if (p.abgelehnt) {
      const n = p.abgelehnt.befehl_index;
      return Number.isInteger(n) ? `${p.abgelehnt.text} (${TEXT.befehl} ${n + 1})` : p.abgelehnt.text;
    }
    if (p.platz !== 'A' && p.gemessen && !p.hoerbar) return TEXT.leise;
    return '';
  }
  function standText() {
    if (meldung) return meldung;
    if (verworfen) return TEXT.verworfen;
    if (abgelehnt) return TEXT.abgelehnt;
    if (keineRunde || !lage) return keineRunde ? TEXT.keineRunde : '';
    if (lage.zustand === 'fehler') return lage.text ?? lage.fehler ?? '';
    if (lage.zustand === 'veraltet') return TEXT.veraltet;
    if (lage.zustand === 'misst') {
      const alle = lage.plaetze.filter((p) => !p.abgelehnt);
      return `${TEXT.misst} ${alle.filter((p) => p.gemessen).length} / ${alle.length}`;
    }
    return lage.grund ?? '';
  }
  function zeige() {
    if (!ui) return;
    ui.hinweis.hidden = !keineRunde;
    ui.inhalt.hidden = keineRunde || !lage;
    ui.hinweis.textContent = TEXT.keineRunde;
    if (!lage) return;
    const misst = lage.zustand === 'misst';
    for (const name of PLAETZE) {
      const b = ui.plaetze[name], p = platzVon(name);
      const grund = p ? grundText(p) : '';
      const sig = p ? `${p.text}|${p.wort}|${staerkeText(p.staerke)}|${pegelText(p.pegel_db)}|${ausgleichText(p.ausgleich_db ?? 0)}|${grund}|${p.gemessen}|${streifenText(p.streifen)}|${(p.hinweise ?? []).join()}|${p.gleich_wie ?? ''}` : misst ? 'misst' : 'leer';
      if (b._sig !== sig) {
        b._sig = sig;
        b.replaceChildren(el('span', 'w-runde-buchstabe', undefined, name),
          el('span', 'w-runde-text', undefined, p ? p.text : misst ? TEXT.misst : TEXT.leer),
          el('span', 'w-mix-wort', undefined, p ? (p.gemessen ? p.wort : TEXT.misst) : ''),
          el('span', 'w-mix-staerke', undefined, p ? staerkeText(p.staerke) : ''),
          el('span', 'w-runde-pegel', undefined, p ? pegelText(p.pegel_db) : ''),
          el('span', 'w-mix-grund', undefined, grund));
        if (p?.streifen) b.append(el('span', 'w-mix-streifen', 'mix-streifen', streifenText(p.streifen)));
        for (const h of p?.hinweise ?? []) if (TEXT.hinweise[h]) b.append(el('span', 'w-mix-tag', 'mix-hinweis-tag', TEXT.hinweise[h]));
        if (p?.gleich_wie) b.append(el('span', 'w-mix-gleich', 'mix-gleich', `${TEXT.gleichWie} ${p.gleich_wie}`));
        b.title = `${name} (key ${PLAETZE.indexOf(name) + 1})${p ? ausgleichText(p.ausgleich_db ?? 0) : ''}`;
      }
      b.disabled = !hoerbarZu(p);
      b.classList.toggle('w-mix-grau', !!p && (!!p.abgelehnt || (p.platz !== 'A' && p.gemessen && !p.hoerbar)));
      const an = lage.aktiv === name && !!p;
      b.setAttribute('aria-pressed', an ? 'true' : 'false');
      b.classList.toggle('w-runde-aktiv', an);
      b.classList.toggle('w-runde-gewaehlt', vergleichAn() && gewaehlt === name && !!p);
    }
    ui.stand.textContent = standText();
    ui.stand.classList.toggle('w-runde-fehler', lage.zustand === 'fehler' || lage.zustand === 'veraltet' || !!meldung || verworfen || abgelehnt);
    const pick = pickPlatz();
    const waehlbar = lage.zustand !== 'fehler' && lage.zustand !== 'veraltet' && pick && pick !== 'A' && hoerbarZu(platzVon(pick));
    ui.waehlen.disabled = !waehlbar || schreibt;
    ui.vergleich.setAttribute('aria-pressed', vergleichAn() ? 'true' : 'false');
    ui.vergleich.classList.toggle('w-runde-an', vergleichAn());
    ui.vergleich.disabled = schreibt || lage.zustand === 'fehler' || lage.zustand === 'veraltet' || (!vergleichAn() && wahlPlatz() === null);
    ui.klingt.textContent = vergleichAn() ? `${lage.vergleich.klingt} ${TEXT.klingt}` : '';
  }

  // ---- the requests -------------------------------------------------------------------------------------------------------------------------------
  const nimm = (j) => {
    const neueRunde = !lage || lage.runde !== j.runde;
    lage = j; meldung = ''; keineRunde = false;
    if (neueRunde) gewaehlt = null;
    if (j.vergleich?.an && j.vergleich.platz) gewaehlt = j.vergleich.platz;
    else if (gewaehlt === null && j.aktiv !== 'A') gewaehlt = j.aktiv;
  };
  async function lies() {
    if (!offen || liest || schreibt) return;
    liest = true;
    const meine = gen;
    const r = await ctx.holeGet('/proj/mix/runde');
    liest = false;
    if (!offen || meine !== gen || schreibt) return;
    if (r.status === 404) { lage = null; keineRunde = true; zeige(); return; }
    if (r.status !== 200 || !gueltig(r.j) || (lage && r.j.runde < lage.runde)) return;
    nimm(r.j);
    zeige();
  }
  function planePoll() {
    clearTimeout(pollUhr); pollUhr = null;
    if (!offen) return;
    pollUhr = zeitgeber(async () => { pollUhr = null; await lies(); planePoll(); }, lage?.zustand === 'misst' || vergleichAn() ? MISST_MS : RUHE_MS);
  }
  // listen to a place; `vergleich` (places B..D) asks the server to alternate it with A every bar instead of playing it steadily
  async function hoere(platz, vergleich = false) {
    const p = platzVon(platz);
    if (!lage || schreibt || !hoerbarZu(p)) return;
    verworfen = false; abgelehnt = false;
    if (platz !== 'A') gewaehlt = platz;
    const meine = gen, r = await ctx.holeJson('/proj/mix/hoeren', vergleich && platz !== 'A' ? { platz, runde: lage.runde, vergleich: true } : { platz, runde: lage.runde });
    if (!offen || meine !== gen) return;
    if (r.status === 200 && gueltig(r.j)) { nimm(r.j); zeige(); } else { meldung = refusalText(r); zeige(); }
  }
  function schalteVergleich() {
    if (!lage || schreibt) return;
    if (vergleichAn()) hoere(wahlPlatz() ?? lage.vergleich.platz ?? lage.aktiv, false);
    else if (wahlPlatz() !== null) hoere(wahlPlatz(), true);
  }
  // PICK: the server answers a plan, the window writes it (only on the revision the plan was computed on), then the round ends
  async function waehle() {
    if (!lage || schreibt) return;
    schreibt = true; verworfen = false; abgelehnt = false; zeige();
    let ende = false;
    try {
      const r = await ctx.holeJson('/proj/mix/waehlen', { platz: pickPlatz(), runde: lage.runde });
      if (!offen) return;
      if (r.status === 200 && Array.isArray(r.j?.befehle)) {
        if (st.projekt && st.projekt.rev === r.j.rev) {
          // the round ends and the window closes only when the project took the pick; a refusal keeps both and says so in the state line
          ende = (await ctx.aendere(r.j.label, r.j.befehle)) === true;
          abgelehnt = !ende;
        } else verworfen = true;
      } else meldung = refusalText(r);
    } finally { schreibt = false; }
    if (ende) { await ctx.holeJson('/proj/mix/ende', {}); lage = null; gen += 1; }
    if (offen) { zeige(); if (ende) ctx.fenster.schliesse?.(FENSTER_ID); }
  }

  // ---- the window ---------------------------------------------------------------------------------------------------------------------------------
  function bauen(koerper) {
    offen = true; lage = null; meldung = ''; verworfen = false; abgelehnt = false; gewaehlt = null; schreibt = false; liest = false; keineRunde = false;
    const wurzel = el('div', 'w-runde w-mix', 'mix-koerper');
    wurzel.setAttribute('tabindex', '0');
    const hinweis = el('div', 'w-runde-hinweis', 'mix-hinweis', TEXT.keineRunde);
    hinweis.hidden = true;
    const inhalt = el('div', 'w-runde-inhalt'); inhalt.hidden = true;
    const stand = el('div', 'w-analyse-stand w-runde-stand', 'mix-stand', '');
    const plaetze = {}, reihe = el('div', 'w-runde-plaetze');
    for (const name of PLAETZE) {
      const b = el('button', 'w-runde-platz w-mix-platz', `mix-platz-${name}`);
      b.type = 'button'; b._sig = null; b.disabled = true; b.setAttribute('aria-pressed', 'false'); b.title = `${name} (key ${PLAETZE.indexOf(name) + 1})`;
      b.addEventListener('click', () => { hoere(name, vergleichAn()); });
      plaetze[name] = b; reihe.append(b);
    }
    const knopfReihe = el('div', 'w-runde-knoepfe');
    const mach = (klasse, w, t, titel, f) => { const b = el('button', `w-analyse-weg ${klasse}`, w, t); b.type = 'button'; b.title = titel; b.addEventListener('click', f); return b; };
    const waehlenKnopf = mach('w-runde-waehlen', 'mix-waehlen', TEXT.waehlen, TEXT.waehlenTitel, () => { waehle(); });
    waehlenKnopf.disabled = true;
    const vergleich = mach('w-runde-vergleich', 'mix-vergleich', TEXT.vergleich, TEXT.vergleichTitel, () => { schalteVergleich(); });
    vergleich.setAttribute('aria-pressed', 'false'); vergleich.disabled = true;
    const klingt = el('span', 'w-runde-klingt', 'mix-klingt', '');
    knopfReihe.append(waehlenKnopf, vergleich, klingt);
    inhalt.append(stand, reihe, knopfReihe);
    wurzel.append(hinweis, inhalt);
    koerper.append(wurzel);
    ui = { wurzel, hinweis, inhalt, stand, plaetze, waehlen: waehlenKnopf, vergleich, klingt };
    // the window opens on the server's event while the owner listens: take the focus so keys 1 to 4 work at once, unless they are typing somewhere
    const fokus = globalThis.document?.activeElement?.tagName;
    if (fokus !== 'INPUT' && fokus !== 'TEXTAREA' && fokus !== 'SELECT') wurzel.focus?.({ preventScroll: true });
    wurzel.addEventListener('keydown', (e) => {
      const t = e.target?.tagName;
      if (t === 'SELECT' || t === 'INPUT' || t === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
      const i = ['1', '2', '3', '4'].indexOf(e.key);
      if (i >= 0) { e.preventDefault?.(); hoere(PLAETZE[i], vergleichAn()); }
      else if (e.key === 'c') { e.preventDefault?.(); schalteVergleich(); }
    });
    lies().then(planePoll);
    return {
      aktualisiere: () => {},
      zerstoere: () => {
        offen = false; gen += 1;
        clearTimeout(pollUhr); pollUhr = null;
        ui = null;
        if (lage !== null) ctx.holeJson('/proj/mix/ende', {});
        lage = null;
      },
    };
  }
  const oeffneFenster = () => ctx.fenster.oeffne({ id: FENSTER_ID, titel: TEXT.titel, untertitel: '', art: FENSTER_ID, pruefe: () => !!st.projekt, bauen });
  knopf.addEventListener('click', () => { if (st.projekt) oeffneFenster(); });
  ctx.beimProjekt.push((p) => { knopf.disabled = !p; });
  // PD13: the server announces a round (start and end); a started round opens the window, an event while it is open reads the state at once
  ctx.beimEreignis.push((a, f) => {
    if (a !== 'mix_runde') return;
    if (offen) { lies(); return; }
    if (st.projekt && f && Number.isFinite(f.runde) && f.zustand !== 'ende') oeffneFenster();
  });
  globalThis.addEventListener?.('pagehide', () => {
    if (!offen || lage === null) return;
    try {
      if (typeof navigator.sendBeacon === 'function') navigator.sendBeacon('/proj/mix/ende', new Blob(['{}'], { type: 'application/json' }));
      else fetch('/proj/mix/ende', { method: 'POST', body: '{}', keepalive: true, headers: { 'content-type': 'application/json' } });
    } catch { /* the idle end of the server closes the round */ }
  });
  knopf.disabled = !st.projekt;
}
