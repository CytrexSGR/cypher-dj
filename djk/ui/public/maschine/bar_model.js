// TAKT face: pure model. Trigs, panel pages, kit and parameter locks of a machine cell (spec 3.3, 3.4, 4). No DOM.
// One step = the `schritt` of the cell in beats (S-FEIN: 0.25 = 1/16 by default, 0.125 = 1/32, see schritt_grid.js): every reader and writer takes the step from the cell
// it is given, a cell without `schritt` computes exactly as it did at a fixed 1/16. Cells are never mutated: every writer returns a new cell.
import { klemme } from '../util.js';
import { schrittBeats } from './schritt_grid.js';

const EPS = 1e-6;
const LOCK_EPS = 1e-4;
export const LAENGEN = [0.0625, 0.125, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 8, 16];
export const RETRIG_RATEN = ['1/1', '1/2', '1/3', '1/4', '1/5', '1/6', '1/8', '1/10', '1/12', '1/16', '1/20', '1/24', '1/32', '1/40', '1/48', '1/64', '1/80'];
const BED_FEST = new Set(['pre', '!pre', 'nei', '!nei', '1st', '!1st', 'lst', '!lst', 'fill', '!fill']);
export const TRIG_VORGABE = { ton: 60, vel: 100, laenge: 0.25 };   // laenge: the default note length of a 1/16 cell; a cell of another step defaults to its step (trigVorgabe)

/** The TRIG defaults of a cell: the note length is one step of the cell (a trig lasts until the next step). */
export const trigVorgabe = (zelle) => ({ ...TRIG_VORGABE, laenge: schrittBeats(zelle) });

export function bedingungOk(b) {
  if (b === '') return true;
  if (typeof b !== 'string') return false;
  if (BED_FEST.has(b)) return true;
  const m = /^!?(\d):(\d)$/.exec(b);
  return !!m && +m[1] >= 1 && +m[1] <= +m[2] && +m[2] <= 8;
}

const schrittVon = (beat, sb) => Math.floor(beat / sb + EPS);
const naechsteLaenge = (x) => LAENGEN.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
const laengeSchritte = (zelle, L) => L ?? Math.round((zelle?.laenge_beats ?? 4) / schrittBeats(zelle));

export const seitenZahl = (L) => Math.min(8, Math.ceil(L / 16));

// ---- trigs ------------------------------------------------------------------------------------------------------------

// The first note on a step (earliest beat, then array order) is the trig. With `ton` only the notes of that pitch count (one drum lane).
function trigNoten(zelle, L, ton) {
  const karte = new Map(), sb = schrittBeats(zelle);
  for (const n of zelle?.noten || []) {
    if (!(n.beat >= 0) || (ton !== undefined && n.ton !== ton)) continue;
    const i = schrittVon(n.beat, sb);
    if (i >= L) continue;
    const alt = karte.get(i);
    if (!alt || n.beat < alt.beat - EPS) karte.set(i, n);
  }
  return karte;
}

export function trigsAusZelle(zelle, L, ton) {
  const len = laengeSchritte(zelle, L);
  const aus = Array.from({ length: len }, () => null);
  for (const [i, n] of trigNoten(zelle, len, ton)) {
    const t = { ton: n.ton, vel: n.vel, laenge: n.laenge, note: n };
    if (n.chance !== undefined) t.chance = n.chance;
    if (n.bed !== undefined) t.bed = n.bed;
    if (n.retrig !== undefined) t.retrig = n.retrig;
    aus[i] = t;
  }
  return aus;
}

export function wendeFelder(note, felder) {
  const n = { ...note };
  if ('ton' in felder) n.ton = klemme(Math.round(felder.ton), 0, 127);
  if ('vel' in felder) n.vel = klemme(Math.round(felder.vel), 1, 127);
  if ('laenge' in felder) n.laenge = naechsteLaenge(felder.laenge);
  if ('chance' in felder) {
    const c = felder.chance;
    if (c === null || c === undefined || c >= 100) delete n.chance;
    else n.chance = klemme(Math.round(c), 1, 99);
  }
  if ('bed' in felder && bedingungOk(felder.bed)) {
    if (felder.bed === '') delete n.bed; else n.bed = felder.bed;
  }
  if ('retrig' in felder) {
    const r = felder.retrig;
    if (r === null || r === undefined) delete n.retrig;
    else {
      n.retrig = { rate: klemme(Math.round(r.rate), 0, 16), vfad: klemme(Math.round(r.vfad ?? 0), -64, 64) };
      delete n.wdh;   // retrig and wdh exclude each other (spec 3.4)
    }
  }
  return n;
}

