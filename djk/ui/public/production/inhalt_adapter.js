// PRODUCTION (content lane, slice 1, C13): the ONE adapter between the host-neutral lane surface (public/inhalt/, contract contract.js) and the page.
// One adapter belongs to one audio clip. It reads the region view `GET /proj/clip/:id/inhalt` (contract djk/contract/inhalt.md: the content of the clip's
// source in song time, through offset, warp and loop), keeps the last answer, and turns a correction piece of the surface into
// `POST /inhalt/:sha/:art/korrektur { bereich, eintraege, grad }` (the answer is the merged envelope; the view is read again after it). A clip without content
// says so and offers `POST /inhalt/analyse { clip_id }`. The lane reloads when the area's SSE message `{a:'proj', f:{inhalt}}` ends an analysis, when the clip
// changed in the project (source, position, offset, warp, loop) and after its own correction. While an analysis runs the note offers CANCEL
// (`POST /inhalt/analyse/abbrechen`).
// The small editor (key picker with the 24 keys, chord text field checked with harmonie.js akkordSymbol, "bar 1 here") is the DOM part and sits below; the
// pure helpers before it (tonartEintrag, akkordEintrag) build the entry fields of the contract and are tested without a DOM.
import { findeClip } from './draft.js';
import { akkordSymbol, SKALEN } from '../harmonie.js';

export const ARTEN_LESEN = 'beats,takte,tonarten,akkorde,stimmung';
export const INHALT_TEXT = {
  laedt: 'Loading content…', keiner: 'No content yet', analysiert: 'Analysing…', analyse: 'ANALYSE',
  analyse_titel: 'Analyse the audio of this clip: beats, bars, key, chords and tuning',
  analyse_aus: 'The audio of this clip is still being prepared',
  abbrechen: 'CANCEL', abbrechen_titel: 'Stop the running analysis',
};
// the reasons of the content routes (djk/contract/inhalt.md); korrektur_ungueltig carries the rule text of the server in `text`
export const INHALT_FEHLER = {
  inhalt_unbekannt: 'No content is stored for this audio yet', sha_mehrdeutig: 'That source name is ambiguous', art_unbekannt: 'That content kind does not exist',
  korrektur_ungueltig: 'The correction is not valid', clip_unbekannt: 'That clip no longer exists', kein_audioclip: 'Only an audio clip has content',
  analyse_laeuft: 'A content analysis is already running', aufnahme_laeuft: 'A recording is running: the analysis waits until it is over',
};

