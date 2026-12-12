// PRODUCTION (Wave Editor mini, docs/wave-editor-design.md §8.1): the pure part of the inline wave editor of an audio clip. Views, selections, snapping, the
// key table, the commands it sends, the name rule of pads. Nothing here touches the DOM or the network (wave_mini_operation.js does).
// All positions are frames of the clip's current buffer (interleaved stereo, 48 kHz): the same unit as the ranges of the edit ops on the server.
import { beatZuSek, dauerSek, sekZuBeat, bpmBei } from './tempo_map.js';

export const SR = 48000;
export const MIN_BEREICH = 4;                       // as MIN_BEREICH of wave/model.ts: a range holds at least 4 frames
export const MIN_BREITE = 64;                       // the narrowest view: 64 frames (single samples are visible at 1000 px)
export const RAND_PX = 6;                           // a pointer this close to a selection edge takes the edge
export const VORSCHAU_SEK = 0.8;                    // the preview after a slip drag: this much of the new clip start

const rund9 = (x) => Math.round(x * 1e9) / 1e9;
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// ---- the view: a half open frame range [von, bis) shown across the full width of the canvas ----------------------------------------------------------

/** The view that opens: the clip window with a margin of 15 % on each side, else the whole buffer. */
export function ansichtPassend(fenster, frames) {
  if (!fenster || fenster.bis <= fenster.von) return { von: 0, bis: frames };
  const rand = Math.max(MIN_BREITE, Math.round((fenster.bis - fenster.von) * 0.15));
  return begrenze({ von: fenster.von - rand, bis: Math.min(frames, fenster.bis) + rand }, frames);
}

/** Keeps a view inside 0..frames and at least MIN_BREITE wide. */
export function begrenze(a, frames) {
  const breite = klemme(a.bis - a.von, Math.min(MIN_BREITE, frames), frames);
  const von = klemme(a.von, 0, frames - breite);
  return { von, bis: von + breite };
}

/** Zoom by `faktor` (< 1 in, > 1 out) around `frame`, which keeps its place on the screen. */
export function zoomAnsicht(a, faktor, frame, frames) {
  const breite = a.bis - a.von, neu = klemme(breite * faktor, Math.min(MIN_BREITE, frames), frames);
  const anteil = breite > 0 ? (frame - a.von) / breite : 0.5;
  return begrenze({ von: frame - anteil * neu, bis: frame - anteil * neu + neu }, frames);
}

/** Scroll by `df` frames. */
export const scrolleAnsicht = (a, df, frames) => begrenze({ von: a.von + df, bis: a.bis + df }, frames);

/** The view centred on `frame` with its width kept (a click in the overview). */
export const zentriere = (a, frame, frames) => begrenze({ von: frame - (a.bis - a.von) / 2, bis: frame + (a.bis - a.von) / 2 }, frames);

/** The view that holds a range with a small margin (zoom to selection). */
export function ansichtUm(b, frames) {
  const rand = Math.max(MIN_BREITE / 2, Math.round((b.bis - b.von) * 0.1));
  return begrenze({ von: b.von - rand, bis: b.bis + rand }, frames);
}

export const xZuFrame = (a, x, breite) => a.von + (x / breite) * (a.bis - a.von);
export const frameZuX = (a, frame, breite) => ((frame - a.von) / (a.bis - a.von)) * breite;

// ---- the selection ------------------------------------------------------------------------------------------------------------------------------------

/** The range between two frames (any order), rounded and kept inside 0..frames; null when it is shorter than MIN_BEREICH. */
export function bereichAus(a, b, frames) {
  const von = klemme(Math.round(Math.min(a, b)), 0, frames), bis = klemme(Math.round(Math.max(a, b)), 0, frames);
  return bis - von >= MIN_BEREICH ? { von, bis } : null;
}

/** Which edge of the selection `x` is on ('von' | 'bis'), or null. */
export function randBei(auswahl, a, x, breite) {
  if (!auswahl) return null;
  const dv = Math.abs(frameZuX(a, auswahl.von, breite) - x), db = Math.abs(frameZuX(a, auswahl.bis, breite) - x);
  if (Math.min(dv, db) > RAND_PX) return null;
  return dv <= db ? 'von' : 'bis';
}

/** Snap a frame to the grid whose lines lie at `ursprung + k * schritt` (frames). */
export const rastenFrame = (frame, schritt, ursprung = 0) => (schritt > 0 ? Math.round(ursprung + Math.round((frame - ursprung) / schritt) * schritt) : frame);

/** The window of an audio clip in the frames of its buffer, or null when the clip is warped (its content moves by beats, not by an offset). */
export function fensterFrames(clip, projekt) {
  if (!clip || clip.art !== 'audio' || clip.warp?.an === true) return null;
  const karte = projekt?.tempo_karte, bpm = projekt?.tempo_bpm || 120;
  const von = Math.round((clip.offset_s ?? 0) * SR);
  return { von, bis: von + Math.round(dauerSek(karte, bpm, clip.start_beat, clip.start_beat + clip.laenge_beats) * SR) };
}

