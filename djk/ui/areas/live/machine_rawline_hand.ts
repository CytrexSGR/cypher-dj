// The step grid of a hand controller (Launchpad Mini MK3 machine grid, Launchkey key entry) for every machine that has steps: read the steps of one pattern and change ONE step.
//   GET  /maschine/schritte_lesen?platz=&slot=&spur=   -> {platz, slot, typ, modell, arten, laenge, belegt, lauf, schritte: [{an, ton, okt, acc, slide}]}
//        `lauf` = the 0-based step the playing pass is at when THIS slot plays, else null; `arten` = the presses the unit understands (a bridge draws those rows only)
//   POST /maschine/schritt_aendern {platz, slot, schritt, art: 'an' | 'acc' | 'slide' | 'okt' | 'ton', ton?, spur?}   -> {ok, rev, ..., schritt: {...}}
//   GET  /maschine/schritt_tasten -> {an}   POST /maschine/schritt_tasten {an?: boolean} (no `an`: toggle) -> {ok, an}   the STEP KEYS switch (machine_schritt_tasten.ts)
// The steps are read and written with the step model of the full view of the unit (machine_schritt_modelle.ts: RAWLINE, LOWLINE, an RB-338 unit, a TAKT-16 track),
// so a press has exactly the meaning of the same press in the housing. `spur` is the unit (1-based; an RB-338 machine has two, a TAKT-16 sixteen, a free box
// mixes both kinds). The write is one `maschine_zelle_setzen` or note diff (what the full view posts): one write, one undo step. A machine of a type without any
// step model is refused `kein_rawline` (the name is kept for compatibility); a press the unit does not have (slide on a TAKT trig) is refused `art_nicht_unterstuetzt`.
import { MASCHINEN_ZELLEN } from '../../project/model.ts';
import { pultPlaceIds, pultPlaces } from '../../../contract/pult.ts';
import type { Projekt } from '../../project/model.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { NotenHost, PlatzNr, Quelle } from './machine_notes.ts';
import { nurFelder, platzVon } from './machine_arg.ts';
import { AufnahmeAktionen } from '../lernziele/recording.ts';
import { modellFuer, oktWeiter, type Art, type Sicht, type SchrittModell } from './machine_schritt_modelle.ts';
import { maschineAm } from './machine_am.ts';
import type { AufnahmeEinheitSicht } from './machine_recording_unit.ts';
import type { MEintrag } from './machine.ts';
import { faceOf, trigPitch } from './machine_face.ts';
import type { KlangOrdner } from '../../sampler/bar_sound.ts';

export { oktWeiter };
export interface RawlineHost extends NotenHost {
  typ(p: Projekt, platz: PlatzNr): string;
  /** The run state of the track (the pattern slot that plays and the beat it started at), and the project beat now; absent in tests without a clock. */
  laeufer?(spurId: string): { muster: number | null; ab_beat: number } | null;
  beat?(): number | null;
  ordner?(): KlangOrdner;   // where the cuts lie: a break track has as many slices as its cut
}

const ARTEN: Art[] = ['an', 'acc', 'slide', 'okt', 'ton'];
const FELDER = ['platz', 'slot', 'schritt', 'art', 'ton', 'spur'];
const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
function ganz(d: Record<string, unknown>, k: string, bis: number, vorgabe?: number): number {
  const v = d[k] === undefined && vorgabe !== undefined ? vorgabe : d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > bis) return ungueltig(`${k}: integer 1..${bis} expected`);
  return v;
}
/** The step model of the unit, or the refusal. */
function brauchModell(typ: string, platz: number, spur: Parameters<typeof modellFuer>[1]): SchrittModell {
  const m = modellFuer(typ, spur);
  if (!m) throw new ProjFehler(409, 'kein_rawline', { text: `machine ${platz} is a ${typ}: it has no step model` });
  return m;
}

