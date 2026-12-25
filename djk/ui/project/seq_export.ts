// SEQ loop export (spec 2026-12-04-seq-strudel-loop-export, section 3): the pruned copy of a SEQ deck that is rendered offline into a loop deck cell.
// Pure: no file access, the open project is only read. The copy is NOT a live project (no `live`, `plaetze`, `loopplayer`, `returns`, `session`; the
// group has no `seq` marker and no `ausgang`), so the deck group plays into the master and the production tap of the render holds it.
import type { Gruppe, MidiClip, Projekt, Spur } from './model.ts';
import { LOOP_MAX_FRAMES, wirtSlots } from './model.ts';
import { seqFolgen, seqGruppe } from './seq.ts';
import { pultPlaceIds } from '../../contract/pult.ts';

export interface SeqExportPlan {
  projekt: Projekt;   // the copy to render, covering [0, bisBeat)
  beats: number;      // one pass, whole bars of the project meter
  vonBeat: number; bisBeat: number;   // the render range: two passes
  abBeat: number;     // where the second pass starts: the frames [abBeat, abBeat + beats) are the loop
  frames: number;     // frames of one pass at 48 kHz
  bpm: number; name: string;
  /** Set when the common multiple of the pattern lengths would pass the loop length limit (60 s): the pass is the longest pattern rounded up to whole
   *  bars instead. Patterns whose length does not divide the pass are cut at the loop point (a phase jump there). */
  gekappt?: { kgv_beats: number; text: string };
}
export interface SeqExportRefusal { code: number; grund: string; text: string }

const ggt = (a: number, b: number): number => (b === 0 ? a : ggt(b, a % b));
// lengths in beats to the millibeat; capped so that a coprime set cannot overflow (the cap is far over 60 s)
function kgvBeats(l: number[]): number {
  let k = 1;
  for (const x of l) {
    const m = Math.max(1, Math.round(x * 1000));
    k = Math.min((k / ggt(k, m)) * m, 1e9);
  }
  return k / 1000;
}
const refuse = (code: number, grund: string, text: string): SeqExportRefusal => ({ code, grund, text });
const hostInsert = (x: { inserts?: { art: string; an: boolean }[] }): boolean => (x.inserts ?? []).some((i) => i.art === 'host' && i.an);
// the clips that sound: MIDI clips with notes that do not rest
const klingend = (s: Spur): MidiClip[] => s.clips.filter((c): c is MidiClip => c.art === 'midi' && !c.ruht && c.noten.length > 0);

/** `nur`: the plan of that one pattern track of the deck alone, whether it is muted or not (CUE). */
export function seqExportPlan(p: Projekt, platz: number, nur?: string): SeqExportPlan | SeqExportRefusal {
  const g = Number.isInteger(platz) ? seqGruppe(p, platz) : undefined;
  if (!g) return refuse(409, 'quelle_unbekannt', `No SEQ deck on place ${platz}.`);
  const folgen = seqFolgen(p, g).map((f) => f.spur).filter((s) => s.art === 'instrument');
  const solo = folgen.some((s) => s.solo && !s.mute);
  const hoerbar = folgen.filter((s) => (nur === undefined ? !s.mute && (!solo || s.solo) : s.id === nur) && klingend(s).length > 0);
  if (hoerbar.length === 0) {
    return refuse(409, 'seq_leer', nur === undefined ? 'The SEQ deck has no pattern that plays.' : 'That pattern has no notes.');
  }
  const wirt = (name: string): SeqExportRefusal => refuse(409, 'seq_wirt',
    `Pattern ${name} plays a host instrument; the offline export cannot render it, move it to an internal instrument.`);
  // a frozen host pattern is no way out: the freeze is a one-shot audio clip, it would sound in the first pass only, and the render folder
  // is not the freeze folder
  for (const s of hoerbar) if (wirtSlots(s).length > 0 || hostInsert(s)) return wirt(s.name);
  if (hostInsert(g)) return wirt(g.name);

  const takt = (p.taktart[0] * 4) / p.taktart[1];
  // one pass = the least common multiple of all pattern lengths and the bar, so every pattern ends exactly where the pass ends and the loop closes
  // without a phase jump (4 and 6 beats in 4/4: 12). A pass that gets too long (over the loop limit) falls back to the longest pattern,
  // see `gekappt`; zu_lang is left for that one.
  const laengen = hoerbar.flatMap((s) => klingend(s).map((c) => c.loop_beats ?? c.laenge_beats));
  const rahmen = (b: number): number => Math.round((b * 60 / p.tempo_bpm) * 48000);
  let beats = kgvBeats([takt, ...laengen]), gekappt: SeqExportPlan['gekappt'];
  // The common multiple of lengths such as 7, 9 and 11 beats is far over the 60 s of a loop cell (zu_lang). Then the pass is the longest pattern rounded
  // up to whole bars (a closed loop of the longest pattern; the shorter ones repeat inside it, and a length that does not divide it is cut at the end).
  if (rahmen(beats) > LOOP_MAX_FRAMES) {
    const kgv = beats;
    beats = Math.ceil(Math.max(...laengen) / takt - 1e-9) * takt;
    gekappt = { kgv_beats: kgv,
      text: `The pattern lengths close only after ${Math.round(kgv * 1000) / 1000} beats, over the 60 s of a loop cell; the loop is ${beats} beats `
      + '(the longest pattern, whole bars), so a pattern whose length does not divide it jumps in phase at the loop point.' };
  }
  const frames = rahmen(beats);

  // the copy: deep, then pruned; nothing below touches `p`
  const c = structuredClone(p) as Projekt;
  for (const k of ['live', 'plaetze', 'loopplayer', 'returns', 'session'] as const) delete c[k];
  const nrn = new Set(hoerbar.map((s) => s.id));
  const gc: Gruppe = c.gruppen.find((x) => x.id === g.id)!;
  delete gc.seq; delete gc.ausgang; delete gc.automation; delete gc.sends;
  Object.assign(gc, { mute: false, solo: false, fader_db: 0, pan: 0 });
  c.gruppen = [gc];
  c.spuren = c.spuren.filter((s) => nrn.has(s.id));
  for (const s of c.spuren) {
    delete s.sends;
    s.mute = false; s.solo = false;
    for (const k of klingend(s)) {
      // two passes; a clip that does not loop yet gets its own length as the loop, so it repeats in the second pass
      k.loop_beats = k.loop_beats ?? k.laenge_beats;
      k.laenge_beats = 2 * beats;
    }
  }
  // inserts that key on a strip the copy no longer has (muted or foreign pattern, return, other group) lose the key: they stay, unkeyed; a DUCK goes off
  const spurNrn = new Set(c.spuren.map((s) => s.nr));
  for (const x of [...c.spuren, gc]) {
    for (const i of x.inserts ?? []) {
      if (i.sc !== undefined && i.sc > 0 && !spurNrn.has(i.sc)) { delete i.sc; if (i.duck) i.an = false; }   // a duck never listens to itself
      const q = i.key;
      if (q && (q.quelle !== 'spur' || !spurNrn.has(q.nr))) delete i.key;
    }
  }
  c.master = { fader_db: 0 };
  c.loop = { ...c.loop, an: false };
  c.metronom = { ...c.metronom, an: false };
  return { projekt: c, beats, vonBeat: 0, bisBeat: 2 * beats, abBeat: beats, frames, bpm: p.tempo_bpm, name: `SEQ ${pultPlaceIds[platz - 1]}`,
    ...(gekappt ? { gekappt } : {}) };
}
