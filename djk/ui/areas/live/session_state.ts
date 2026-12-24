// The stand of the session view (session view M5, plan L-P3), pure: the live project as its places with the columns of the loop player, which sits in the
// place of kind loops (L) with one column per track; other places give no columns and only carry their name. The mirror state (`lauf`) and the
// decode bookkeeping (`frames`) come from the caller.
import { sessionRaster, sessionSzenen, sucheGruppe, istHalten, loopRueckgang, type LoopRaster, type Projekt, type SessionSzene, type PlatzTyp } from '../../project/model.ts';
import { pultPlaceIds } from '../../../contract/pult.ts';
import { deckSpurSicht, playerOf, type DeckSpur, type Lauf, type ZelleSicht } from './loop_view.ts';

export type SessionSpalte = Omit<DeckSpur, 'zellen'> & { solo: boolean; arm: boolean; kurz: string; art: 'audio';
  track: number;
  // which returns this track of the player reaches (what an envelope target `send.hall` / `send.delay` of a cell needs; the translator resolves the same way). Optional extension of index 1.2.
  rueckgaenge?: { hall: boolean; delay: boolean };
  zellen: (ZelleSicht | { halten: true } | null)[] };
export type SessionContainer = { buchstabe: (typeof pultPlaceIds)[number]; typ: PlatzTyp; name: string; spalten: SessionSpalte[] };
// beat and bpm are null before the first /uhr (as in GET /loopdeck/stand)
export type SessionStand = { raster: LoopRaster; szenen: SessionSzene[]; beat: number | null; bpm: number | null; container: SessionContainer[] };

const BUCHSTABEN = pultPlaceIds;

function spalten(p: Projekt, kuerzel: string, lauf: (spurId: string) => Lauf, frames: (sha: string) => number | null): SessionSpalte[] {
  const x = playerOf(p);
  if (!x) return [];
  return x.tracks.map((s, i) => {
    const rueck = (art: 'hall' | 'delay') => loopRueckgang(p, x.group, s, art) !== undefined;
    const d = deckSpurSicht(p, s, x.group, lauf(s.id), frames);
    // the loop deck view shows a halten slot as empty; the session view needs to tell it apart
    const zellen = d.zellen.map((z, k) => (s.zellen?.[k] && istHalten(s.zellen[k]) ? { halten: true as const } : z));
    // nr is the project track number (`regler spur/<nr>`); solo and arm come from the project track
    return { ...d, zellen, solo: s.solo, arm: s.aufnahme?.scharf === true, kurz: `${kuerzel}${i + 1}`, art: 'audio' as const, rueckgaenge: { hall: rueck('hall'), delay: rueck('delay') },
      track: i + 1 };
  });
}

export function sessionStand(p: Projekt | undefined, lauf: (spurId: string) => Lauf, frames: (sha: string) => number | null,
  uhr: { beat: number; bpm: number } | null): SessionStand | null {
  if (!p?.live) return null;
  const container = (p.plaetze ?? []).map((pl, i): SessionContainer => {
    const buchstabe = BUCHSTABEN[i];
    const g = 'gruppe' in pl ? sucheGruppe(p, pl.gruppe) : undefined;
    const name = g?.name ?? '';
    return { buchstabe, typ: pl.typ, name, spalten: pl.typ === 'loops' && g?.id === p.loopplayer ? spalten(p, buchstabe, lauf, frames) : [] };
  });
  return { raster: sessionRaster(p), szenen: sessionSzenen(p), beat: uhr ? uhr.beat : null, bpm: uhr ? uhr.bpm : null, container };
}
