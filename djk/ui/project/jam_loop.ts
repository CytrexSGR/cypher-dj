// Studio jam: how the evaluation of a pattern over JAM_TAKTE bars becomes the loop of a workbench clip (decision PD5), and which note ids survive a
// new pattern (PD6). Pure: no Strudel, no project.
import { MUSTER_CODE_MAX, type MidiClip, type Note, type Projekt, type Spur, type Ziel } from './model.ts';
import { musterZiele } from './pattern_targets.ts';
import { wendeMusterAn, musterAbdruck, type KitKlang, type MusterErgebnis, type MusterEreignis, type MusterNote } from './pattern_clip.ts';
import { MUSTER_LOOP_TAKTE, type MusterHerkunft } from './model_types.ts';
import { huellkurvePruefung, type Huellkurve } from './envelope.ts';
import { laneWert } from './lane.ts';
import { ab, clipVon, fuegeNotenEinMitIds, idArg, laneStart, midiVon, text, type Args, type Kontext } from './commands_helpers.ts';

export const JAM_TAKTE = 32;
// Every whole period up to 16 bars is a loop of its own. 16 is the limit of the evidence: the 32-bar evaluation shows a period p twice only for p <= 16
// (above that one cycle match would pass, e.g. `s("bd?")` "repeating" after 31 bars). Only a period that divides 32 closes at the wrap of the
// 32-bar module; any other one jumps there (`naht`).
export const ERLAUBTE_PERIODEN: readonly number[] = MUSTER_LOOP_TAKTE.filter((p) => p <= JAM_TAKTE / 2);
const SEITE_BEATS = 64;   // a loop without a period is the first 16 bars
const runde6 = (x: number): number => Math.round(x * 1e6) / 1e6;

export interface JamSchleife {
  noten: Omit<Note, 'id'>[]; loop_beats: number; loop_takte: number; periode_takte: number | null; naht: boolean;
  ereignisse: MusterEreignis[];   // the events of the loop (the p-bar events, or the tiled / cut 16 bars), for wendeMusterAn
}

// An allowed period p keeps the events of its p bars. Anything else becomes 16 bars: the events of the source span tiled to 64 beats, or cut at 64.
function schleifenEreignisse(erg: MusterErgebnis, seite = SEITE_BEATS): MusterEreignis[] {
  const quelle = erg.loop_beats ?? erg.laenge_beats;
  const aus: MusterEreignis[] = [];
  for (let k = 0; k * quelle < seite - 1e-9; k++) {
    for (const e of erg.ereignisse) {
      const beat = runde6(e.beat + k * quelle);
      if (e.beat >= quelle - 1e-9 || beat >= seite - 1e-9) continue;
      aus.push({ ...e, beat, laenge: runde6(Math.min(e.laenge, seite - beat)) });
    }
  }
  return aus;
}

// `noten` are the notes wendeMusterAn made from `jamErgebnis(erg)`; without them the notes come straight from the events (events without a pitch are dropped).
export function jamSchleife(erg: MusterErgebnis, noten?: readonly MusterNote[]): JamSchleife {
  const p = erg.periode_takte;
  const erlaubt = p !== null && ERLAUBTE_PERIODEN.includes(p) && erg.loop_beats !== null;
  const ereignisse = erlaubt ? erg.ereignisse : schleifenEreignisse(erg);
  const loop_beats = erlaubt ? p * 4 : SEITE_BEATS;
  const aus = noten ?? ereignisse.filter((e) => e.ton !== null)
    .map((e) => ({ beat: e.beat, laenge: e.laenge, ton: e.ton as number, vel: 127 }));
  return { noten: aus.map((n) => ({ beat: n.beat, laenge: n.laenge, ton: n.ton, vel: n.vel })), loop_beats, loop_takte: loop_beats / 4,
    periode_takte: p, naht: !erlaubt || JAM_TAKTE % (p ?? 1) !== 0, ereignisse };
}

// The evaluation as wendeMusterAn should see it: the events of the loop and its length.
export function jamErgebnis(erg: MusterErgebnis): MusterErgebnis {
  const j = jamSchleife(erg);
  return { ...erg, ereignisse: j.ereignisse, laenge_beats: j.loop_beats, loop_beats: j.loop_beats };
}