/** The steps of one cell (empty slot: 16 empty steps), as the grid shows them. */
export function schritteLesen(p: Projekt, host: RawlineHost, d: { platz: number; slot: number; spur: number }): Antwort {
  const platz = d.platz as PlatzNr;
  const e = host.maschineDa(p, platz), typ = host.typ(p, platz);
  if (d.spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
  const sp = e.spuren[d.spur - 1], m = brauchModell(typ, platz, sp);
  const zelle = sp.mzellen?.[d.slot - 1] ?? null;
  const l = m.laenge(zelle);
  const st = host.laeufer?.(sp.id) ?? null;
  const lauf = zelle && st && st.muster === d.slot ? m.laeufer({ muster: st.muster, ab_beat: st.ab_beat }, zelle, host.beat?.() ?? null) : null;
  return { code: 200, j: { platz, slot: d.slot, typ, modell: m.name, arten: m.arten, laenge: l, belegt: zelle !== null, lauf, schritte: m.lesen(zelle, l) } };
}

export async function schrittAendern(d: Record<string, unknown>, host: RawlineHost, quelle: Quelle): Promise<Antwort> {
  for (const k of Object.keys(d)) if (!FELDER.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
  const platz = platzVon(d), slot = ganz(d, 'slot', MASCHINEN_ZELLEN), spur = ganz(d, 'spur', MASCHINEN_ZELLEN, 1), schritt = ganz(d, 'schritt', 128);
  if (typeof d.art !== 'string' || !ARTEN.includes(d.art as Art)) return ungueltig(`art: ${ARTEN.join(', ')} expected`);
  const art = d.art as Art;
  if (art === 'ton' && !(typeof d.ton === 'number' && Number.isInteger(d.ton) && d.ton >= 0 && d.ton <= 127)) return ungueltig('ton: integer 0..127 expected');
  host.ki(quelle);
  host.brauchLive();
  let jetzt: Sicht | null = null;
  const a = await host.schreibe(platz, quelle, `Machine ${pultPlaceIds[platz - 1]}: step ${slot}.${schritt}`, (p) => {
    const e = host.maschineDa(p, platz);
    if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
    const s = e.spuren[spur - 1], m = brauchModell(host.typ(p, platz), platz, s);
    if (!m.arten.includes(art)) throw new ProjFehler(409, 'art_nicht_unterstuetzt', { text: `this unit has no ${art}` });
    const zelle = s.mzellen?.[slot - 1] ?? null;
    const l = m.laenge(zelle);
    if (schritt > l) return ungueltig(`schritt: this cell has ${l} steps`);
    // the pitch a new trig gets on this track (the kick of a kit, the slice of its place in a break), as the page's step entry writes it
    const vorgabeTon = trigPitch(faceOf(host.typ(p, platz), s, host.ordner?.()), schritt - 1);
    const r = m.aendere({ spur: s, slot, zelle, l, schritt, art, ton: d.ton as number | undefined, vorgabeTon });
    jetzt = r.jetzt;
    return r.befehle;
  }, true);
  return a.code === 200 ? { ...a, j: { ...(a.j as Record<string, unknown>), schritt: jetzt } } : a;
}

/** GET /maschine/schritte_lesen?platz=&slot=&spur=: the query read, then schritteLesen. */
export function schritteLesenUrl(url: URL, p: Projekt, host: RawlineHost): Antwort {
  const g = (k: string, bis: number, vor?: number): number => {
    const t = url.searchParams.get(k), n = t === null ? vor : Number(t);
    if (n === undefined || !Number.isInteger(n) || n < 1 || n > bis) return ungueltig(`${k}: integer 1..${bis} expected`);
    return n;
  };
  return schritteLesen(p, host, { platz: g('platz', pultPlaces), slot: g('slot', MASCHINEN_ZELLEN), spur: g('spur', MASCHINEN_ZELLEN, 1) });
}

/** POST /maschine/aufnahme_taste {aktion}: a key of a hand controller acts like the learned live recorder key `aufnahme/<aktion>` (same code, same chain per area). */
export async function aufnahmeTasteRoute(d: Record<string, unknown>, quelle: Quelle, fuehreAus: (aktion: string) => Promise<unknown>): Promise<Antwort> {
  nurFelder(d, ['aktion']);
  if (typeof d.aktion !== 'string' || !AufnahmeAktionen.kennt(d.aktion)) ungueltig('aktion: rec, rec_alle, undo, quant_weiter, start_weiter or klick expected');
  if (quelle !== 'andreas') throw new ProjFehler(403, 'nur_andreas', { text: 'a controller key acts as the hand of the player' });
  const r = await fuehreAus(d.aktion as string);
  return { code: 200, j: r ?? { stand: 'ohne_wirkung', grund: 'no machine unit in front' } };
}

/** GET /maschine/vorn: the machine unit in front as a hand controller needs it (INTERFACES 20.42); null when none. `modell` is the step model of that unit
 *  (null: no steps), `schritt_tasten` the STEP KEYS switch; the bridges read both with the 0.25 s poll of the unit in front. */
export function vornSicht(p: Projekt, e: AufnahmeEinheitSicht, ein: MEintrag | null, schrittTasten: boolean): Antwort {
  const s = ein?.spuren[e.nr - 1];
  if (!ein || !s) return { code: 200, j: null };
  const modell = modellFuer(e.typ, maschineAm(p, e.platz)?.spuren[e.nr - 1])?.name ?? null;
  return { code: 200, j: { platz: e.platz, nr: e.nr, typ: e.typ, modell, klang: s.klang, spielt: e.spielt, muster: s.lauf.muster, wartend: s.lauf.wartend ? (s.lauf.wartend.muster ?? 0) : null,
    belegt: s.zellen.map((z) => z !== null), offen: e.offen, fill: ein.fill, schritt_tasten: schrittTasten } };
}
