// Studio jam stage 3, task Z1: what every track played at one bar of a take, as an unsaved scene (PD-C1). The launch is the scene path of jam.ts.
import type { JamSzene, SzenenStand } from '../../project/werkbank.ts';
import type { JamStand } from '../../project/jam_state.ts';
import { leseTake, takeListe, type Laufend } from './jam_read.ts';
import { ProjFehler, type Koerper } from './session_helpers.ts';

const szenenStand = (s: JamStand): SzenenStand => s.quelle === 'strudel' ? { quelle: 'strudel', code: s.code }
  : s.quelle === 'hand' ? { quelle: 'hand', noten: s.noten, loop_takte: s.loop_takte } : { quelle: 'stumm' };

// The head states and the `stand` lines up to `takt` (leseTake keeps the later line of one track and bar), the last one per track, without phase
// a plain code instead of a {grund} object: the reason guard (proj_gruende_text) reads such literals as refusals
type SzeneOderFehler = JamSzene | 'kein_take' | 'takt_ungueltig';
export function szeneAmTakt(ordner: string, take: number, takt: number, modulTakte: number, laufend?: Laufend): SzeneOderFehler {
  const g = leseTake(ordner, take, modulTakte, laufend);
  if (g === null) return 'kein_take';
  if (!Number.isInteger(takt) || takt < 1 || takt > g.takte) return 'takt_ungueltig';
  const spuren: Record<string, SzenenStand> = {};
  for (const s of g.staende) if (s.takt <= takt) spuren[s.spur] = szenenStand(s.stand);
  return { id: 'j0', name: `bar ${takt}`, spuren };
}

// POST /proj/jam/zurueck {takt, take?}: validates the body and reads the scene; without `take` the running take, else the last one of the log (PD-C3)
export function zurueckSzene(ordner: string, d: Koerper, modulTakte: number, laufend?: Laufend): JamSzene & { take: number } {
  const fremd = Object.keys(d).filter((k) => k !== 'takt' && k !== 'take');
  if (fremd.length) throw new ProjFehler(400, 'argument_ungueltig', { detail: `unknown field ${fremd[0]}; expected takt, take` });
  if (d.take !== undefined && (!Number.isInteger(d.take) || (d.take as number) < 1)) {
    throw new ProjFehler(400, 'argument_ungueltig', { detail: 'take: a whole number from 1 expected' });
  }
  const nr = (d.take as number | undefined) ?? laufend?.take ?? takeListe(ordner, laufend, modulTakte).at(-1)?.take;
  if (nr === undefined) throw new ProjFehler(404, 'kein_take');
  const r = szeneAmTakt(ordner, nr, d.takt as number, modulTakte, laufend);
  if (typeof r === 'string') throw new ProjFehler(r === 'kein_take' ? 404 : 400, r);
  return { ...r, take: nr };
}
