// A Surge track names its sound by a library file. For a preset that file is preset/<slug>-<sha8> (presets/surge_state.ts): opening a
// project lays a missing one back from the preset store before the hosts load it, and where that fails says which tracks sound different.
import type { Projekt } from '../../project/model.ts';

/** `restore` answers false for a preset sound that cannot be laid back, null for a patch that is no preset sound.
 *  The result is the sentence for the person who opens the project, null when every track has its sound. */
export function presetSoundNotice(projekt: Projekt, restore: ((patch: string) => boolean | null) | undefined): string | null {
  const lost = projekt.spuren.flatMap((s) => (s.geraet?.art === 'wirt' && s.geraet.name === 'surge' && s.geraet.patch !== undefined
    && restore?.(s.geraet.patch) === false ? [`"${s.name}"`] : []));
  if (lost.length === 0) return null;
  const [tracks, sounds] = lost.length === 1
    ? [`Track ${lost[0]} plays`, 'its preset sound is']
    : [`Tracks ${lost.slice(0, -1).join(', ')} and ${lost[lost.length - 1]} play`, 'their preset sounds are'];
  return `${tracks} a different sound: ${sounds} gone and could not be restored.`;
}
