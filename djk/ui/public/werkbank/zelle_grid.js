// Workbench grid on a machine cell (plan S6, P2, D11): pure functions, no DOM. The grid reads a pseudo clip made from a cell and emits the usual note
// commands (noten_neu, noten_aendern, noten_loeschen); zelleAusBefehlen applies them to a copy of the cell and returns the whole cell, which is what
// POST /maschine/zelle takes. Everything the grid does not edit (conditions bed, retrig, envelopes, locks, kit, tempo_faktor, rows) is carried over
// untouched: only the note fields the commands name change.

export const LEERE_ZELLE_BEATS = 4;                 // the length of the pseudo clip of an empty slot
export const FEHLER_FLAECHE = 'This setting lives on the machine face';
const MAX_BEAT = 100_000;
const NOTE_ENDE = 1 / 16;                           // a note start stays at least this far below the cell end
const OPTIONAL = { chance: [1, 99], wdh: [2, 8], versatz: [-95, 95], spalte: [1, 8], platz: [1, 32] };
const WAHL_FELDER = ['alle', 'ids', 'index', 'ton', 'ton_von', 'ton_bis', 'beat', 'beat_von', 'beat_bis', 'vel_von', 'vel_bis'];
const BEAT_EPS = 1e-6;

const runde = (x) => Math.round(x * 1e9) / 1e9;
const zahlOk = (x) => typeof x === 'number' && Number.isFinite(x);
const istObjekt = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
class Fehler extends Error {}
const ab = (text) => { throw new Fehler(text); };

/** The pseudo clip the grid reads for one slot. An empty slot (null) is 4 beats without notes and `id: null`. */
export function clipAusZelle(zelle, slot) {
  if (!zelle) {
    return { id: null, art: 'midi', name: nameVonSlot(slot), start_beat: 0, laenge_beats: LEERE_ZELLE_BEATS, loop_beats: LEERE_ZELLE_BEATS, noten: [], zeilen: {} };
  }
  return { id: zelle.id, art: 'midi', name: zelle.name, start_beat: 0, laenge_beats: zelle.laenge_beats, loop_beats: zelle.laenge_beats,
    noten: structuredClone(zelle.noten ?? []), zeilen: {} };
}
function nameVonSlot(slot) { return Number.isInteger(slot) && slot >= 1 && slot <= 16 ? `A${String(slot).padStart(2, '0')}` : 'A01'; }

// ---------- note fields (same limits as notenFelder in commands_helpers.ts) ----------
function feld(n, k, min, max, o, wo) {
  if (!zahlOk(n[k]) || n[k] > max || (o.offenUnten ? n[k] <= min : n[k] < min) || (o.ganz && !Number.isInteger(n[k]))) ab(`${wo}.${k}: invalid`);
}
// -> { f: fields to set, weg: optional fields to remove (null, only when teil) }
function notenFelder(n, wo, teil) {
  const f = {}, weg = [];
  for (const [k, min, max, o] of [['beat', 0, MAX_BEAT, {}], ['laenge', 0, MAX_BEAT, { offenUnten: true }], ['ton', 0, 127, { ganz: true }], ['vel', 1, 127, { ganz: true }]]) {
    if (n[k] === undefined) { if (!teil) ab(`${wo}.${k}: missing`); continue; }
    feld(n, k, min, max, o, wo);
    f[k] = n[k];
  }
  for (const k of Object.keys(OPTIONAL)) {
    if (n[k] === undefined) continue;
    if (n[k] === null && teil) { weg.push(k); continue; }
    const [min, max] = OPTIONAL[k];
    if (!zahlOk(n[k]) || !Number.isInteger(n[k]) || n[k] < min || n[k] > max || (k === 'versatz' && n[k] === 0)) ab(`${wo}.${k}: whole number ${min}..${max} expected`);
    if (k === 'spalte' && n[k] === 1) { if (teil) weg.push(k); continue; }
    f[k] = n[k];
  }
  return { f, weg };
}
const erlaube = (o, ...ok) => { for (const k of Object.keys(o)) if (!ok.includes(k)) ab(`${k}: unknown argument`); };

