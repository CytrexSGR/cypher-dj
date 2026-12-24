// The state of the rack of one stream, shared by the large view and the compact deck (one store per stream: a pick in one shows in the other).
// It holds the answer of GET /rack/zustand, the selected pad, the page, the peaks and the global kit names, and does every request. The views only draw
// it (`abonniere`) and call its verbs; they tell it that they are on screen with `brauche()` (called by the 250 ms follow-up of the Strudel view), and
// it asks the page server at most once per second then, so a hidden view costs nothing.
import { melde } from '../page_state.js';
import { rackApi } from './rack_api.js';
import { meldeKitGeaendert } from './rack_storage.js';
import { PAD_ANSPIELEN_KERN, SEITE_PADS, seitenZahl, seiteVonNote, seitenZellen, ersteFreieNote, zielMitKit, schnellKits, zustandSig, einstellKoerper, padsOrt } from './rack_model.js';

const FRISCH_MS = 900;       // at most one GET /rack/zustand per ~second while a view is on screen
const BRAUCHT_MS = 2000;     // a view that has not asked for this long is off screen
const RUHE_MS = 1000;        // a pad parameter changed this recently is an edit under way: a pad hit does not move the selection
const MERKER = 'djk-rack-kits';
const speicher = new Map();
let fokusLage = null;        // where the controller pads are (GET /controller/fokus, then the `controller_fokus` events)
let fokusGefragt = false;

// an open field or a control in the hand, inside a rack view
function inDerHand() {
  const d = globalThis.document;
  if (d?.querySelector?.('.rack .gegriffen, .rack-kompakt .gegriffen')) return true;
  const a = d?.activeElement;
  return !!a?.matches?.('input, textarea, select') && !!a.closest('.rack, .rack-kompakt');
}

// The page events of /strom (stream.js hands every one on as `djk:ereignis`): a pad hit of the core and the controller focus arrive by push, no poll.
globalThis.window?.addEventListener?.('djk:ereignis', (e) => {
  const { a, f } = e.detail ?? {};
  if (a === 'rack_pad') speicher.get(f?.strom)?.schlag(f.note);
  else if (a === 'controller_fokus') { fokusLage = f; for (const s of speicher.values()) s.neuZeichnen(); }
  else if (a === 'stand') fokusGefragt = false;   // the event stream (re)connected: the focus may have changed meanwhile
});

const lies = () => { try { const j = JSON.parse(localStorage.getItem(MERKER) ?? '[]'); return Array.isArray(j) ? j.filter((x) => typeof x === 'string') : []; } catch { return []; } };
const merke = (kit) => { try { localStorage.setItem(MERKER, JSON.stringify([kit, ...lies().filter((x) => x !== kit)].slice(0, 8))); } catch { /* a private window: the chips just do not remember */ } };

/** The store of stream `strom` (made on first use). */
export function rackSpeicher(strom) {
  if (!speicher.has(strom)) speicher.set(strom, neuerSpeicher(strom));
  return speicher.get(strom);
}