/** Frames of one grid step at the tempo where the clip starts; `schrittBeats` is the arrangement raster in beats. */
export function gitterFrames(clip, projekt, schrittBeats) {
  const bpm = bpmBei(projekt?.tempo_karte, projekt?.tempo_bpm || 120, clip.start_beat);
  return (SR * 60 / bpm) * schrittBeats;
}

// ---- the clip commands --------------------------------------------------------------------------------------------------------------------------------

/** TRIM: the clip plays only the selection. No audio is rendered: offset and length of the clip change (one clip_aendern, one undo step). */
export function fensterBefehl(clip, projekt, bereich) {
  const karte = projekt?.tempo_karte, bpm = projekt?.tempo_bpm || 120;
  const ende = sekZuBeat(karte, bpm, beatZuSek(karte, bpm, clip.start_beat) + (bereich.bis - bereich.von) / SR);
  return { befehl: 'clip_aendern', clip_id: clip.id, offset_s: rund9(bereich.von / SR), laenge_beats: rund9(ende - clip.start_beat) };
}

/** The slip: the content moves under the fixed clip edges. `dFrames` > 0 plays later material. The window start stays inside the buffer. */
export function versatzBefehl(clip, projekt, dFrames, frames) {
  const f = fensterFrames(clip, projekt);
  if (!f) return null;
  const von = klemme(f.von + Math.round(dFrames), 0, Math.max(0, frames - 1));
  if (von === f.von) return null;
  return { befehl: 'clip_aendern', clip_id: clip.id, offset_s: rund9(von / SR) };
}

/** The beat where a clip made of a range goes: behind the last clip of the track, on a bar line. */
export function neuerStart(projekt, spur) {
  const ende = Math.max(0, ...spur.clips.map((c) => c.start_beat + c.laenge_beats));
  const takt = Array.isArray(projekt?.taktart) && projekt.taktart[0] >= 2 ? projekt.taktart[0] : 4;
  return Math.ceil(ende / takt - 1e-9) * takt || 0;   // || 0: no -0 for an empty track
}

/** The kit track a slice goes to: the one last used if it still exists, else the last kit track of the project; null when there is none. */
export function kitZiel(projekt, zuletzt) {
  const kits = (projekt?.spuren ?? []).filter((s) => s.geraet?.art === 'intern' && s.geraet?.name === 'kit' && typeof s.geraet.kit === 'string');
  const s = kits.find((x) => x.id === zuletzt) ?? kits.at(-1);
  return s ? { spur_id: s.id, kit: s.geraet.kit, geraet: s.geraet } : null;
}

/** A pad bank from free text: the rule of bankAusText in sampler/kit.ts (a-z, 0-9 and _, starts with a letter, at most 16 characters). The server applies it
 *  again; the page shows what will come out of the name field. */
