// The tempo lane of the PRODUCTION view (project field `tempo_karte`, commands tempo_punkt / tempo_punkt_weg): the pure helpers shared with the tests.
// No DOM; the DOM is tempo_track_operation.js. An entry { beat, bpm, rampe_beats? } is drawn at beatZuX(beat); a ramp (rampe_beats > 1) is a bar up to
// the beat where it ends. The commands are built here and refuse on the page what the server would refuse, with the server's wording where it has one.
import { bpmBei, rampeEnde } from './tempo_map.js';
import { markerZielBeat, markerZugErkannt, markerSichtbar, MARKER_ZUG_PX } from './marker.js';

export const TEMPO_LEISTE_HOEHE = 16;       // px (production.css .p-tempo-leiste has the same value)
export const TEMPO_BPM_MIN = 60;            // the project's tempo range (project/model_types.ts TEMPO_MIN / TEMPO_MAX)
export const TEMPO_BPM_MAX = 200;
export const TEMPO_RAMPE_MAX = 100000;      // beats, as MAX_BEAT of the model
export const TEMPO_AUS_TEXT = 'Map off (the hand took the tempo)';
export const TEMPO_AN_TEXT = 'Map on again';
export const TEMPO_AN_AKTION = 'tempo_karte_an';   // proj_transport {aktion}
export const TEMPO_LIVE_TEXT = 'The live container has no tempo map';
export const TEMPO_ZUG_PX = MARKER_ZUG_PX;
export const tempoZugErkannt = markerZugErkannt;
export const tempoSichtbar = markerSichtbar;
const EPS = 1e-9;

/** The beat a drag lands on: as markerZielBeat (snapped to `schritt` beats, never before beat 0). */
export const tempoZielBeat = markerZielBeat;

const zahlText = (x) => String(Math.round(x * 100) / 100);

/** The label of an entry: "140" for a step, "→ 100 / 32" for a ramp to 100 BPM over 32 beats. */
export const tempoLabel = (e) => ((e.rampe_beats ?? 1) > 1 ? `→ ${zahlText(e.bpm)} / ${zahlText(e.rampe_beats)}` : zahlText(e.bpm));

/** The entries of the project, sorted by beat; none for the live container. */
export const tempoEintraege = (p) => (p && !p.live && Array.isArray(p.tempo_karte) ? [...p.tempo_karte].sort((a, b) => a.beat - b.beat) : []);

/**
 * What the lane draws: one mark per entry { beat, bpm, rampe_beats, x, breite, label, sichtbar } (`breite` = px of the ramp bar, 0 for a step) and, left of
 * the first entry, the base tempo `basis` at beat 0 ({ beat: 0, bpm, x, label }) unless an entry sits on beat 0. `entwurf` { beat, ziel } shows one
 * entry dragged to `ziel` (display only).
 */
export function tempoMarken(p, ansicht, breite, entwurf = null) {
  const x = (b) => (b - ansicht.beat0) * ansicht.pxProBeat;
  const liste = tempoEintraege(p).map((e) => {
    const beat = entwurf && Math.abs(entwurf.beat - e.beat) < EPS ? entwurf.ziel : e.beat;
    const px = x(beat), r = e.rampe_beats ?? 1;
    return { beat, quelle: e.beat, bpm: e.bpm, rampe_beats: e.rampe_beats, x: px, breite: r > 1 ? r * ansicht.pxProBeat : 0, label: tempoLabel(e),
      sichtbar: tempoSichtbar(px, breite) || (r > 1 && px + r * ansicht.pxProBeat >= 0 && px <= breite) };
  });
  const basis = p && !p.live && !liste.some((m) => m.quelle < EPS) && typeof p.tempo_bpm === 'number'
    ? { beat: 0, bpm: p.tempo_bpm, x: x(0), label: zahlText(p.tempo_bpm), sichtbar: tempoSichtbar(x(0), breite) } : null;
  return { eintraege: liste, basis };
}

/** { aus, text, titel } of the lane: `aus` when the core reports the map as off or overridden by the hand (`arr.tempo_karte`, task 18; absent before). */
export function tempoLeisteZustand(p, arr) {
  if (p?.live) return { aus: false, text: TEMPO_LIVE_TEXT, titel: TEMPO_LIVE_TEXT };
  const z = arr?.tempo_karte;
  if (z === 'uebersteuert' || z === 'aus') return { aus: true, text: TEMPO_AUS_TEXT, titel: TEMPO_AUS_TEXT };
  const n = tempoEintraege(p).length;
  const text = n === 0 ? `No tempo map: ${zahlText(p?.tempo_bpm ?? 0)} BPM everywhere` : `Tempo map: ${n} ${n === 1 ? 'entry' : 'entries'}`;
  return { aus: false, text, titel: `${text}. Double click the lane adds an entry, double click an entry edits it, Delete removes it, drag moves it.` };
}