// Stage 2 (QD5): the evaluation as a loop of `loopTakte` bars: the events of the cycles 0 … loopTakte, tiled from the p-bar answer of the child when it
// repeats sooner, cut when it does not (so frozen randomness is the one of the jam).
export function schleifenErgebnis(erg: MusterErgebnis, loopTakte: number, taktBeats = 4): MusterErgebnis {
  const beats = loopTakte * taktBeats;
  return { ...erg, ereignisse: schleifenEreignisse(erg, beats), laenge_beats: beats, loop_beats: beats };
}
export function schleifenNoten(erg: MusterErgebnis, loopTakte: number, taktBeats = 4): Omit<Note, 'id'>[] {
  return schleifenErgebnis(erg, loopTakte, taktBeats).ereignisse.filter((e) => e.ton !== null)
    .map((e) => ({ beat: e.beat, laenge: e.laenge, ton: e.ton as number, vel: 127 }));
}

// QD1 (revised): a stretch that starts in the middle of its loop (phase > 0) is not rotated. Its first clip, the head, holds what the jam played in the
// rest of that pass: the notes that START at or after the phase, moved by the phase to the clip start. A note that started before the phase is not
// played (in the jam a note whose start lies in the past does not sound after the swap). The loop clip after the head holds the loop as it is.
type Platziert = { beat: number; ton?: number };
const nachBeat = (a: Platziert, b: Platziert): number => a.beat - b.beat || (a.ton ?? 0) - (b.ton ?? 0);
const EPS = 1e-9;

// The notes of a loop of `loopTakte` bars as the loop plays them: a note that starts at or after the loop end is silent (it stays in the project but does
// not sound), a note that crosses the loop end is cut there.
export function schleifenBegrenzt<N extends Omit<Note, 'id'>>(noten: readonly N[], loopTakte: number, taktBeats = 4): N[] {
  const l = loopTakte * taktBeats;
  return noten.filter((n) => n.beat >= 0 && n.beat < l - EPS).map((n) => ({ ...n, laenge: runde6(Math.min(n.laenge, l - n.beat)) })).sort(nachBeat);
}
// The head: the notes of the loop that start at or after phaseTakte, moved to the clip start.
export function kopfNoten<N extends Omit<Note, 'id'>>(noten: readonly N[], phaseTakte: number, loopTakte: number, taktBeats = 4): N[] {
  const o = phaseTakte * taktBeats;
  return schleifenBegrenzt(noten, loopTakte, taktBeats).filter((n) => n.beat >= o - EPS)
    .map((n) => ({ ...n, beat: runde6(Math.max(0, n.beat - o)) })).sort(nachBeat);
}
// The envelopes of a loop clip: the points inside the loop.
export function schleifenKurven(hk: Huellkurve[], loopTakte: number, taktBeats = 4): Huellkurve[] {
  const l = loopTakte * taktBeats;
  return hk.map((h) => ({ ...h, punkte: h.punkte.filter((q) => q.beat < l - EPS) })).filter((h) => h.punkte.length > 0);
}
// The envelopes of a head: points before the phase go, the later ones move to the clip start; when no point sits on the phase itself, a first point at the
// clip start holds the value the envelope has there (a point exactly at the phase stays).
export function kopfKurven(hk: Huellkurve[], phaseTakte: number, loopTakte: number, taktBeats = 4): Huellkurve[] {
  const o = phaseTakte * taktBeats;
  return schleifenKurven(hk, loopTakte, taktBeats).flatMap((h) => {
    const ab = h.punkte.filter((q) => q.beat >= o - EPS).map((q) => ({ ...q, beat: runde6(Math.max(0, q.beat - o)) }));
    if (ab.length === 0 || (ab[0].beat > 0 && h.punkte[0].beat < o - EPS)) ab.unshift({ beat: 0, wert: laneWert(h.punkte, o, h.ziel) });
    return [{ ...h, punkte: ab }];
  });
}

const schluessel = (n: Omit<Note, 'id'>): string => `${runde6(n.beat)}|${n.ton}|${runde6(n.laenge)}`;

// A new note takes the id of an old note with the same beat, pitch and length (rounded to 1e-6); with duplicates the first unused old note in clip order.
export function stabileIds(alt: Note[], neu: Omit<Note, 'id'>[]): (Omit<Note, 'id'> & { id?: string })[] {
  const frei = new Map<string, string[]>();
  for (const n of alt) { const k = schluessel(n); frei.set(k, [...(frei.get(k) ?? []), n.id]); }
  return neu.map((n) => {
    const id = frei.get(schluessel(n))?.shift();
    return id === undefined ? n : { ...n, id };
  });
}

