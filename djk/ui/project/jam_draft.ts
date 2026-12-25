// Studio jam stage 2 (plan E3, spec 5.6): the builder of the song draft. A pure function: the module's project and a list of states (a take or a
// scene order) in, the production project out. `q.takte` is the number of bars: the draft covers bars 1 .. takte; a state after it is ignored.
// No session, no files, no core. The caller (E4) checks the result with `pruefeProjekt`.
import type { MidiClip, Marker, Note, Projekt, Spur } from './model.ts';
import { FORMAT, MUSTER_LOOP_TAKTE } from './model_types.ts';
import type { MusterHerkunft } from './model_types.ts';
import { neueId } from './model_ids.ts';
import { fuegeNotenEinMitIds } from './commands_helpers.ts';
import { musterAbdruck, type EreignisSieb } from './pattern_clip.ts';
import { kopfKurven, kopfNoten, schleifenBegrenzt, schleifenKurven } from './jam_loop.ts';
import type { Huellkurve } from './envelope.ts';
import { jamLoopClip, standGleich, type JamNote, type JamStand } from './jam_state.ts';
import type { EntwurfQuelle } from '../areas/proj/jam_read.ts';

type OhneId = Omit<Note, 'id'>;
// What the evaluation of a pattern text on one track gives over `loopTakte` bars, as the jam looped it: the notes, and the envelopes and the fields that had
// no target (`wendeMusterAn`). With `loopTakte` 0 (a scene order: the loop is decided by the evaluation) the answer is an object with `loop_takte`;
// for a known loop a plain list of notes is enough. `spur` is the track the notes are for (a kit track maps sound names to its lanes).
export type Auswertung = { noten: OhneId[]; loop_takte?: number; huellkurven?: Huellkurve[]; ohne_ziel?: string[];
  ohne_ziel_gruende?: Record<string, 'kein_filter' | 'kein_send' | 'kein_kit_parameter' | 'kein_knopf'> };
export type StrudelNoten = (code: string, loopTakte: number, spur?: Spur, sieb?: EreignisSieb) => OhneId[] | Auswertung;

const NAME_MAX = 80;
const runde6 = (x: number): number => Math.round(x * 1e6) / 1e6;
// One stretch of one track: the state that starts it, its resolved loop in bars, and the bars it runs.
type Strecke = { von: number; bis: number; stand: JamStand; loop: number; phase: number; bezeichnung?: string };

