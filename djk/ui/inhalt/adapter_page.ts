// The producers of the analysis job that live on the page side (content model slice 1, task 9; spec C9). The Python CLI answers `uebersprungen` for
// `onsets`, `noten` and `kurve`; they are written here, in process, after the CLI, through the producer path of the access layer (`schreibeErkannt`,
// grade `erkannt`, or `initial` with an empty list when the producer ran and found nothing). Nothing is re-implemented:
//   onsets  the transient detector `project/transients.ts` (version `TRANSIENTEN_VERSION`) over the decode cache `<arbeitsordner>/audio/<sha>.f32`
//   noten   the detected notes of the note editor's curve sidecar `<arbeitsordner>/noten/<sha>.<curve id>.json` (read only; a note analysis is never run here)
//   kurve   the pitch curve (`f0_ct`, `konf`) of the same sidecar
// A missing decode or a missing sidecar skips the kind (`uebersprungen`, nothing written). Texts are English.
import fs from 'node:fs';
import path from 'node:path';
import { InhaltZugang } from './access.ts';
import { FORMAT, MAX_KURVE_FRAMES } from './envelope.ts';
import type { Art, Eintrag, Umschlag } from './envelope.ts';
import { TRANSIENTEN_VERSION, alsFloat32, findeAnschlaege } from '../project/transients.ts';
import { DETEKTOR_VERSION, SEGMENTIERER_VERSION, kurveDatei, kurvePasstZurQuelle, kurvePruefung, type NotenKurve } from '../project/notes_contract.ts';

export type AdapterStand = { status: 'ok' | 'leer' | 'fehler' | 'uebersprungen'; grund?: string };
export interface AdapterOptionen {
  zugang: InhaltZugang;
  arbeitsordner: () => string;       // the page server's work folder: `audio/` is the decode cache, `noten/` the note curve sidecars
  jetzt?: () => Date;
}

/** The curve id the note editor writes for its own detector (the same value as `CURVE_ID` in areas/proj/notes.ts) */
const CURVE_ID = `${DETEKTOR_VERSION}.${SEGMENTIERER_VERSION}`;
/** Producer names of the layers written here */
export const ONSETS_ERZEUGER = 'transients.ts';
export const NOTEN_ERZEUGER = 'cdj_noten';
/** The attack of a note is not measured by the detector; a nominal 30 ms (shorter for a shorter note) is written, as the field must exist */
const ANSCHLAG_S = 0.03;
const MIN_NOTE_S = 1e-6;

const runde = (x: number): number => Math.round(x * 1e6) / 1e6;
const sekunden = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const SHA = /^[0-9a-f]{64}$/;

function umschlag(o: AdapterOptionen, art: Art, sha: string, name: string, version: string, eintraege: Eintrag[]): Umschlag {
  return { format: FORMAT, art, quelle_sha: sha, ara: art === 'noten', erzeuger: { name, version }, grad: eintraege.length ? 'erkannt' : 'initial',
    erzeugt: sekunden((o.jetzt ?? (() => new Date()))()), eintraege };
}

/** `onsets`: strength and second of every hit of the transient detector over the decoded source */
export async function adapterOnsets(o: AdapterOptionen, sha: string): Promise<AdapterStand> {
  const datei = path.join(o.arbeitsordner(), 'audio', `${sha}.f32`);
  let roh: Buffer;
  try { roh = await fs.promises.readFile(datei); } catch { return { status: 'uebersprungen', grund: 'not_decoded' }; }
  try {
    const treffer = findeAnschlaege(alsFloat32(roh), 48000);
    const eintraege: Eintrag[] = [];
    for (const t of treffer) {
      const s = runde(t.frame / 48000);
      if (eintraege.length && s <= (eintraege[eintraege.length - 1].s as number)) continue;   // positions must be strictly increasing
      eintraege.push({ s, staerke: t.staerke });
    }
    await o.zugang.schreibeErkannt(umschlag(o, 'onsets', sha, ONSETS_ERZEUGER, String(TRANSIENTEN_VERSION), eintraege));
    return { status: eintraege.length ? 'ok' : 'leer' };
  } catch (e) { return { status: 'fehler', grund: (e as Error).message.slice(0, 200) }; }
}

