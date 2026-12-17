// The state of the rack of one stream, shared by the large view and the compact deck (one store per stream: a pick in one shows in the other).
// It holds the answer of GET /rack/zustand, the selected pad, the page, the peaks and the global kit names, and does every request. The views only draw
// it (`abonniere`) and call its verbs; they tell it that they are on screen with `brauche()` (called by the 250 ms follow-up of the Strudel view), and
// it asks the page server at most once per second then, so a hidden view costs nothing.
import { melde } from '../page_state.js';
import { rackApi } from './rack_api.js';
import { meldeKitGeaendert } from './rack_storage.js';
import { PAD_ANSPIELEN_KERN, SEITE_PADS, seitenZahl, seiteVonNote, seitenZellen, zielMitKit, schnellKits, zustandSig, einstellKoerper } from './rack_model.js';

const FRISCH_MS = 900;       // at most one GET /rack/zustand per ~second while a view is on screen
const BRAUCHT_MS = 2000;     // a view that has not asked for this long is off screen
const MERKER = 'djk-rack-kits';
const speicher = new Map();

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
  let sig = '', letztes = 0, braucht = 0, imFlug = false, kitsGefragt = 0;
  // The selected pad is shared with the page server (W1-F): the learned pad knobs act on it, and a learned PAD knob moves it. `auswahlServer` is the last pad the server
  // was told or told us; a state is followed only when it names another pad and no tell of ours is under way (nor started after that poll did).
  let auswahlServer, auswahlFlug = 0, auswahlFolge = 0;
  const melden = () => { for (const f of hoerer) { try { f(s); } catch (e) { console.error(e); } } };
  s.abonniere = (f) => { hoerer.add(f); return () => hoerer.delete(f); };

  s.pad = (note) => s.z?.pads?.find((p) => p.note === note) ?? null;
  s.gewaehlt = () => s.pad(s.auswahl);
  s.seitenZahl = (pro = SEITE_PADS) => seitenZahl(s.z?.pads ?? [], pro);
  s.zellen = (pro = SEITE_PADS, seite = s.seite) => seitenZellen(s.z?.pads ?? [], seite, pro);
  s.schnell = () => schnellKits(s.z?.teile?.[0] ?? '', lies(), s.kits ?? []);

  const meldeAuswahl = () => {
    const note = s.auswahl;
    if (note === null || note === auswahlServer) return;
    auswahlServer = note; auswahlFlug += 1; auswahlFolge += 1;
    rackApi.auswahl(strom, note).then(() => { auswahlFlug -= 1; });
  };
  const folgeAuswahl = (z, folge) => {
    const n = z.auswahl;
    if (typeof n !== 'number' || auswahlFlug > 0 || folge !== auswahlFolge || n === auswahlServer) return;
    auswahlServer = n;
    if (n !== s.auswahl && s.pad(n)) { s.auswahl = n; s.zeigeAuswahl(); melden(); }
  };

  /** The state arrived: a changed one is kept, the selection and the page stay valid. */
  function uebernehme(z) {
    const neu = zustandSig(z);
    s.fehler = '';
    if (neu === sig) return;
    sig = neu;
    s.z = z;
    if (!s.pad(s.auswahl)) {
      const erste = s.zellen()[0];
      s.auswahl = erste?.pad?.note ?? z.pads?.[0]?.note ?? null;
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
    if (!s.kits && jetzt - kitsGefragt > 10000) {
      kitsGefragt = jetzt;
      rackApi.kits().then((r) => { if (r.ok && Array.isArray(r.j?.kits)) { s.kits = r.j.kits.filter((k) => k?.quelle === 'global').map((k) => k.name); melden(); } });
    }
  };
  s.sichtbar = () => Date.now() - braucht < BRAUCHT_MS;

  s.waehlePad = (note) => { if (s.auswahl === note) return; s.auswahl = note; meldeAuswahl(); melden(); };
  s.waehleSeite = (n) => {
    const i = Math.max(0, Math.min(s.seitenZahl() - 1, n));
    if (i !== s.seite) { s.seite = i; melden(); }
  };
  /** The page of the selected pad comes into view (a kit pick, the first load). */
  s.zeigeAuswahl = () => { if (s.auswahl !== null) s.seite = seiteVonNote(s.z?.pads ?? [], s.auswahl); };

  // ---- sound ----------------------------------------------------------------------------------------------------------------------------------------
  /** Hear a pad: R1 through POST /kits/vorhoeren, from wave 2 through POST /rack/anspielen (PAD_ANSPIELEN_KERN). The click-to-answer time of the request is s.anspielZeit (ms). */
  s.spiele = async (note) => {
    if (!s.z) return;
    const t0 = performance.now();
    const r = await (PAD_ANSPIELEN_KERN ? rackApi.anspielen(strom, note) : rackApi.vorhoeren(s.z, note));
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
    lokal(note, koerper);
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
    s.auswahl = null; s.seite = 0; sig = ''; letztes = 0; imFlug = false; auswahlServer = undefined;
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