export type GruendeMeldung = (spurId: string, gruende: NonNullable<Auswertung['ohne_ziel_gruende']>) => void;
/** `meldung` hears the reasons (`ohne_ziel_gruende`) of every pattern text that had controls without a target; the draft itself does not store them. */
export function baueEntwurf(modul: Projekt, q: EntwurfQuelle, strudelNoten: StrudelNoten, meldung?: GruendeMeldung): Projekt {
  const p = structuredClone(modul) as Projekt;
  const taktBeats = p.taktart[0] * 4 / p.taktart[1];
  delete p.werkbank;
  p.format = FORMAT;
  p.tempo_bpm = q.tempo_bpm;
  p.loop = { an: false, von_beat: 0, bis_beat: q.takte * taktBeats };
  // silence stands in the arrangement as a gap; a mixer mute or solo that came along from the module would silence the whole track
  // only the loop clip of an instrument track is what the jam played; other clips and other kinds of track stay
  for (const s of p.spuren) {
    s.mute = false; s.solo = false;
    const c = s.art === 'instrument' ? jamLoopClip(s) : null;
    if (c) s.clips = s.clips.filter((x) => x !== c);
  }

  const zwischen = new Map<string, Auswertung>();
  const auswerten = (code: string, loop: number, spur: Spur): Auswertung => {
    const k = `${spur.id}\n${loop}\n${code}`;
    if (!zwischen.has(k)) { const r = strudelNoten(code, loop, spur); zwischen.set(k, Array.isArray(r) ? { noten: r } : r); }
    return zwischen.get(k) as Auswertung;
  };
  const schleifeVon = (st: JamStand, spur: Spur): number => {
    if (st.quelle === 'stumm') return 0;
    if (st.loop_takte > 0) return st.loop_takte;
    if (st.quelle === 'hand') throw new Error('a hand state needs loop_takte > 0');
    const l = auswerten(st.code, 0, spur).loop_takte;
    if (l === undefined) throw new Error('a strudel state with loop_takte 0 needs {noten, loop_takte} from strudelNoten');
    return l;
  };
  // the same loop position: the phases differ by whole loops only (bars, possibly fractional)
  const gleichePhase = (a: number, b: number, loop: number): boolean => {
    const d = (((a - b) % loop) + loop) % loop;
    return d < 1e-6 || loop - d < 1e-6;
  };

  // scenes: one marker per bar, the later name wins
  const szenen = new Map<number, string>();
  for (const s of q.szenen) if (s.takt >= 1 && s.takt <= q.takte) szenen.set(s.takt, s.name);
  delete p.marker;
  const marker: Marker[] = [...szenen.entries()].sort((a, b) => a[0] - b[0])
    .map(([takt, name]) => ({ id: neueId(p, 'marker'), beat: (takt - 1) * taktBeats, name }));
  if (marker.length > 0) p.marker = marker;

  for (const spur of p.spuren) {
    const staende = q.staende.filter((s) => s.spur === spur.id && s.takt >= 1 && s.takt <= q.takte).sort((a, b) => a.takt - b.takt);
    const strecken: Strecke[] = [];
    let offen: Strecke | null = null;
    const schliesse = (bis: number): void => { if (offen) { strecken.push({ ...offen, bis }); offen = null; } };
    for (const e of staende) {
      const loop = schleifeVon(e.stand, spur);
      const phase = e.stand.quelle === 'stumm' ? 0 : e.stand.phase_takte % loop;
      if (offen && standGleich(offen.stand, e.stand)) {
        // the same sound goes on only when the phase runs on from the stretch's start (a scene order's undecided loop: always)
        const weiter = e.stand.quelle === 'stumm' || (e.stand as { loop_takte: number }).loop_takte === 0
          || gleichePhase(phase, offen.phase + (e.takt - offen.von), loop);
        if (weiter) continue;
      }
      schliesse(e.takt);
      offen = { von: e.takt, bis: 0, stand: e.stand, loop, phase, ...(e.bezeichnung !== undefined ? { bezeichnung: e.bezeichnung } : {}) };
    }
    schliesse(q.takte + 1);

    for (const s of strecken) {
      if (s.stand.quelle === 'stumm' || s.bis <= s.von) continue;
      const st = s.stand;
      const loopBeats = runde6(s.loop * taktBeats);
      const a = st.quelle === 'strudel' ? auswerten(st.code, st.loop_takte, spur) : { noten: st.noten as JamNote[] };
      // only what the loop plays: a hand note behind the loop end stays in the project of the module but is silent in the jam
      const noten = schleifenBegrenzt(a.noten, s.loop, taktBeats);
      const kurven = schleifenKurven(a.huellkurven ?? [], s.loop, taktBeats);
      const gesamt = (s.bis - s.von) * taktBeats;
      const start = (s.von - 1) * taktBeats;
      const name = (szenen.get(s.von) ?? s.bezeichnung ?? (st.quelle === 'strudel' ? 'Pattern' : 'Notes')).slice(0, NAME_MAX);
      const machen = (beginn: number, laenge: number, phase: number, mitNoten: OhneId[], mitKurven: Huellkurve[], schleife: boolean): void => {
        const clip: MidiClip = { id: neueId(p, 'clip'), art: 'midi', name, start_beat: runde6(beginn), laenge_beats: runde6(laenge), noten: [] };
        // the model allows a loop only up to the clip length: a shorter clip plays the first bars of the loop once
        if (schleife && loopBeats <= clip.laenge_beats + 1e-9) clip.loop_beats = loopBeats;
        fuegeNotenEinMitIds(p, clip, mitNoten);
        if (mitKurven.length) clip.huellkurven = mitKurven;
        if (st.quelle === 'strudel') {
          const muster: MusterHerkunft = { code: st.code };
          if (a.ohne_ziel?.length) muster.ohne_ziel = a.ohne_ziel;
          if (a.ohne_ziel_gruende) meldung?.(spur.id, a.ohne_ziel_gruende);
          if (MUSTER_LOOP_TAKTE.includes(s.loop) && Number.isInteger(phase)) {
            muster.loop_takte = s.loop;
            muster.phase_takte = phase;
          }
          clip.muster = muster;
          muster.abdruck = musterAbdruck(clip);
        }
        spur.clips.push(clip);
      };
      if (s.phase > 1e-9) {
        // the stretch starts inside the loop: a head with the rest of that pass, then the loop clip for the rest
        const kopf = Math.min(gesamt, loopBeats - s.phase * taktBeats);
        machen(start, kopf, s.phase, kopfNoten(noten, s.phase, s.loop, taktBeats), kopfKurven(kurven, s.phase, s.loop, taktBeats), false);
        if (gesamt - kopf > 1e-9) machen(start + kopf, gesamt - kopf, 0, noten, kurven, true);
      } else {
        machen(start, gesamt, 0, noten, kurven, true);
      }
    }
  }
  return p;
}
