// Machine frame model (pure): what the frame draws from the stand of GET /maschine/stand. No DOM, no fetch.
import { RASTER, farbeVon } from '../loopdeck/model.js';
import { schrittBeats } from './schritt_grid.js';

export const RASTER_M = [...RASTER, ['ende', 'END']];
export const TYP_WORT = { rb338: 'RB-338', takt16: 'TAKT-16', lowline: 'LOWLINE', rawline: 'RAWLINE', frei: 'FREE BOX' };

const leerLauf = () => ({ muster: null, ab_beat: 0, wartend: null, durchlauf: null, aendert: false });

// The 16 key states of a set of tracks with one run state: pending wins over playing, a filled idle pattern is `voll`.
function musterReihe(da, spuren, lauf) {
  return Array.from({ length: 16 }, (_, i) => {
    const r = i + 1;
    let zustand = 'leer';
    if (da) {
      if (lauf.wartend?.muster === r) zustand = 'wartend';
      else if (lauf.muster === r) zustand = 'spielt';
      else if (spuren.some((s) => s.zellen?.[i] != null)) zustand = 'voll';
    }
    let farbe = null;
    for (const s of spuren) { const z = s.zellen?.[i]; if (z) { farbe = farbeVon(z.farbe); break; } }
    return { nr: r, zustand, farbe };
  });
}

export function maschineAnsicht(eintrag, platz) {
  const spuren = eintrag?.spuren ?? [];
  const lauf = eintrag?.lauf ?? leerLauf();
  const da = !!eintrag;
  return {
    platz, da, typ: eintrag?.typ ?? null, wort: TYP_WORT[eintrag?.typ] ?? '', raster: eintrag?.raster ?? null,
    perform: !!eintrag?.perform, fill: !!eintrag?.fill,
    ...(eintrag?.life ? { life: eintrag.life } : {}),   // LIFE as it is set (life.js)
    ...(eintrag?.groove ? { groove: eintrag.groove } : {}),   // GROOVE as it is set (groove.js)
    kanal: eintrag?.kanal ?? {},   // the mixer strips '1'..'n' and 'master' (machine_channel.ts)
    // per track: its own 16 key states (from its own cells and its own run state; a stand without per-track `lauf` falls back to the machine's)
    spuren: spuren.map((s, i) => {
      const l = s.lauf ?? lauf;
      return { nr: i + 1, spur_id: s.spur_id, name: s.name, ...(s.label ? { label: s.label } : {}), muster: musterReihe(da, [s], l), spielt: l.muster ?? null,
        wartet: l.wartend?.muster ?? null, stoppWartet: !!l.wartend && l.wartend.muster === null, aendert: !!l.aendert,
        aufnahme: s.aufnahme ?? null, kette: s.kette ?? null };
    }),
    kette: eintrag?.kette ?? null,   // the machine chain {muster, pos} or null; the units carry their own
    muster: musterReihe(da, spuren, lauf),
    spielt: eintrag && lauf.muster ? lauf.muster : null,
    wartet: eintrag && lauf.wartend?.muster ? lauf.wartend.muster : null,
    stoppWartet: !!eintrag && !!lauf.wartend && lauf.wartend.muster === null,
  };
}

// Event {platz, lauf, spuren?}: replaces the run state of one machine (and of its tracks) in the stand. `lauf: null` = a new core generation cleared
// everything. True when something changed.
export function laufEreignis(stand, f) {
  const e = stand?.[String(f?.platz)];
  if (!e) return false;
  const neu = f.lauf === null ? leerLauf() : f.lauf;
  if (!neu || typeof neu !== 'object') return false;
  let geaendert = false;
  if (JSON.stringify(e.lauf ?? null) !== JSON.stringify(neu)) { e.lauf = neu; geaendert = true; }
  for (const [i, s] of (e.spuren ?? []).entries()) {
    const l = f.lauf === null ? leerLauf() : Array.isArray(f.spuren) ? f.spuren[i] : undefined;
    if (!l || typeof l !== 'object') continue;
    if (JSON.stringify(s.lauf ?? null) !== JSON.stringify(l)) { s.lauf = l; geaendert = true; }
  }
  return geaendert;
}

// Event {platz, spur: 1..n, werte: {key: value}}: the knob values that sound, merged into `spuren[spur - 1].werte` of the stand. True when something changed.
export function werteEreignis(stand, f) {
  const s = stand?.[String(f?.platz)]?.spuren?.[Number(f?.spur) - 1];
  if (!s || !f.werte || typeof f.werte !== 'object') return false;
  let geaendert = false;
  s.werte ??= {};
  for (const [k, v] of Object.entries(f.werte)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || s.werte[k] === v) continue;
    s.werte[k] = v; geaendert = true;
  }
  return geaendert;
}