// felder null removes every note of step i; otherwise the trig is updated (id and unknown fields kept) or added at beat i * step of the cell.
// An invalid `bed` is ignored (field left as it was).
export function setzeTrig(zelle, i, felder, vorgabe, ton) {
  const noten = zelle?.noten || [], sb = schrittBeats(zelle);
  const aufSchritt = (n) => n.beat >= 0 && schrittVon(n.beat, sb) === i && (ton === undefined || n.ton === ton);
  if (felder === null) return { ...zelle, noten: noten.filter((n) => !aufSchritt(n)) };
  const trig = trigNoten(zelle, Infinity, ton).get(i);
  if (trig) return { ...zelle, noten: noten.map((n) => (n === trig ? wendeFelder(n, felder) : n)) };
  const basis = { beat: i * sb, ...trigVorgabe(zelle), ...(vorgabe || {}) };
  return { ...zelle, noten: [...noten, wendeFelder(basis, felder)] };
}

// ---- panel pages ------------------------------------------------------------------------------------------------------

const SEITEN = { SRC: ['src'], FLTR: ['fltr', 'filter'], AMP: ['amp'], FX: ['fx'], MOD: ['mod'] };
// The box of a section on a page with another name (Main, East, Operators), by what the section is called. Everything else makes the sound: SRC.
const SECTION_BOX = [['FLTR', /filter|vcf/], ['AMP', /\bamp|\bout\b|output|master|\bgate\b/], ['FX', /\bfx\b|chorus|delay|echo|reverb|phaser/],
  ['MOD', /lfo|\bmod|\benv|envelope|motion|velocity|chaos|drift|\bfunc|\bs&h/]];
const boxOfSection = (s) => { const name = `${s.title ?? s.id ?? ''}`.toLowerCase(); return SECTION_BOX.find(([, rx]) => rx.test(name))?.[0] ?? 'SRC'; };
// the choices of a control that is picked instead of turned (a selector, a switch), or null
const wahlVon = (c) => (c.type === 'switch' ? ['OFF', 'ON'] : c.type === 'selector' && c.options?.length > 1 ? c.options : null);
const istRegler = (c) => c.type === 'knob' || c.type === 'fader';
/** The controls of a section one by one: an XY field is two knobs (its label names both, "Cutoff / Depth"). */
export const einzelRegler = (s) => (s.controls || []).flatMap((c) => (c.type !== 'xy' ? [c] : ['x', 'y'].map((a, i) => ({
  type: 'knob', label: String(c.label ?? '').split('/')[i]?.trim() || undefined, bind: c.bind?.[a], format: c[`${a}format`] }))));
const reglerNr = (c) => {
  const m = /^k(\d+)$/.exec(c?.bind?.param ?? '');
  return m ? +m[1] : null;
};

