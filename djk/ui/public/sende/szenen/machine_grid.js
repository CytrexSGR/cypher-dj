// Broadcast page, scene `maschine`: pure helpers. No DOM, no fetch. They turn one machine stand entry (GET /maschine/stand, kept in the page store as
// zustand.maschinen[platz]) into a drawable grid: rows, 16 steps per page, note / accent / slide / hold marks, the current step, and the knobs.
//
// Stand entry the helpers read (the page core fills it, see the report of task S4):
//   { typ: 'rb338' | 'takt16' | 'lowline' | 'rawline' | 'frei',
//     spuren: [{ nr, name,
//                zellen: [16 x null | { laenge_beats, tempo_faktor? }],     // GET /maschine/stand spuren[i].zellen
//                laeuft: { muster, ab_beat, wartend? },                      // GET /maschine/stand spuren[i].lauf (+ event {platz, lauf, spuren})
//                muster: { laenge_beats?, tempo_faktor?, noten: [...] },     // the notes of the playing cell: leseMusterText(GET /maschine/text).spuren[nr]
//                werte: { key: 0..1 } }] }                                   // knob read-back, merged from the event {platz, spur, werte}

export const SCHRITT_BEATS = 0.25;      // one step = 1/16 note = 0.25 beat
export const SEITE = 16;                // steps per page
export const TYP_WORT = { rb338: 'RB-338', takt16: 'TAKT-16', lowline: 'LOWLINE', rawline: 'RAWLINE', frei: 'FREE BOX' };
const MAX_ZEILEN = { rb338: 2, lowline: 1, rawline: 1, takt16: 16, frei: 16 };
const EPS = 1e-6;
// cell field `schritt` (text line `schritt 1/8|1/16|1/32|1/16t`): the length of one step in beats; absent = SCHRITT_BEATS
const SCHRITT_TEXT = { '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/16t': 1 / 6 };
// loop roll of a RAWLINE note (field `schleife`): the steps its hits cover, the source step included (2: two steps, 3 and 4: four, 8 and 16: two)
const SCHLEIFE_SCHRITTE = { 2: 2, 3: 4, 4: 4, 8: 2, 16: 2 };

// The eight knobs of an RB-338 unit, in the order of RB_PARAMETER (project/model_types.ts); labels as the machine popup writes them.
export const RB_KNOEPFE = [
  ['lautstaerke', 'VOLUME'], ['wellenform', 'WAVE'], ['cutoff', 'CUTOFF'], ['resonanz', 'RESONANCE'],
  ['env_mod', 'ENV MOD'], ['decay', 'DECAY'], ['accent', 'ACCENT'], ['tune', 'TUNE'],
];
// latched step-lane knobs of the bass voice (LOWLINE), k25..k30 (machine_bass_punkte.ts BASS_BAHNEN)
const BASS_K = { 25: 'ACCENT', 26: 'SLIDE', 27: 'PITCH ENV', 28: 'PENV DECAY', 29: 'MOD STEP', 30: 'FINE TUNE' };

const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const zahl = (x) => typeof x === 'number' && Number.isFinite(x);

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// text notation (GET /maschine/text, written by project/machine_text.ts schreibeMusterText)

const NAMEN = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const SEMITON = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
import { RAWLINE_NAMEN } from './rawline_names.js';