const punkt = (beat, bpm, r) => ({ befehl: 'tempo_punkt', beat, bpm, ...(r !== undefined && r > 1 ? { rampe_beats: r } : {}) });

/** The ramp of the entry before `beat` still runs there: the server refuses (tempo_ueberlappung), the page says so first. */
function ueberlappung(p, beat, ohne) {
  const v = tempoEintraege(p).filter((e) => Math.abs(e.beat - ohne) >= EPS && e.beat < beat - EPS).pop();
  return v && rampeEnde(v) > beat + EPS ? `The ramp at beat ${v.beat} ends on beat ${rampeEnde(v)}, after this entry` : null;
}
/** The entry ahead must start after this entry's ramp ended. */
function ueberlappungVor(p, beat, r, ohne) {
  const n = tempoEintraege(p).find((e) => Math.abs(e.beat - ohne) >= EPS && e.beat > beat + EPS);
  return n && beat + r > n.beat + EPS ? `The ramp from beat ${beat} ends on beat ${beat + r}, after the entry at beat ${n.beat}` : null;
}
const besetzt = (p, beat, ohne) => tempoEintraege(p).some((e) => Math.abs(e.beat - ohne) >= EPS && Math.abs(e.beat - beat) < EPS);

/** The drag of the entry on `beat0` to `ziel`: { befehle: [tempo_punkt_weg, tempo_punkt] } for ONE proj_aendern call, or { fehler }. No move: { befehle: [] }. */
export function tempoZugBefehle(p, beat0, ziel) {
  const e = tempoEintraege(p).find((x) => Math.abs(x.beat - beat0) < EPS);
  if (!e) return { fehler: 'The tempo entry is gone' };
  if (Math.abs(ziel - beat0) < EPS) return { befehle: [] };
  if (besetzt(p, ziel, beat0)) return { fehler: `There is already a tempo entry on beat ${ziel}` };
  const f = ueberlappung(p, ziel, beat0) ?? ueberlappungVor(p, ziel, e.rampe_beats ?? 1, beat0);
  if (f) return { fehler: f };
  return { befehle: [{ befehl: 'tempo_punkt_weg', beat: beat0 }, punkt(ziel, e.bpm, e.rampe_beats)] };
}

/** Number from the editor field: a plain decimal number or null (no unit, no exponent, no blanks inside). */
const feldZahl = (t) => (typeof t === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(t) ? Number(t) : null);

/** The editor's values of the entry on `beat`: bpm and length of the ramp as typed. An empty ramp field means a step. { befehle } or { fehler }. */
export function tempoEditorBefehle(p, beat, bpmText, rampeText) {
  const e = tempoEintraege(p).find((x) => Math.abs(x.beat - beat) < EPS);
  if (!e) return { fehler: 'The tempo entry is gone' };
  const bpm = feldZahl(bpmText);
  if (bpm === null || bpm < TEMPO_BPM_MIN || bpm > TEMPO_BPM_MAX) return { fehler: `bpm: number ${TEMPO_BPM_MIN}..${TEMPO_BPM_MAX} expected` };
  const leer = typeof rampeText !== 'string' || rampeText.trim() === '';
  const r = leer ? 1 : feldZahl(rampeText);
  if (r === null || r < 1 || r > TEMPO_RAMPE_MAX) return { fehler: `ramp: number of beats 1..${TEMPO_RAMPE_MAX} expected (empty = a step)` };
  const f = ueberlappungVor(p, beat, r, beat);
  if (f) return { fehler: f };
  if (bpm === e.bpm && r === (e.rampe_beats ?? 1)) return { befehle: [] };
  return { befehle: [punkt(beat, bpm, r)] };
}

/** A new entry on `beat` (double click on the empty lane) with the tempo that plays there; { befehle } or { fehler }. */
export function tempoNeuBefehle(p, beat) {
  if (!p || p.live) return { fehler: TEMPO_LIVE_TEXT };
  if (besetzt(p, beat, -1)) return { fehler: `There is already a tempo entry on beat ${beat}` };
  const f = ueberlappung(p, beat, -1);
  if (f) return { fehler: f };
  const bpm = Math.min(TEMPO_BPM_MAX, Math.max(TEMPO_BPM_MIN, Math.round(bpmBei(p.tempo_karte, p.tempo_bpm, beat) * 100) / 100));
  return { befehle: [punkt(beat, bpm)] };
}

/** Remove the entry on `beat`. */
export const tempoLoeschBefehle = (beat) => ({ befehle: [{ befehl: 'tempo_punkt_weg', beat }] });
