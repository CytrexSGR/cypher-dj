// Workbench MACHINE region (plan S6, P1, D1, D2, D3, D11): when the open module holds a machine, the region shows its frame (bank, PLAY/STOP, grid, FILL,
// PERFORM, track select) and the face of its type, the same code the DJ pop-up uses (maschine/frame.js, rb338.js, bar.js). The machine of a module is
// place 1 (D2): every write goes to /maschine/* with platz 1. The grid region (grid_view.js) switches to cell mode through ctx.zelle: the track list
// is the machine tracks, the 1..16 pattern row picks the slot, and every gesture is ONE whole-cell write (zelle_grid.js). Also here: the shelf action
// NEW MACHINE (ctx.neueMaschine: an element of the open module, a new module only when none is open) and TO DECK (the module's machine copied onto a place of the live container). UI texts English.
import { el } from '../page_state.js';
import { neueUhr, uhrMelde, beatJetzt } from '../loopdeck/model.js';
import { maschineAnsicht, laufEreignis, TYP_WORT } from '../maschine/model.js';
import { baueRahmen } from '../maschine/frame.js';
import { baueRbFace } from '../maschine/rb338.js';
import { baueTaktGehaeuse } from '../maschine/bar_gehaeuse.js';
import { baueLowlineGehaeuse } from '../maschine/lowline_gehaeuse.js';
import { rawlineGesicht } from '../maschine/rawline_gesicht.js';
import { neuerSchreiber, neuerLiveSender } from '../maschine/write.js';
import { oeffneLive } from '../live_module.js';
import { fokus } from '../controller_fokus.js';
import { maschinenFokus, spurDesPlatzes, meldeMaschine, merkeSpurId } from '../maschine/fokus_source.js';
import { PLAETZE } from '../module_after_seq.js';
import { clipAusZelle, zelleAusBefehlen } from './zelle_grid.js';
import { platzWort } from '../slots.js';

export const MASCHINE_TEXT = {
  titel: 'MACHINE',
  neu: (typ) => `NEW MACHINE ${TYP_WORT[typ] ?? typ}`,
  neuTitel: (typ, imModul = false) => (imModul ? `Adds an empty ${TYP_WORT[typ] ?? typ} machine to the open module`
    : `Makes a new module with an empty ${TYP_WORT[typ] ?? typ} machine`),
  neuZeile: (modulName) => (modulName ? `in ${modulName}` : 'new module'),
  ersetzeFrage: (modulName, alt, neu) => `Replace the ${TYP_WORT[alt] ?? alt} machine of "${modulName}" with a new ${TYP_WORT[neu] ?? neu} machine? `
    + 'A machine that holds patterns is kept as a box; Undo brings it back.',
  ersetzeOk: 'REPLACE',
  hinzu: (typ, modulName) => `${TYP_WORT[typ] ?? typ} machine added to ${modulName}`,
  deckKnopf: 'TO DECK',
  deckTitel: 'Open the live container and copy the machine of this module onto an empty or track place of the DJ view (the module stays as it is)',
  deckPlatz: 'Machine place',
  deckLaeuft: 'COPYING…',
  deckNochNicht: 'TO DECK is not available in this build yet',
  keineMaschine: 'This module has no machine.',
};
export const MASCHINEN_TYPEN = ['rb338', 'takt16', 'lowline', 'rawline', 'frei'];
const KLIPP_BEATS = 64;   // the clip length the workbench grid edits
const PLATZ = 1;   // D2: the machine of a module is place 1

/** The machine group of a module project (D1: at most one), or null. */
export const maschinenGruppe = (p) => (p?.gruppen ?? []).find((g) => g.maschine) ?? null;

const faceFuer = (typ) => (typ === 'rb338' ? baueRbFace : typ === 'takt16' || typ === 'frei' ? baueTaktGehaeuse
  : typ === 'lowline' ? baueLowlineGehaeuse : typ === 'rawline' ? rawlineGesicht() : null);