/** The sidecar of the note editor for this source, checked against the contract and, when the source is decoded, against its length; null when missing, broken, stale or of another source */
function leseSidecar(pfad: string, sha: string, quelleFrames: number | null): NotenKurve | null {
  let x: unknown;
  try { x = JSON.parse(fs.readFileSync(pfad, 'utf8')); } catch { return null; }
  if (kurvePruefung(x) !== null) return null;
  const k = x as NotenKurve;
  return k.quelle === sha && k.kurve === CURVE_ID && (quelleFrames === null || kurvePasstZurQuelle(k, quelleFrames) === null) ? k : null;
}

/** `noten` (every detected note) and `kurve` (the pitch curve) from the note editor's sidecar; without one both are skipped */
export async function adapterNotenKurve(o: AdapterOptionen, sha: string, welche: readonly Art[]): Promise<Partial<Record<'noten' | 'kurve', AdapterStand>>> {
  const aus: Partial<Record<'noten' | 'kurve', AdapterStand>> = {};
  const will = (a: 'noten' | 'kurve'): boolean => welche.includes(a);
  let frames: number | null = null;
  try { frames = Math.floor(fs.statSync(path.join(o.arbeitsordner(), 'audio', `${sha}.f32`)).size / 8); } catch { /* not decoded: the sidecar alone */ }
  const k = SHA.test(sha) ? leseSidecar(path.join(o.arbeitsordner(), 'noten', kurveDatei(sha, CURVE_ID)), sha, frames) : null;
  if (!k) {
    for (const a of ['noten', 'kurve'] as const) if (will(a)) aus[a] = { status: 'uebersprungen', grund: 'no_note_curve' };
    return aus;
  }
  if (will('noten')) {
    try {
      const eintraege: Eintrag[] = [];
      for (const n of k.noten) {
        const dauer = runde(n.qe - n.qa);
        if (!(dauer >= MIN_NOTE_S)) continue;
        const start = runde(n.qa);
        if (eintraege.length && start <= (eintraege[eintraege.length - 1].start_s as number)) continue;
        eintraege.push({ frequenz_hz: runde(440 * 2 ** ((n.qton - 69) / 12)), ton: Math.min(127, Math.max(0, Math.round(n.qton))),   // the sidecar's pitch is a float MIDI number
          lautstaerke: Math.min(1, Math.max(0, n.p)), start_s: Math.max(0, start), anschlag_s: Math.min(ANSCHLAG_S, dauer), noten_dauer_s: dauer, signal_dauer_s: dauer });
      }
      await o.zugang.schreibeErkannt(umschlag(o, 'noten', sha, NOTEN_ERZEUGER, k.kurve, eintraege));
      aus.noten = { status: eintraege.length ? 'ok' : 'leer' };
    } catch (e) { aus.noten = { status: 'fehler', grund: (e as Error).message.slice(0, 200) }; }
  }
  if (will('kurve')) {
    if (k.f0_ct.length < 1 || k.f0_ct.length > MAX_KURVE_FRAMES) aus.kurve = { status: 'uebersprungen', grund: 'curve_length' };
    else {
      try {
        await o.zugang.schreibeErkannt(umschlag(o, 'kurve', sha, NOTEN_ERZEUGER, k.kurve, [{ sr: k.sr, hop: k.hop, f0_ct: k.f0_ct, konf: k.konf }]));
        aus.kurve = { status: 'ok' };
      } catch (e) { aus.kurve = { status: 'fehler', grund: (e as Error).message.slice(0, 200) }; }
    }
  }
  return aus;
}