// clip_aus_muster {clip_id, code?, jam: true, ueberschreiben?} (PD7): the clip keeps its start and length, the loop follows the rule above, the notes keep
// their ids where beat, pitch and length are unchanged, and the pattern is stored without `hand`.
export function clipAusMusterJam(p: Projekt, a: Args, ctx: Kontext): void {
  if (a.jam !== true) ab('argument_ungueltig', 'jam: true expected');
  if (a.ueberschreiben !== undefined && typeof a.ueberschreiben !== 'boolean') ab('argument_ungueltig', 'ueberschreiben: true or false expected');
  if (a.spur_id !== undefined || a.clip_id === undefined) ab('argument_ungueltig', 'jam: give clip_id (a workbench clip), not spur_id');
  if (a.takte !== undefined || a.start_beat !== undefined) ab('argument_ungueltig', 'jam: takte and start_beat are not accepted (the clip keeps its span)');
  if (!p.werkbank) ab('kein_werkbank', 'the open project is not a workbench module');
  const g = clipVon(p, idArg(a, 'clip_id'));
  const clip: MidiClip = midiVon(g.clip, a.clip_id as string), spur: Spur = g.spur;
  const code = a.code ?? clip.muster?.code;
  if (typeof code !== 'string' || code.trim() === '' || code.length > MUSTER_CODE_MAX) {
    ab(a.code === undefined ? 'muster_fehlt' : 'argument_ungueltig', a.code === undefined
      ? `${clip.id} has no stored pattern: give code` : `code: text of 1..${MUSTER_CODE_MAX} characters expected`);
  }
  const name = text(a, 'name', 80);
  const handarbeit = clip.noten.length > 0 && (!clip.muster || clip.muster.hand === true || clip.muster.abdruck !== musterAbdruck(clip));
  if (a.ueberschreiben !== true && handarbeit) {
    ab('handarbeit_vorhanden', `${clip.id}: the notes are hand work (not made by a pattern, or changed since); pass ueberschreiben: true to replace them`);
  }
  if (!ctx.musterUebersetze) ab('muster_nicht_verfuegbar', 'this server cannot translate Strudel patterns');
  const kit = spur.geraet?.art === 'intern' && spur.geraet.name === 'kit' ? spur.geraet.kit : null;
  let klaenge: KitKlang[] | null = null;
  if (kit !== null) { klaenge = ctx.kitKlaenge?.(kit) ?? null; if (klaenge === null) ab('kit_unbekannt', kit); }
  const erg = ctx.musterUebersetze({ code, takte: JAM_TAKTE });
  if (!erg.ok) return ab(erg.grund, erg.fehler);
  const r = wendeMusterAn(jamErgebnis(erg), spur, klaenge, kit, (ziel) => laneStart(spur, ziel as Ziel), undefined, musterZiele(p, spur, ctx.bkRegler));
  if ('grund' in r) return ab(r.grund, r.text);
  const j = jamSchleife(erg, r.noten);
  const alt = clip.noten;
  if (name !== undefined) clip.name = name;
  clip.loop_beats = j.loop_beats;
  clip.noten = [];
  fuegeNotenEinMitIds(p, clip, stabileIds(alt, j.noten), 1);
  for (const h of r.huellkurven) {
    const f = huellkurvePruefung(h, clip, spur);
    if (f) ab(f.grund, f.text);
  }
  if (r.huellkurven.length) clip.huellkurven = r.huellkurven; else delete clip.huellkurven;
  clip.muster = { code, ...(r.ohne_ziel.length ? { ohne_ziel: r.ohne_ziel } : {}), abdruck: musterAbdruck(clip) };
  ctx.musterMeldung?.({ clip_id: clip.id, spur_id: spur.id, noten_zahl: clip.noten.length, takte: j.loop_takte, loop_beats: j.loop_beats,
    huellkurven: r.huellkurven.map((h) => h.ziel), ohne_ziel: r.ohne_ziel, hinweise: r.hinweise,
    ...(r.ohne_ziel_gruende ? { ohne_ziel_gruende: r.ohne_ziel_gruende } : {}),
    periode_takte: j.periode_takte, loop_takte: j.loop_takte, naht: j.naht });
}

