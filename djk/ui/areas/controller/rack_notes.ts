// The notes of the kit of a stream, as the rack lists its pads (drum rack W3-C): the kit target of the stream (`techno` or `techno+rec`), every sound of its parts at its
// note (the notes of an extra kit count from 128), in ascending order. The controller pads play these (pads_stream.ts). Reads the same files as GET /rack/zustand; null when the
// stream has no kit target or the kit cannot be read (a missing or half-written folder is no map, never an error).
import { liesZiel } from '../rack/target.ts';
import { liesRohKit, teileDes } from '../rack/part.ts';

export function rackNotenVon(kitsOrdner: string, musterOrdner: (strom: number) => string, strom: number): number[] | null {
  try {
    const ziel = liesZiel(musterOrdner(strom));
    if (ziel === null) return null;
    const noten: number[] = [];
    for (const teil of teileDes(ziel, kitsOrdner)) {
      const kit = liesRohKit(teil.ordner);
      if (kit !== null) for (const kl of kit.klaenge) if (Number.isInteger(kl.note)) noten.push(teil.versatz + kl.note);
    }
    return noten.length === 0 ? null : noten.sort((a, b) => a - b);
  } catch { return null; }
}
