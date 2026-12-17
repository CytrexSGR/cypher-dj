// Machine to arrangement S6.3a (plan D4..D6): windows and notes. Pure functions, no I/O, no commands (S6.3b builds those).
// A chain or a launch run becomes sections (pattern, length, fill ranges); every section unrolls per machine track into one window of notes.
import { fuehreListeAus } from './commands.ts';
import { BK_KNOPF_VORGABE, RB_VORGABE_NORM } from './model.ts';
import type { Gruppe, Maschine, MaschinenZelle, Note, Projekt, Spur } from './model.ts';
import { RB_VORGABE_NORM7 } from './rb_mapping.ts';
import { MaschinenFehler, masterBeats, rolleZeileAusTreffer } from './machine_ausrollen.ts';
import { artenVon, graphenVon, haeltUeberlappung, hatKnoepfe, type SpurArt } from './machine_kind.ts';
import type { MaschinenInfo, THit, TPass, TrefferStrom } from './machine_ausrollen.ts';
import { AKZENT_AB, AKZENT_VEL, bassProfil } from './machine_bass_punkte.ts';

export type Abschnitt = { muster: number; beats: number; fill: [number, number][] };
export type FensterNote = Omit<Note, 'id'>;
export interface Fenster { start: number; laenge: number; loop_beats?: number; noten: FensterNote[]; sperr: Map<number, [number, number][]>; muster: number }

const EPS = 1e-9;
const rund = (x: number): number => Math.round(x * 1e9) / 1e9;
const MAX_KETTE = 64;
const MUSTER = 16;

const zeile = (spuren: Spur[], muster: number): (MaschinenZelle | null)[] => spuren.map((s) => s.mzellen?.[muster - 1] ?? null);

/** D4/D5: a chain of pattern numbers becomes sections of one master length each (an empty row: laenge_steps * 0.25 or 4 beats) */
export function ketteZuAbschnitten(maschine: Maschine, spuren: Spur[], kette: number[]): Abschnitt[] {
  if (!Array.isArray(kette) || kette.length < 1 || kette.length > MAX_KETTE) {
    throw new MaschinenFehler('argument_ungueltig', `kette: 1..${MAX_KETTE} pattern numbers expected`);
  }
  return kette.map((m) => {
    if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > MUSTER) {
      throw new MaschinenFehler('argument_ungueltig', `kette: pattern numbers 1..${MUSTER} expected, got ${String(m)}`);
    }
    return { muster: m, beats: masterBeats(maschine, zeile(spuren, m)), fill: [] };
  });
}

interface Lauf { hits: THit[]; pass: number }

/** D6: the hits of track t in one window, per pass, with window-beat positions (before any cut) */
function laeufe(ts: TrefferStrom, abs: Abschnitt): { passes: Lauf[]; P: number } {
  const P = ts.pass_beats, B = abs.beats;
  const anzahl = Math.max(1, Math.ceil(B / P - EPS));
  const passes: Lauf[] = [];
  for (let n = 1; n <= anzahl; n++) {
    const s = (n - 1) * P;
    const tp: TPass = n === 1 || ts.schleife.length === 0 ? ts.einlauf : ts.schleife[(n - 2) % ts.schleife.length];
    const letzte = n === anzahl;
    const fuell = abs.fill.some(([von, bis]) => von <= s + EPS && s < bis - EPS);
    const liste = (letzte ? tp.l : fuell ? tp.f : undefined) ?? tp.n;
    passes.push({ hits: liste.map((h) => ({ ...h, beat: rund(h.beat + s) })), pass: n });
  }
  return { passes, P };
}

/**
 * D6: per machine track and section, the notes of the window in clip beats (0 = window start). Hits come from the unroller's hit lists, so slides
 * and ties keep their length; on a TAKT track a hit is cut at the next hit's start; every hit is cut at the window end. When every pass gives the
 * same notes, one pass is written with loop_beats = pass length. sperr: per knob the lock values [clip beat, value] of the written notes.
 */
