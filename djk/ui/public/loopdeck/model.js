// Loop player view state (plan loop deck P2, plan L-P5): pure functions, no DOM. The `player` of the page server's GET /loopdeck/stand and the SSE event
// { a: 'loopdeck', f: { track, lauf } } become what the view draws; the play position comes from the page's beat clock.
import { pultFencedLoopCells, pultFencedLoopTracks } from '../pult.js';

// Cell colours, index 0..15 (the Traktor Kontrol S8 bridge uses the same table).
export const FARBEN = ['#ff4030', '#ff8020', '#ffbe20', '#e6e628', '#96e628', '#32dc46', '#1edc8c', '#1edcdc',
  '#28a0ff', '#3c5aff', '#8250ff', '#be46f0', '#f046c8', '#ff5082', '#c8c8c8', '#8c96aa'];
export const farbeVon = (i) => FARBEN[Number.isInteger(i) && i >= 0 && i < FARBEN.length ? i : 14];

// Grid values of the server and the labels of the selector.
export const RASTER = [['1/4', '1/4'], ['1/2', '1/2'], ['1', '1'], ['takt', 'BAR'], ['4takte', '4']];
export const rasterText = (r) => RASTER.find(([w]) => w === r)?.[1] ?? String(r ?? '');

export const SPUREN = pultFencedLoopTracks, ZELLEN = pultFencedLoopCells, SR = 48000;
// The colour of a track: its entry of the cell colour table, by number (every second one, so neighbours differ well).
export const spurFarbe = (track) => FARBEN[((track - 1) * 2) % FARBEN.length];
export const leerLauf = () => ({ zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });

// The clock: the last known core beat and tempo with the local time they arrived. Extrapolates between events.
export const neueUhr = () => ({ beat: 0, bpm: 0, ms: 0, da: false });
export function uhrMelde(uhr, beat, bpm, ms) {
  if (!Number.isFinite(beat) || !Number.isFinite(bpm)) return uhr;
  uhr.beat = beat; uhr.bpm = bpm; uhr.ms = ms; uhr.da = true;
  return uhr;
}
export const beatJetzt = (uhr, ms) => (uhr.da ? uhr.beat + Math.max(0, ms - uhr.ms) * uhr.bpm / 60000 : null);

// Length of a cell in beats: its own field, else from the decoded length at the tempo.
export function zellBeats(z, bpm) {
  if (!z) return null;
  if (Number.isFinite(z.beats) && z.beats > 0) return z.beats;
  const t = Number.isFinite(z.bpm) && z.bpm > 0 ? z.bpm : bpm;
  return Number.isFinite(z.frames) && z.frames > 0 && t > 0 ? z.frames / SR * t / 60 : null;
}

// Play position 0..1 of a cell: p = ((beat - ab_beat + versatz) mod beats) / beats. A one-shot does not wrap (stays at 1 once played out).
// null: nothing to show (no clock, no length, not playing).
export function spielPos(lauf, zelle, beat, bpm) {
  if (!lauf || !lauf.zelle || lauf.verwaist || beat === null || beat === undefined) return null;
  const n = zellBeats(zelle, bpm);
  if (!n) return null;
  const roh = beat - lauf.ab_beat + (lauf.versatz_beats ?? 0);
  if (zelle.art === 'einmal') return Math.min(1, Math.max(0, roh / n));
  if (roh < 0) return Math.max(0, (lauf.versatz_beats ?? 0) / n);   // before the launch took effect: the start position
  return (roh % n) / n;
}

// State of one cell row: leer | voll | wartend | spielt (a pending start of this cell wins over playing while it replays).
export function zellZustand(spur, i) {
  const z = spur.zellen?.[i] ?? null;
  if (!z) return 'leer';
  const nr = i + 1, l = spur.lauf ?? leerLauf();
  if (l.wartend && l.wartend.zelle === nr) return 'wartend';
  if (l.zelle === nr && !l.verwaist) return 'spielt';
  return 'voll';
}

