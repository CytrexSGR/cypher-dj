// Pure rules of the large Strudel deck view: storage, validity, state word, landing texts, key label. No DOM.
import { zaehlerVon } from './bar_live.js';

export const GROSS_SCHLUESSEL = 'djk-strudel-gross';

// The stored choice: true only for the stored JSON `true`; a throw, a missing key or garbage read as false.
export function grossLesen(storage) {
  try { return JSON.parse(storage?.getItem(GROSS_SCHLUESSEL) ?? 'null') === true; } catch { return false; }
}
export function grossSchreiben(storage, an) {
  try { storage.setItem(GROSS_SCHLUESSEL, JSON.stringify(an === true)); return true; } catch { return false; }
}

// The large view counts only when it is on, a place is typed Strudel, its node shows and no other view covers the page.
const ANDERE_ANSICHT = ['produktion', 'werkbank', 'tracker', 'graph', 'geraeteseite'];
export const grossGilt = ({ an, strudelPlatz, sichtbar, ansicht }) =>
  an === true && !!strudelPlatz && !!sichtbar && !ANDERE_ANSICHT.some((k) => ansicht?.has(k));

// Escape closes the large view: not when a menu is open and not while an input field has the focus (same line as seq_field.js grossEscape).
export const grossEscape = ({ gross, menue, eingabe }) => gross === true && !menue && !eingabe;

// The state word of one editor.
export function editorZustand({ serverText, schmutzig, fehler }) {
  if (fehler) return 'ERROR';
  if (schmutzig) return 'CHANGED';
  const t = String(serverText ?? '').trim();
  return t !== '' && t !== 'silence' ? 'PLAYING' : 'SILENT';
}

// Tick of the top bar text (ms): short against a beat (about 470 ms at 128 bpm) so the bar named never lags the running beat noticeably.
export const KOPF_MS = 50;

// The bar a PLAY lands on (the stream process rule: now + 0.25 beat, up to the next bar line): bar number and beats until then.
export function naechsterTakt(beat, proTakt) {
  const ab = Math.ceil((beat + 0.25) / proTakt) * proTakt;
  return { takt: ab / proTakt + 1, inBeats: ab - beat };
}

const hatBeat = (beat) => typeof beat === 'number' && Number.isFinite(beat);
const eine = (x) => x.toFixed(1);

export function uhrText({ beat, proTakt }) {
  if (!hatBeat(beat)) return '';
  const z = zaehlerVon(beat, proTakt);
  return `bar ${z.takt} · beat ${z.schlag} · phrase ${z.phrase}`;
}
export function jetztText({ beat, proTakt }) {
  if (!hatBeat(beat)) return 'a PLAY lands on the next bar';
  const n = naechsterTakt(beat, proTakt);
  return `a PLAY now lands at bar ${n.takt} · in ${eine(n.inBeats)} beats`;
}

// The landing line of one column. `vorher` = { nr, ms } remembered at PLAY (ms: the time of the PLAY), `jetzt` = the last status of the
// stream ({ nr, ab_beat }), `ms` = now. Nothing until the stream process has taken the pattern (status.nr changed).
const WARTE_MS = 2000;
export function landung({ vorher, jetzt, beat, proTakt, ms }) {
  if (!vorher || !jetzt) return '';
  if (jetzt.nr === vorher.nr) {
    return typeof vorher.ms === 'number' && typeof ms === 'number' && ms - vorher.ms < WARTE_MS ? 'waiting for the stream' : '';
  }
  const ab = jetzt.ab_beat;
  if (!hatBeat(ab) || !hatBeat(beat)) return '';
  const takt = ab / proTakt + 1;
  if (beat < ab) return `lands at bar ${takt} · ${eine(ab - beat)} beats`;
  return beat < ab + proTakt ? `landed at bar ${takt}` : '';
}

/** True once the pattern of a PLAY has landed: the stream process took it (status.nr changed) and the beat reached its landing beat. From then on
 *  the sentence under the editor ("from the next bar", "group lands at bar n") is no longer true. */
export function gelandet({ vorher, jetzt, beat }) {
  if (!vorher || !jetzt || jetzt.nr === vorher.nr) return false;
  return hatBeat(jetzt.ab_beat) && hatBeat(beat) && beat >= jetzt.ab_beat;
}

export const playTaste = (platform) => (/Mac/.test(String(platform ?? '')) ? 'PLAY ⌘⏎' : 'PLAY Ctrl⏎');

// ---- PLAY ALL CHANGED (strudel common bar, task 6) ----
// The columns that go in one group request: every column whose state word is CHANGED, in stream order, as { strom, text }.
export function gruppenAuswahl(spalten) {
  return (spalten ?? []).filter((s) => s.zustand === 'CHANGED').sort((a, b) => a.strom - b.strom).map((s) => ({ strom: s.strom, text: s.text }));
}

// The top bar text of the group: `antwort` = the 200 answer of POST /strudel/gruppe, `namen` = column names by stream number.
// Before the landing bar it counts the beats down, within one bar after it says landed, later it is empty. A missed stream is named.
export function gruppenText({ antwort, beat, proTakt, namen }) {
  if (!antwort || !hatBeat(antwort.ab_beat)) return '';
  const ab = antwort.ab_beat, takt = antwort.takt ?? ab / proTakt + 1;
  const verpasst = (antwort.stroeme ?? []).filter((s) => s.verpasst);
  const alle = verpasst.length > 0 && verpasst.length === (antwort.stroeme ?? []).length;
  const fehlt = verpasst.map((s) => ` · ${namen?.[s.strom] ?? `S${s.strom}`} missed bar ${takt}: still CHANGED`).join('');
  let kopf;
  if (!hatBeat(beat)) kopf = `group lands at bar ${takt}`;
  else if (beat < ab) kopf = `group lands at bar ${takt} · ${eine(ab - beat)} beats`;
  else if (beat < ab + proTakt) kopf = `group landed at bar ${takt}`;
  else return '';
  return alle ? fehlt.slice(3) : kopf + fehlt;
}

// A refusal of the group request: the column it names (400/409 with `strom`) or none, and the sentence to show.
export function gruppenFehler(antwort) {
  const strom = Number.isInteger(antwort?.strom) ? antwort.strom : null;
  return { strom, satz: antwort?.text ?? antwort?.fehler ?? 'group failed' };
}