export function bankText(text, vorgabe = 't01') {
  const s = String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’‘`]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 16).replace(/_+$/, '');
  if (s === '') return vorgabe;
  const b = /^[0-9]/.test(s) ? `w${s}`.slice(0, 16).replace(/_+$/, '') : s;
  return /^[a-z][a-z0-9_]{0,15}$/.test(b) ? b : vorgabe;
}

// ---- the actions: one table for the buttons and the keys -------------------------------------------------------------------------------------------

/** id, button text, tooltip (with the key), key. Order = order of the buttons. */
export const AKTIONEN = [
  { id: 'vorhoeren', text: 'PLAY', taste: 'Space', titel: 'Preview the selection, or the clip when nothing is selected; again: stop' },
  { id: 'trim', text: 'TRIM', taste: 'T', titel: 'The clip plays only the selection (offset and length change, nothing is rendered)' },
  { id: 'loeschen', text: 'CUT', taste: 'Del', titel: 'Cut the selection out, the rest closes up' },
  { id: 'fade_ein', text: 'FADE IN', taste: 'I', titel: 'Fade in over the selection (equal power; Shift: linear)' },
  { id: 'fade_aus', text: 'FADE OUT', taste: 'O', titel: 'Fade out over the selection (equal power; Shift: linear)' },
  { id: 'normalisieren', text: 'NORMALISE', taste: 'N', titel: 'Normalise the selection (or the whole clip) to -1 dBFS peak; Shift: -14 LUFS' },
  { id: 'umkehren', text: 'REVERSE', taste: 'R', titel: 'Reverse the selection (or the whole clip)' },
  { id: 'leiser', text: '-1 dB', taste: '-', titel: 'Gain -1 dB on the selection (or the whole clip); Alt: 0.1 dB' },
  { id: 'lauter', text: '+1 dB', taste: '+', titel: 'Gain +1 dB on the selection (or the whole clip); Alt: 0.1 dB' },
  { id: 'als_clip', text: 'AS CLIP', taste: 'C', titel: 'The selection as a new clip behind the last clip of the track' },
  { id: 'ins_kit', text: 'TO KIT', taste: 'K', titel: 'The selection as a pad of the kit: type the pad name, Enter' },
  { id: 'undo', text: 'UNDO', taste: 'Ctrl+Z', titel: 'Undo the last step of the project' },
  { id: 'redo', text: 'REDO', taste: 'Ctrl+Shift+Z', titel: 'Redo' },
  { id: 'nullsnap', text: 'ZERO', taste: 'Z', titel: 'Snap the selection edges to zero crossings' },
  { id: 'rastersnap', text: 'GRID', taste: 'G', titel: 'Snap the selection edges to the arrangement grid (Ctrl while dragging does it for one drag)' },
  { id: 'passend', text: 'CLIP', taste: '1', titel: 'Zoom to the clip window' },
  { id: 'alles', text: 'ALL', taste: '0', titel: 'Show the whole audio' },
  { id: 'auswahlzoom', text: 'SEL', taste: '2', titel: 'Zoom to the selection' },
];
export const TITEL = new Map(AKTIONEN.map((a) => [a.id, a]));

/** The key a keydown event stands for: an action id, or null. */
export function aktionDerTaste(e) {
  const k = String(e.key ?? '');
  const strg = e.ctrlKey || e.metaKey;
  if (strg) return null;                                   // Ctrl+Z / Ctrl+Shift+Z / Ctrl+A belong to the page
  const t = k.toLowerCase();
  if (e.altKey && !/^[-+=_]$/.test(k)) return null;       // Alt+letter belongs to the browser; Alt with +/- is the fine gain step
  if (k === ' ') return 'vorhoeren';
  if (k === 'Delete' || k === 'Backspace') return 'loeschen';
  if (k === '+' || k === '=') return 'lauter';
  if (k === '-' || k === '_') return 'leiser';
  const m = { t: 'trim', i: 'fade_ein', o: 'fade_aus', n: 'normalisieren', r: 'umkehren', c: 'als_clip', k: 'ins_kit', z: 'nullsnap', g: 'rastersnap', 1: 'passend', 0: 'alles', 2: 'auswahlzoom' };
  return m[t] ?? null;
}

const FEHLT = { text: 'Select a range first: drag over the waveform' };

/** The edit ops of an audio action. `auswahl` is the selection or null; `e` the key event or {} (Shift, Alt). Returns { ops, label } or { fehler }. */
export function opsFuer(id, auswahl, e = {}) {
  const mit = auswahl ? { bereich: { von: auswahl.von, bis: auswahl.bis } } : {};
  const kurve = e.shiftKey ? 'linear' : 'equal_power';
  switch (id) {
    case 'fade_ein': return auswahl ? { ops: [{ op: 'fade', bereich: { ...mit.bereich }, richtung: 'ein', kurve }], label: 'Wave fade in' } : { fehler: FEHLT.text };
    case 'fade_aus': return auswahl ? { ops: [{ op: 'fade', bereich: { ...mit.bereich }, richtung: 'aus', kurve }], label: 'Wave fade out' } : { fehler: FEHLT.text };
    case 'loeschen': return auswahl ? { ops: [{ op: 'loeschen', bereich: { ...mit.bereich } }], label: 'Wave cut' } : { fehler: FEHLT.text };
    case 'normalisieren': return { ops: [{ op: 'normalisieren', art: e.shiftKey ? 'lufs' : 'spitze', ziel: e.shiftKey ? -14 : -1, ...mit }], label: e.shiftKey ? 'Wave normalise to -14 LUFS' : 'Wave normalise to -1 dBFS' };
    case 'umkehren': return { ops: [{ op: 'umkehren', ...mit }], label: 'Wave reverse' };
    case 'lauter': case 'leiser': {
      const db = (id === 'lauter' ? 1 : -1) * (e.altKey ? 0.1 : 1);
      return { ops: [{ op: 'gain', db, ...mit }], label: `Wave gain ${db > 0 ? '+' : ''}${db} dB` };
    }
    default: return null;
  }
}

/** The list of ops without number `i`, for `modus ersetzen` (a chip clicked away). */
export const opsOhne = (ops, i) => ops.filter((_, k) => k !== i);

const sekText = (f) => `${(f / SR).toFixed(3)} s`;
/** A short text for an op chip. */
export function opText(op) {
  const b = op.bereich ? ` ${sekText(op.bereich.von)}..${sekText(op.bereich.bis)}` : '';
  switch (op.op) {
    case 'fade': return `fade ${op.richtung}${b}`;
    case 'gain': return `${op.db > 0 ? '+' : ''}${op.db} dB${b}`;
    case 'normalisieren': return `normalise ${op.art === 'lufs' ? `${op.ziel} LUFS` : `${op.ziel} dBFS`}${b}`;
    case 'umkehren': return `reverse${b}`;
    case 'loeschen': return `cut${b}`;
    case 'trim': return `crop${b}`;
    case 'stille': return `silence${b}`;
    default: return `${op.op}${b}`;
  }
}

/** The text under the waveform: the selection and what it holds. */
export function auswahlText(auswahl, frames) {
  if (!auswahl) return frames ? `${sekText(frames)} · drag to select` : '';
  const ms = Math.round((auswahl.bis - auswahl.von) / SR * 1000);
  return `selection ${sekText(auswahl.von)} to ${sekText(auswahl.bis)} · ${ms} ms · ${auswahl.bis - auswahl.von} frames`;
}