// ---------- selection (port of waehle / pruefeWahl in project/notes_choice.ts) ----------
function liste(x, wo, einzeln) {
  const l = einzeln && !Array.isArray(x) ? [x] : x;
  if (!Array.isArray(l) || l.length < 1 || l.length > 4096) ab(`${wo}: a list of 1..4096 entries expected`);
  return l;
}
function bereich(x, wo, min, max, ganz) {
  if (!zahlOk(x) || x < min || x > max || (ganz && !Number.isInteger(x))) ab(`${wo}: number ${min}..${max} expected`);
  return x;
}
function pruefeWahl(roh) {
  if (!istObjekt(roh)) ab('wahl: an object of criteria expected');
  for (const k of Object.keys(roh)) if (!WAHL_FELDER.includes(k)) ab(`wahl.${k}: unknown criterion`);
  if (Object.keys(roh).length === 0) ab('wahl: give at least one criterion, or alle: true');
  if (roh.alle !== undefined) {
    if (roh.alle !== true || Object.keys(roh).length > 1) ab('wahl.alle: true stands alone');
    return { alle: true };
  }
  const w = {};
  if (roh.ids !== undefined) w.ids = liste(roh.ids, 'wahl.ids', false).map((i) => (typeof i === 'string' && i !== '' ? i : ab('wahl.ids: note ids expected')));
  if (roh.index !== undefined) w.index = liste(roh.index, 'wahl.index', true).map((i) => bereich(i, 'wahl.index', 0, 1e9, true));
  if (roh.ton !== undefined) w.ton = liste(roh.ton, 'wahl.ton', true).map((t) => bereich(t, 'wahl.ton', 0, 127, true));
  if (roh.beat !== undefined) w.beat = liste(roh.beat, 'wahl.beat', true).map((b) => bereich(b, 'wahl.beat', 0, MAX_BEAT, false));
  for (const [k, min, max, ganz] of [['ton_von', 0, 127, true], ['ton_bis', 0, 127, true], ['vel_von', 1, 127, true], ['vel_bis', 1, 127, true],
    ['beat_von', 0, MAX_BEAT, false], ['beat_bis', 0, MAX_BEAT, false]]) {
    if (roh[k] !== undefined) w[k] = bereich(roh[k], `wahl.${k}`, min, max, ganz);
  }
  if (w.ton_von !== undefined && w.ton_bis !== undefined && w.ton_von > w.ton_bis) ab('wahl: ton_von is above ton_bis');
  if (w.vel_von !== undefined && w.vel_bis !== undefined && w.vel_von > w.vel_bis) ab('wahl: vel_von is above vel_bis');
  if (w.beat_von !== undefined && w.beat_bis !== undefined && w.beat_von >= w.beat_bis) ab('wahl: beat_von must be below beat_bis');
  return w;
}
function waehle(noten, w) {
  const aus = [];
  if (w.alle) noten.forEach((_, k) => aus.push(k));
  else {
    let ids = null, index = null;
    if (w.ids) {
      const da = new Set(noten.map((n) => n.id));
      for (const i of w.ids) if (!da.has(i)) ab(`noten_unbekannt: ${i}`);
      ids = new Set(w.ids);
    }
    if (w.index) {
      for (const i of w.index) if (i >= noten.length) ab(`index ${i}: the cell has ${noten.length} notes`);
      index = new Set(w.index);
    }
    noten.forEach((n, k) => {
      if (ids && !ids.has(n.id)) return;
      if (index && !index.has(k)) return;
      if (w.ton && !w.ton.includes(n.ton)) return;
      if (w.ton_von !== undefined && n.ton < w.ton_von) return;
      if (w.ton_bis !== undefined && n.ton > w.ton_bis) return;
      if (w.beat && !w.beat.some((b) => Math.abs(b - n.beat) < BEAT_EPS)) return;
      if (w.beat_von !== undefined && n.beat < w.beat_von - BEAT_EPS) return;
      if (w.beat_bis !== undefined && n.beat >= w.beat_bis - BEAT_EPS) return;
      if (w.vel_von !== undefined && n.vel < w.vel_von) return;
      if (w.vel_bis !== undefined && n.vel > w.vel_bis) return;
      aus.push(k);
    });
  }
  if (aus.length === 0) ab('keine_noten_gewaehlt: the selection picks no note');
  return aus;
}

