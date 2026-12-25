// The action `cue` of the live tools (POST /cue, ui/areas/cue): the sentences of the tool descriptions and the lookup of a SEQ pattern by its name.
import { http, httpGrund, type Json } from './hand_core.ts';
import { FREE_NUMBERS_TO, FREE_PLACE_NUMBERS } from './hand_places.ts';

export const CUE_SEQ_TEXT = 'cue {platz, name} puts ONE pattern on the headphones only, muted or not, looped from the next bar at the live tempo (never the master, the project stays as it is); cue {an: false} ends it. '
  + 'The answer carries cue {name, phase, bpm, beats} and pegel {rms_db, peak_db} of what is heard; a pattern on a host instrument cannot be cued (seq_wirt); kein_kopfhoerer = no headphone output, nothing starts. '
  + 'Unmuting the pattern ends its cue.';
export const CUE_LOOP_TEXT = 'cue {track, zelle} puts ONE cell on the headphones only, looped from the next bar at the live tempo and its transpose, whether its track plays or not (never the master, the project stays as it is); cue {an: false} ends it. '
  + 'The answer carries cue {name, phase, bpm, beats} and pegel {rms_db, peak_db} of what is heard, hinweise when the headphone mix or level would hide it; kein_kopfhoerer = no headphone output, nothing starts. Starting the cell for real ends its cue.';

export async function cueSeq(p: Json): Promise<{ code: number; j: Json }> {
  if (p.an === false) return httpGrund('POST', '/cue', { aus: true });
  if (typeof p.platz !== 'number' || !FREE_PLACE_NUMBERS.includes(p.platz) || typeof p.name !== 'string') {
    return { code: 400, j: { fehler: 'argument_ungueltig', text: `cue needs platz (${FREE_NUMBERS_TO}) and name (the pattern), or an: false` } };
  }
  const s = await http('GET', '/seq/stand');
  if (s.code !== 200) return s;
  const folgen = (s.j as Record<string, { folgen: { spur_id: string; name: string }[] } | null>)[String(p.platz)]?.folgen ?? [];
  const f = folgen.find((x) => x.name.toLowerCase() === String(p.name).toLowerCase());
  if (!f) return { code: 404, j: { fehler: 'folge_unbekannt', text: `place ${p.platz} has no pattern ${String(p.name)} (it has ${folgen.map((x) => x.name).join(', ') || 'none'})` } };
  return httpGrund('POST', '/cue', { seq: { platz: p.platz, spur_id: f.spur_id } });
}