// clip_aus_muster {clip_id} on a draft clip (muster.loop_takte): the clip keeps start and length, the loop is the one of the stored text (or, with a new
// code, the one the rule above gives), the notes are that loop (phase 0) or its head from the phase on (QD5). Called by befehle_clip for such clips.
export function clipAusMusterEntwurf(p: Projekt, a: Args, ctx: Kontext): void {
  if (a.takte !== undefined || a.start_beat !== undefined) ab('argument_ungueltig', 'a draft clip keeps its span: takte and start_beat are not accepted');
  const g = clipVon(p, idArg(a, 'clip_id'));
  const clip: MidiClip = midiVon(g.clip, a.clip_id as string), spur: Spur = g.spur;
  const muster = clip.muster as MusterHerkunft & { loop_takte: number; phase_takte: number };
  const code = a.code ?? muster.code;
  if (typeof code !== 'string' || code.trim() === '' || code.length > MUSTER_CODE_MAX) {
    ab('argument_ungueltig', `code: text of 1..${MUSTER_CODE_MAX} characters expected`);
  }
  const name = text(a, 'name', 80);
  if (a.ueberschreiben !== undefined && typeof a.ueberschreiben !== 'boolean') ab('argument_ungueltig', 'ueberschreiben: true or false expected');
  if (a.ueberschreiben !== true && clip.noten.length > 0 && (muster.hand === true || muster.abdruck !== musterAbdruck(clip))) {
    ab('handarbeit_vorhanden', `${clip.id}: the notes are hand work (changed since the pattern made them); pass ueberschreiben: true to replace them`);
  }
  if (!ctx.musterUebersetze) ab('muster_nicht_verfuegbar', 'this server cannot translate Strudel patterns');
  const kit = spur.geraet?.art === 'intern' && spur.geraet.name === 'kit' ? spur.geraet.kit : null;
  let klaenge: KitKlang[] | null = null;
  if (kit !== null) { klaenge = ctx.kitKlaenge?.(kit) ?? null; if (klaenge === null) ab('kit_unbekannt', kit); }
  const erg = ctx.musterUebersetze({ code, takte: JAM_TAKTE });
  if (!erg.ok) return ab(erg.grund, erg.fehler);
  const loopTakte = a.code === undefined ? muster.loop_takte : jamSchleife(erg).loop_takte;
  const phase = muster.phase_takte % loopTakte;
  const r = wendeMusterAn(schleifenErgebnis(erg, loopTakte), spur, klaenge, kit, (ziel) => laneStart(spur, ziel as Ziel), undefined,
    musterZiele(p, spur, ctx.bkRegler));
  if ('grund' in r) return ab(r.grund, r.text);
  const alt = clip.noten;
  if (name !== undefined) clip.name = name;
  // phase 0: the loop clip (a loop only up to the clip length: a shorter clip plays the first bars of the loop once). phase > 0: the head, no loop
  const kopf = phase > 0;
  if (!kopf && loopTakte * 4 <= clip.laenge_beats) clip.loop_beats = loopTakte * 4; else delete clip.loop_beats;
  clip.noten = [];
  const schlicht = r.noten.map((n) => ({ beat: n.beat, laenge: n.laenge, ton: n.ton, vel: n.vel }));
  fuegeNotenEinMitIds(p, clip, stabileIds(alt, kopf ? kopfNoten(schlicht, phase, loopTakte) : schleifenBegrenzt(schlicht, loopTakte)), 1);
  const kurven = kopf ? kopfKurven(r.huellkurven, phase, loopTakte) : schleifenKurven(r.huellkurven, loopTakte);
  for (const h of kurven) {
    const f = huellkurvePruefung(h, clip, spur);
    if (f) ab(f.grund, f.text);
  }
  if (kurven.length) clip.huellkurven = kurven; else delete clip.huellkurven;
  clip.muster = { code, ...(r.ohne_ziel.length ? { ohne_ziel: r.ohne_ziel } : {}), loop_takte: loopTakte, phase_takte: phase,
    abdruck: musterAbdruck(clip) };
  ctx.musterMeldung?.({ clip_id: clip.id, spur_id: spur.id, noten_zahl: clip.noten.length, takte: loopTakte, loop_beats: clip.loop_beats ?? null,
    huellkurven: kurven.map((h) => h.ziel), ohne_ziel: r.ohne_ziel, hinweise: r.hinweise,
    ...(r.ohne_ziel_gruende ? { ohne_ziel_gruende: r.ohne_ziel_gruende } : {}), loop_takte: loopTakte, phase_takte: phase });
}
