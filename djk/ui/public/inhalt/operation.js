// INHALT (content lane, C13): clicks on the lane. Reads and writes only through the adapter (contract.js) and uses only the element's own pointer events.
// A click on a key segment, a chord or a downbeat asks the host's editor (`oeffneEditor`); what comes back becomes ONE correction piece per kind:
//   tonarten / akkorde  range = [s of the segment, s of the next entry) of the SOURCE (`stueck_von_s`, `stueck_bis_s` of the view's entry; the first
//                       segment starts at 0, the last ends beyond the source), one entry = the segment's entry with the editor's fields over it, grade `justiert`
//   downbeat            a `takte` piece (bar 1 here: `s` and `viertel` of the clicked beat) and a `beats` piece with `eins` moved to every
//                       `zaehler`-th beat from the clicked one, over the beats of the view
//   confirm             the same piece again from the entries now in the view, grade `bestaetigt`; entries of the source outside the view stay
// Seconds and quarters come from the entries of the view (`quell_s`, `viertel`), never from a new mapping. A looped clip lists an entry once per
// pass; a piece names it once.
import { pruefeInhaltAdapter } from './contract.js';
import { baueLane, trefferBei } from './geometrie.js';

export const BIS_ENDE = 1e9;         // a piece covering the rest of the source: `bis_s` beyond its end (contract)
const NUR_FELDER = ['grad', 'beat', 'quell_s', 'kopie', 'angeschnitten', 'stueck_von_s', 'stueck_bis_s'];
const ohneSicht = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => !NUR_FELDER.includes(k)));
// a beats entry of the view carries a `viertel` for "bar 1 here"; the beats kind has no such field (strict entries), so it never goes into a piece
const ohneSichtBeat = (e) => { const { viertel, ...rest } = ohneSicht(e); return rest; };
const sek = (e) => e.quell_s ?? e.s;
const jeQuelle = (liste = []) => [...new Map(liste.map((e) => [sek(e), e])).values()].sort((a, b) => sek(a) - sek(b));   // once each, in source order

/** Piece of a key segment or chord: `vorgabe` are the editor's fields over the stored entry. */
export function stueckFuerSegment(sicht, art, index, grad, vorgabe = {}) {
  const a = sicht.arten[art].eintraege[index];
  if (!a) return null;
  return { bereich: [a.stueck_von_s, a.stueck_bis_s], eintraege: [{ ...ohneSicht(a), ...vorgabe, s: sek(a) }], grad };
}

/** The two pieces of "bar 1 here" at beat entry `index`, or null when the entry has no quarter. */
export function stueckeTaktEins(sicht, index, grad) {
  const gezeigt = sicht.arten.beats?.eintraege ?? [], b = gezeigt[index];
  if (!b || !Number.isFinite(b.viertel)) return null;
  const beats = jeQuelle(gezeigt), ab = beats.findIndex((x) => sek(x) === sek(b));
  const ta = sicht.taktart ?? { zaehler: 4, nenner: 4 };
  const takte = { bereich: [0, BIS_ENDE], eintraege: [{ zaehler: ta.zaehler, nenner: ta.nenner, s: sek(b), viertel: b.viertel }], grad };
  const letzte = sek(beats[beats.length - 1]);
  const eins = beats.map((x, k) => ({ ...ohneSichtBeat(x), s: sek(x), eins: (((k - ab) % ta.zaehler) + ta.zaehler) % ta.zaehler === 0 }));
  return { takte, beats: { bereich: [sek(beats[0]), letzte + 1e-6], eintraege: eins, grad } };
}

export function bindeInhaltLane(element, adapter) {
  const fehler = pruefeInhaltAdapter(adapter);
  if (fehler) throw new TypeError(fehler);
  let beendet = false;

  async function sendeSegment(art, index, aktion, eintrag) {
    const s = adapter.sicht();
    const st = s && stueckFuerSegment(s, art, index, aktion === 'bestaetigen' ? 'bestaetigt' : 'justiert', aktion === 'bestaetigen' ? {} : eintrag);
    if (st) await adapter.korrigiere(art, st);
  }
  async function sendeTakt(index, aktion) {
    const s = adapter.sicht();
    if (!s) return;
    if (aktion === 'bestaetigen') {                       // confirm what the view shows now: its bars and its beats, unchanged
      const takte = jeQuelle(s.arten.takte?.eintraege), beats = jeQuelle(s.arten.beats?.eintraege);
      if (takte.length) await adapter.korrigiere('takte', { bereich: [takte[0].stueck_von_s, takte[takte.length - 1].stueck_bis_s], eintraege: takte.map((e) => ({ ...ohneSicht(e), s: sek(e) })), grad: 'bestaetigt' });
      if (beats.length) await adapter.korrigiere('beats', { bereich: [sek(beats[0]), sek(beats[beats.length - 1]) + 1e-6], eintraege: beats.map((e) => ({ ...ohneSichtBeat(e), s: sek(e) })), grad: 'bestaetigt' });
      return;
    }
    const st = stueckeTaktEins(s, index, 'justiert');
    if (!st) return;
    await adapter.korrigiere('takte', st.takte);
    await adapter.korrigiere('beats', st.beats);
  }

  async function klick(e) {
    if (beendet || (e.button ?? 0) !== 0) return;
    const sicht = adapter.sicht();
    if (!sicht) return;
    const t = trefferBei(baueLane(sicht), e.offsetX, e.offsetY);
    if (!t) return;
    const art = t.art === 'takt' ? 'takt' : t.art === 'tonart' ? 'tonarten' : 'akkorde';
    const quelle = art === 'takt' ? sicht.arten.beats.eintraege[t.index] : sicht.arten[art].eintraege[t.index];
    const vorgabe = art === 'takt' ? { beat: quelle.beat, quell_s: sek(quelle), viertel: quelle.viertel } : ohneSicht(quelle);
    let antwort;
    try { antwort = await adapter.oeffneEditor(art, vorgabe, { x: e.clientX ?? e.offsetX, y: e.clientY ?? e.offsetY, art: t.art, index: t.index }); }
    catch { return; }
    if (!antwort || beendet) return;
    const aktion = antwort.aktion ?? 'speichern';
    if (aktion !== 'speichern' && aktion !== 'bestaetigen') return;
    if (aktion === 'speichern' && art !== 'takt' && !antwort.eintrag) return;
    try {
      if (art === 'takt') await sendeTakt(t.index, aktion); else await sendeSegment(art, t.index, aktion, antwort.eintrag);
    } finally { adapter.neuZeichnen(); }
  }

  element.addEventListener('pointerdown', klick);
  return { beende() { beendet = true; element.removeEventListener('pointerdown', klick); } };
}