// Event {platz, spur: 1..n, aufnahme: null | {modus, offen, schritte, quant, start, ab_beat, einzaehl, pass, geister, klick}, letzter_take}: the recording take of one unit
// (REC armed, notes waiting for their flush, undo depth, the play-in setting in force, the count-in number, the notes played and not written yet).
// The whole take is kept: the play-in bar and the step views read it. True when something changed.
export function aufnahmeEreignis(stand, f) {
  const s = stand?.[String(f?.platz)]?.spuren?.[Number(f?.spur) - 1];
  const a = f?.aufnahme;
  if (!s || a === undefined || (a !== null && typeof a !== 'object')) return false;
  const neu = a === null ? null : { ...a };
  let geaendert = false;
  // `letzter_take`: the unit keeps a take that QUANT LETZTE / UNDO PASS can still work on (it outlives the take itself)
  if (typeof f.letzter_take === 'boolean' && s.letzter_take !== f.letzter_take) { s.letzter_take = f.letzter_take; geaendert = true; }
  if (JSON.stringify(s.aufnahme ?? null) !== JSON.stringify(neu)) { s.aufnahme = neu; geaendert = true; }
  return geaendert;
}

// Event {platz, spur: 1..n, einspiel: {quant: {raster, staerke, swing, vel}, start, klick}}: the play-in setting of one unit (it outlives a take). The click is one
// switch of the whole studio, so every unit of every machine takes it. True when something changed.
export function einspielEreignis(stand, f) {
  const e = stand?.[String(f?.platz)], s = e?.spuren?.[Number(f?.spur) - 1], n = f?.einspiel;
  if (!s || !n || typeof n !== 'object') return false;
  const neu = { quant: { ...(n.quant ?? {}) }, start: n.start, klick: n.klick === true };
  let geaendert = false;
  if (JSON.stringify(s.einspiel ?? null) !== JSON.stringify(neu)) { s.einspiel = neu; geaendert = true; }
  for (const x of Object.values(stand)) {
    for (const t of x?.spuren ?? []) {
      if (t === s || !t.einspiel || t.einspiel.klick === neu.klick) continue;
      t.einspiel = { ...t.einspiel, klick: neu.klick }; geaendert = true;
    }
  }
  return geaendert;
}

// Event {schritt_tasten: bool}: the STEP KEYS switch of the whole studio; every stand entry carries it. True when something changed.
export function schrittTastenEreignis(stand, f) {
  const an = f?.schritt_tasten === true;
  let geaendert = false;
  for (const x of Object.values(stand ?? {})) if (x && typeof x === 'object' && x.schritt_tasten !== an) { x.schritt_tasten = an; geaendert = true; }
  return geaendert;
}

// Event {platz, kette: {maschine, spuren}, fehler?, text?}: the chain state of one machine ({muster: [..], pos} or null for the machine and each unit).
// True when something changed.
export function ketteEreignis(stand, f) {
  const e = stand?.[String(f?.platz)], k = f?.kette;
  if (!e || !k || typeof k !== 'object') return false;
  const gut = (x) => (x && typeof x === 'object' && Array.isArray(x.muster) ? { muster: [...x.muster], pos: x.pos } : null);
  let geaendert = false;
  const setze = (o, neu) => { if (JSON.stringify(o.kette ?? null) !== JSON.stringify(neu)) { o.kette = neu; geaendert = true; } };
  setze(e, gut(k.maschine));
  for (const [i, s] of (e.spuren ?? []).entries()) setze(s, gut(Array.isArray(k.spuren) ? k.spuren[i] : null));
  return geaendert;
}

// The pattern the faces edit: the chosen one (1..16), else the playing one, else 1.
export function bearbeitMuster(ansicht, gewaehlt) {
  if (Number.isInteger(gewaehlt) && gewaehlt >= 1 && gewaehlt <= 16) return gewaehlt;
  return ansicht?.spielt ?? 1;
}

// The pattern one unit of an RB-338 edits: the pinned one (1..16), else the pattern it waits for, else the one it plays, else the machine's edit pattern.
// `lauf` is the run state of that unit (`stand.spuren[nr - 1].lauf`); a pending stop is no target.
export function bearbeitZiel(lauf, gewaehlt, editMuster) {
  if (Number.isInteger(gewaehlt) && gewaehlt >= 1 && gewaehlt <= 16) return gewaehlt;
  return lauf?.wartend?.muster ?? lauf?.muster ?? editMuster;
}

// Running light: the 0-based step the playing cell is at, or null (swing ignored). The step is the cell's `schritt` (default 1/16).
export function laufSchritt(lauf, zelle, beat) {
  if (!lauf || lauf.muster == null || !zelle || beat == null || !Number.isFinite(beat)) return null;
  if (beat < lauf.ab_beat) return null;
  const P = zelle.laenge_beats / (zelle.tempo_faktor ?? 1), L = zelle.laenge_beats / schrittBeats(zelle);   // L = steps of the cell: 4 per beat at 1/16
  if (!(P > 0)) return null;
  return Math.floor((((beat - lauf.ab_beat) % P + P) % P) / P * L);
}