// ---------- commands ----------
const VERSCHIEBE = ['ton', 'beat', 'vel', 'laenge'];
function verschiebeArg(roh) {
  if (!istObjekt(roh)) ab('verschiebe: an object expected');
  erlaube(roh, ...VERSCHIEBE);
  const v = {};
  for (const k of VERSCHIEBE) {
    if (roh[k] === undefined) continue;
    const ganz = k === 'ton' || k === 'vel';
    if (!zahlOk(roh[k]) || roh[k] === 0 || (ganz && !Number.isInteger(roh[k])) || Math.abs(roh[k]) > (ganz ? 127 : MAX_BEAT)) ab(`verschiebe.${k}: number other than 0 expected`);
    v[k] = roh[k];
  }
  if (Object.keys(v).length === 0) ab('verschiebe: give at least one of ton, beat, vel, laenge');
  return v;
}
const klemmeBeat = (beat, laenge) => Math.min(Math.max(0, beat), Math.max(0, laenge - NOTE_ENDE));
function pruefeNote(n, wo) {
  if (n.ton < 0 || n.ton > 127) ab(`${wo}: ton ${n.ton} is outside 0..127`);
  if (n.vel < 1 || n.vel > 127) ab(`${wo}: vel ${n.vel} is outside 1..127`);
  if (!(n.laenge > 0) || n.laenge > MAX_BEAT) ab(`${wo}: laenge ${n.laenge} must be above 0`);
}

function notenNeu(z, a) {
  erlaube(a, 'befehl', 'clip_id', 'noten');
  const vorhanden = new Set(z.noten.map((n) => n.id).filter((i) => i !== undefined));
  liste(a.noten, 'noten', false).forEach((r, i) => {
    if (!istObjekt(r)) ab(`noten[${i}]: object expected`);
    erlaube(r, 'id', 'beat', 'laenge', 'ton', 'vel', ...Object.keys(OPTIONAL));
    const { f } = notenFelder(r, `noten[${i}]`, false);
    if (f.beat >= z.laenge_beats) ab(`noten[${i}].beat: ${f.beat} lies outside the cell (${z.laenge_beats} beats)`);
    const note = {};
    if (r.id !== undefined) {
      if (typeof r.id !== 'string' || r.id === '' || vorhanden.has(r.id)) ab(`noten[${i}].id: invalid or already used`);
      vorhanden.add(r.id);
      note.id = r.id;
    }   // without id the server numbers the note (maschine_zelle_setzen)
    Object.assign(note, { beat: f.beat, laenge: f.laenge, ton: f.ton, vel: f.vel });
    for (const k of Object.keys(OPTIONAL)) if (f[k] !== undefined) note[k] = f[k];
    z.noten.push(note);
  });
}

