// The word a machine track goes by in the step windows (GET /maschine/stand, `spuren[i].label`): what it plays, not only its number. A TAKT track is called after
// its sound, a drum kit after the drums its patterns use, any other instrument after its kind. It is derived from the track, so it follows SWAP, LOAD KIT and the
// steps by itself. Absent (null) where there is nothing to say (a hardware track): the page then shows T<nr>.
import type { Spur } from '../../project/model.ts';
import { TROMMEL_KARTEN } from '../../project/trommel_map.ts';
import { graphCategory } from '../../project/machine_life_project.ts';
import { spieltScheiben } from './machine_sound_route.ts';

const DRUM: Record<string, string> = { 'Boom Kick': 'kick', 'Closed Hat': 'hats', 'Pedal Hat': 'hats', 'Open Hat': 'hats', 'Low Tom': 'toms', 'Mid Tom': 'toms', 'High Tom': 'toms',
  'Ride Bell': 'ride', Cymbal: 'crash', Cowbell: 'perc', Clave: 'perc' };   // every other drum by its own name
const PERC = ['rim', 'toms', 'perc'], TOPS = ['hats', 'ride', 'crash'];
const SOUND: [RegExp, string][] = [[/^(closed|hat|hh|hi-?hat)/, 'hat'], [/^(open|oh\b)/, 'open'], [/^tom/, 'tom']];
// instruments whose name says more than their category
const GRAPH = ['kick', 'snare', 'clap', 'hihat:hat', 'cymbal:crash', 'conga', 'shaker', 'metallic:metal', 'percussion-tom:tom', 'percussion-rim:rim', 'stab', 'chord', 'siren', 'organ', 'strings', 'riser',
  'downlifter:fall', 'noise', 'choir'].map((x) => x.split(':'));
const KIND: Record<string, string> = { bass: 'bass', lead: 'lead', pad: 'pad', keys: 'keys', drums: 'perc', textur: 'fx', sampler: 'sample' };

const notesOf = (s: Spur) => (s.mzellen ?? []).flatMap((z, i) => (z?.noten ?? []).map((n) => ({ at: `${i}/${n.beat}`, ton: n.ton })));

function drumWord(s: Spur, graph: string): string {
  const lane = new Map(TROMMEL_KARTEN[graph].map((l) => [l.ton, DRUM[l.name] ?? l.name.toLowerCase()]));
  const used = new Set(notesOf(s).flatMap((n) => lane.get(n.ton) ?? []));
  if (used.size === 1) return [...used][0];
  if (used.size === 0 || used.has('kick')) return 'drums';
  if (TOPS.some((x) => used.has(x))) return 'tops';
  return [...used].every((x) => PERC.includes(x)) ? 'perc' : used.has('clap') ? 'clap' : 'snare';
}

// more than half of its steps are chords
function playsChords(s: Spur): boolean {
  const steps = new Map<string, number>();
  for (const n of notesOf(s)) steps.set(n.at, (steps.get(n.at) ?? 0) + 1);
  return steps.size > 0 && [...steps.values()].filter((n) => n >= 3).length * 2 > steps.size;
}

const labels = new WeakMap<Spur, string | null>();   // a change of the project gives a new track object

export function trackLabel(s: Spur, sound: string | null): string | null {
  let l = labels.get(s);
  if (l === undefined) labels.set(s, l = wordOf(s, sound));
  return l;
}

function wordOf(s: Spur, sound: string | null): string | null {
  const g = s.geraet as { art?: string; name?: string; graph?: string } | undefined;
  if (g?.art !== 'intern') return null;
  if (g.name === 'rb338') return 'acid';
  if (g.name !== 'bk' || !g.graph) return null;
  if (spieltScheiben(s)) return 'break';
  if (sound) {
    const n = sound.trim().toLowerCase();
    return SOUND.find(([re]) => re.test(n))?.[1] ?? /^[\p{L}\d]+/u.exec(n)?.[0].slice(0, 7) ?? null;
  }
  if (Object.hasOwn(TROMMEL_KARTEN, g.graph)) return drumWord(s, g.graph);
  const named = GRAPH.find(([part]) => g.graph!.includes(part));
  if (named) return named[1] ?? named[0];
  const kind = KIND[graphCategory(g.graph) ?? ''] ?? null;
  return kind !== 'bass' && playsChords(s) ? 'chord' : kind;
}
