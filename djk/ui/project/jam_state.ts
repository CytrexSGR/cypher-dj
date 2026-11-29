// Studio jam: where the notes of a workbench track come from, and the project as it sounds (resting clips play nothing).
import type { MidiClip, Note, Projekt, Spur } from './model.ts';
import { musterAbdruck } from './pattern_clip.ts';
import type { JamSzene, SzenenStand } from './werkbank.ts';

export type JamQuelle = 'strudel' | 'hand' | 'leer';

// The loop clip of a workbench track is its first clip when that is a MIDI clip from beat 0.
export function jamLoopClip(spur: Spur): MidiClip | null {
  const c = spur.clips[0];
  return c && c.art === 'midi' && c.start_beat === 0 ? c : null;
}

// 'strudel' iff the loop clip has a pattern text that is not marked as hand work; 'hand' iff it has notes and is not 'strudel'; else 'leer'.
export function jamQuelle(spur: Spur): JamQuelle {
  const c = jamLoopClip(spur);
  if (!c) return 'leer';
  if (c.muster && !c.muster.hand) return 'strudel';
  return c.noten.length > 0 ? 'hand' : 'leer';
}

// The project that goes to the translator: a resting MIDI clip keeps nothing to play. Returns `p` itself when no clip rests; `p` is never changed.
export function klingendesProjekt(p: Projekt): Projekt {
  if (!p.spuren.some((s) => s.clips.some((c) => c.art === 'midi' && c.ruht))) return p;
  return { ...p, spuren: p.spuren.map((s) => (s.clips.some((c) => c.art === 'midi' && c.ruht)
    ? { ...s, clips: s.clips.map((c) => (c.art === 'midi' && c.ruht ? { ...c, noten: [] } : c)) } : s)) };
}

// The state of a track as the jam log records it (I-L `stand`): notes carry no ids.
export type JamNote = Omit<Note, 'id'>;
export type JamStand =
  | { quelle: 'strudel'; code: string; loop_takte: number; phase_takte: number }
  | { quelle: 'hand'; noten: JamNote[]; loop_takte: number; phase_takte: number }
  | { quelle: 'stumm' };

// What a track plays: the pattern text (STRUDEL, notes still as the pattern made them), the notes (hand work), or nothing (resting, muted, empty).
export function standVon(spur: Spur, phase: number, gemutet: boolean): JamStand {
  const c = jamLoopClip(spur);
  if (!c || gemutet || c.ruht || c.noten.length === 0) return { quelle: 'stumm' };
  const loop_takte = (c.loop_beats ?? c.laenge_beats) / 4;
  if (jamQuelle(spur) === 'strudel' && c.muster && c.muster.abdruck === musterAbdruck(c)) {
    return { quelle: 'strudel', code: c.muster.code, loop_takte, phase_takte: phase };
  }
  return { quelle: 'hand', noten: c.noten.map(({ id: _id, ...n }) => n), loop_takte, phase_takte: phase };
}

// Two states are the same when they sound the same: the phase is ignored, notes are compared by value.
export function standGleich(a: JamStand, b: JamStand): boolean {
  if (a.quelle !== b.quelle) return false;
  if (a.quelle === 'stumm' || b.quelle === 'stumm') return true;
  if (a.loop_takte !== b.loop_takte) return false;
  if (a.quelle === 'strudel' && b.quelle === 'strudel') return a.code === b.code;
  return a.quelle === 'hand' && b.quelle === 'hand' && JSON.stringify(a.noten) === JSON.stringify(b.noten);
}

// The device of a track as text (I-S `instrument`): bk:<graph>, kit:<name>, rb338, surge:<patch>.
export function instrumentText(spur: Spur): string {
  const g = spur.geraet;
  if (!g) return '';
  if (g.art === 'wirt') return g.name === 'surge' && g.patch ? `surge:${g.patch}` : g.name;
  if (g.name === 'bk') return `bk:${g.graph}`;
  if (g.name === 'kit') return `kit:${g.kit}`;
  return g.name;
}

// What a track plays, as a scene stores it (I-M): the pattern text, the notes without ids with their loop in bars, or nothing (resting, empty).
export function szenenStandVon(spur: Spur): SzenenStand {
  const s = standVon(spur, 0, false);
  if (s.quelle === 'strudel') return { quelle: 'strudel', code: s.code };
  if (s.quelle === 'hand') return { quelle: 'hand', noten: s.noten, loop_takte: s.loop_takte };
  return s;
}

const NOTEN_FELDER = ['beat', 'laenge', 'ton', 'vel', 'chance', 'wdh', 'versatz', 'spalte', 'platz'] as const;
const noteGleich = (a: JamNote, b: JamNote): boolean => NOTEN_FELDER.every((k) => a[k] === b[k]);

// Two scene states are the same when they sound the same (notes compared by value, in order).
function szenenGleich(a: SzenenStand, b: SzenenStand): boolean {
  if (a.quelle !== b.quelle) return false;
  if (a.quelle === 'strudel' && b.quelle === 'strudel') return a.code === b.code;
  if (a.quelle === 'hand' && b.quelle === 'hand') {
    return a.loop_takte === b.loop_takte && a.noten.length === b.noten.length && a.noten.every((n, i) => noteGleich(n, b.noten[i]));
  }
  return true;
}

// The tracks of the scene that exist in the module (with a loop clip), with the state the scene wants for each.
function szenenSpuren(szene: JamSzene, p: Projekt): { spur: Spur; clip: MidiClip; soll: SzenenStand }[] {
  const aus: { spur: Spur; clip: MidiClip; soll: SzenenStand }[] = [];
  for (const [id, soll] of Object.entries(szene.spuren)) {
    const spur = p.spuren.find((s) => s.id === id), clip = spur ? jamLoopClip(spur) : null;
    if (spur && clip) aus.push({ spur, clip, soll });
  }
  return aus;
}

// A scene sounds when every track it names that is in the module plays what the scene stores.
export const szeneKlingt = (szene: JamSzene, p: Projekt): boolean => szenenSpuren(szene, p).every((x) => szenenGleich(szenenStandVon(x.spur), x.soll));

// The commands that bring the tracks that differ to the scene (one entry per track): a pattern text, hand notes or the rest; a resting clip is woken
// for the first two. A track named in the scene and absent in the module is skipped.
export function szenenBefehle(szene: JamSzene, p: Projekt): { spurId: string; befehle: Record<string, unknown>[] }[] {
  const aus: { spurId: string; befehle: Record<string, unknown>[] }[] = [];
  for (const { spur, clip, soll } of szenenSpuren(szene, p)) {
    if (szenenGleich(szenenStandVon(spur), soll)) continue;
    const wecken = clip.ruht ? [{ befehl: 'clip_ruht', clip_id: clip.id, ruht: false }] : [];
    const befehle: Record<string, unknown>[] = soll.quelle === 'strudel'
      ? [{ befehl: 'clip_aus_muster', clip_id: clip.id, code: soll.code, jam: true, ueberschreiben: true }, ...wecken]
      : soll.quelle === 'hand'
        ? [{ befehl: 'jam_noten_setzen', clip_id: clip.id, noten: soll.noten, loop_beats: soll.loop_takte * 4 }, ...wecken]
        : [{ befehl: 'clip_ruht', clip_id: clip.id, ruht: true }];
    aus.push({ spurId: spur.id, befehle });
  }
  return aus;
}