export function fensterNoten(maschine: Maschine, spuren: Spur[], abschnitte: Abschnitt[], info: MaschinenInfo): { spur_id: string; fenster: Fenster[] }[] {
  const cache = new Map<number, (TrefferStrom | null)[]>();
  const arten = info.arten ?? artenVon(maschine, spuren);
  const graphen = info.graphen ?? graphenVon(spuren);
  const strom = (muster: number): (TrefferStrom | null)[] => {
    let r = cache.get(muster);
    if (!r) {
      r = rolleZeileAusTreffer(maschine, zeile(spuren, muster),
        { ...info, arten, graphen, slot: info.slot ?? muster, spurNamen: info.spurNamen ?? spuren.map((s) => s.name) }).spuren;
      cache.set(muster, r);
    }
    return r;
  };
  const out = spuren.map((s) => ({ spur_id: s.id, fenster: [] as Fenster[] }));
  let start = 0;
  for (const abs of abschnitte) {
    const B = abs.beats;
    const stroeme = strom(abs.muster);
    spuren.forEach((_, t) => {
      const ts = stroeme[t];
      if (!ts) { out[t].fenster.push({ start, laenge: B, noten: [], sperr: new Map(), muster: abs.muster }); return; }
      const { passes, P } = laeufe(ts, abs);
      const flach: { h: THit; pass: number }[] = [];
      for (const p of passes) for (const h of p.hits) flach.push({ h, pass: p.pass });
      flach.sort((a, b) => a.h.beat - b.h.beat || a.h.ton - b.h.ton);
      // cut: TAKT at the next start (one voice), RB-338 and the bass voice at the next start when it repeats the pitch, everything at the window end
      const geschnitten: { h: THit; pass: number }[] = [];
      flach.forEach(({ h, pass }, i) => {
        if (h.beat >= B - EPS) return;
        let l = h.laenge;
        if (!haeltUeberlappung(arten[t])) {
          const naechster = flach.slice(i + 1).find((x) => x.h.beat > h.beat + EPS);
          if (naechster) l = Math.min(l, naechster.h.beat - h.beat);
        } else {
          // RB-338 and bass voice: an overlap into another pitch stays (slide); the same pitch at the next start is a retrigger, so the note ends
          // there (as the live event path does)
          const naechster = flach.slice(i + 1).find((x) => x.h.beat > h.beat + EPS);
          if (naechster && flach.some((x) => Math.abs(x.h.beat - naechster.h.beat) <= EPS && x.h.ton === h.ton)) l = Math.min(l, naechster.h.beat - h.beat);
        }
        l = rund(Math.min(l, B - h.beat));
        geschnitten.push({ h: { ...h, laenge: l }, pass });
      });
      // loop compression: all passes (as cut) the same relative notes
      const rel = new Map<number, THit[]>();
      for (const { h, pass } of geschnitten) {
        const l = rel.get(pass) ?? [];
        l.push({ ...h, beat: rund(h.beat - (pass - 1) * P) });
        rel.set(pass, l);
      }
      const erste = JSON.stringify(rel.get(1) ?? []);
      const gleich = B >= P - EPS && passes.every((_, i) => JSON.stringify(rel.get(i + 1) ?? []) === erste);
      const geschrieben = gleich ? (rel.get(1) ?? []) : geschnitten.map((x) => x.h);
      const sperr = new Map<number, [number, number][]>();
      const noten: FensterNote[] = geschrieben.map((h) => {
        for (const [k, w] of h.sperr ?? []) {
          const l = sperr.get(k) ?? [];
          l.push([h.beat, w]);
          sperr.set(k, l);
        }
        return { beat: h.beat, laenge: h.laenge, ton: h.ton, vel: h.vel };
      });
      const f: Fenster = { start, laenge: B, noten, sperr, muster: abs.muster };
      if (gleich) f.loop_beats = P;
      out[t].fenster.push(f);
    });
    start = rund(start + B);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// S6.3b (D8, D9, D10): locks, kits and linked clips as a command list. Nothing is run on `ziel`; a scratch copy runs the commands one by one only
// to learn the ids the route will see (ids are drawn from the project counters, so the same list on the same project gives the same ids).
// ---------------------------------------------------------------------------------------------------------------------------------------------

export const TYP_WORT: Record<string, string> = { rb338: 'RB-338', takt16: 'TAKT-16', lowline: 'LOWLINE', rawline: 'RAWLINE', frei: 'FREE BOX' };
const RB_ZIEL = ['lautstaerke', 'cutoff', 'resonanz', 'env_mod'];   // knobs with a clip envelope target (envelope.ts)
const KIT_EPS = 1e-6;

export interface ArrangementBericht {
  gruppe_name: string;
  spuren: { name: string; clips: number; verbunde: number }[];
  stumm: string[];
  hinweise: string[];
  beats: number;
}

/** D8 carry rule: per track and window the kit the track sounds with (knob name -> 0..1); only knobs some kit has named; perform -> none */
export function kitVerlauf(maschine: Maschine, spuren: Spur[], abschnitte: Abschnitt[]): Record<string, number>[][] {
  return spuren.map((s) => {
    const stand: Record<string, number> = {};
    return abschnitte.map((abs) => {
      const z = s.mzellen?.[abs.muster - 1] ?? null;
      if (!maschine.perform && z?.regler) {
        for (const [k, w] of Object.entries(z.regler)) if (typeof w === 'number') stand[k] = w;
      }
      return maschine.perform ? {} : { ...stand };
    });
  });
}

// the base value B_k of a knob on the track's device
function basis(art: SpurArt, s: Spur, knopf: string): number {
  const par = (s.geraet && s.geraet.art === 'intern' ? (s.geraet as { parameter?: Record<string, number> }).parameter : undefined) ?? {};
  if (typeof par[knopf] === 'number') return par[knopf];
  if (art === 'rb') return RB_VORGABE_NORM7[knopf] ?? (RB_VORGABE_NORM as Record<string, number>)[knopf] ?? 0;
  return BK_KNOPF_VORGABE;
}

type Punkt = { beat: number; wert: number; form?: 'sprung' };
type Kurve = { ziel: string; punkte: Punkt[] };
const knopfName = (maschine: Maschine, i: number): string => `k${i + 1}`;

// the envelopes of one window (D8): lock lanes first, then kit constants for knobs without a lane
function kurvenFuer(art: SpurArt, maschine: Maschine, s: Spur, f: Fenster, kit: Record<string, number>): Kurve[] {
  const out: Kurve[] = [];
  const geschrieben = new Set<string>();
  if (hatKnoepfe(art)) {
    const starts = [...new Set(f.noten.map((n) => n.beat))].sort((a, b) => a - b);
    for (const [i, paare] of [...f.sperr.entries()].sort((a, b) => a[0] - b[0])) {
      const name = knopfName(maschine, i), b = basis(art, s, name);
      const wert = new Map<number, number>();
      for (const [beat, w] of paare) if (!wert.has(beat)) wert.set(beat, w);
      // a hit without a lock on this knob plays the knob as the kit left it
      const ruhe = kit[name] ?? b;
      out.push({ ziel: `geraet.${name}`, punkte: starts.map((beat) => ({ beat, wert: rund((wert.get(beat) ?? ruhe) - b), form: 'sprung' as const })) });
      geschrieben.add(name);
    }
  }
  for (const [name, w] of Object.entries(kit)) {
    if (geschrieben.has(name)) continue;
    if (art === 'rb' && !RB_ZIEL.includes(name)) continue;   // wellenform, decay, accent, tune: track parameter, see maschineZuArrangement
    const d = rund(w - basis(art, s, name));
    if (Math.abs(d) > KIT_EPS) out.push({ ziel: `geraet.${name}`, punkte: [{ beat: 0, wert: d }] });
  }
  return out;
}

/** Task 23: the accent of a voice that also reads the velocity (profile `akzentVelocity`) travels in the note too, so a MIDI file of the arrangement has
 *  it: a note whose `acc` lane is on at its start gets velocity 127; every other note keeps its velocity. The lane stays (it is what plays). */
function akzentAlsVelocity(profil: NonNullable<ReturnType<typeof bassProfil>>): (f: Fenster) => void {
  const acc = profil.bahnen.find((b) => b.alias === 'acc');
  return (f) => {
    const punkte = acc ? f.sperr.get(acc.k - 1) : undefined;
    if (!punkte) return;
    f.noten = f.noten.map((n) => (punkte.some(([beat, w]) => Math.abs(beat - n.beat) < EPS && w >= AKZENT_AB)
      ? { ...n, vel: Math.max(n.vel, AKZENT_VEL) } : n));
  };
}

/**
 * D8..D10: the command list that writes a machine sequence into `ziel` (the open production project): a plain group, one instrument track per
 * track that sounds somewhere, clips with relative lock and kit envelopes, equal windows as linked clips. Throws MaschinenFehler on an unusable
 * argument and BefehlFehler from a command check (zu_viele_bk, zu_gross, ...): nothing is returned then.
 */
export function maschineZuArrangement(ziel: Projekt, quelle: { maschine: Maschine; spuren: Spur[]; name: string }, abschnitte: Abschnitt[],
  o: { ab_beat?: number; gruppe_id?: string; rastend: MaschinenInfo['rastend'] }): { befehle: unknown[]; bericht: ArrangementBerichtT } {
  const { maschine, spuren } = quelle;
  const ab0 = o.ab_beat ?? 0;
  if (typeof ab0 !== 'number' || !Number.isFinite(ab0) || ab0 < 0) throw new MaschinenFehler('argument_ungueltig', 'ab_beat: a beat >= 0 expected');
  const arten = artenVon(maschine, spuren);
  const graphen = graphenVon(spuren);
  const fen = fensterNoten(maschine, spuren, abschnitte, { rastend: o.rastend, arten, graphen });
  fen.forEach((x, t) => { if (arten[t] === 'bass' && bassProfil(graphen[t])?.akzentVelocity) x.fenster.forEach(akzentAlsVelocity(bassProfil(graphen[t])!)); });
  const kits = kitVerlauf(maschine, spuren, abschnitte);
  const hinweise: string[] = [];
  const stumm: string[] = [];
  const beats = rund(abschnitte.reduce((x, a) => x + a.beats, 0));
  let gruppe: Gruppe | undefined;
  if (o.gruppe_id !== undefined) {
    gruppe = (ziel.gruppen ?? []).find((g) => g.id === o.gruppe_id);
    if (!gruppe) throw new MaschinenFehler('argument_ungueltig', `gruppe_id: no group ${o.gruppe_id} in this project`);
  }
  // a second write without gruppe_id makes a second group: it gets a counter like other duplicate names in the repo (" (2)", as the MIDI import does)
  const gruppenBasis = `${TYP_WORT[maschine.typ] ?? maschine.typ} ${quelle.name}`.slice(0, 80);
  const vergeben = new Set((ziel.gruppen ?? []).map((g) => g.name));
  const mitZaehler = (n: number): string => { const suffix = ` (${n})`; return gruppenBasis.slice(0, 80 - suffix.length) + suffix; };
  let gruppenName = gruppenBasis;
  for (let n = 2; vergeben.has(gruppenName); n++) gruppenName = mitZaehler(n);

  // scratch copy: learns ids
  let w = structuredClone(ziel);
  const befehle: unknown[] = [];
  const lauf = (b: Record<string, unknown>): void => { befehle.push(b); w = fuehreListeAus(w, [b]).projekt; };

  // which tracks sound, and the track parameters of the RB-only knobs
  interface SpurPlan { t: number; name: string; geraet: unknown; fenster: { f: Fenster; kurven: Kurve[]; abs: Abschnitt; cell: MaschinenZelle }[] }
  const plan: SpurPlan[] = [];
  spuren.forEach((s, t) => {
    const name = `${arten[t] === 'rb' ? 'RB' : 'T'}${t + 1}`;
    const fl: SpurPlan['fenster'] = [];
    fen[t].fenster.forEach((f, i) => {
      const cell = s.mzellen?.[abschnitte[i].muster - 1] ?? null;
      if (cell && f.noten.length > 0) fl.push({ f, kurven: kurvenFuer(arten[t], maschine, s, f, kits[t][i]), abs: abschnitte[i], cell });
    });
    if (fl.length === 0) { stumm.push(name); return; }
    const geraet = structuredClone(s.geraet ?? { art: 'intern' }) as { parameter?: Record<string, number> };
    if (arten[t] === 'rb') {
      for (const knopf of ['wellenform', 'decay', 'accent', 'tune']) {
        const werte = fen[t].fenster.flatMap((_, i) => (s.mzellen?.[abschnitte[i].muster - 1] ? [kits[t][i][knopf] ?? basis(arten[t], s, knopf)] : []));
        if (werte.length === 0) continue;
        const lo = Math.min(...werte), hi = Math.max(...werte);
        if (hi - lo > KIT_EPS)
          hinweise.push(`${name}: ${knopf} changes across the sequence (${lo.toFixed(2)} .. ${hi.toFixed(2)}); the arrangement holds ${werte[0].toFixed(2)}`);
        if (Math.abs(werte[0] - basis(arten[t], s, knopf)) > KIT_EPS) geraet.parameter = { ...(geraet.parameter ?? {}), [knopf]: rund(werte[0]) };
      }
    }
    plan.push({ t, name, geraet, fenster: fl });
  });
  if (plan.length === 0) throw new MaschinenFehler('arrangement_leer', 'nothing in the sequence sounds: no track has a note in any window');

  // tracks: the group's tracks by name, else new ones
  const inGruppe = (): Spur[] => (gruppe ? w.spuren.filter((x) => x.ausgang?.id === gruppe!.id) : []);
  const spurIds = new Map<string, string>();
  const neu: string[] = [];
  for (const sp of plan) {
    const da = inGruppe().find((x) => x.name === sp.name);
    if (da) { spurIds.set(sp.name, da.id); continue; }
    lauf({ befehl: 'spur_neu', art: 'instrument', name: sp.name, geraet: sp.geraet });
    const id = w.spuren[w.spuren.length - 1].id;
    spurIds.set(sp.name, id); neu.push(id);
    if (gruppe) lauf({ befehl: 'ziel_setzen', strang_id: id, ausgang: { art: 'gruppe', id: gruppe.id } });
  }
  if (!gruppe) lauf({ befehl: 'gruppenspur_neu', name: gruppenName, mitglieder: neu });
  const gruppeName = gruppe ? gruppe.name : gruppenName;

  // clips; equal windows (same pattern, same content) are linked
  const spurenBericht: ArrangementBerichtT['spuren'] = [];
  for (const sp of plan) {
    const spurId = spurIds.get(sp.name)!;
    const erste = new Map<string, string>();
    const verbundene = new Set<string>();
    let clips = 0;
    for (const { f, kurven, abs, cell } of sp.fenster) {
      const name = (cell.name || `A${String(abs.muster).padStart(2, '0')}`).slice(0, 80);
      const inhalt = JSON.stringify([abs.muster, name, f.laenge, f.loop_beats ?? null, f.noten, kurven]);
      const mit = erste.get(inhalt);
      const kopf = { befehl: 'clip_neu', spur_id: spurId, art: 'midi', start_beat: rund(ab0 + f.start), laenge_beats: f.laenge,
        ...(f.loop_beats !== undefined ? { loop_beats: f.loop_beats } : {}), name };
      if (mit === undefined) {
        lauf({ ...kopf, noten: f.noten });
        const clip = w.spuren.find((x) => x.id === spurId)!.clips.at(-1)!;
        erste.set(inhalt, clip.id);
        for (const k of kurven) lauf({ befehl: 'huellkurve_setzen', clip_id: clip.id, ziel: k.ziel, punkte: k.punkte });
      } else {
        lauf(kopf);
        const clip = w.spuren.find((x) => x.id === spurId)!.clips.at(-1)!;
        lauf({ befehl: 'clip_verknuepfen', clip_id: clip.id, mit });
        verbundene.add(mit);
      }
      clips++;
    }
    spurenBericht.push({ name: sp.name, clips, verbunde: verbundene.size });
  }
  return { befehle, bericht: { gruppe_name: gruppeName, spuren: spurenBericht, stumm, hinweise, beats } };
}
type ArrangementBerichtT = ArrangementBericht;
