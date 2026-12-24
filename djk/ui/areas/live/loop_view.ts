// What GET /loopdeck/stand and the session view show of the loop player (pure): a track with its mixer values, cells, effect slot and play state.
import { FADER_MIN, EQ_BAENDER, loopDeckSpuren, loopRueckgang, istHalten, type EqBand, type FxNr, type Gruppe, type LoopRaster, type Projekt, type Spur, type Zelle } from '../../project/model.ts';
import { spielerGruppe } from '../../project/commands_loopdeck.ts';
import type { PlaceNumber } from '../../project/model_types.ts';
import { PLAYER_TRACKS } from './loop_address.ts';

export type Lauf = { zelle: number | null; verwaist: boolean; ab_beat: number; versatz_beats: number;
  wartend: { zelle: number | null; ab_beat: number } | null; zuletzt: number | null };
export type ZelleSicht = Zelle & { frames: number | null };
export type Effekt = { id: string; graph: string; an: boolean };
export type DeckSpur = { spur_id: string; nr: number; name: string; fader_db: number; mute: boolean; filter: number;
  eq: Record<EqBand, number>; kill: Record<EqBand, boolean>; fx: Record<FxNr, boolean>; send: { hall: number; delay: number };
  zellen: (ZelleSicht | null)[]; lauf: Lauf; effekt: Effekt | null };
export type PlayerTrack = DeckSpur & { track: number };
export type Player = { group_id: string; place: PlaceNumber | null; raster: LoopRaster; tracks: PlayerTrack[] };

export const idleLauf = (): Lauf => ({ zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });

/** The player group and its tracks in order; null without a live project that holds the whole player. */
export function playerOf(p: Projekt | undefined): { group: Gruppe; tracks: Spur[] } | null {
  const group = p ? spielerGruppe(p) : null;
  if (!p || !group?.loopdeck) return null;
  const tracks = loopDeckSpuren(p, group);
  return tracks.length === PLAYER_TRACKS ? { group, tracks } : null;
}

// the send level of a track into the player's return of that art; -200 when there is no send or no return
const sendDb = (p: Projekt, s: Spur, g: Gruppe | null, art: 'hall' | 'delay'): number => {
  const r = loopRueckgang(p, g, s, art);
  return (r ? s.sends?.find((x) => x.id === r.id)?.db : undefined) ?? FADER_MIN;
};
// the effect slot of a track = its first bk stage
export const effektVon = (s: Spur): Effekt | null => {
  const i = s.inserts?.find((x) => x.art === 'bk');
  return i ? { id: i.id, graph: i.graph ?? '', an: i.an } : null;
};

// One player track as the stand shows it (also the session view's columns); a halten slot is empty here
export function deckSpurSicht(p: Projekt, s: Spur, g: Gruppe | null, lauf: Lauf, frames?: (sha: string) => number | null): DeckSpur {
  const band = <T>(f: (b: EqBand) => T): Record<EqBand, T> => Object.fromEntries(EQ_BAENDER.map((b) => [b, f(b)])) as Record<EqBand, T>;
  return {
    spur_id: s.id, nr: s.nr, name: s.name, fader_db: s.fader_db, mute: s.mute, filter: s.filter ?? 0,
    eq: band((b) => s.eq?.[b] ?? 0), kill: band((b) => !!s.kill?.[b]),
    fx: { '1': !!s.fx?.['1'], '2': !!s.fx?.['2'], '3': !!s.fx?.['3'] },
    send: { hall: sendDb(p, s, g, 'hall'), delay: sendDb(p, s, g, 'delay') },
    zellen: (s.zellen ?? []).map((z) => (z && !istHalten(z) ? { ...z, frames: frames?.(z.sha256) ?? null } : null)), lauf, effekt: effektVon(s),
  };
}