// What the player shows. `player` is GET /loopdeck/stand's `player`, or null (no live project: the empty grid).
export function playerAnsicht(player) {
  const spuren = Array.from({ length: SPUREN }, (_, k) => {
    const s = player?.tracks?.[k] ?? { name: `L${k + 1}`, fader_db: 0, mute: false, filter: 0, zellen: [], lauf: leerLauf() };
    const lauf = s.lauf ?? leerLauf();
    const zellen = Array.from({ length: ZELLEN }, (_, i) => {
      const z = s.zellen?.[i] ?? null;
      return { nr: i + 1, zustand: zellZustand({ zellen: s.zellen, lauf }, i), name: z?.name ?? '', art: z?.art ?? 'loop', farbe: z ? farbeVon(z.farbe) : null, sha: z?.sha256 ?? null,
        laedt: !!z && z.frames === null };   // the stand says `frames: null` until the audio is decoded
    });
    const spielt = !!lauf.zelle;
    const z = spielt && !lauf.verwaist ? s.zellen?.[lauf.zelle - 1] ?? null : null;
    return {
      // the track number 1..SPUREN (never the project track number `nr` of the stand)
      nr: k + 1, name: s.name, faderDb: s.fader_db ?? 0, mute: !!s.mute, filter: s.filter ?? 0, zellen, lauf,
      spielt, verwaist: spielt && !!lauf.verwaist, stoppWartet: !!lauf.wartend && lauf.wartend.zelle === null,
      titel: z ? z.name : (spielt ? (lauf.verwaist ? 'playing (cell replaced)' : 'playing (cell cleared)') : ''), sha: z?.sha256 ?? null, spielZelle: z,
    };
  });
  return { da: !!player, raster: player?.raster ?? '1', spuren };
}

// SSE { track, lauf }: replaces the run state of one track, returns true when the player held that track.
export function laufEreignis(player, f) {
  const s = player?.tracks?.[Number(f?.track) - 1];
  if (!s || !f.lauf) return false;
  const l = { ...leerLauf(), ...f.lauf };
  l.zelle = l.zelle || null;   // 0 = silent in the core state
  if (l.wartend) l.wartend = { ...l.wartend, zelle: l.wartend.zelle || null };
  s.lauf = l;
  return true;
}

// ---------- the one load target (LIBRARY > LOOPS and LIBRARY > BROWSE) ----------
// One target for every loop row: a cell of the loop player. A target is named the same way everywhere, in words: "loop player, track t, row r".
export const zielLang = (z) => `loop player, track ${z.track}, row ${z.zelle}`;
// A track plays a cell when its run state says so and no stop is pending (the server refuses a swap on a track whose stop waits: spur_still).
const spieltZelle = (spur, nr) => { const l = spur?.lauf; return !!l && l.zelle === nr && !l.verwaist && !(l.wartend && l.wartend.zelle === null); };

// What LOAD does right now and what the target line says. `player`: the stand's player or null; `wahl`: the cell the owner clicked ({ track, zelle }) or null.
// Without a chosen cell the target is the first empty cell of the player (by track, then row). The result always names one cell; LOAD sends it explicitly.
// art: 'laden' (empty cell) | 'ersetzen' (occupied: replaces, one undo step) | 'tausch' (occupied and playing: gapless swap) | 'voll' (no target, LOAD off).
export function ladeZiel(player, wahl) {
  const zelleAn = (s, r) => player?.tracks?.[s - 1]?.zellen?.[r - 1] ?? null;
  let track = null, zelle = null;
  if (wahl && wahl.track >= 1 && wahl.track <= SPUREN && wahl.zelle >= 1 && wahl.zelle <= ZELLEN) { track = wahl.track; zelle = wahl.zelle; }
  else {
    for (let s = 1; s <= SPUREN && track === null; s++) for (let r = 1; r <= ZELLEN; r++) if (!zelleAn(s, r)) { track = s; zelle = r; break; }
  }
  if (track === null) return { art: 'voll', track: null, zelle: null, aus: true, text: 'The loop player is full: click a cell to replace it' };
  const z = { track, zelle, aus: false };
  const inhalt = zelleAn(track, zelle);
  const kopf = `Target: ${zielLang(z)}`;
  if (!inhalt) return { ...z, art: 'laden', text: `${kopf}: empty` };
  if (spieltZelle(player.tracks[track - 1], zelle)) return { ...z, art: 'tausch', name: inhalt.name ?? '', text: `${kopf}: playing, LOAD swaps in without a gap` };
  return { ...z, art: 'ersetzen', name: inhalt.name ?? '', text: `${kopf}: holds "${inhalt.name ?? ''}", LOAD replaces it` };
}
// The confirmation after LOAD, by what it did.
export function ladeMeldung(art, z) {
  const wo = zielLang(z);
  return art === 'tausch' ? `Swapped into ${wo}` : art === 'ersetzen' ? `Replaced ${wo}` : `Loaded into ${wo}`;
}
