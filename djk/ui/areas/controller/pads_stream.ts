// The pad map of the rack (drum rack W3-C): the pads of a controller play the kit of a stream. Pure, like pads.ts: the notes of the kit, the page of the rack the
// page announced and the pad area of the device go in, the triples of /k/live/pads come out. The core plays a hit on a stream target (spur 129..144, INTERFACES 4.7)
// like /erz/pad, at the stamp of the pad, so a pad hit is a stream onset within one block.
//
//   * the page: the rack tells the controller focus its page as `rack-<pro>-<n>` (`pro` pads per page, `n` the page from 1, public/rack/rack_fokus.js).
//   * pad k of the device plays the note of rack pad k of that page (the kit's notes in ascending order, the notes of an extra kit from 128 at the end of the list).
//     Only occupied pads are mapped; a device with fewer pads than the page (the LPD8 on a page of 16) plays the first pads of the page.
import { keine, PADS_MAX, type PadKarte } from './pads.ts';
import type { PadFlaeche } from './catalog.ts';
import { pultArrTracks, pultStroeme } from '../../../contract/pult.ts';

/** The spur of a stream target in /k/live/pads: SPUR_STROM + stream (a project track is 1..128). */
export const SPUR_STROM = pultArrTracks;
/** The streams the core knows as a stream target. */
export const STROEME_MAX = pultStroeme;

const RACK_SEITE = /^rack-([1-9][0-9]?)-([1-9][0-9]?)$/;

/** The page of a rack page id: `pro` pads per page (1..16) and the 0-based page; null for any other page id of the panel. */
export function seiteVonRack(seite: string | null | undefined): { pro: number; seite: number } | null {
  const m = typeof seite === 'string' ? RACK_SEITE.exec(seite) : null;
  if (!m) return null;
  const pro = Number(m[1]);
  return pro <= PADS_MAX ? { pro, seite: Number(m[2]) - 1 } : null;
}

/**
 * The map of the pads of a device with the pad area `flaeche` on page `ort` of the rack of stream `strom`, whose kit has the notes `noten` (ascending, each 0..255).
 * `ton_ziel` of an entry is the note of the kit, `spur` is SPUR_STROM + stream. Never throws: what does not fit gives an empty map with the reason.
 */
export function padKarteStrom(strom: number, flaeche: PadFlaeche | null | undefined, noten: readonly number[] | null | undefined, ort: { pro: number; seite: number } | null): PadKarte {
  if (!flaeche || flaeche.noten.length === 0) return keine('kein_geraet');
  if (ort === null || !Number.isInteger(strom) || strom < 1 || strom > STROEME_MAX) return keine('kein_fokus');
  const liste = (noten ?? []).filter((n) => Number.isInteger(n) && n >= 0 && n <= 255);
  const n = Math.min(PADS_MAX, flaeche.noten.length, ort.pro);
  const eintraege = [];
  for (let k = 0; k < n; k++) {
    const i = ort.seite * ort.pro + k;
    if (i >= liste.length) break;
    eintraege.push({ ton: flaeche.noten[k], spur: SPUR_STROM + strom, ton_ziel: liste[i] });
  }
  return eintraege.length === 0 ? keine('kein_kit') : { eintraege, art: 'strom' };
}