/** Note name as the page writes it: 60 = c3, 36 = c1. */
export const tonName = (ton) => `${NAMEN[((ton % 12) + 12) % 12]}${Math.floor(ton / 12) - 2}`;
/** Pitch of a note name (c3 = 60, c#1, bb2), null when it is none. */
export function tonVon(name) {
  const m = /^([a-gA-G])([#b]?)(-?\d+)$/.exec(name);
  if (!m) return null;
  const ton = (Number(m[3]) + 2) * 12 + SEMITON[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return ton >= 0 && ton <= 127 ? ton : null;
}

const GITTER = { '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/32': 0.125, '1/16t': 1 / 6 };
const BAND_VEL = { o: 60, x: 100, X: 127 };

function laengeVon(t) {
  let m = /^(\d+(?:\.\d+)?)(bar|b)$/.exec(t);
  if (m) return Number(m[1]) * (m[2] === 'bar' ? 4 : 1);
  m = /^(\d+)\/(\d+)bar$/.exec(t);
  return m ? (Number(m[1]) / Number(m[2])) * 4 : null;
}
function bruchVon(t) {
  const m = /^(\d+(?:\.\d+)?)(?:\/(\d+))?$/.exec(t ?? '');
  if (!m) return null;
  const x = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1]);
  return x > 0 ? x : null;
}

/**
 * Reads the text of one machine pattern into notes per track. Lenient: lines it does not know (kit, chance, bed, retrig, euklid, comments) are skipped.
 * Returns { muster, laenge_beats, spuren: { [nr]: { laenge_beats, tempo_faktor, noten: [{ beat, ton, vel, laenge, akzent, slide }] } } }.
 */
export function leseMusterText(text) {
  const aus = { muster: null, laenge_beats: 4, spuren: {} };
  let spur = null, spurNr = 0;
  const lanes = new Map();   // spur nr -> { name -> { grid, zellen[] } }
  for (const roh of String(text ?? '').split('\n')) {
    const zeile = roh.replace(/;.*$/, '').trim();
    if (zeile === '') continue;
    const t = zeile.split(/\s+/);
    if (t[0] === 'muster') {
      aus.muster = Number(t[1]);
      const L = t.slice(2).map(laengeVon).find((x) => x !== null);
      if (L) aus.laenge_beats = L;
    } else if (t[0] === 'spur') {
      const nr = Number(t[1]);
      if (!Number.isInteger(nr) || nr < 1) { spur = null; continue; }
      let L = aus.laenge_beats, faktor = 1;
      for (let i = 2; i < t.length; i++) {
        if (t[i] === 'kit' || t[i] === 'shuffle') break;
        if (t[i] === 'speed') { faktor = bruchVon(t[++i]) ?? 1; continue; }
        const l = laengeVon(t[i]);
        if (l) L = l;
      }
      spur = { laenge_beats: L, tempo_faktor: faktor, schritt: null, noten: [] };
      aus.spuren[nr] = spur;
      spurNr = nr;
      lanes.set(nr, {});
    } else if (spur && t[0] === 'schritt') {
      spur.schritt = SCHRITT_TEXT[t[1]] ?? null;
    } else if (spur && t[0] === 'noten') {
      let i = 2;
      let triggerTon = null;
      if (/^\d+$/.test(t[i] ?? '')) triggerTon = Number(t[i++]);
      const grid = GITTER[t[i++]];
      if (!grid) continue;
      if (triggerTon !== null) {
        const zeichen = [...t.slice(i).join('').replace(/\|/g, '')];
        zeichen.forEach((c, k) => {
          if (BAND_VEL[c] === undefined) return;
          spur.noten.push({ beat: k * grid, ton: triggerTon, vel: BAND_VEL[c], laenge: grid / 2, akzent: c === 'X', slide: false });
        });
      } else {
        const zellen = t.slice(i).filter((x) => x !== '|').join(' ').replace(/\|/g, ' ').split(/\s+/).filter((x) => x !== '');
        let letzte = null;
        zellen.forEach((tok, k) => {
          if (tok === '.') return;
          if (tok === '~') { for (const n of letzte ?? []) n.laenge += grid; return; }
          const m = /^([^!^L]+)((?:[!^]|L(?:16|[2348]))*)$/.exec(tok);   // RAWLINE: `L2`..`L16` after the note is its loop roll (field `schleife`)
          if (!m) return;
          const namen = m[1].split('+').map(tonVon);
          if (namen.some((x) => x === null)) return;
          const neu = namen.map((ton) => ({ beat: k * grid, ton, vel: m[2].includes('!') ? 127 : 100, laenge: grid,
            akzent: m[2].includes('!'), slide: m[2].includes('^'),
            ...(m[2].includes('^') ? { slideQuelle: true } : {}), ...(/L(\d+)/.test(m[2]) ? { schleife: Number(/L(\d+)/.exec(m[2])[1]) } : {}) }));
          spur.noten.push(...neu);
          letzte = neu;
        });
      }
    } else if (spur && t[0] === 'werte') {
      const name = String(t[1] ?? '').split('@')[0];
      const grid = GITTER[t[2]];
      if (!grid) continue;
      lanes.get(spurNr)[name] = { grid, zellen: t.slice(3).filter((x) => x !== '|').join(' ').replace(/\|/g, ' ').split(/\s+/).filter((x) => x !== '') };
    }
  }
  // lanes onto the notes: velocity (`vel`), and the latched LOWLINE lanes `acc` / `slide`
  for (const [nr, l] of lanes) {
    for (const n of aus.spuren[nr].noten) {
      const wert = (name) => {
        const b = l[name];
        const w = b ? Number(b.zellen[Math.round(n.beat / b.grid)]) : NaN;
        return Number.isFinite(w) ? w : null;
      };
      const v = wert('vel');
      if (v !== null) { n.vel = v; if (v >= 111) n.akzent = true; }
      const a = wert('acc');
      if (a !== null && a > 0) n.akzent = true;
      const s = wert('slide');
      if (s !== null && s > 0) { n.slide = true; n.slideLock = true; }   // the lane value sits on the note's own start
    }
  }
  return aus;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the playhead

/**
 * The step a cell plays right now (0-based, 1/16 steps), or -1 when it has not started. The cell repeats every laengeBeats / tempoFaktor core beats
 * (speed 1/2 = half as fast = twice as long), anchored at abBeat. Direction modes (bwd, pp, rnd) are not mirrored: the head always runs forward.
 */
export function aktuellerSchritt({ beat, abBeat, laengeBeats, tempoFaktor = 1, schrittBeats = SCHRITT_BEATS }) {
  if (!zahl(beat) || !zahl(abBeat) || !(laengeBeats > 0) || beat < abBeat - EPS) return -1;
  const f = tempoFaktor > 0 ? tempoFaktor : 1;
  const n = Math.max(1, Math.round(laengeBeats / schrittBeats));
  const pos = (((beat - abBeat) * f) % laengeBeats + laengeBeats) % laengeBeats;
  return Math.min(n - 1, Math.floor(pos / schrittBeats + 1e-6));
}

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// the grid

/** The steps of one cell: { an, ton, toene, akzent, slide, halten } per step of the cell (n = round(laenge / 0.25)). Chords show the lowest pitch.
 *  `slideZiel` (RAWLINE): the slide sits on the TARGET step, the note the voice glides into (a lock on the lane, or the note after a `^`, the first
 *  note after the last one); otherwise it sits on the source note. */
export function schritteVon(muster, laengeBeats, schrittBeats = SCHRITT_BEATS, slideZiel = false) {
  const L = laengeBeats > 0 ? laengeBeats : (muster?.laenge_beats > 0 ? muster.laenge_beats : 4);
  const n = Math.max(1, Math.round(L / schrittBeats));
  const schritte = Array.from({ length: n }, () => ({ an: false, ton: null, toene: 0, akzent: false, slide: false, halten: false,
    schleife: 0, bedeckt: false }));
  const nachSchritt = new Map();
  // the held steps after a note: its length in steps, one less where it reaches into a slide (the bridge shows that overlap)
  const haltenAb = (i, x, gleitetWeiter = schritte[i].slide) => {
    const t = Math.max(0, Math.floor((x.laenge - EPS) / schrittBeats + EPS) - (gleitetWeiter ? 1 : 0));
    for (let j = i + 1; j <= i + t && j < n && !nachSchritt.has(j); j++) schritte[j].halten = true;
  };
  for (const x of muster?.noten ?? []) {
    if (!(x.beat >= 0)) continue;
    const i = Math.floor(x.beat / schrittBeats + EPS);
    if (i >= n) continue;
    if (!nachSchritt.has(i)) nachSchritt.set(i, []);
    nachSchritt.get(i).push(x);
  }
  for (const [i, liste] of nachSchritt) {
    const x = liste.reduce((a, b) => (b.ton < a.ton ? b : a));
    schritte[i] = { an: true, ton: x.ton, toene: liste.length, akzent: liste.some((y) => y.akzent === true || y.vel >= 111),
      slide: !slideZiel && liste.some((y) => y.slide === true), halten: false, schleife: x.schleife > 0 ? x.schleife : 0, bedeckt: schritte[i].bedeckt };
    for (let j = i; schritte[i].schleife > 0 && j < i + SCHLEIFE_SCHRITTE[schritte[i].schleife] && j < n; j++) schritte[j].bedeckt = true;
    if (!slideZiel) haltenAb(i, x);
  }
  if (slideZiel) {
    const folge = [...nachSchritt.keys()].sort((p, q) => p - q);
    folge.forEach((i, j) => {
      const liste = nachSchritt.get(i), vor = nachSchritt.get(folge[(j + folge.length - 1) % folge.length]);
      schritte[i].slide = folge.length > 1 && (liste.some((y) => y.slideLock === true) || vor.some((y) => y.slideQuelle === true));
    });
    folge.forEach((i, j) => haltenAb(i, nachSchritt.get(i).reduce((p, q) => (q.ton < p.ton ? q : p)), schritte[folge[(j + 1) % folge.length]].slide));
  }
  return schritte;
}

const laeuftVon = (s) => s?.laeuft ?? s?.lauf ?? null;
const zelleVon = (s, nr) => (nr > 0 ? s?.zellen?.[nr - 1] ?? null : null);

/**
 * One drawable row per track.
 *   { nr, name, spielt, wartet, laenge, anzahl, seite, seiten, aktiv, schritte: [16 steps of the page], akzentBahn: [16 bool], slideBahn: [16 bool] }
 * `aktiv` is the step of the page that the head is on (-1: not on this page, not playing, or not started).
 */
export function zeileVon(spur, beat, slideZiel = false) {
  const lauf = laeuftVon(spur);
  const nr = lauf?.muster ?? null;
  const zelle = zelleVon(spur, nr);
  const laenge = spur?.muster?.laenge_beats ?? zelle?.laenge_beats ?? 4;
  const faktor = spur?.muster?.tempo_faktor ?? zelle?.tempo_faktor ?? 1;
  const sb = spur?.muster?.schritt ?? zelle?.schritt ?? SCHRITT_BEATS;
  const alle = nr ? schritteVon(spur?.muster, laenge, sb, slideZiel) : schritteVon(null, 4);
  const aktiv = nr ? aktuellerSchritt({ beat, abBeat: lauf.ab_beat, laengeBeats: laenge, tempoFaktor: faktor, schrittBeats: sb }) : -1;
  const seiten = Math.max(1, Math.ceil(alle.length / SEITE));
  const seite = aktiv >= 0 ? Math.floor(aktiv / SEITE) : 0;
  const fenster = Array.from({ length: SEITE }, (_, k) => alle[seite * SEITE + k] ?? null);
  const leer = { an: false, ton: null, toene: 0, akzent: false, slide: false, halten: false, schleife: 0, bedeckt: false };
  const schritte = fenster.map((s) => s ?? leer);
  return {
    nr: spur?.nr ?? 0, name: spur?.name ?? '', spielt: nr, wartet: lauf?.wartend?.muster ?? null, laenge, anzahl: alle.length, seite, seiten,
    aktiv: aktiv >= 0 && aktiv >= seite * SEITE && aktiv < seite * SEITE + SEITE ? aktiv - seite * SEITE : -1,
    ausserhalb: fenster.map((s) => s === null),
    schritte, akzentBahn: schritte.map((s) => s.an && s.akzent), slideBahn: schritte.map((s) => s.an && s.slide),
    slideZiel, schrittBeats: sb, takte: Math.max(1, Math.ceil((alle.length * sb) / 4 - EPS)),
    beatBahn: schritte.map((_, k) => Math.abs((seite * SEITE + k) * sb - Math.round((seite * SEITE + k) * sb)) < EPS),
    schleifeBahn: schritte.map((s) => s.schleife), schleifeBedeckt: schritte.map((s) => s.bedeckt),
  };
}

/** The whole machine: { typ, wort, platz, zeilen, laeuft } for a stand entry (null when the place holds no machine) at the core beat `beat`. */
export function rasterVon(eintrag, platz, beat) {
  if (!eintrag) return null;
  const typ = eintrag.typ ?? 'frei';
  const spuren = (eintrag.spuren ?? []).slice(0, MAX_ZEILEN[typ] ?? 16);
  const zeilen = spuren.map((s, i) => zeileVon({ ...s, nr: s.nr ?? i + 1 }, beat, typ === 'rawline' || typ === 'lowline'));
  return { typ, wort: TYP_WORT[typ] ?? TYP_WORT.frei, platz, zeilen, laeuft: zeilen.some((z) => z.spielt !== null),
    lowline: typ === 'lowline', rawline: typ === 'rawline' };
}

/** Header text: "PLACE 2 · RB-338". */
export const kopfText = (platz, typ) => `PLACE ${platz} · ${TYP_WORT[typ] ?? TYP_WORT.frei}`;

// ---------------------------------------------------------------------------------------------------------------------------------------------------
// knobs

/** The knob names of a front panel (GET /graphen/panel `panel`): { k9: 'CUTOFF', ... } from the `label` of every control that writes a parameter. */
export function panelNamen(panel) {
  const aus = {};
  for (const sek of panel?.sections ?? []) {
    for (const c of sek.controls ?? []) {
      const p = c?.bind?.param;
      if (['knob', 'fader', 'switch', 'selector', 'lever'].includes(c?.type) && typeof p === 'string' && typeof c.label === 'string' && c.label !== '') {
        aus[p] = c.label.toUpperCase();
      }
    }
  }
  return aus;
}

/** Readable label of a knob key: RB names, k25..k30 of the bass voice, kN, else the key in capitals. */
export function knopfName(key, namen, typ) {
  const rb = RB_KNOEPFE.find(([k]) => k === key);
  if (rb) return rb[1];
  if (namen && typeof namen[key] === 'string') return namen[key];
  const m = /^k(\d+)$/.exec(key);
  if (m && typ === 'rawline') return RAWLINE_NAMEN[Number(m[1])]?.toUpperCase() ?? `KNOB ${m[1]}`;   // the lowline names would be wrong here
  if (m) return BASS_K[Number(m[1])] ?? `KNOB ${m[1]}`;
  return String(key).replace(/_/g, ' ').toUpperCase();
}

/**
 * The knobs of one track, up to 8: [{ key, label, wert }]. An RB-338 unit always shows its eight; other machines show the keys of `werte`
 * (k numbers ascending, then names), capped.
 */
export function knoepfeVon(typ, werte, namen) {
  const w = werte ?? {};
  if (typ === 'rb338') return RB_KNOEPFE.map(([key, label]) => ({ key, label, wert: zahl(w[key]) ? klemme(w[key], 0, 1) : null }));
  const keys = Object.keys(w).filter((k) => zahl(w[k])).sort((a, b) => {
    const na = /^k(\d+)$/.exec(a), nb = /^k(\d+)$/.exec(b);
    return na && nb ? Number(na[1]) - Number(nb[1]) : na ? -1 : nb ? 1 : a.localeCompare(b);
  });
  return keys.slice(0, 8).map((key) => ({ key, label: knopfName(key, namen, typ), wert: klemme(w[key], 0, 1) }));
}

/**
 * The knob a regie event moves: { spur (1-based), key, label, von, nach, takte, abBeat } or null when it moves none.
 * The event is the `f` of { a: 'regie', f } (art 'maschine' with `param`) or the raw SSE { platz, spur, werte } of the machine.
 */
export function bewegterKnopf(f, typ) {
  if (!f || typeof f !== 'object') return null;
  if (typeof f.param === 'string' && f.param !== '') {
    const spur = f.ziel?.spur ?? f.spur ?? 1;
    const nr = /^Knob (\d+)$/.exec(f.param)?.[1];
    const key = nr ? `k${nr}` : f.param;   // the regie label names a numbered knob `Knob 9`
    return { spur, key, label: knopfName(key, undefined, typ), von: zahl(f.von) ? f.von : null, nach: zahl(f.nach) ? f.nach : null,
      takte: zahl(f.takte) ? f.takte : null, abBeat: zahl(f.ab_beat) ? f.ab_beat : null };
  }
  if (f.werte && typeof f.werte === 'object') {
    const key = Object.keys(f.werte).find((k) => zahl(f.werte[k]));
    if (key) return { spur: f.spur ?? 1, key, label: knopfName(key, undefined, typ), von: null, nach: f.werte[key], takte: null, abBeat: null };
  }
  return null;
}

/**
 * The value of a knob ramp at `beat`: linear from `von` to `nach` over `takte` bars (4 beats each) from `abBeat`.
 * Before the start `von`, after the end `nach`; null when the ramp is not complete.
 */
export function rampenWert({ von, nach, takte, abBeat, beat }) {
  if (!zahl(von) || !zahl(nach) || !(takte > 0) || !zahl(abBeat) || !zahl(beat)) return null;
  const p = klemme((beat - abBeat) / (takte * 4), 0, 1);
  return von + (nach - von) * p;
}

/** How many bars of the ramp are left at `beat` (0 when done, null when unknown). */
export function rampeRest({ takte, abBeat, beat }) {
  if (!(takte > 0) || !zahl(abBeat) || !zahl(beat)) return null;
  return Math.max(0, takte - (beat - abBeat) / 4);
}