// ---- the entries the editor writes (contract: `grundton` is ARA's circle-of-fifths index from C, `intervalle` the 12-entry usage table)
const FUENFTEL = { F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5 };
const fuenftel = (name) => { const m = /^([A-G])([#b]?)/.exec(name); return FUENFTEL[m[1]] + (m[2] === '#' ? 7 : m[2] === 'b' ? -7 : 0); };
const DUR_WURZELN = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MOLL_WURZELN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const tabelle = (toene, wert) => { const t = new Array(12).fill(0); for (const s of toene) t[s % 12] = wert(s); return t; };
const SKALA_TABELLE = (toene) => tabelle(toene, () => 255);   // every scale tone 255 (ARA "used"), as the producer writes it
/** The 24 keys: `{ name: 'A minor', grundton, intervalle }`, major then minor, each from C up. */
export const TONARTEN_24 = [
  ...DUR_WURZELN.map((n) => ({ name: `${n} major`, grundton: fuenftel(n), intervalle: SKALA_TABELLE(SKALEN.major) })),
  ...MOLL_WURZELN.map((n) => ({ name: `${n} minor`, grundton: fuenftel(n), intervalle: SKALA_TABELLE(SKALEN.minor) })),
];
/** Entry fields of a key by its name ('A minor'), or null when the name is none of the 24. */
export function tonartEintrag(name) {
  const t = TONARTEN_24.find((k) => k.name === name);
  return t ? { grundton: t.grundton, intervalle: [...t.intervalle], name: t.name } : null;
}
/** Entry fields of a chord typed as text ('Am7'): throws the Error of akkordSymbol for text it does not know. No slash chords: the bass is the root. */
export function akkordEintrag(text) {
  const a = akkordSymbol(text);
  const intervalle = new Array(12).fill(0);
  a.intervalle.forEach((s, k) => { intervalle[s % 12] = k + 1; });   // the chord tones numbered in order, 1 = root
  return { grundton: fuenftel(a.name), bass: fuenftel(a.name), intervalle, name: a.name };
}

const zahl = (x) => typeof x === 'number' && Number.isFinite(x);
/** True when the view holds no entry in any read kind: nothing was analysed for the clip. */
export const sichtLeer = (antwort) => !antwort?.arten || Object.values(antwort.arten).every((a) => !a?.eintraege?.length);

/**
 * @param ctx   the page context (st, holeGet, holeJson, melde, fehlerText)
 * @param ansicht  () => ({ von_beat, bis_beat, px_je_beat, hoehe }) | null: what the host draws now (the lane row or the detail strip); the view needs it
 * @param editor   (art, vorgabe, wo) => Promise: the editor of the host; the DOM one by default
 */
export function neuerInhaltAdapter(ctx, clipId, { ansicht = () => null, editor = oeffneInhaltEditor } = {}) {
  const { st } = ctx;
  const hoerer = new Set(), weg = encodeURIComponent(clipId);
  let beendet = false, antwort = null, zustand = 'laedt', text = '', analyse = null, nr = 0, signatur = null, vorher = null, uhr = 0;

  const melde = () => { if (beendet) return; for (const f of [...hoerer]) { try { f(); } catch (e) { console.error('content lane: subscriber threw', e); } } };
  const clip = (p = st.projekt) => { const f = p ? findeClip(p, clipId) : null; return f?.clip.art === 'audio' ? f.clip : null; };
  const fehlerText = (r) => {
    const code = r?.j?.fehler ?? r?.j?.grund, basis = INHALT_FEHLER[code];
    if (!basis) return ctx.fehlerText(r);
    const detail = r?.j?.text ?? r?.j?.detail;
    return typeof detail === 'string' && detail && code === 'korrektur_ungueltig' ? `${basis}: ${detail}` : basis;
  };

  /** Read the region view again; an older answer never overwrites a newer one. */
  async function lade() {
    if (beendet) return;
    const mein = ++nr;
    const r = await ctx.holeGet(`/proj/clip/${weg}/inhalt?art=${ARTEN_LESEN}`);
    if (beendet || mein !== nr) return;
    if (r?.status === 200 && r.j && typeof r.j === 'object' && r.j.arten) {
      antwort = r.j; zustand = sichtLeer(r.j) ? 'keiner' : 'da'; text = '';
    } else if (r?.status === 404 && r.j?.fehler === 'inhalt_unbekannt') {
      antwort = null; zustand = 'keiner'; text = '';
    } else {
      zustand = antwort ? 'da' : 'fehler'; text = fehlerText(r);   // a failed read keeps the last good view on screen
    }
    melde();
  }

  const taktart = () => { const t = st.projekt?.taktart; return Array.isArray(t) && Number.isInteger(t[0]) && t[0] >= 1 ? { zaehler: t[0], nenner: t[1] ?? 4 } : { zaehler: 4, nenner: 4 }; };
  function sicht() {
    const a = ansicht();
    if (zustand !== 'da' || !antwort || !a) return null;
    return { ...antwort, von_beat: a.von_beat, bis_beat: a.bis_beat, px_je_beat: a.px_je_beat, hoehe: a.hoehe, taktart: taktart() };
  }

  async function korrigiere(art, stueck) {
    if (beendet || !antwort?.quelle_sha) return;
    // "bar 1 here" is two pieces (takte, then beats): when the first one was refused the second is not sent either
    if (art === 'beats' && vorher?.art === 'takte' && !vorher.ok && Date.now() - vorher.zeit < 5000) { vorher = null; return; }
    const r = await ctx.holeJson(`/inhalt/${antwort.quelle_sha}/${art}/korrektur`, { bereich: stueck.bereich, eintraege: stueck.eintraege, grad: stueck.grad });
    const ok = r?.status === 200;
    vorher = { art, ok, zeit: Date.now() };
    if (!ok) { ctx.melde(fehlerText(r), true); return; }
    await lade();
  }

  async function analysiere() {
    if (beendet) return { ok: false };
    const r = await ctx.holeJson('/inhalt/analyse', { clip_id: clipId });
    if (r?.status === 200) { analyse = { zustand: 'laeuft' }; melde(); return { ok: true }; }
    ctx.melde(fehlerText(r), true);
    return { ok: false };
  }

  /** CANCEL at the progress: the job stops, the note ends at once (the SSE end message would too) and the view is read again (a half result may exist). */
  async function abbrechen() {
    if (beendet) return { ok: false };
    const r = await ctx.holeJson('/inhalt/analyse/abbrechen', {});
    if (r?.status !== 200) { ctx.melde(fehlerText(r), true); return { ok: false }; }
    analyse = null; melde(); lade();
    return { ok: true };
  }

  const adapter = {
    sicht,
    oeffneEditor: (art, vorgabe, wo) => editor(art, vorgabe, wo),
    korrigiere,
    neuZeichnen: melde,
  };
  return Object.assign(adapter, {
    lade, analysiere, abbrechen,
    /** `keiner` | `laedt` | `da` | `fehler`, the text of the last failed read, and whether an analysis of this clip runs */
    zustand: () => ({ zustand, text, laeuft: analyse?.zustand === 'laeuft' }),
    abonniere(f) { hoerer.add(f); return () => { hoerer.delete(f); }; },
    /** The project changed: read again when the clip's source, place, offset, warp or loop changed (a short pause lets a drag come to rest). */
    projektNeu() {
      const c = clip();
      const neu = c ? JSON.stringify([c.quelle?.sha256, c.start_beat, c.laenge_beats, c.offset_s, c.loop_beats ?? null, c.warp ?? null]) : null;
      if (neu === signatur) return;
      const erst = signatur === null;
      signatur = neu;
      if (erst || !c) { if (c) lade(); return; }
      clearTimeout(uhr); uhr = setTimeout(lade, 150);
    },
    /** SSE `{a:'proj', f:{inhalt}}`: a running analysis is shown, its end (any other state) reads the view again. */
    ereignis(a, f) {
      if (beendet || a !== 'proj' || !f?.inhalt) return;
      const n = f.inhalt;
      if (n.clip_id !== undefined && n.clip_id !== clipId) return;
      if (n.zustand === 'laeuft') { analyse = { zustand: 'laeuft' }; melde(); return; }
      analyse = null; lade();
    },
    ende() { beendet = true; hoerer.clear(); clearTimeout(uhr); schliesseInhaltEditor(); },
  });
}

// ---- the DOM editor: one at a time, near the click; Escape or a click elsewhere cancels. Resolves like InhaltAdapter.oeffneEditor says.
let offenerEditor = null;
export function schliesseInhaltEditor() { if (offenerEditor) offenerEditor.zu(null); }

export function oeffneInhaltEditor(art, vorgabe, wo) {
  schliesseInhaltEditor();
  const d = globalThis.document;
  return new Promise((fertig) => {
    const el = d.createElement('div');
    el.className = 'p-inhalt-editor';
    el.setAttribute('role', 'dialog');
    const titel = d.createElement('span'); titel.className = 'p-inhalt-titel';
    const fehler = d.createElement('span'); fehler.className = 'fehler'; fehler.hidden = true; fehler.setAttribute('role', 'alert');
    const knopf = (t, tipp, wirkung) => { const b = d.createElement('button'); b.type = 'button'; b.textContent = t; b.title = tipp; b.addEventListener('click', wirkung); return b; };
    let feld = null;
    const zu = (antwort) => { if (offenerEditor?.el !== el) return; offenerEditor = null; d.removeEventListener('pointerdown', daneben, true); d.removeEventListener('keydown', taste, true); el.remove(); fertig(antwort); };
    const daneben = (e) => { if (!el.contains(e.target)) zu(null); };
    const taste = (e) => { if (e.key === 'Escape') { e.stopPropagation(); zu(null); } };
    const speichern = () => {
      fehler.hidden = true;
      if (art === 'takt') { zu({ aktion: 'speichern' }); return; }
      if (art === 'tonarten') { zu({ aktion: 'speichern', eintrag: tonartEintrag(feld.value) }); return; }
      try { zu({ aktion: 'speichern', eintrag: akkordEintrag(feld.value) }); }
      catch (e) { fehler.textContent = String(e.message).replace(/^akkord: /, 'Chord: '); fehler.hidden = false; }
    };
    const bestaetigen = knopf('CONFIRM', 'Mark what is shown as approved, unchanged', () => zu({ aktion: 'bestaetigen' }));
    if (art === 'tonarten') {
      titel.textContent = 'KEY OF THIS SEGMENT';
      feld = d.createElement('select'); feld.setAttribute('aria-label', 'Key'); feld.name = 'key';
      for (const k of TONARTEN_24) { const o = d.createElement('option'); o.value = k.name; o.textContent = k.name; feld.append(o); }
      if (TONARTEN_24.some((k) => k.name === vorgabe?.name)) feld.value = vorgabe.name;
    } else if (art === 'akkorde') {
      titel.textContent = 'CHORD';
      feld = d.createElement('input'); feld.type = 'text'; feld.maxLength = 16; feld.value = vorgabe?.name ?? ''; feld.setAttribute('aria-label', 'Chord, for example Am7'); feld.name = 'chord';
      feld.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') speichern(); if (e.key === 'Escape') zu(null); });
    } else titel.textContent = `BAR 1 AT BEAT ${zahl(vorgabe?.beat) ? Math.round(vorgabe.beat * 100) / 100 : ''}`;
    el.append(titel);
    if (feld) el.append(feld);
    el.append(knopf(art === 'takt' ? 'BAR 1 HERE' : 'SAVE', art === 'takt' ? 'Make this beat the first beat of bar 1: the bar lines follow' : 'Save the correction', speichern), bestaetigen,
      knopf('CANCEL', 'Close without a change', () => zu(null)), fehler);
    offenerEditor = { el, zu };
    d.body.append(el);
    const x = zahl(wo?.x) ? wo.x : 20, y = zahl(wo?.y) ? wo.y : 20, r = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(x, (globalThis.innerWidth ?? 1000) - r.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(y + 6, (globalThis.innerHeight ?? 800) - r.height - 4))}px`;
    d.addEventListener('pointerdown', daneben, true); d.addEventListener('keydown', taste, true);
    (feld ?? el.querySelector('button')).focus?.();
  });
}