const grundVon = (j) => {
  const t = j?.text ?? j?.fehler ?? 'unknown';
  return j?.detail && !String(t).includes(j.detail) ? `${t} (${j.detail})` : t;
};

/** TO DECK: open the live container (usual confirmation), then POST /maschine/modul {slug, platz}. -> { ok, text, abgelehnt?, fehlt? } */
export async function maschineZuDeck(slug, platz, holeJson, frage) {
  const l = await oeffneLive(holeJson, frage);
  if (l.abgelehnt) return { ok: false, abgelehnt: true, text: '' };
  if (!l.ok) return { ok: false, text: l.text };
  const r = await holeJson('/maschine/modul', { slug, platz });
  if (r.status === 404 && !r.j?.fehler) return { ok: false, fehlt: true, text: MASCHINE_TEXT.deckNochNicht };   // the route comes with S6.7
  if (r.status !== 200) return { ok: false, text: `TO DECK refused: ${grundVon(r.j)}` };
  // the answer is { ok, rev, projekt, gruppe_id, bericht: { gruppe_id, zellen, uebrige_spuren } } (areas/live/machine.ts)
  const b = r.j?.bericht ?? {};
  const n = Number.isFinite(b.zellen) ? ` (${b.zellen} cell${b.zellen === 1 ? '' : 's'})` : '';
  const rest = b.uebrige_spuren > 0 ? `; ${b.uebrige_spuren} other track${b.uebrige_spuren === 1 ? '' : 's'} stayed in the module` : '';
  return { ok: true, text: `Machine copied onto place ${platzWort(platz)}${n}${rest}`, bericht: b };
}