export function seitenAusPanel(panel, regler, namen) {
  const aus = {};
  for (const key of Object.keys(SEITEN)) aus[key] = [];
  if (!panel) return aus;
  const reg = regler || {};
  const seiten = panel.pages || [];
  const eintrag = (c, nr) => {
    const r = reg[nr] ?? reg['k' + nr], wahl = wahlVon(c);
    // a choice sits at i / (n - 1); its default in the panel is an index
    const start = wahl && typeof c.default === 'number' ? c.default / (wahl.length - 1) : 0.5;
    return {
      nr,
      name: c.label ?? namen?.['k' + nr] ?? namen?.[nr] ?? 'Param ' + nr,
      rastet: r?.rastet === 1,
      vorgabe: r?.vorgabe ?? start,
      ...(wahl ? { wahl } : {}),
      ...(c.mitte_aus ? { mitteAus: true } : {}),
    };
  };
  const gesehen = new Set(), sektionVon = new Map(), sections = panel.sections || [];
  const nimm = (key, s, c, nr) => { const e = eintrag(c, nr); gesehen.add(nr); sektionVon.set(e, s); aus[key].push(e); };
  const setze = (key, s) => {
    for (const c of einzelRegler(s)) {
      const nr = istRegler(c) || wahlVon(c) ? reglerNr(c) : null;
      if (nr === null || gesehen.has(nr)) continue;   // every control of a page (rule 4: no live knob is left out; takt-stimme FLTR has ten)
      nimm(key, s, c, nr);
    }
  };
  // two sections of one box with the same word (the Rate of LFO, LFO 2 and Chaos): their knobs carry the name of the section
  const trenne = () => {
    for (const liste of Object.values(aus)) {
      const mitWort = new Map();   // name -> the sections that use it in this box
      for (const e of liste) mitWort.set(e.name, new Set(mitWort.get(e.name)).add(sektionVon.get(e)));
      const doppelt = new Set([...mitWort.values()].filter((x) => x.size > 1).flatMap((x) => [...x]));
      for (const e of liste) {
        const s = sektionVon.get(e), titel = String(s?.title ?? '').split(' / ')[0];
        if (titel && doppelt.has(s) && !e.name.toLowerCase().startsWith(titel.toLowerCase())) e.name = `${titel} ${e.name}`;
      }
    }
  };
  const seiteVon = new Map();   // page id -> box
  for (const [key, namenListe] of Object.entries(SEITEN)) {
    for (const p of seiten) if (namenListe.includes(String(p.id).toLowerCase()) || namenListe.includes(String(p.title ?? '').toLowerCase())) seiteVon.set(p.id, key);
  }
  const knoepfeZahl = sections.reduce((n, s) => n + einzelRegler(s).filter((c) => istRegler(c) && reglerNr(c) !== null).length, 0);
  const keys = Object.keys(SEITEN), JE_SEITE = 8;
  // A panel with some of the five page names, or with more knobs than five pages of eight: a section on any other page goes into the box its name
  // says (a big synthesizer has Main, Mod and FX: its oscillators, filter and envelopes stand on Main).
  if (seiteVon.size || knoepfeZahl > keys.length * JE_SEITE) {
    for (const s of sections) if (!seiteVon.has(s.page)) setze(boxOfSection(s), s);
    for (const s of sections) if (seiteVon.has(s.page)) setze(seiteVon.get(s.page), s);
    trenne();
    return aus;
  }
  // A panel without any of the five page names (bass-acid, drums-808, an automatic panel without pages): its knobs in panel order, eight per page.
  // A selector or switch takes none of the eight places: it goes to the page of the knob before it.
  let knoepfe = 0, seite = keys[0];
  for (const s of sections) {
    for (const c of einzelRegler(s)) {
      const nr = istRegler(c) || wahlVon(c) ? reglerNr(c) : null;
      if (nr === null || gesehen.has(nr)) continue;
      if (istRegler(c)) seite = keys[Math.floor(knoepfe++ / JE_SEITE)];
      nimm(seite, s, c, nr);
    }
  }
  trenne();
  return aus;
}

// ---- lock partners (controller decision 2) ----------------------------------------------------------------------------
// Cutoff, Reso, Volume and Pan are not latched. Their locks go to latched partner knobs as offsets; the lane value is the
// partner's knob position 0..1 over its range. On unlocked steps the lane holds the neutral position (0.5 on all four).
// Ranges of the main knobs (plan S1 C2): k9 20..20000 Hz log, k10 0..1, k23 0..2 x, k24 -1..1.
export const LOCK_NEUTRAL = 0.5;
export const LOCK_PARTNER = {
  9: { partner: 42, min: -48, max: 48 },    // semitones
  10: { partner: 43, min: -1, max: 1 },     // added
  23: { partner: 44, min: 0, max: 2 },      // factor
  24: { partner: 45, min: -1, max: 1 },     // added
};
export const lockPartnerVon = (nr) => LOCK_PARTNER[nr]?.partner ?? null;

const HZ_MIN = 20;
const HZ_MAX = 20000;
export const cutoffPos = (hz) => Math.log(klemme(hz, HZ_MIN, HZ_MAX) / HZ_MIN) / Math.log(HZ_MAX / HZ_MIN);
export const cutoffHz = (pos) => HZ_MIN * Math.pow(HZ_MAX / HZ_MIN, klemme(pos, 0, 1));
const posVonWert = (p, w) => klemme((w - p.min) / (p.max - p.min), 0, 1);
const wertVonPos = (p, pos) => p.min + klemme(pos, 0, 1) * (p.max - p.min);

// Turned value of main knob nr (real units: Hz for k9, 0..1 for k10, factor for k23, -1..1 for k24) against the value
// of the main knob `basis` (same units): knob position of the partner knob.
export function lockPositionAusWert(nr, gedreht, basis) {
  const p = LOCK_PARTNER[nr];
  if (!p) return null;
  let w;
  if (nr === 9) w = 12 * Math.log2(klemme(gedreht, HZ_MIN, HZ_MAX) / klemme(basis, HZ_MIN, HZ_MAX));
  else if (nr === 23) w = basis > 1e-9 ? gedreht / basis : (gedreht > 1e-9 ? p.max : 1);
  else w = gedreht - basis;
  return posVonWert(p, w);
}

