// Loop deck source { von_seq: place } (spec 2026-12-04-seq-strudel-loop-export, section 3): one pass of a SEQ deck, rendered offline from a pruned copy of
// the open project (project/seq_export.ts) through the render library, then the SECOND of two rendered passes is written as the cell's WAV
// `<project folder>/loops/<n>-L<track>-seq<platz>.wav`. The open project is only read. Whatever was written before a refusal is removed here.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeWavAusF32Stueckweise } from '../../project/recording.ts';
import { rendereProjektDatei, RenderDateiFehler } from '../../project/render_file.ts';
import { seqExportPlan } from '../../project/seq_export.ts';
import { leseWavF32Bloecke } from '../../sampler/wav.ts';
import type { ProjZugang } from '../proj/area.ts';
import { klemmeBpm, LadenFehler, type Geladen } from './loopdeck_load.ts';

export interface SeqLadeAbhaengig {
  zugang: ProjZugang;
  render?: typeof rendereProjektDatei;   // test seam; absent = the library
  abbruch?: AbortSignal;                 // the request is gone: the render process is stopped
}

const BLOCK = 48000;

export async function ladeSeq(dep: SeqLadeAbhaengig, ordner: string, kennung: string, platz: number, laenge: (frames: number) => void): Promise<Geladen> {
  const offen = dep.zugang.offen();
  if (!offen) throw new LadenFehler(409, 'quelle_unbekannt', 'No project is open.');
  const plan = seqExportPlan(offen.projekt, platz);
  if ('grund' in plan) throw new LadenFehler(plan.code, plan.grund, plan.text);
  laenge(plan.frames);   // before any render: a pass over 60 s is refused here
  const arbeit = path.join(dep.zugang.arbeitsordner(), `seq-export-${dep.zugang.naechsteNummer()}`);
  const roh = path.join(arbeit, 'ausschnitt.f32');
  const datei = `${dep.zugang.naechsteNummer()}-${kennung}-seq${platz}.wav`;
  const wav = path.join(ordner, 'loops', datei);
  let geschrieben = false;
  try {
    let r: Awaited<ReturnType<typeof rendereProjektDatei>>;
    try {
      r = await (dep.render ?? rendereProjektDatei)({ projekt: plan.projekt, ziel: path.join(arbeit, 'seq.wav'), vonBeat: plan.vonBeat, bisBeat: plan.bisBeat,
        arbeitsOrdner: arbeit, ...(dep.abbruch ? { abbruch: dep.abbruch } : {}) });
    } catch (e) {
      if (e instanceof RenderDateiFehler) {
        if (e.grund === 'render_fehlt') throw new LadenFehler(503, 'render_fehlt', e.message);
        throw new LadenFehler(500, 'render_fehlgeschlagen', e.message);
      }
      throw e;
    }
    if (dep.abbruch?.aborted) throw new LadenFehler(409, 'abgebrochen', 'The request is gone.');   // no reading and writing of the WAV for nobody
    if (r.rms_db <= -199) throw new LadenFehler(409, 'seq_still', 'The render of the SEQ deck is silent.');
    // the second pass: frames [ab, ab + plan.frames) of the stereo float WAV, into a raw file
    // the render holds round(2L) frames, the pass round(L): at most one frame short of 2 * round(L); then the pass starts one frame earlier
    let ab = Math.round((plan.abBeat * 60 / plan.bpm) * 48000);
    if (r.frames === ab + plan.frames - 1) ab -= 1;
    const aus = fs.openSync(roh, 'w');
    let pos = 0, geschriebenFrames = 0, hoerbar = false;
    try {
      const gesamt = leseWavF32Bloecke(r.datei, BLOCK, (b) => {
        const von = Math.max(ab - pos, 0), bis = Math.min(ab + plan.frames - pos, b.length / 2);
        if (bis > von) {
          const stueck = b.subarray(von * 2, bis * 2);
          if (!hoerbar && stueck.some((x) => x !== 0)) hoerbar = true;
          fs.writeSync(aus, new Uint8Array(stueck.buffer, stueck.byteOffset, stueck.byteLength));
          geschriebenFrames += bis - von;
        }
        pos += b.length / 2;
      });
      if (gesamt < ab + plan.frames || gesamt !== r.frames || geschriebenFrames !== plan.frames) {
        throw new LadenFehler(500, 'render_fehlgeschlagen', `The render holds ${gesamt} frames, ${ab + plan.frames} expected.`);
      }
    } finally { fs.closeSync(aus); }
    if (!hoerbar) throw new LadenFehler(409, 'seq_still', 'The render of the SEQ deck is silent.');
    fs.mkdirSync(path.dirname(wav), { recursive: true });
    const w = await schreibeWavAusF32Stueckweise(roh, wav);
    geschrieben = true;
    if (w.frames !== plan.frames) throw new Error(`${w.frames} frames written, ${plan.frames} expected`);
    geschrieben = false;   // the caller owns the WAV from here on
    return { name: plan.name, sha256: w.sha256, pfad: `loops/${datei}`, abs: wav, frames: plan.frames, art: 'loop', beats: plan.beats,
      bpm: klemmeBpm(plan.bpm),
      ...(plan.gekappt ? { hinweis: plan.gekappt.text } : {}) };
  } catch (e) {
    if (geschrieben) fs.rmSync(wav, { force: true });
    throw e;
  } finally {
    fs.rmSync(arbeit, { recursive: true, force: true });
  }
}
