// STUDIO jam (package C1): the pattern field of the selected track, its status line and the STEP / STRUDEL chip of every track row.
// The field shows for the selected track when its source is STRUDEL, and greyed and read-only when the track is STEP but keeps its text as origin.
// Ctrl+Enter sends the text to POST /proj/jam/muster; the server answers with the bar the change lands on, the project change itself arrives
// through the usual project stream. An evaluation error leaves the old pattern playing and the typed text in the field. UI texts English.
import { nurJuengste } from '../production/load.js';
import { JAM_TEXT, jamQuelle, jamClip, statusZeile, musterKoerper, zurueckTakt, zurueckAntwort, kopfText, ruheText, naechsterName, szenenAnzeige, fehlerMeldung, takeZeile } from './jam_logic.js';

const fehlerText = (r) => ({ fehler: r.j?.fehler ?? 'fehler', text: r.j?.text ?? String(r.j?.fehler ?? r.status), ...(r.j?.detail ? { detail: r.j.detail } : {}) });

export function bindeJam(ctx) {
  const { st, $ } = ctx;
  const host = $('jam-feld');
  // The bar under the top bar: TAKE n BAR m and the scene row, one line high, hidden without a module.
  const leiste = document.createElement('div');
  leiste.className = 'w-jamleiste'; leiste.setAttribute('data-w', 'jam-leiste'); leiste.hidden = true;
  const kopfEl = document.createElement('span');   // TAKE n · BAR m (no TO PRODUCTION button in stage 1)
  kopfEl.className = 'w-jamkopf'; kopfEl.setAttribute('data-w', 'jam-kopf'); kopfEl.setAttribute('role', 'status');
  const szenenEl = document.createElement('span');
  szenenEl.className = 'w-jamszenen'; szenenEl.setAttribute('data-w', 'jam-szenen'); szenenEl.setAttribute('role', 'group'); szenenEl.setAttribute('aria-label', 'Scenes');
  const produktionEl = document.createElement('button');   // TO PRODUCTION: right in the bar, does not scroll out
  produktionEl.type = 'button'; produktionEl.className = 'w-jamproduktion tb tb-bereich'; produktionEl.setAttribute('data-w', 'jam-produktion');
  produktionEl.setAttribute('title', JAM_TEXT.produktionTitel); produktionEl.textContent = JAM_TEXT.produktion;
  leiste.append(kopfEl, szenenEl, produktionEl);
  $('kopf').after(leiste);
  let kopfStand = null;          // {laeuft, take, takt} from the last lage and the bar events
  const zeigeKopf = () => { kopfEl.textContent = kopfText(kopfStand); };
  const ruhen = new Map();       // track id -> {ruht, takt_ab} of a REST this page sent and that has not landed
  const wartend = new Map();     // scene name -> {takt, spuren} of a launch this page sent and that has not landed
  const startend = new Set();    // scene names whose launch is sent and not answered yet (they blink without a bar)
  const laufend = new Set();     // requests in flight, one per key (a second one meanwhile is not sent)
  async function einmal(key, f) {
    if (laufend.has(key)) return undefined;
    laufend.add(key);
    try { return await f(); } finally { laufend.delete(key); }
  }
  host.innerHTML = `<h3 class="w-titel" data-w="jam-titel">${JAM_TEXT.titel}</h3>`
    + `<textarea class="w-jamtext" data-w="jam-text" spellcheck="false" autocomplete="off" placeholder='${JAM_TEXT.platz}' aria-label="Pattern text (${JAM_TEXT.senden})"></textarea>`
    + `<p class="w-jamstatus" data-w="jam-status" role="status"></p>`;
  const text = $('jam-text'), status = $('jam-status');
  ctx.jamLage = null;
  const antworten = new Map();   // track id -> last answer of the muster route (or its error)
  const entwurf = new Map();     // track id -> typed text that no send has answered 200 yet (survives track switch, chip, reload and an error)
  const gesendet = new Map();    // track id -> {code, basis}: the text sent with 200 until the project text moves off `basis`
  const codeSicht = new Map();   // track id -> the project text last seen (an old error goes when a track gets a new text)
  const offen = new Set();       // tracks the person switched to STRUDEL without a text yet
  const nachHand = new Set();    // tracks switched to STEP whose project change has not arrived yet
  let gezeigt = null;            // {id, code, grau}: the track the field shows and the text the page itself last put in it
  let slugBekannt = null;

  const aktuell = (id) => (st.projekt?.spuren ?? []).find((s) => s.id === id) ?? null;
  const lageVon = (id) => ctx.jamLage?.spuren?.find((s) => s.spur_id === id) ?? null;
  const projektText = (spur) => jamClip(spur)?.muster?.code ?? '';
  // what the field does for a track: 'strudel' (editable), 'grau' (STEP with the text as origin, read-only) or null (hidden)
  function feldArt(spur) {
    if (!spur) return null;
    const q = jamQuelle(spur);
    if (nachHand.has(spur.id) && q === 'strudel') return 'grau';
    if (offen.has(spur.id)) return 'strudel';
    if (q === 'strudel') return 'strudel';
    return jamClip(spur)?.muster?.hand ? 'grau' : null;
  }
  // What the person typed into the field since the page last put a text there becomes the draft of that track.
  const tippt = () => !!gezeigt && !gezeigt.grau && document.activeElement === text && text.value !== gezeigt.code;   // the person is typing: nothing replaces it
  function merkeEntwurf() {
    if (!gezeigt || gezeigt.grau) return;
    const t = tippt();
    if (text.value !== gezeigt.code) { entwurf.set(gezeigt.id, text.value); gezeigt.code = text.value; }
    const s = aktuell(gezeigt.id);
    if (!t && s && entwurf.get(gezeigt.id) === projektText(s) && !offen.has(gezeigt.id) && !gesendet.has(gezeigt.id)) entwurf.delete(gezeigt.id);   // typed back to the project text
  }
  // a sent text stops being shown: when `alsEntwurf` it goes back to the draft (a discarded text is typed and not sent again)
  function gesendetFaellt(id, alsEntwurf) {
    const g = gesendet.get(id);
    if (!g) return;
    gesendet.delete(id);
    const s = aktuell(id);
    if (alsEntwurf && s && g.code !== projektText(s) && !entwurf.has(id)) entwurf.set(id, g.code);
  }
  // the text the field should show for a track without a draft: what was just sent while the project has not moved, else the project text
  function ohneEntwurf(spur) {
    const g = gesendet.get(spur.id), code = projektText(spur);
    if (g && g.basis === code) return g.code;
    gesendet.delete(spur.id);
    return code;
  }

  function zeichne() {
    merkeEntwurf();   // also keeps what is being typed (the draft is then what the field shows)
    const spur = aktuell(st.wahl);
    const art = st.projekt ? feldArt(spur) : null;
    host.hidden = art === null;
    ctx.wurzel.classList.toggle('ohne-jam', art === null);
    ctx.wurzel.classList.toggle('ohne-leiste', !st.projekt);
    leiste.hidden = !st.projekt;
    if (art === null) { gezeigt = null; return; }
    host.classList.toggle('grau', art === 'grau');
    if (art === 'grau') text.setAttribute('readonly', ''); else text.removeAttribute('readonly');
    const soll = art === 'grau' ? projektText(spur) : (entwurf.has(spur.id) ? entwurf.get(spur.id) : ohneEntwurf(spur));
    if (text.value !== soll) text.value = soll;
    gezeigt = { id: spur.id, code: soll, grau: art === 'grau' };
    const z = statusZeile(lageVon(spur.id), antworten.get(spur.id) ?? null);
    const unsent = art !== 'grau' && entwurf.has(spur.id) && z.art !== 'fehler';
    status.textContent = art === 'grau' ? JAM_TEXT.schreibgeschuetzt : (unsent ? `${z.text} · ${JAM_TEXT.ungesendet}` : z.text);
    for (const a of ['spielt', 'wartet', 'fehler']) status.classList.toggle(a, art !== 'grau' && z.art === a);
  }

  const holeLage = nurJuengste(() => ctx.holeGet('/proj/jam'));
  let juengsteLese = null;
  function leseLage() {
    const p = leseLage1();
    juengsteLese = p;
    return p;
  }
  async function leseLage1() {
    if (!st.projekt) { ctx.jamLage = null; kopfStand = null; zeichne(); zeigeKopf(); zeigeSzenen(); return null; }
    if (!st.sichtbar) return ctx.jamLage;
    const a = await holeLage();
    if (!a.gilt) return juengsteLese;   // a newer read is on its way and wins: the caller gets its result
    const r = a.r;
    ctx.jamLage = r.status === 200 && r.j && !r.j.fehler ? r.j : null;
    for (const id of [...gesendet.keys()]) if (lageVon(id)?.ausstehend?.art !== 'muster') gesendetFaellt(id, false);   // nothing of it waits any more
    if (ctx.jamLage) kopfStand = { laeuft: ctx.jamLage.laeuft, take: ctx.jamLage.take, takt: ctx.jamLage.takt };
    zeichne(); zeigeKopf(); zeigeAlleRuhe(); zeigeSzenen();
    return ctx.jamLage;
  }

  const sende = () => {
    const spur = aktuell(st.wahl);
    if (!spur || feldArt(spur) !== 'strudel') return undefined;
    return einmal(`muster:${spur.id}`, async () => {
      merkeEntwurf();
      const id = spur.id, code = text.value, basis = projektText(spur);
      let r = await ctx.holeJson('/proj/jam/muster', musterKoerper(id, code, false));
      if (r.status === 409 && r.j?.fehler === 'handarbeit_vorhanden') {
        if (!(await ctx.frage(JAM_TEXT.fragen))) return;
        r = await ctx.holeJson('/proj/jam/muster', musterKoerper(id, code, true));
      }
      if (r.status === 200) {
        antworten.set(id, r.j); gesendet.set(id, { code, basis });
        merkeEntwurf();
        if (entwurf.get(id) === code) entwurf.delete(id);   // typed on meanwhile: that stays a draft
      } else antworten.set(id, fehlerText(r));
      zeichne();
      if (r.status === 200) leseLage();
    });
  };

  text.addEventListener('input', () => merkeEntwurf());
  text.addEventListener('keydown', (e) => {
    e.stopPropagation?.();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault?.(); if (!e.repeat) sende(); }
    if (e.key === 'Tab' && text.setRangeText) { e.preventDefault?.(); text.setRangeText('  ', text.selectionStart, text.selectionEnd, 'end'); }
  });

  function zeigeRuhe(z, spur) {
    const ruht = jamClip(spur)?.ruht === true, offenR = ruheAusstehend(spur.id, ruht);
    z.textContent = offenR ? JAM_TEXT.szeneWartet(offenR.takt_ab) : JAM_TEXT.ruhe;
    z.setAttribute('title', offenR ? ruheText(offenR.ruht, offenR.takt_ab) : JAM_TEXT.ruheTitel);
    z.setAttribute('aria-pressed', ruht ? 'true' : 'false');
  }
  function zeigeAlleRuhe() {
    for (const r of ctx.wurzel.querySelectorAll('[data-w="spur"]')) {
      const z = r.querySelector('[data-w="spur-ruhe"]'), s = aktuell(r.getAttribute('data-spur-id'));
      if (z && s) zeigeRuhe(z, s);
    }
  }
  // A pending REST of a track: what this page sent and has not seen land, else what the lage says (`ruht` names the direction; without it the clip is flipped).
  function ruheAusstehend(id, ruht) {
    const l = ruhen.get(id);
    if (l) return l;
    const a = lageVon(id)?.ausstehend;
    return a?.art === 'ruhe' ? { ruht: typeof a.ruht === 'boolean' ? a.ruht : !ruht, takt_ab: a.takt_ab } : null;
  }
  const jamRuhe = (spur) => einmal(`ruhe:${spur?.id}`, async () => {
    const s = aktuell(spur?.id);
    if (!s) return;
    const jetzt = ruheAusstehend(s.id, jamClip(s)?.ruht === true)?.ruht ?? (jamClip(s)?.ruht === true);
    const r = await ctx.holeJson('/proj/jam/ruhe', { spur_id: s.id, ruht: !jetzt });
    if (r.status !== 200) { ctx.melde(fehlerMeldung(fehlerText(r)), true); return; }
    if (r.j?.sofort !== true && typeof r.j?.takt_ab === 'number') ruhen.set(s.id, { ruht: !jetzt, takt_ab: r.j.takt_ab }); else ruhen.delete(s.id);
    zeigeAlleRuhe();
    leseLage();
  });
  ctx.jamRuhe = jamRuhe;

  // The chip: STEP when the notes are the source, STRUDEL when the text is. A click switches.
  const jamQuelleWechsel = (spur) => einmal(`quelle:${spur?.id}`, async () => {
    const s = aktuell(spur?.id);
    if (!s) return;
    merkeEntwurf();
    if (jamQuelle(s) === 'strudel') {
      const r = await ctx.holeJson('/proj/jam/quelle', { spur_id: s.id, quelle: 'hand' });
      if (r.status !== 200) { ctx.melde(fehlerMeldung(fehlerText(r)), true); return; }
      offen.delete(s.id); nachHand.add(s.id); antworten.delete(s.id);
    } else offen.add(s.id);
    if (st.wahl !== s.id) ctx.waehle(s.id);
    zeichne();
    if (offen.has(s.id)) text.focus?.();
  });
  ctx.jamQuelleWechsel = jamQuelleWechsel;

  // ----- the scene row -----
  const szenen = () => ctx.jamLage?.szenen ?? [];
  async function szeneSenden(koerper) {
    const r = await ctx.holeJson('/proj/jam/szene', koerper);
    if (r.status !== 200) ctx.melde(fehlerMeldung(fehlerText(r)), true);
    return r;
  }
  const szeneStarten = (name) => einmal(`szene:${name}`, async () => {
    startend.add(name); zeigeSzenen();
    let r;
    try { r = await szeneSenden({ aktion: 'starten', name }); } finally { startend.delete(name); }
    if (r.status !== 200) { zeigeSzenen(); return; }
    if (r.j?.sofort !== true && typeof r.j?.takt_ab === 'number') wartend.set(name, { takt: r.j.takt_ab, spuren: Array.isArray(r.j.spuren) ? r.j.spuren : [] }); else wartend.delete(name);
    zeigeSzenen();
    leseLage();
  });
  const szeneSichern = (name) => einmal(`szene:${name}`, async () => { const r = await szeneSenden({ aktion: 'sichern', name }); if (r.status === 200) leseLage(); });
  let feldOffen = false, nachzeichnen = false;   // while the rename field is open the row is not rebuilt
  function umbenennen(name) {
    const b = [...szenenEl.querySelectorAll('[data-w="jam-szene"]')].find((k) => k.getAttribute('data-name') === name);   // a NodeList has no find
    if (!b || feldOffen) return;
    const f = document.createElement('input');
    f.type = 'text'; f.className = 'w-szenenname'; f.setAttribute('data-w', 'jam-szene-name'); f.setAttribute('maxlength', '32'); f.setAttribute('aria-label', 'Scene name');
    f.value = name;
    // the button comes back in the place of the field (a click-away keeps the rest of the row); a redraw that waited follows
    const zu = () => { if (!feldOffen) return false; feldOffen = false; szenenEl.insertBefore(b, f); f.remove(); if (nachzeichnen) zeigeSzenen(); return true; };
    f.addEventListener('keydown', async (e) => {
      e.stopPropagation?.();
      if (e.key === 'Escape') { e.preventDefault?.(); zu(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault?.();
      const neu = f.value.trim();
      if (!zu() || !neu || neu === name) return;
      const r = await einmal(`szene:${name}`, () => szeneSenden({ aktion: 'umbenennen', name, neu }));
      if (r?.status === 200) leseLage();
    });
    f.addEventListener('blur', () => zu());
    szenenEl.insertBefore(f, b); b.remove();
    feldOffen = true;   // only now: the field hangs in the row
    f.focus?.();
  }
  async function szeneLoeschen(name) {
    if (!szenen().some((s) => s.name === name)) return;
    if (!(await ctx.frage(JAM_TEXT.szeneLoeschen(name)))) return;
    const r = await einmal(`szene:${name}`, () => szeneSenden({ aktion: 'loeschen', name }));
    if (r?.status === 200) { wartend.delete(name); leseLage(); }
  }
  // the context menu of a scene: Rename, Delete
  let menue = null;
  const menueZu = () => { menue?.remove(); menue = null; };
  function zeigeMenue(s, e) {
    menueZu();
    const m = document.createElement('div');
    m.className = 'menue w-szenenmenue'; m.setAttribute('data-w', 'jam-szene-menue'); m.setAttribute('role', 'menu');
    m.style.left = `${e.clientX ?? 0}px`; m.style.top = `${e.clientY ?? 0}px`;
    const punkt = (w, t, f) => {
      const k = document.createElement('button');
      k.type = 'button'; k.className = 'menue-punkt'; k.setAttribute('data-w', w); k.setAttribute('role', 'menuitem'); k.textContent = t;
      k.addEventListener('click', () => { menueZu(); f(); });
      m.append(k);
    };
    const name = s.name;   // the menu keeps the name, not the button: the row may be rebuilt meanwhile
    punkt('jam-szene-umbenennen', JAM_TEXT.umbenennen, () => umbenennen(name));
    punkt('jam-szene-loeschen', JAM_TEXT.loeschen, () => szeneLoeschen(name));
    m.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') menueZu(); });
    ctx.wurzel.append(m);
    menue = m;
    m.querySelector('button')?.focus?.();
  }
  document.addEventListener?.('pointerdown', (e) => { if (menue && !menue.contains(e.target)) menueZu(); }, true);
  function szeneKnopf(s) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'w-szene'; b.setAttribute('data-w', 'jam-szene'); b.setAttribute('data-name', s.name); b.setAttribute('title', `${s.name} · ${JAM_TEXT.szeneTitel}`);
    const ab = typeof s.ausstehend_takt === 'number' ? s.ausstehend_takt : wartend.get(s.name)?.takt;
    const an = szenenAnzeige(s, ab, startend.has(s.name));
    const name = document.createElement('span'), abz = document.createElement('span');
    name.className = 'w-szene-name'; name.textContent = an.name;
    abz.className = 'w-szene-bar'; abz.textContent = an.bar;
    b.append(name, abz);
    b.classList.toggle('an', an.an);
    b.classList.toggle('wartet', an.wartet);
    b.setAttribute('aria-pressed', s.klingt === true ? 'true' : 'false');
    b.addEventListener('click', (e) => {
      if ((e.detail ?? 1) > 1) return;   // the repeat click of a double click does not launch again
      if (e.shiftKey) szeneSichern(s.name); else szeneStarten(s.name);
    });
    b.addEventListener('contextmenu', (e) => { e.preventDefault?.(); zeigeMenue(s, e); });
    return b;
  }
  function zeigeSzenen() {
    if (feldOffen) { nachzeichnen = true; return; }
    nachzeichnen = false;
    menueZu();   // a rebuilt row closes an open menu
    const liste = szenen();
    for (const n of [...wartend.keys()]) if (!liste.some((s) => s.name === n)) wartend.delete(n);
    const neu = document.createElement('button');
    neu.type = 'button'; neu.className = 'w-szene w-szene-neu'; neu.setAttribute('data-w', 'jam-szene-neu'); neu.textContent = '+'; neu.setAttribute('title', JAM_TEXT.szeneNeu);
    neu.disabled = naechsterName(liste) === null || !st.projekt || !ctx.jamLage;
    neu.addEventListener('click', () => einmal('plus', async () => {
      // `nur_neu`: the server refuses a name that exists. Then read again and try the next free name once, then report.
      let r = null;
      for (let versuch = 0; versuch < 2; versuch++) {
        const lage = await leseLage();   // the name comes from the fresh row
        const n = lage ? naechsterName(lage.szenen ?? []) : null;
        if (n === null) return;
        r = await ctx.holeJson('/proj/jam/szene', { aktion: 'sichern', name: n, nur_neu: true });
        if (!(r.status === 409 && r.j?.fehler === 'szene_vorhanden')) break;
      }
      if (r.status === 200) leseLage(); else ctx.melde(fehlerMeldung(fehlerText(r)), true);
    }));
    szenenEl.replaceChildren(...liste.map(szeneKnopf), neu);
  }
  zeigeSzenen();

  // ----- TO PRODUCTION: the list of the takes (a popover at the bar) -----
  // Read fresh at every opening; only a click, Escape or a click beside changes it: the bar ticks and scene events never rebuild it.
  let pop = null;   // {el, takes, szenen, wahl, baut: key|null, fertig: {slug, name}|null}
  const popZu = () => { pop?.el.remove(); pop = null; };
  function popKnopf(w, text, f, klasse = 'w-pop-knopf') {
    const k = document.createElement('button');
    k.type = 'button'; k.className = klasse; k.setAttribute('data-w', w); k.textContent = text;
    k.addEventListener('click', f);
    return k;
  }
  function popZeichne() {
    if (!pop) return;
    const kinder = [];
    if (pop.fertig) {
      const t = document.createElement('span');
      t.className = 'w-pop-text'; t.setAttribute('data-w', 'jam-produktion-fertig'); t.textContent = JAM_TEXT.fertig(pop.fertig.name);
      kinder.push(t, popKnopf('jam-produktion-oeffnen', JAM_TEXT.oeffnen, popOeffnen), popKnopf('jam-produktion-bleiben', JAM_TEXT.bleiben, popZu));
    } else {
      const zeile = (key, text, w, titel) => {
        const z = popKnopf(w, pop.baut === key ? JAM_TEXT.baut : text, () => popBauen(key), 'w-pop-zeile');
        if (titel) z.setAttribute('title', titel);
        z.classList.toggle('vor', pop.baut === null && key === pop.wahl);
        z.disabled = pop.baut !== null && pop.baut !== key;
        return z;
      };
      for (const t of [...pop.takes].reverse()) kinder.push(zeile(`take:${t.take}`, takeZeile(t), 'jam-produktion-zeile'));
      if (pop.takes.length === 0) { const t = document.createElement('span'); t.className = 'w-pop-text'; t.textContent = JAM_TEXT.keineTakes; kinder.push(t); }
      if (pop.szenen.length > 0) kinder.push(zeile('szenen', JAM_TEXT.ausSzenen, 'jam-produktion-szenen', JAM_TEXT.ausSzenenTitel));
      if (pop.takes.length > 0) kinder.push(pop.zurueck);
    }
    pop.el.replaceChildren(...kinder);
  }
  // BACK: the bar field and key under the take list (POST /proj/jam/zurueck); built once per opening so the typed bar survives a redraw
  function popZurueckBauen() {
    const z = document.createElement('div');
    z.className = 'w-pop-zurueck'; z.setAttribute('data-w', 'jam-zurueck');
    const l = document.createElement('label'); l.textContent = JAM_TEXT.zurueckLabel;
    const f = document.createElement('input');
    f.type = 'text'; f.setAttribute('inputmode', 'numeric'); f.setAttribute('data-w', 'jam-zurueck-takt'); f.setAttribute('aria-label', JAM_TEXT.zurueckZahl); f.setAttribute('placeholder', '1');
    const k = popKnopf('jam-zurueck-los', JAM_TEXT.zurueck, () => popZurueck(f), 'w-pop-knopf');
    k.setAttribute('title', JAM_TEXT.zurueckTitel);
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault?.(); popZurueck(f); } });
    z.append(l, f, k);
    return z;
  }
  const popZurueck = (feld) => einmal('zurueck', async () => {
    const takt = zurueckTakt(feld.value);
    if (takt === null) { ctx.melde(JAM_TEXT.zurueckZahl, true); return; }
    const r = await ctx.holeJson('/proj/jam/zurueck', { takt });
    if (r.status !== 200) { ctx.melde(fehlerMeldung(fehlerText(r)), true); return; }
    ctx.melde(zurueckAntwort(r.j));
    popZu();
  });
  const popBauen = (key) => einmal('produktion', async () => {
    if (!pop || pop.baut !== null) return;
    const mein = pop;
    mein.baut = key; popZeichne();
    const r = await ctx.holeJson('/proj/jam/produktion', key === 'szenen' ? { szenen: mein.szenen } : { take: Number(key.slice(5)) });
    mein.baut = null;
    if (r.status !== 200 || !r.j?.slug) {
      ctx.melde(fehlerMeldung(fehlerText(r)), true);
      if (pop === mein) popZeichne();
      return;
    }
    mein.fertig = { slug: r.j.slug, name: r.j.name ?? r.j.slug };
    if (pop === mein) popZeichne(); else ctx.melde(JAM_TEXT.fertig(mein.fertig.name));   // closed meanwhile: the draft exists, say so
  });
  async function popOeffnen() {
    const f = pop?.fertig;
    if (!f) return;
    if (await ctx.oeffneModul(f.slug)) { popZu(); ctx.zeigeProduktion?.(); }   // "no" at the question leaves the line standing; a draft is a production project: show that view
  }
  async function popOeffne() {
    const [t, l] = await Promise.all([ctx.holeGet('/proj/jam/takes'), leseLage()]);
    if (pop) return;   // a second click opened it meanwhile
    if (t.status !== 200 || !Array.isArray(t.j?.takes)) { ctx.melde(fehlerMeldung(fehlerText({ j: t.j, status: t.status })), true); return; }
    const el = document.createElement('div');
    el.className = 'w-jampop'; el.setAttribute('data-w', 'jam-produktion-liste'); el.setAttribute('role', 'menu');
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') popZu(); });
    const r = produktionEl.getBoundingClientRect?.() ?? { bottom: 32, right: 0 };
    el.style.top = `${Math.round(r.bottom + 4)}px`; el.style.right = `${Math.max(0, Math.round((globalThis.innerWidth ?? r.right) - r.right))}px`;
    const takes = t.j.takes, szenenNamen = (l?.szenen ?? ctx.jamLage?.szenen ?? []).map((s) => s.name);
    pop = { el, takes, szenen: szenenNamen, wahl: takes.length ? `take:${takes[takes.length - 1].take}` : (szenenNamen.length ? 'szenen' : null), baut: null, fertig: null, zurueck: null };
    pop.zurueck = popZurueckBauen();
    ctx.wurzel.append(el);
    popZeichne();
    el.querySelector('button')?.focus?.();
  }
  produktionEl.addEventListener('click', () => { if (pop) popZu(); else einmal('produktion-liste', popOeffne); });
  document.addEventListener?.('pointerdown', (e) => { if (pop && !pop.el.contains(e.target) && !produktionEl.contains(e.target)) popZu(); }, true);
  document.addEventListener?.('keydown', (e) => { if (pop && e.key === 'Escape') popZu(); });

  ctx.spurZeile.push((r, spur) => {
    let c = r.querySelector('[data-w="spur-quelle"]');
    if (!c) {
      c = document.createElement('button');
      c.type = 'button'; c.className = 'w-quellchip'; c.setAttribute('data-w', 'spur-quelle');
      c.addEventListener('click', (e) => { e.stopPropagation?.(); const s = aktuell(r.getAttribute('data-spur-id')); if (s) ctx.jamQuelleWechsel(s); });
      r.append(c);
    }
    let z = r.querySelector('[data-w="spur-ruhe"]');
    if (!z) {
      z = document.createElement('button');
      z.type = 'button'; z.className = 'w-ruhe'; z.setAttribute('data-w', 'spur-ruhe'); z.setAttribute('title', JAM_TEXT.ruheTitel);
      z.addEventListener('click', (e) => { e.stopPropagation?.(); const s = aktuell(r.getAttribute('data-spur-id')); if (s) ctx.jamRuhe(s); });
      r.append(z);
    }
    zeigeRuhe(z, spur);
    const strudel = jamQuelle(spur) === 'strudel';
    c.textContent = strudel ? JAM_TEXT.strudel : JAM_TEXT.step;
    c.setAttribute('aria-pressed', strudel ? 'true' : 'false');
    c.setAttribute('title', strudel ? JAM_TEXT.chipZuStep : JAM_TEXT.chipZuStrudel);
  });

  ctx.beimProjekt.push((p, wechsel) => {
    if (!p) { popZu(); ctx.jamLage = null; antworten.clear(); offen.clear(); nachHand.clear(); gezeigt = null; wartend.clear(); codeSicht.clear(); zeichne(); zeigeSzenen(); return; }
    if (st.slug !== slugBekannt) {   // another module: nothing of the old one stays
      slugBekannt = st.slug; entwurf.clear(); gesendet.clear(); codeSicht.clear(); antworten.clear(); offen.clear(); nachHand.clear(); wartend.clear(); gezeigt = null;
    } else if (wechsel) { antworten.clear(); offen.clear(); nachHand.clear(); wartend.clear(); }
    for (const id of [...entwurf.keys()]) if (!aktuell(id)) entwurf.delete(id);
    for (const id of [...gesendet.keys()]) if (!aktuell(id)) gesendet.delete(id);
    for (const id of [...offen]) if (jamQuelle(aktuell(id) ?? {}) === 'strudel') offen.delete(id);   // the project took the text
    for (const id of [...nachHand]) if (jamQuelle(aktuell(id) ?? {}) !== 'strudel') nachHand.delete(id);
    for (const [id, x] of [...ruhen]) if ((jamClip(aktuell(id) ?? {})?.ruht === true) === x.ruht) ruhen.delete(id);   // landed
    if (wechsel) ruhen.clear();
    for (const s of p.spuren ?? []) {   // a track that got a new text drops its old error, whoever wrote it
      const code = projektText(s);
      if (codeSicht.has(s.id) && codeSicht.get(s.id) !== code && antworten.get(s.id)?.fehler) antworten.delete(s.id);
      codeSicht.set(s.id, code);
    }
    zeichne(); zeigeAlleRuhe();
    leseLage();
  });
  ctx.beiWahl.push(() => zeichne());
  ctx.beimSichtwechsel.push((sichtbar) => { if (!sichtbar) popZu(); if (sichtbar && st.projekt) leseLage(); });
  ctx.beimEreignis.push((a, f) => {
    if (a === '/zustand/arr' && f?.status !== 2) { kopfStand = null; zeigeKopf(); }
    if (a !== 'jam' || !f) return;
    if (f.art === 'takt') { kopfStand = { laeuft: true, take: f.take, takt: f.takt }; zeigeKopf(); return; }
    if (f.art === 'geschaltet' || f.art === 'verworfen') {
      for (const [n, x] of [...wartend]) if (x.spuren.length === 0 || x.spuren.some((id) => (f.spur_ids ?? []).includes(id))) wartend.delete(n);   // its own tracks swapped
      for (const id of f.spur_ids ?? []) { ruhen.delete(id); gesendetFaellt(id, f.art === 'verworfen'); if (f.art === 'verworfen' && !antworten.get(id)?.fehler) antworten.delete(id); }
      zeigeAlleRuhe();
    }
    // what landed: the notes of the answer (ignored parts) stay, the "lands at" part goes
    if (f.art === 'geschaltet') for (const id of f.spur_ids ?? []) { const x = antworten.get(id); if (x && !x.fehler) antworten.set(id, { ohne_ziel: x.ohne_ziel ?? [], ohne_ziel_gruende: x.ohne_ziel_gruende }); }
    leseLage();   // 'ausstehend', 'geschaltet', 'verworfen' and 'szenen' (saved, deleted, renamed, undone) all re-read the lage
  });
}