// Inverse: the value the main knob shows for a lock position (clamped to the main knob's range).
export function wertAusLockPosition(nr, pos, basis) {
  const p = LOCK_PARTNER[nr];
  if (!p) return null;
  const w = wertVonPos(p, pos);
  if (nr === 9) return klemme(klemme(basis, HZ_MIN, HZ_MAX) * Math.pow(2, w / 12), HZ_MIN, HZ_MAX);
  if (nr === 23) return klemme(basis * w, 0, 2);
  if (nr === 10) return klemme(basis + w, 0, 1);
  return klemme(basis + w, -1, 1);
}

// ---- kit and locks ----------------------------------------------------------------------------------------------------

export const kitWert = (zelle, nr, vorgabe) => zelle?.regler?.['k' + nr] ?? vorgabe;
// value of the lane on unlocked steps: the kit value. The model does not know graphs: a TAKT lock partner lane is addressed by the caller
// passing LOCK_NEUTRAL as `vorgabe` (and never a kit write); on any other graph k42..k45 are plain knobs.
const grundWert = (zelle, nr, vorgabe) => kitWert(zelle, nr, vorgabe);
const zielVon = (nr) => 'geraet.k' + nr;
const laneVon = (zelle, nr) => (zelle?.huellkurven || []).find((h) => h.ziel === zielVon(nr));
const punktBei = (lane, i, sb) => lane?.punkte?.find((q) => Math.abs(q.beat - i * sb) < EPS);

export function lockWert(zelle, i, nr, vorgabe) {
  const q = punktBei(laneVon(zelle, nr), i, schrittBeats(zelle));
  if (!q) return null;
  const grund = grundWert(zelle, nr, vorgabe);
  return grund === undefined || Math.abs(q.wert - grund) > LOCK_EPS ? q.wert : null;
}

function trigSchritte(zelle) {
  return [...trigNoten(zelle, Infinity).keys()].sort((a, b) => a - b);
}

function mitLane(zelle, nr, punkte, grund) {
  const rest = (zelle.huellkurven || []).filter((h) => h.ziel !== zielVon(nr));
  const alt = laneVon(zelle, nr);
  const alle = punkte.every((q) => Math.abs(q.wert - grund) <= LOCK_EPS);
  const neu = { ...zelle };
  const liste = alle || !punkte.length ? rest : [...rest, { ...alt, ziel: zielVon(nr), punkte }];
  if (liste.length) neu.huellkurven = liste; else delete neu.huellkurven;
  return neu;
}

// schritte: step indices; wert null removes the lock there. A step without a trig carries no lock.
export function setzeLock(zelle, schritte, nr, wert, vorgabe) {
  const grund = grundWert(zelle, nr, vorgabe);
  const gesetzt = new Set(schritte), sb = schrittBeats(zelle);
  const punkte = trigSchritte(zelle).map((i) => {
    const w = gesetzt.has(i) ? (wert ?? grund) : (lockWert(zelle, i, nr, vorgabe) ?? grund);
    return { beat: i * sb, wert: w, form: 'sprung' };
  });
  return mitLane(zelle, nr, punkte, grund);
}

// vorgaben: { [nr]: vorgabe } (default of the knob); lanes of other targets are left alone.
export function normalisiereLocks(zelle, vorgaben) {
  let neu = zelle;
  const trigs = trigSchritte(zelle), sb = schrittBeats(zelle);
  for (const h of zelle?.huellkurven || []) {
    const m = /^geraet\.k(\d+)$/.exec(h.ziel);
    if (!m) continue;
    const nr = +m[1];
    const grund = grundWert(zelle, nr, vorgaben?.[nr]);
    if (grund === undefined) continue;
    const punkte = trigs.map((i) => ({ beat: i * sb, wert: lockWert(zelle, i, nr, vorgaben?.[nr]) ?? grund, form: 'sprung' }));
    neu = mitLane(neu, nr, punkte, grund);
  }
  return neu;
}

export function setzeKit(zelle, nr, wert, vorgabe) {
  const alt = kitWert(zelle, nr, vorgabe);
  const neu = { ...zelle, regler: { ...(zelle?.regler || {}), ['k' + nr]: wert } };
  const lane = laneVon(zelle, nr);
  if (!lane) return neu;
  const punkte = lane.punkte.map((q) => (alt !== undefined && Math.abs(q.wert - alt) <= LOCK_EPS ? { ...q, wert } : { ...q }));
  return mitLane(neu, nr, punkte, wert);
}
