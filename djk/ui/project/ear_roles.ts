// Judgement view (proj_analyse urteil): the role of a track and the level window of a role. Pure functions, no I/O.
// A track carries no role in the project, so it is read from what the project does say: the device (a kit and the drum graphs are drums, the RB-338 and
// the bass graphs are bass), then the name, then the Surge patch name. A track that says nothing is `other`: it takes no part in the level check,
// its notes are still read against the key.
import type { Spur } from './model.ts';

export type Rolle = 'kick' | 'bass' | 'drums' | 'hats' | 'lead' | 'chord' | 'pad' | 'vocal' | 'fx' | 'other';

// Order matters: the first rule that matches wins (a "kick bass" is a kick).
const NAMEN: readonly [Rolle, RegExp][] = [
  ['kick', /\b(kick|kik|bd|bassdrum|bass drum)\b|kick/i],
  ['hats', /\b(hat|hats|hihat|hi-hat|hh|shaker|ride|cymbal|crash|tamb|tambourine)\b|hihat|hi-hat/i],
  ['bass', /bass|\bsub\b|\b303\b|rb.?338|reese/i],
  ['drums', /drum|perc|snare|clap|rim|\btom|conga|bongo|\b909\b|kit\b|beat/i],
  ['vocal', /vocal|vox|voice|acapella|acappella|sing|choir|spoken|stimme/i],
  ['pad', /pad|string|atmo|ambient|drone|texture|wash/i],
  ['chord', /chord|stab|organ|piano|keys|rhodes|akkord|pluck/i],
  ['lead', /lead|melody|melodie|arp|synth|hook|riff|sequence|seq\b/i],
  ['fx', /\bfx\b|effect|riser|sweep|noise|impact|whoosh|texture|foley|sample/i],
];

const nachName = (name: string): Rolle => NAMEN.find(([, re]) => re.test(name))?.[0] ?? 'other';

/** The generated slice device of a break cut (`smp-<id>`): its notes are slice indices, so the track plays drums, not pitches. */
export const SLICE_GERAET = /^smp-/;

/** The role of a track: kit, drum and slice-device graphs are drums, RB-338 and bass graphs are bass, otherwise the name decides. */
export function rolleVon(s: Pick<Spur, 'name' | 'geraet'>): Rolle {
  const g = s.geraet;
  if (g?.art === 'intern') {
    if (g.name === 'rb338') return 'bass';
    if (g.name === 'bk' && (/drum/i.test(g.graph) || SLICE_GERAET.test(g.graph))) {
      return nachName(s.name) === 'kick' ? 'kick' : nachName(s.name) === 'hats' ? 'hats' : 'drums';
    }
    if (g.name === 'bk' && /bass/i.test(g.graph) && nachName(s.name) === 'other') return 'bass';
    if (g.name === 'kit') { const r = nachName(`${s.name} ${g.kit}`); return r === 'kick' || r === 'hats' ? r : 'drums'; }
  }
  const r = nachName(s.name);
  // a track that says nothing by its name may still name its Surge patch ("Basses/Sub 1", "Pads/Warm Pad")
  if (r === 'other' && g?.art === 'wirt' && g.patch) return nachName(g.patch);
  return r;
}

/** Roles that play drum notes: the groove check reads their notes. */
export const SCHLAG_ROLLEN: readonly Rolle[] = ['kick', 'drums', 'hats'];
/** Roles whose notes are pitched and checked against the key. */
export const TON_ROLLEN: readonly Rolle[] = ['bass', 'lead', 'chord', 'pad', 'other'];
/** Roles that carry low drum energy: the kick side of the bass check (a drums track is a kick plus snares and hats, the hats carry nothing below 127 Hz). */
export const KICK_QUELLEN: readonly Rolle[] = ['kick', 'drums'];

/** The level window of a role in dB re the whole mix while the track sounds: below `von` the track is buried, above `bis` it dominates. Rough, hand-set
 *  club values, not measured against a reference: the finding text says so. A role without a window is not checked. */
export const PEGEL_FENSTER: Readonly<Partial<Record<Rolle, readonly [number, number]>>> = {
  kick: [-9, -1], bass: [-10, -2], drums: [-14, -2], hats: [-22, -7], lead: [-18, -3], chord: [-18, -4], pad: [-20, -5], vocal: [-12, -2], fx: [-26, -6],
};
