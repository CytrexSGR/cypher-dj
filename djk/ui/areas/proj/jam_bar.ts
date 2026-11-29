// Studio jam: the clock of a take. A take starts at a kern beat; its bars are counted from there (the kern beat is continuous across loop seams).
export type TakeUhr = { startKernBeat: number; taktBeats: number };

const EPS = 1e-9;

// The kern beat at which the take began, from one pair of a kern beat and the project beat it showed (the project beat at the take start is `startBeat`).
export const startKernBeat = (paarKernBeat: number, projektBeat: number, startBeat: number): number => paarKernBeat - (projektBeat - startBeat);

// The jam bar (1-based) that contains the kern beat.
export const jamTakt = (u: TakeUhr, kernBeat: number): number => Math.floor((kernBeat - u.startKernBeat) / u.taktBeats + EPS) + 1;

type Bereich = { an: boolean; von_beat: number; bis_beat: number };

// A project beat wrapped into the loop when it is on and the beat is behind its start.
function imBereich(pb: number, loop: Bereich): number {
  const laenge = loop.bis_beat - loop.von_beat;
  if (!loop.an || !(laenge > 0) || pb < loop.von_beat) return pb;
  return loop.von_beat + ((pb - loop.von_beat) % laenge);
}

// The project beat that a kern beat shows: kern beat minus offset, wrapped into the loop when it is on and the beat is behind its start.
export const projektBeatAm = (kernBeat: number, offset: number, loop: Bereich): number => imBereich(kernBeat - offset, loop);

// The project beat at a bar line: the unwrapped beat is snapped to the nearest bar line when it is within `toleranzBeats` (the pair of beats jitters), and only
// then wrapped, so a beat just before the jump of the loop range lands on the start of the range and not on its end.
export function projektBeatAmTakt(kernBeat: number, offset: number, loop: Bereich, taktBeats: number, toleranzBeats: number): number {
  const u = kernBeat - offset, nah = Math.round(u / taktBeats) * taktBeats;
  return imBereich(Math.abs(u - nah) < toleranzBeats && nah >= 0 ? nah : u, loop);
}

// The bar inside a loop of `loopTakte` bars (0-based) that a project beat is in. A whole loop: floor(((beat mod loopBeats) + 1e-9) / bar length), loopBeats =
// 4 * loopTakte. A fractional loop: the exact phase in bars (r / bar length, 6 decimals), as the check for a changed phase compares real phases.
export function phaseTakte(projektBeat: number, loopTakte: number, taktBeats: number): number {
  const loopBeats = 4 * loopTakte;
  const r = ((projektBeat % loopBeats) + loopBeats) % loopBeats;
  if (!Number.isInteger(loopTakte)) {
    const ph = Math.round((r / taktBeats) * 1e6) / 1e6;
    return Math.abs(ph - loopTakte) < 1e-6 ? 0 : ph;
  }
  return Math.floor((r + EPS) / taktBeats) % loopTakte;   // the epsilon can carry a beat just below the seam to the loop length: that is bar 0
}