function neuerSpeicher(strom) {
  const hoerer = new Set();
  const wellen = new Map();     // `${kit}|${note}|${hash}` -> { min, max } | 'laedt' | 'fehler'
  const s = {
    strom, z: null, auswahl: null, seite: 0, fehler: '', kits: null, anspielZeit: null,
    offen: 0,                   // pad edits that are not answered yet: the poll does not overwrite the values then
  };
  let sig = '', letztes = 0, braucht = 0, imFlug = false, kitsGefragt = 0, bearbeitet = 0;
  // `gewollt`: the player picked a pad since the page opened (a click, an accepted controller hit, a learned pad knob). `leer`: the empty cell he picked, if the pick is one.
  let gewollt = false, leer = null;
  const schlagHoerer = new Set();
  // The selected pad is shared with the page server (W1-F): the learned pad knobs act on it, and a learned PAD knob moves it. `auswahlServer` is the last pad the server
  // was told or told us; a state is followed only when it names another pad and no tell of ours is under way (nor started after that poll did).
  let auswahlServer, auswahlFlug = 0, auswahlFolge = 0;
  const melden = () => { for (const f of hoerer) { try { f(s); } catch (e) { console.error(e); } } };
  s.abonniere = (f) => { hoerer.add(f); return () => hoerer.delete(f); };

  s.neuZeichnen = () => melden();
  /** `f(note)` on every pad hit of the core, before any redraw: the views light the cell. */
  s.beiSchlag = (f) => { schlagHoerer.add(f); return () => schlagHoerer.delete(f); };
  /** A pad hit of a controller: light it, and select it unless a value is being edited (the selection is what the knobs act on). The server is told it is a hit and
   *  answers with the pad that is selected then (the pad of a turning learned knob stays). Only an answer that names the hit pad moves the marking and counts as a
   *  pick, so it never jumps and back and RESAMPLE never aims at a pad nobody chose. */
  s.schlag = (note) => {
    if (!s.pad(note)) return;
    for (const f of schlagHoerer) f(note);
    if (s.offen > 0 || Date.now() - bearbeitet < RUHE_MS || inDerHand()) return;
    const folge = (auswahlFolge += 1);
    auswahlFlug += 1;
    rackApi.auswahl(strom, note, { treffer: true }).then((r) => {
      auswahlFlug -= 1;
      // a later pick or hit decides; a pick of the learned pad knob that the answer names arrives with the state
      if (folge !== auswahlFolge || !r.ok || r.j.note !== note || !s.pad(note)) return;
      auswahlServer = note;
      gewollt = true; leer = null;
      s.auswahl = note;
      melden();
    });
  };
  s.padsOrt = () => padsOrt(fokusLage, strom);

  s.pad = (note) => s.z?.pads?.find((p) => p.note === note) ?? null;
  s.gewaehlt = () => s.pad(s.auswahl);
  /** The note RESAMPLE records onto: the pad or empty cell the player picked; without a pick the first free cell, so no sounding pad is replaced unasked; with a
   *  full kit the selected pad. */
  s.resampleZiel = () => (gewollt ? s.auswahl : ersteFreieNote(s.z?.pads) ?? s.auswahl);
  s.seitenZahl = (pro = SEITE_PADS) => seitenZahl(s.z?.pads ?? [], pro);
  s.zellen = (pro = SEITE_PADS, seite = s.seite) => seitenZellen(s.z?.pads ?? [], seite, pro);
  s.schnell = () => schnellKits(s.z?.teile?.[0] ?? '', lies(), s.kits ?? []);

  // a picked empty cell is told as one, so the learned knobs write nothing. A click is told even when the server should hold the pad.
  const meldeAuswahl = (klick = false) => {
    const note = s.auswahl, leereZelle = note !== null && note === leer;
    if ((!leereZelle && !s.pad(note)) || (!klick && note === auswahlServer)) return;
    auswahlServer = note; auswahlFlug += 1; auswahlFolge += 1;
    rackApi.auswahl(strom, note, { leer: leereZelle }).then(() => { auswahlFlug -= 1; });
  };
  const folgeAuswahl = (z, folge) => {
    const n = z.auswahl;
    if (typeof n !== 'number' || auswahlFlug > 0 || folge !== auswahlFolge || n === auswahlServer) return;
    auswahlServer = n;
    if (n !== s.auswahl && s.pad(n)) { s.auswahl = n; gewollt = true; leer = null; s.zeigeAuswahl(); melden(); }
  };

  /** The state arrived: a changed one is kept, the selection and the page stay valid. */
  function uebernehme(z) {
    const neu = zustandSig(z);
    s.fehler = '';
    if (neu === sig) return;
    sig = neu;
    if (s.z && s.z.kit !== z.kit) { gewollt = false; leer = null; }   // another kit: the pick meant a pad of the old one
    s.z = z;
    if (leer !== null && s.pad(leer)) leer = null;   // the empty cell got a sound
    if (!s.pad(s.auswahl) && (leer === null || s.auswahl !== leer)) {   // a load of the page: the pad the server holds (the learned knobs act on it) stays selected; without one the first pad
      const vomServer = s.pad(z.auswahl) ? z.auswahl : null;
      if (vomServer !== null) auswahlServer = vomServer;
      s.auswahl = vomServer ?? s.zellen()[0]?.pad?.note ?? z.pads?.[0]?.note ?? null;
      if (vomServer !== null) s.zeigeAuswahl();
    }
    s.seite = Math.min(s.seite, s.seitenZahl() - 1);
    meldeAuswahl();
    melden();
  }
  s.hole = async () => {
    if (imFlug) return;
    imFlug = true; letztes = Date.now();
    const folge = auswahlFolge;
    const r = await rackApi.zustand(strom);
    imFlug = false;
    if (r.ok && Array.isArray(r.j?.pads)) { if (s.offen === 0) { uebernehme(r.j); folgeAuswahl(r.j, folge); } return; }
    const text = r.j?.text ?? r.j?.fehler ?? `no answer (${r.code})`;
    if (text !== s.fehler) { s.fehler = text; melden(); }
  };
  /** A view is on screen: the first call (and then every second) refreshes the state; the global kit names are asked when a menu needs them. */
  s.brauche = () => {
    const jetzt = Date.now();
    braucht = jetzt;
    if (jetzt - letztes > FRISCH_MS) s.hole();
    if (strom === 1 && !fokusGefragt) {
      fokusGefragt = true;
      rackApi.fokus().then((r) => { if (r.ok && Array.isArray(r.j?.pads)) { fokusLage = r.j; melden(); } });
    }
    if (!s.kits && jetzt - kitsGefragt > 10000) {
      kitsGefragt = jetzt;
      rackApi.kits().then((r) => { if (r.ok && Array.isArray(r.j?.kits)) { s.kits = r.j.kits.filter((k) => k?.quelle === 'global').map((k) => k.name); melden(); } });
    }
  };
  s.sichtbar = () => Date.now() - braucht < BRAUCHT_MS;

  /** A pick of the player: a pad, or an empty cell (the note of it) as the target of RESAMPLE. */
  s.waehlePad = (note) => {
    gewollt = true;
    leer = s.pad(note) ? null : note;
    auswahlFolge += 1;   // a click wins over a hit that is still under way
    s.auswahl = note;
    meldeAuswahl(true);
    melden();
  };
  s.waehleSeite = (n) => {
    const i = Math.max(0, Math.min(s.seitenZahl() - 1, n));
    if (i !== s.seite) { s.seite = i; melden(); }
  };
  /** The page of the selected pad comes into view (a kit pick, the first load). */
  s.zeigeAuswahl = () => { if (s.auswahl !== null) s.seite = seiteVonNote(s.z?.pads ?? [], s.auswahl); };

  // ---- sound ----------------------------------------------------------------------------------------------------------------------------------------
  /** Hear a pad: R1 through POST /kits/vorhoeren, from wave 2 through POST /rack/anspielen (PAD_ANSPIELEN_KERN). The click-to-answer time of the request is s.anspielZeit (ms). */
  s.spiele = async (note, vel = 100) => {
    if (!s.z) return;
    const t0 = performance.now();
    const r = await (PAD_ANSPIELEN_KERN ? rackApi.anspielen(strom, note, vel) : rackApi.vorhoeren(s.z, note));
    s.anspielZeit = Math.round(performance.now() - t0);
    if (!r.ok) melde(`Pad not played: ${r.j?.text ?? r.j?.fehler ?? r.code}`, true);
  };

  // ---- edits -----------------------------------------------------------------------------------------------------------------------------------------
  /** Sets the parameter of `body` (the body of POST /rack/pad_einstellen) on the pad in the local copy at once, so the next draw already shows it. */
  function lokal(note, koerper) {
    const p = s.pad(note);
    if (!p) return;
    const params = { ...p.params };
    for (const [k, v] of Object.entries(koerper)) {
      if (k === 'note' || k === 'strom') continue;
      if (v === null) delete params[k]; else params[k] = v;
    }
    p.params = params;
    sig = zustandSig(s.z);
  }
  /** POST /rack/pad_einstellen for one key of a pad (`wert` null removes it). The answer holds all parameters of the pad. */
  s.stelleEin = async (note, koerper) => {
    if (!s.pad(note)) { melden(); return false; }   // an empty cell has no parameters: the chips fall back
    lokal(note, koerper);
    bearbeitet = Date.now();
    s.offen += 1;
    const r = await rackApi.padEinstellen({ ...koerper, strom, note });
    s.offen -= 1;
    if (!r.ok) { melde(`Pad not changed: ${r.j?.text ?? r.j?.fehler ?? r.code}`, true); await s.hole(); return false; }
    const p = s.pad(note);
    if (p && s.offen === 0 && r.j?.params) { p.params = r.j.params; }
    if (s.z) s.z.rueckgaengig = Math.min(50, (s.z.rueckgaengig ?? 0) + 1);
    sig = zustandSig(s.z);
    melden();
    return true;
  };
  s.stelleKnopf = (note, def, k) => s.stelleEin(note, einstellKoerper(def, strom, note, k));
  s.rueckgaengig = async () => {
    const r = await rackApi.rueckgaengig(strom);
    if (!r.ok) melde(`Nothing to undo: ${r.j?.text ?? r.j?.fehler ?? r.code}`, true);
    letztes = 0; imFlug = false;
    s.offen = 0;
    await s.hole();
  };
  /** Picks the base kit; the additional kits of the target stay (`techno+rec` -> `battery+rec`). */
  s.waehleKit = async (kit) => {
    const ziel = zielMitKit(s.z?.kit ?? '', kit);
    const r = await rackApi.kitWaehlen(strom, ziel);
    if (!r.ok) { melde(`Kit not changed: ${r.j?.text ?? r.j?.fehler ?? r.code}`, true); return false; }
    merke(kit);
    s.auswahl = null; s.seite = 0; sig = ''; letztes = 0; imFlug = false; auswahlServer = undefined; gewollt = false; leer = null;
    await s.hole();
    s.zeigeAuswahl();
    melden();
    meldeKitGeaendert({ strom, kit: r.j?.kit ?? ziel });   // the sound chips of the large view follow
    return true;
  };

  // ---- peaks -----------------------------------------------------------------------------------------------------------------------------------------
  /** The peaks of a pad: { min, max } when known, else null and the request starts (asked once per sound, again when its hash changes). */
  s.welle = (pad) => {
    if (!pad || !s.z) return null;
    const schluessel = `${s.z.kit}|${pad.note}|${pad.welle}`;
    const bekannt = wellen.get(schluessel);
    if (bekannt === undefined) {
      wellen.set(schluessel, 'laedt');
      rackApi.welle(s.z, pad.note).then((r) => {
        wellen.set(schluessel, r.ok && Array.isArray(r.j?.min) ? { min: r.j.min, max: r.j.max } : 'fehler');
        melden();
      });
      return null;
    }
    return typeof bekannt === 'object' ? bekannt : null;
  };
  return s;
}