export function bindeMaschine(ctx) {
  const { st, $ } = ctx;
  const region = $('maschine');
  const stand = { [String(PLATZ)]: null };   // the stand of GET /maschine/stand as laufEreignis reads it
  const seite = { gewaehlt: null, spur: 1 };
  const uhr = neueUhr();
  let geladen = false, ladend = false, nochmal = false, rev = null, slug = null;
  let rahmen = null, face = null, faceTyp = null, wurzelRahmen = null;
  const eintrag = () => stand[String(PLATZ)];
  const ansicht = () => maschineAnsicht(eintrag(), PLATZ);
  // the machine of the module is a focus place like a DJ place (ort 'werkbank'): the source 'maschine' (registered by maschine/platz.js) sends its track on the window focus
  maschinenFokus.anmelden('werkbank', { stand: eintrag, sichtbar: () => !region.hidden });
  const meldeSpur = (nr = null) => meldeMaschine(fokus, 'werkbank', spurDesPlatzes(stand, PLATZ, seite, nr));

  // ---------- writing: one chain, the stand and the project are read again after every request ----------
  const schreiber = neuerSchreiber({
    melde: (t, f) => ctx.melde(t, f),
    // the next cell write is computed from the project: wait for the newest load, also when the one of the server event overtook this one
    nachher: async () => { await ladeStand(); ctx.ladeAktuell?.(); await ctx.ladeFertig?.(); },
  });
  const sende = (pfad, daten) => schreiber.sende(pfad, daten);
  const liveSender = neuerLiveSender({ melde: (t, f) => ctx.melde(t, f) });

  // ---------- reading ----------
  async function ladeStand() {
    if (ladend) { nochmal = true; return; }
    ladend = true;
    try {
      do {
        nochmal = false;
        const mySlug = st.slug;
        if (!mySlug || !maschinenGruppe(st.projekt)) { stand[String(PLATZ)] = null; geladen = false; break; }
        const r = await ctx.holeGet('/maschine/stand');
        if (st.slug !== mySlug) { nochmal = true; continue; }
        if (r.status === 200) { stand[String(PLATZ)] = r.j?.[String(PLATZ)] ?? null; geladen = true; }
      } while (nochmal);
    } finally { ladend = false; }
    zeichne();
    for (const h of ctx.beiZelle ?? []) h();
  }

  // ---------- the region ----------
  function baue() {
    if (rahmen) return;
    wurzelRahmen = el('div', 'w-ma-rahmen');
    const zurueck = ctx.maschineZurueck?.();   // BACK to the module level (crumb.js)
    if (zurueck) region.append(zurueck);
    region.append(wurzelRahmen);
    // a touch anywhere on the frame (head, pattern keys, face) reports the chosen track; a unit, a unit row and a track key report their own track
    wurzelRahmen.addEventListener('pointerdown', (e) => { if (e?.target?.closest?.('.rb-einheit, .ma-einheit, .ma-spuren')) return; meldeSpur(rahmen?.spur?.() ?? null); }, true);
    rahmen = baueRahmen(wurzelRahmen, PLATZ, { kompakt: false, cue: false, sende, seite, fokus: meldeSpur, beat: () => beatJetzt(uhr, performance.now()),
      beiAenderung: () => { zeichne(); for (const h of ctx.beiZelle ?? []) h(); } });
  }
  function abbauen() {
    face?.schliesse?.(); face = null; faceTyp = null;
    wurzelRahmen?.remove?.(); wurzelRahmen = null; rahmen = null;
    region.replaceChildren();
  }
  const faceCtx = {
    projektUndo: true,   // the workbench owns Ctrl+Z (project undo); the machine keeps only its buttons
    keinCue: true,   // place 1 here is the module's machine, not the DJ place
    platz: PLATZ, get typ() { return ansicht().typ; }, projekt: () => st.projekt, stand: () => eintrag(), seite,
    beiAenderung: () => { zeichne(); for (const h of ctx.beiZelle ?? []) h(); },
    editMuster: () => rahmen.bearbeit(), spur: () => rahmen.spur(), sende, melde: (t, f) => ctx.melde(t, f), beat: () => beatJetzt(uhr, performance.now()),
      bpm: () => (uhr.da ? uhr.bpm : null),
    live: (key, wert, spur) => liveSender.sende(PLATZ, spur ?? rahmen.spur(), key, wert),
    fokus: (spurId) => { merkeSpurId(seite, stand, PLATZ, spurId); return meldeMaschine(fokus, 'werkbank', spurId); },   // a touch, REC on a unit: a controller follows it, and the unit is the chosen track
  };
  function faceSlot(a) {
    const typ = a.typ ?? null;
    if (typ === faceTyp) return;
    face?.schliesse?.(); face = null; faceTyp = typ;
    rahmen.face.replaceChildren();
    const f = typ ? faceFuer(typ) : null;
    if (f) face = f(rahmen.face, faceCtx);
    else if (typ) rahmen.face.append(el('span', 'ma-face-text', `Face of ${TYP_WORT[typ] ?? typ} comes next`));
  }
  function zeichne() {
    const da = !!st.projekt && !!maschinenGruppe(st.projekt) && !!eintrag();
    region.hidden = !da;
    if (!da) { if (rahmen) abbauen(); return; }
    baue();
    const a = ansicht();
    rahmen.zeichne(a, { buchstabe: '', gruppe: maschinenGruppe(st.projekt)?.name ?? '' });
    faceSlot(a);
    face?.zeichne?.();
  }

  // ---------- the grid in cell mode (D11): ctx.zelle is what grid_view.js reads ----------
  const spurNr = (spur) => (eintrag()?.spuren ?? []).findIndex((s) => s.spur_id === spur?.id) + 1;
    // 1-based track number of the machine, 0 = no machine track
  const slotJetzt = () => (rahmen ? rahmen.bearbeit() : seite.gewaehlt ?? ansicht().spielt ?? 1);
  const zelleVon = (spur, slot) => (st.projekt?.spuren ?? []).find((s) => s.id === spur?.id)?.mzellen?.[slot - 1] ?? null;
  let kette = Promise.resolve(), wartet = null;   // wartet: the queued value write that has not started yet
  // the grid's own rule is a 64 beat clip that loops its pattern (grid.js folgeEditierbar): the pseudo clip keeps the cell length as its loop
  const pseudoClip = (spur, slot) => { const c = clipAusZelle(zelleVon(spur, slot), slot); return { ...c, laenge_beats: Math.max(c.laenge_beats, KLIPP_BEATS) }; };
  ctx.zelle = {
    aktiv: (spur) => !!eintrag() && spurNr(spur) > 0,
    slot: slotJetzt,
    setzeSlot(n) { seite.gewaehlt = n; zeichne(); for (const h of ctx.beiZelle ?? []) h(); },
    voll: (spur, n) => zelleVon(spur, n) != null,
    clip: (spur) => pseudoClip(spur, slotJetzt()),
    /**
     * One gesture = one whole-cell write. The cell is computed when the request is its turn: the chain waits for the project read of the one before.
     * `befehle`: a list, or a function (pseudo clip as it then is) -> list. `wert`: a value write of a drag; while one waits, the next joins it.
     */
    schreibe(spur, label, befehle, wert = false) {
      const slot = slotJetzt(), nr = spurNr(spur), id = spur.id, ziel = wert ? `${id}|${slot}` : null;
      if (ziel !== null && wartet?.ziel === ziel) { wartet.befehle.push(...befehle); return wartet.lauf; }
      const auftrag = { ziel, befehle: ziel === null ? befehle : [...befehle] };
      auftrag.lauf = kette.then(async () => {
        if (wartet === auftrag) wartet = null;
        const liste = typeof auftrag.befehle === 'function' ? auftrag.befehle(pseudoClip({ id }, slot)) : auftrag.befehle;
        if (!liste.length) return false;
        const r = zelleAusBefehlen(zelleVon({ id }, slot), liste, slot);
        if (r.fehler) { ctx.melde(r.fehler, true); return false; }
        const a = await sende('/maschine/zelle', { platz: PLATZ, spur: nr, slot, zelle: r.zelle });
        return a.ok;
      });
      wartet = ziel === null ? null : auftrag;   // a later gesture of another kind keeps its place behind the waiting one
      kette = auftrag.lauf.catch(() => undefined);
      return auftrag.lauf;
    },
    label: MASCHINE_TEXT.titel,
  };
  (ctx.beiZelle ??= []);

  // ---------- hooks ----------
  ctx.beimProjekt.push((p, wechsel) => {
    const neu = st.slug && maschinenGruppe(p) ? p.rev : null;
    const slugNeu = st.slug;
    if (wechsel || slugNeu !== slug) { stand[String(PLATZ)] = null; geladen = false; seite.gewaehlt = null; seite.spur = 1; }
    const lesen = neu !== null && (wechsel || neu !== rev || !geladen);
    rev = neu; slug = slugNeu;
    if (neu === null) { stand[String(PLATZ)] = null; geladen = false; zeichne(); for (const h of ctx.beiZelle ?? []) h(); }
    else if (lesen) ladeStand(); else zeichne();
  });
  ctx.beimEreignis.push((a, f) => {
    if (a === '/uhr') { const b = Number(f?.beat), t = Number(f?.bpm); if (Number.isFinite(b) && Number.isFinite(t)) uhrMelde(uhr, b, t, performance.now());
      return; }
    if (!st.projekt || !maschinenGruppe(st.projekt)) return;
    if (a === 'maschine') {
      if (f?.lauf !== undefined) { if (laufEreignis(stand, f)) zeichne(); return; }
      if (f?.rev !== undefined) ladeStand();
    }
  });
  ctx.beimSichtwechsel.push((sichtbar) => { if (sichtbar && st.projekt && maschinenGruppe(st.projekt)) ladeStand(); });

  // ---------- NEW MACHINE (shelf, empty module): an element of the open module ----------
  // A module is open: the machine becomes place 1 of THAT module (a module holds at most one machine: an existing one is replaced after a question,
  // in one undo step). No module is open: a new module is made first (the usual confirmation of the live container), named by the caller.
  async function maschineInsModul(typ) {
    const slug = st.slug, name = st.projekt?.name ?? '';
    const alt = maschinenGruppe(st.projekt)?.maschine?.typ ?? null;
    if (alt && !(await ctx.frage(MASCHINE_TEXT.ersetzeFrage(name, alt, typ), MASCHINE_TEXT.ersetzeOk))) return false;
    const r = await ctx.holeJson('/maschine/neu', { platz: PLATZ, typ, ...(alt ? { ersetzen: true } : {}) });
    if (r.status !== 200 || r.j?.ok === false) { ctx.melde(`New machine refused: ${grundVon(r.j)}`, true); return false; }
    await ctx.ladeAktuell?.();
    if (st.slug === slug) { ctx.zeigeMaschine?.(); ctx.melde(MASCHINE_TEXT.hinzu(typ, name)); }
    return true;
  }
  ctx.neueMaschine = async ({ name, typ }) => {
    if (!MASCHINEN_TYPEN.includes(typ)) return false;
    if (st.projekt) return maschineInsModul(typ);
    const ok = await ctx.neuesModul({ name });   // POST /proj/neu {name, werkbank: true}
    if (!ok) return false;
    const r = await ctx.holeJson('/maschine/neu', { platz: PLATZ, typ });
    if (r.status !== 200 || r.j?.ok === false) { ctx.melde(`New machine refused: ${grundVon(r.j)}`, true); await ctx.ladeAktuell?.(); return false; }
    await ctx.ladeAktuell?.();
    return true;
  };

  // ---------- TO DECK (top bar, after TO SEQ DECK) ----------
  const kopf = $('kopf');
  const wahl = document.createElement('select');
  wahl.dataset.w = 'zu-deck-platz'; wahl.className = 'w-zu-seq-platz w-zu-deck-platz'; wahl.title = MASCHINE_TEXT.deckPlatz; wahl.setAttribute('aria-label',
    MASCHINE_TEXT.deckPlatz);
  for (const n of PLAETZE) { const o = document.createElement('option'); o.value = String(n); o.textContent = `DECK ${platzWort(n)}`; wahl.append(o); }
  const knopf = document.createElement('button');
  knopf.type = 'button'; knopf.dataset.w = 'zu-deck'; knopf.className = 'w-export tb w-zu-seq w-zu-deck'; knopf.textContent = MASCHINE_TEXT.deckKnopf;
    knopf.title = MASCHINE_TEXT.deckTitel;
  kopf.append(wahl, knopf);
  let laeuft = false;
  const zeigeKnopf = () => {
    const hat = !!st.projekt && !!maschinenGruppe(st.projekt);
    knopf.hidden = !hat; wahl.hidden = !hat;
    knopf.disabled = !hat || laeuft; wahl.disabled = laeuft;
    knopf.classList.toggle('laeuft', laeuft);
  };
  ctx.beimProjekt.push(zeigeKnopf);
  zeigeKnopf();
  knopf.addEventListener('click', async () => {
    if (laeuft || !st.projekt || !maschinenGruppe(st.projekt)) return;
    const mySlug = st.slug, platz = Number(wahl.value);
    laeuft = true; knopf.textContent = MASCHINE_TEXT.deckLaeuft; zeigeKnopf();
    try {
      const r = await maschineZuDeck(mySlug, platz, ctx.holeJson, (t) => ctx.frage(t, 'OK'));
      if (r.abgelehnt) return;
      ctx.melde(r.text, !r.ok);
      if (r.ok) ctx.zeigeDj?.();
    } finally { laeuft = false; knopf.textContent = MASCHINE_TEXT.deckKnopf; zeigeKnopf(); }
  });
}