function notenAendern(z, a) {
  erlaube(a, 'befehl', 'clip_id', 'noten', 'wahl', 'setze', 'verschiebe');
  if (a.wahl !== undefined) {
    if (a.noten !== undefined) ab('noten and wahl are exclusive');
    if (a.setze === undefined && a.verschiebe === undefined) ab('wahl: give setze and/or verschiebe');
    let f = {}, weg = [];
    if (a.setze !== undefined) {
      if (!istObjekt(a.setze)) ab('setze: an object of note fields expected');
      erlaube(a.setze, 'beat', 'laenge', 'ton', 'vel', ...Object.keys(OPTIONAL));
      ({ f, weg } = notenFelder(a.setze, 'setze', true));
      if (Object.keys(f).length === 0 && weg.length === 0) ab('setze: no field given');
    }
    const v = a.verschiebe === undefined ? {} : verschiebeArg(a.verschiebe);
    for (const k of VERSCHIEBE) if (v[k] !== undefined && f[k] !== undefined) ab(`${k}: in setze and in verschiebe, give one`);
    const pos = waehle(z.noten, pruefeWahl(a.wahl));
    const neu = z.noten.slice();
    for (const k of pos) {
      const n = { ...z.noten[k], ...f };
      for (const w of weg) delete n[w];
      if (v.ton !== undefined) n.ton += v.ton;
      if (v.vel !== undefined) n.vel += v.vel;
      if (v.beat !== undefined) n.beat = runde(klemmeBeat(n.beat + v.beat, z.laenge_beats));
      if (v.laenge !== undefined) n.laenge = runde(n.laenge + v.laenge);
      if (f.beat !== undefined) n.beat = klemmeBeat(n.beat, z.laenge_beats);
      pruefeNote(n, n.id ?? `note ${k}`);
      neu[k] = n;
    }
    z.noten = neu;
    return;
  }
  if (a.setze !== undefined || a.verschiebe !== undefined) ab('setze and verschiebe go with wahl');
  const nachId = new Map(z.noten.map((n, k) => [n.id, k]));
  const aend = liste(a.noten, 'noten', false).map((r, i) => {
    if (!istObjekt(r)) ab(`noten[${i}]: object expected`);
    erlaube(r, 'id', 'beat', 'laenge', 'ton', 'vel', ...Object.keys(OPTIONAL));
    if (typeof r.id !== 'string') ab(`noten[${i}].id: id expected`);
    const { f, weg } = notenFelder(r, `noten[${i}]`, true);
    if (Object.keys(f).length === 0 && weg.length === 0) ab(`noten[${i}]: no change given`);
    if (!nachId.has(r.id)) ab(`noten_unbekannt: ${r.id}`);
    if (f.beat !== undefined) f.beat = klemmeBeat(f.beat, z.laenge_beats);
    return { k: nachId.get(r.id), f, weg };
  });
  for (const { k, f, weg } of aend) {
    const n = { ...z.noten[k], ...f };
    for (const w of weg) delete n[w];
    z.noten[k] = n;
  }
}

function notenLoeschen(z, a) {
  erlaube(a, 'befehl', 'clip_id', 'ids', 'wahl');
  if (a.wahl !== undefined) {
    if (a.ids !== undefined) ab('ids and wahl are exclusive');
    const weg = new Set(waehle(z.noten, pruefeWahl(a.wahl)));
    z.noten = z.noten.filter((_, k) => !weg.has(k));
    return;
  }
  const da = new Set(z.noten.map((n) => n.id)), weg = new Set();
  for (const i of liste(a.ids, 'ids', false)) { if (typeof i !== 'string' || !da.has(i)) ab(`noten_unbekannt: ${String(i)}`); weg.add(i); }
  z.noten = z.noten.filter((n) => !weg.has(n.id));
}

const BEFEHLE = { noten_neu: notenNeu, noten_aendern: notenAendern, noten_loeschen: notenLoeschen };

/**
 * Applies the grid's commands to a copy of the cell and returns { zelle } (the whole cell for POST /maschine/zelle) or { fehler } (text). `zelle` null =
 * an empty slot: the first notes make a new cell (4 beats, no id: the server numbers it); `slot` (optional, 1..16) only names it. Any command other
 * than the three note commands is refused, the cell then stays as it was (the input is never changed).
 */
export function zelleAusBefehlen(zelle, befehle, slot) {
  const z = zelle ? structuredClone(zelle) : { name: nameVonSlot(slot), farbe: 0, art: 'midi', laenge_beats: LEERE_ZELLE_BEATS, noten: [] };
  if (!Array.isArray(z.noten)) z.noten = [];
  try {
    if (!Array.isArray(befehle)) ab('commands: a list expected');
    for (const b of befehle) {
      const f = istObjekt(b) ? BEFEHLE[b.befehl] : undefined;
      if (!f) return { fehler: FEHLER_FLAECHE };
      f(z, b);
    }
  } catch (e) {
    if (e instanceof Fehler) return { fehler: e.message };
    throw e;
  }
  return { zelle: z };
}
