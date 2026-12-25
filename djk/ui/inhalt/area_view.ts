// Region view (content model slice 1, task 4; spec docs/superpowers/specs/2026-12-02-content-model-ara-design.md C7): the content of a clip in song
// time. The merged content of the source (one envelope per kind) is cut to the part of the source the clip plays and mapped to song beats through
// the clip's offset or warp, once per loop copy. Pure: no file, no server, no second warp or loop-copy rule; the mapping is `project/warp.ts`
// (`beatBeiQuelle`, the same inverse that playback uses) and the copies are `kopienVon` of `project/playback.ts`.
//
//  - Source seconds are authoritative. Every timed entry carries `s` (`start_s` for noten, `von_s` for abschnitte), so the quarter kinds are placed
//    from `s`; the source tempo only refreshes their `viertel` fields (`viertelNeuBerechnen`). Without a usable source tempo the entries are still
//    placed, keep the quarter as stored, and the answer says `grund: 'tempo_fehlt'`. `beats` entries get a `viertel` from the same tempo map
//    (the lane needs it for "bar 1 here"); without a tempo map they have none.
//  - Clip beat b of a source second s: warp on (two or more markers): `beatBeiQuelle(marker, s) - versatz_beats` (the shift that `warpMarker` in
//    playback.ts applies; every copy starts again at versatz_beats). Otherwise `(s - offset_s) * tempoBpm / 60`.
//  - Per copy `[k0, len]`: an entry is kept when `0 <= b < len` (a tolerance of 1e-9 beat against rounding), its song beat is
//    `start_beat + k0 + b`. Entries outside a copy are dropped, never clamped.
//  - Segment kinds (tonarten, akkorde) have no end: the last segment that started before a copy and still sounds at its start is carried, with
//    beat = the copy start and `angeschnitten: true`. An entry exactly on the copy start leaves nothing to carry.
//  - Single-value kinds (stimmung, lautheit, kurve, groove) have no position: the entry passes through unchanged, placed at the clip start, once.
//  - Entries of takte, tonarten and akkorde say which range of the SOURCE a correction of them replaces (`stueck_von_s`, `stueck_bis_s`): the view
//    is cut to the clip and repeats per loop copy, so its own neighbours are not the entry's neighbours.
import { beatBeiQuelle } from '../project/warp.ts';
import { stempelBeat } from '../public/production/tempo_map.js';
import { kopienVon } from '../project/playback.ts';
import type { AudioClip } from '../project/model_types.ts';
import { EINZELWERT_ARTEN, position } from './envelope.ts';
import type { Eintrag, Erzeuger, Grad, Umschlag } from './envelope.ts';
import { sekundeZuViertel, viertelNeuBerechnen } from './time.ts';
import type { TempoEintrag } from './time.ts';

const EPS = 1e-9;
const SEGMENT_ARTEN: ReadonlySet<string> = new Set(['tonarten', 'akkorde']);
const STUECK_ARTEN: ReadonlySet<string> = new Set(['takte', 'tonarten', 'akkorde']);
const BIS_ENDE = 1e9;   // the rest of the source, as in public/inhalt/operation.js
const VIERTEL_UMSCHLAG_ARTEN: ReadonlySet<string> = new Set(['takte', 'tonarten', 'akkorde', 'abschnitte']);

export type RegionEintrag = Record<string, unknown> & { grad: Grad; beat: number; kopie: number; quell_s?: number; angeschnitten?: true };
export interface RegionSicht {
  grad: Grad; erzeuger: Erzeuger; korrigiert: number; geerbt?: string; grund?: 'tempo_fehlt'; eintraege: RegionEintrag[];
}

export function bereichsSicht(clip: AudioClip, tempoBpm: number, u: Umschlag, quellTempo: Umschlag | null): RegionSicht {
  const aus: RegionSicht = { grad: u.grad, erzeuger: u.erzeuger, korrigiert: u.korrigiert ?? 0, ...(u.geerbt ? { geerbt: u.geerbt } : {}), eintraege: [] };
  if (EINZELWERT_ARTEN.has(u.art)) {
    aus.eintraege = u.eintraege.map((e) => ({ ...e, grad: e.grad ?? u.grad, beat: clip.start_beat, kopie: 0 }));
    return aus;
  }
  let eintraege: Eintrag[] = u.eintraege;
  if (VIERTEL_UMSCHLAG_ARTEN.has(u.art)) {
    const tempo = quellTempo?.eintraege as unknown as TempoEintrag[] | undefined;
    if (!Array.isArray(tempo) || tempo.length < 2) aus.grund = 'tempo_fehlt';
    else eintraege = viertelNeuBerechnen(u.art, eintraege, tempo) as Eintrag[];
  } else if (u.art === 'beats') {
    // beats carry no stored quarter, but "bar 1 here" in the lane needs one: add it from `s` through the same tempo map (absent without a tempo map)
    const tempo = quellTempo?.eintraege as unknown as TempoEintrag[] | undefined;
    if (Array.isArray(tempo) && tempo.length >= 2) eintraege = eintraege.map((e) => ({ ...e, viertel: sekundeZuViertel(tempo, position(u.art, e)) }));
  }
  const w = clip.warp?.an && clip.warp.marker.length >= 2 ? clip.warp : null;
  const clipBeat = (s: number): number => (w ? beatBeiQuelle(w.marker, s) - w.versatz_beats : clip.karten_stempel ? stempelBeat(clip.karten_stempel, s - clip.offset_s) : (s - clip.offset_s) * tempoBpm / 60);
  const orte = eintraege.map((e) => ({ e, s: position(u.art, e) }));   // ascending in s
  const lage = orte.map(({ e, s }, i) => ({   // the whole source, so also ascending in b
    e: STUECK_ARTEN.has(u.art) ? { ...e, stueck_von_s: i === 0 ? 0 : s, stueck_bis_s: orte[i + 1]?.s ?? BIS_ENDE } : e, s, b: clipBeat(s),
  }));
  const segmente = SEGMENT_ARTEN.has(u.art);
  const kopien = kopienVon(clip);
  for (let k = 0; k < kopien.length; k++) {
    const [k0, laenge] = kopien[k];
    const setze = (e: Eintrag, s: number, b: number, extra: { angeschnitten?: true } = {}): void => {
      aus.eintraege.push({ ...e, grad: e.grad ?? u.grad, beat: clip.start_beat + k0 + b, quell_s: s, kopie: k, ...extra });
    };
    const innen = lage.filter((x) => x.b >= -EPS && x.b < laenge - EPS);
    if (segmente) {
      // the last entry before the window sounds into it unless an entry sits on the window start
      const vor = lage.filter((x) => x.b < -EPS).pop();
      if (vor && (innen.length === 0 || innen[0].b > EPS)) setze(vor.e, vor.s, 0, { angeschnitten: true });
    }
    for (const x of innen) setze(x.e, x.s, Math.max(0, x.b));
  }
  return aus;
}
