// Wave edit core: the routes (design docs/wave-editor-design.md §3.3). A Bereich of its own (`wave`).
//   GET  /wave/lies?clip_id= | ?pfad= | ?sha=             frames, seconds, peak, loudness and the op list of a clip or a file
//   GET  /wave/vorhoer?clip_id= | ?pfad= | ?sha=&von&bis  WAV of a range (at most 60 s) for an audio element
//   GET  /wave/spitzen?clip_id=&von&bis&n                 min/max columns of a range of a clip, the waveform of Wave Editor mini (clip_id only: no file of this computer)
//   GET  /wave/nulldurchgang?clip_id=&frames=a,b&radius=  each frame snapped to the nearest zero crossing of the clip's audio
//   POST /wave/anwenden {rev, clip_id, ops, modus?}       ops on a clip (modus anhaengen = default, ersetzen); one history step
//   POST /wave/bereich_clip {rev, clip_id | pfad, bereich, spur_id?, start_beat?, name?}   a range as a new clip (command clip_aus_bereich), by offset, nothing rendered; one history step
//   POST /wave/bereich_kit {quelle, scheiben | schnitt, neu | kit, ton_ab?, ops?}          ranges as pads of a new kit (neu) or of a copy of a kit (kit); `schnitt` finds the slices (words, hits, pauses, grid) in the same call
//   POST /wave/marker {quelle, arten?, empfindlichkeit?, pause_ms?, schwelle_db?, einheit?, transkript?}   Wave Editor extended: word, syllable, hit and pause markers (Befund 17: a file without transcript is transcribed first)
//   POST /wave/scheiben {frames, marker, art | raster}                                      slices from (edited) markers or a grid, nothing read, nothing written
//   POST /wave/stotter {rev, clip_id | pfad, bereich, wiederholungen, notenwert, rampe_db?, spur_id?, start_beat?, name?}   a range repeated n times at a note value, rendered, placed as a new clip
//   POST /wave/riser {rev, clip_id | pfad, bereich, wort_beat, einstellung?, spur_id?, name?}   riser of a range as a clip that ENDS on wort_beat
//   GET  /wave/huelle?clip_id= | ?pfad= | ?sha=&spalten=&von&bis                           min/max columns of the audio for the extended view
//   GET  /wave/spektrum?clip_id= | ?pfad= | ?sha=&von&bis&breite&hoehe   the spectrogram of a range as `DJKS v1` binary (wave/spectrum.ts), at most 16 cached
//   POST /wave/batch {quellen | {ordner, muster?}, ops, ziel_ordner, format?}     one op chain over many files, answers a job id at once (one job at a time)
//   GET  /wave/batch/<id>                                                          progress {status, fertig, gesamt, fehler, dateien}
// Every answer of a change is {rev, ..., text} with a short English text; a refusal is {fehler, text} with the code of its reason.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { KitFehler } from '../../project/kit_storage.ts';
import type { PadLeger } from '../rack/pad_audio.ts';
import { ImportFehler, erlaubteWurzeln, loeseAuf, type Wurzel } from '../../importe.ts';
import { wavKopf } from '../../project/recording.ts';
import { RISER_SR, RISER_VORGABE, RiserFehler, pruefeEinstellung } from '../../riser/model.ts';
import { rendereRiser } from '../../riser/render.ts';
import { sucheClip, type AudioClip, type Projekt } from '../../project/model.ts';
import { clipBeatBeiSek, renderBpm } from '../../project/tempo_rechnung.ts';
import { dekodiereDateiAsync } from '../../sampler/file.ts';
import { ERSTE_NOTE, KLANG_MAX_FRAMES, bankAusText, kitMitKlaengen, legeKitAusAudio } from '../../sampler/kit.ts';
import { SchnittFehler } from '../../sampler/schnitt.ts';
import { WorteUngueltig, woerterInFrames, type Worte, type WortFrames } from '../../sampler/worte.ts';
import type { WorteDienst } from '../../sampler/worte_dienst.ts';
import { fensterNachErsetzen, fensterNachOps } from '../../wave/apply.ts';
import { KERN_VERSION, lufs, nulldurchgang, pruefeBereich, pruefeOps, spitze } from '../../wave/core.ts';
import { wendeAnAsync } from '../../wave/core_ext.ts';
import { spaltenVon } from '../../wave/spitzen.ts';
import { BATCH_MAX_QUELLEN, BatchDienst, pruefeBatchOps, type BatchEingang, type BatchFormat } from '../../wave/batch.ts';
import { SPEKTRUM_SPALTEN_MAX, SPEKTRUM_ZEILEN_MAX, spektrum, spektrumBytes } from '../../wave/spectrum.ts';
import os from 'node:os';
import { EDIT_MAX_FRAMES, MAX_OPS, SR, WaveFehler, type Bearbeitung, type EditOp, type Scheibe } from '../../wave/model.ts';
import { MARKER_ARTEN, NOTENWERTE, RASTER_ANZAHL, findeMarker, scheibenAusMarkern, scheibenAusRaster, stotter, type Marker, type MarkerArt, type Notenwert, type SchnittArt } from '../../wave/marker.ts';
import { ladeAudioSha, legeDekodiertAb, rendereBearbeitung, schreibeWav, wavSha } from '../../wave/render.ts';
import { alsAntwort, leseKoerper, type ProjZugang } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';

export interface WaveOptionen {
  zugang: ProjZugang;
  kits?: string;                                   // kit folder (default kitsOrdnerVorgabe())
  erlaubt?: () => Wurzel[];                        // the folders a file source may lie in (default erlaubteWurzeln(); tests hand their own)
  dekodiere?: (pfad: string) => Promise<Float32Array>;   // test hook: the decoder of a file source
  worte?: WorteDienst;                             // the transcript service (Befund 17); without it `transkript: auto` finds only stored transcripts
  rack?: { legePads: PadLeger };                   // the drum rack: the target `pad` of bereich_kit writes onto its pads (W4-B); without it that target is 503
}

const VORHOER_MAX_FRAMES = 60 * SR;
type Koerper = Record<string, unknown>;
const arg = (text: string): WaveFehler => new WaveFehler(400, 'argument_ungueltig', text);
const nurSchluessel = (d: Koerper, ...erlaubt: string[]): void => {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { text: `${k}: the request has no field of that name`, detail: k });
};
const zweistellig = (n: number): string => String(n).padStart(2, '0');
const dB = (x: number): number => (x <= 0 ? -Infinity : Math.round(20 * Math.log10(x) * 100) / 100);

/** Where the audio of a request comes from. */
type Gelesen = { daten: Float32Array; name: string; clip?: AudioClip; sha256?: string; pfad?: string; herkunft: string };

export function waveBereich(ctx: BereichKontext, opt: WaveOptionen): Bereich {
  const { zugang } = opt;
  const offen = (): NonNullable<ReturnType<ProjZugang['offen']>> => {
    const o = zugang.offen();
    if (!o) throw new ProjFehler(409, 'kein_projekt');
    return o;
  };
  const audioClip = (p: Projekt, id: unknown): AudioClip => {
    if (typeof id !== 'string' || id === '') throw arg('clip_id: the id of an audio clip expected');
    const g = sucheClip(p, id);
    if (!g) throw new ProjFehler(404, 'clip_unbekannt', { text: `${id}: no such clip` });
    if (g.clip.art !== 'audio') throw new WaveFehler(422, 'kein_audio', `${id} is not an audio clip`);
    return g.clip;
  };
  const rev = (o: { projekt: Projekt }, r: unknown): number => {
    if (typeof r !== 'number' || !Number.isInteger(r)) throw arg('rev: the revision of the project (from proj_lage) expected');
    if (r !== o.projekt.rev) throw new ProjFehler(409, 'rev_veraltet', { rev: o.projekt.rev });
    return r;
  };
  const schreibGuard = (quelle: 'andreas' | 'cypher'): void => { if (quelle === 'cypher' && ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt'); };

  /** The audio of a clip, a file or a decoded sha. */
  const lade = async (q: { clip_id?: unknown; pfad?: unknown; sha?: unknown }): Promise<Gelesen> => {
    const n = [q.clip_id, q.pfad, q.sha].filter((x) => x !== undefined && x !== null && x !== '').length;
    if (n !== 1) throw arg('give exactly one of clip_id, pfad or sha');
    if (q.clip_id !== undefined) {
      const o = offen(), c = audioClip(o.projekt, q.clip_id);
      return { daten: await ladeAudioSha(c.quelle.sha256, zugang.arbeitsordner()), name: c.name, clip: c, sha256: c.quelle.sha256, herkunft: `clip ${c.id}` };
    }
    if (q.sha !== undefined) {
      if (typeof q.sha !== 'string') throw arg('sha: a sha256 expected');
      return { daten: await ladeAudioSha(q.sha, zugang.arbeitsordner()), name: q.sha.slice(0, 12), sha256: q.sha, herkunft: `sha ${q.sha.slice(0, 12)}` };
    }
    let real: string;
    try { real = loeseAuf(q.pfad, (opt.erlaubt ?? erlaubteWurzeln)()); } catch (e) {
      if (!(e instanceof ImportFehler)) throw e;
      if (e.grund === 'argument_ungueltig') throw arg('pfad: an absolute file path expected');
      if (e.grund === 'pfad_fehlt') throw new WaveFehler(404, 'pfad_fehlt', `${String(q.pfad)} does not exist`);
      throw new WaveFehler(403, 'pfad_ausserhalb', `${String(q.pfad)} is not inside the home folder, /media or /mnt (hidden folders are never read)`);
    }
    if (!fs.statSync(real).isFile()) throw new WaveFehler(404, 'pfad_fehlt', `${real} is not a file`);
    const daten = await (opt.dekodiere ?? ((p: string) => dekodiereDateiAsync(p, EDIT_MAX_FRAMES / SR)))(real);
    if (daten.length === 0) throw new WaveFehler(422, 'format_falsch', `${path.basename(real)} holds no audio`);
    return { daten, name: path.basename(real, path.extname(real)), pfad: real, herkunft: path.basename(real) };
  };

  const sha256Datei = (pfad: string): Promise<string> => new Promise((ok, nein) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(pfad).on('data', (b) => h.update(b)).on('error', nein).on('end', () => ok(h.digest('hex')));
  });

  const lies = async (url: URL): Promise<Antwort> => {
    const g = await lade({ clip_id: url.searchParams.get('clip_id') ?? undefined, pfad: url.searchParams.get('pfad') ?? undefined, sha: url.searchParams.get('sha') ?? undefined });
    const frames = g.daten.length / 2, sp = spitze(g.daten), l = frames >= 4 ? lufs(g.daten) : null;
    const c = g.clip;
    const text = `${g.herkunft}: ${frames} frames (${(frames / SR).toFixed(3)} s), peak ${dB(sp)} dBFS${l === null ? '' : `, ${Math.round(l * 10) / 10} LUFS`}`
      + (c?.bearbeitung ? `, ${c.bearbeitung.ops.length} edit ops` : '');
    return { code: 200, j: { frames, sekunden: frames / SR, spitze_db: dB(sp), lufs: l === null ? null : Math.round(l * 100) / 100,
      ...(c ? { clip_id: c.id, offset_s: c.offset_s, laenge_beats: c.laenge_beats, ...(c.bearbeitung ? { bearbeitung: c.bearbeitung } : {}) } : {}), text } };
  };

  const vorhoer = async (url: URL, a: http.ServerResponse): Promise<void> => {
    const g = await lade({ clip_id: url.searchParams.get('clip_id') ?? undefined, pfad: url.searchParams.get('pfad') ?? undefined, sha: url.searchParams.get('sha') ?? undefined });
    const frames = g.daten.length / 2;
    const von = url.searchParams.has('von') ? Number(url.searchParams.get('von')) : 0, bis = url.searchParams.has('bis') ? Number(url.searchParams.get('bis')) : frames;
    const r = pruefeBereich({ von, bis }, frames);
    if (r.bis - r.von > VORHOER_MAX_FRAMES) throw new WaveFehler(422, 'zu_lang', 'a preview holds at most 60 s');
    const teil = g.daten.subarray(2 * r.von, 2 * r.bis);
    const wav = Buffer.concat([wavKopf(r.bis - r.von), Buffer.from(teil.buffer, teil.byteOffset, teil.byteLength)]);
    a.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
    a.end(wav);
  };

  const anwenden = async (d: Koerper, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'rev', 'clip_id', 'ops', 'modus', 'label');
    schreibGuard(quelle);
    const o = offen(), r = rev(o, d.rev), clip = audioClip(o.projekt, d.clip_id);
    const modus = d.modus ?? 'anhaengen';
    if (modus !== 'anhaengen' && modus !== 'ersetzen') throw arg('modus: anhaengen or ersetzen expected');
    const warp = clip.warp?.an === true;
    const ops = pruefeOps(d.ops, { warp, leerOk: modus === 'ersetzen' });
    const bisher: EditOp[] = clip.bearbeitung?.ops ?? [];
    const liste = modus === 'anhaengen' ? [...bisher, ...ops] : ops;
    if (liste.length > MAX_OPS) throw new WaveFehler(422, 'zu_viele_ops', `a clip holds at most ${MAX_OPS} edit ops, this would make ${liste.length}`);
    if (modus === 'ersetzen') pruefeOps(liste, { warp, leerOk: true });
    const original = clip.bearbeitung?.original ?? { sha256: clip.quelle.sha256, pfad_hinweis: clip.quelle.pfad_hinweis };
    const arbeit = zugang.arbeitsordner();
    const jetzt = await ladeAudioSha(clip.quelle.sha256, arbeit);
    const framesVorher = jetzt.length / 2;
    let bearbeitung: Bearbeitung | null, neuQuelle: { sha256: string; pfad_hinweis: string }, fenster, frames: number, meldungen: string[] = [];
    if (liste.length === 0) {                                           // ersetzen with [] : back to the original
      const orig = await ladeAudioSha(original.sha256, arbeit);
      bearbeitung = null; neuQuelle = { ...original }; frames = orig.length / 2;
      fenster = fensterNachErsetzen(o.projekt, clip, framesVorher, frames);
    } else {
      const aus = modus === 'anhaengen' ? await rendereBearbeitung(jetzt, ops, o.ordner)
        : await rendereBearbeitung(await ladeAudioSha(original.sha256, arbeit), liste, o.ordner);
      await legeDekodiertAb(aus.daten, aus.sha256, arbeit);
      frames = aus.frames; meldungen = aus.meldungen;
      neuQuelle = { sha256: aus.sha256, pfad_hinweis: aus.pfad };
      bearbeitung = { schema: 1, original, ops: liste, version: KERN_VERSION };
      // `ersetzen` whose new list only extends the old one is an append: the window follows the tail ops (a pre-verb then moves the clip start and is checked below)
      const nurAnhang = modus === 'ersetzen' && liste.length >= bisher.length && bisher.every((x, i) => JSON.stringify(x) === JSON.stringify(liste[i]));
      if (modus === 'ersetzen' && !nurAnhang && frames !== framesVorher && liste.some((x) => x.op === 'preverb'))
        throw new WaveFehler(422, 'ersetzen_preverb', 'a replaced op list with a pre-verb changes the length and the clip start cannot be derived from the old window; use modus anhaengen, or ersetzen with [] first');
      fenster = modus === 'anhaengen' ? fensterNachOps(o.projekt, clip, framesVorher, ops)
        : nurAnhang ? fensterNachOps(o.projekt, clip, framesVorher, liste.slice(bisher.length)) : fensterNachErsetzen(o.projekt, clip, framesVorher, frames);
    }
    const label = typeof d.label === 'string' && d.label !== '' ? d.label.slice(0, 80)
      : `Wave ${liste.length === 0 ? 'original' : ops.map((x) => x.op).join(', ')}`.slice(0, 80);
    const neuStart = (fenster as { start_beat?: number }).start_beat;
    if (neuStart !== undefined) {                                       // a pre-verb swell begins before the clip: the clip moves back with it
      const spurVon = o.projekt.spuren.find((x) => x.clips.some((c) => c.id === clip.id))!;
      const im = neuStart < 0 ? clip : spurVon.clips.find((c) => c.id !== clip.id && c.start_beat < clip.start_beat + clip.laenge_beats - 1e-9 && c.start_beat + c.laenge_beats > neuStart + 1e-9);
      if (neuStart < 0 || im) throw new ProjFehler(409, 'kein_platz_vorne', { text: neuStart < 0 ? `the pre-verb swell would start before beat 0; move the clip later first`
        : `the pre-verb swell would start at beat ${neuStart}, where ${im!.id} lies; move the clip later or give the pre-verb a shorter vorlauf_ms` });
    }
    const w = await zugang.aendern({ rev: r, label, befehle: [{ befehl: 'clip_bearbeiten', clip_id: clip.id, quelle: neuQuelle, bearbeitung,
      offset_s: fenster.offset_s, laenge_beats: fenster.laenge_beats, ...(neuStart !== undefined ? { start_beat: neuStart } : {}) }] }, quelle);
    if (w.code !== 200) return w;
    const neu = (w.j as { rev: number }).rev;
    return { code: 200, j: { rev: neu, clip_id: clip.id, sha256: neuQuelle.sha256, frames, offset_s: fenster.offset_s, laenge_beats: fenster.laenge_beats,
      ...(neuStart !== undefined ? { start_beat: neuStart } : {}), ops: liste.length, ...(meldungen.length ? { meldungen } : {}),
      text: `${clip.id}: ${liste.length === 0 ? 'back to the original' : `${ops.length} op(s) applied (${liste.length} in the list)`}, ${frames} frames`
        + (meldungen.length ? `; ${meldungen.join('; ')}` : '') } };
  };

  const bereichClip = async (d: Koerper, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'rev', 'clip_id', 'pfad', 'bereich', 'spur_id', 'start_beat', 'name', 'label');
    schreibGuard(quelle);
    const o = offen(), r = rev(o, d.rev);
    const g = await lade({ clip_id: d.clip_id, pfad: d.pfad });
    const frames = g.daten.length / 2;
    const b = pruefeBereich(d.bereich, frames);
    let spurId = d.spur_id;
    if (spurId === undefined) {
      const eigene = g.clip ? o.projekt.spuren.find((s) => s.clips.some((c) => c.id === g.clip!.id)) : undefined;
      if (!eigene) throw arg('spur_id: the audio track for the new clip is needed (a file source has no track of its own)');
      spurId = eigene.id;
    }
    const spur = o.projekt.spuren.find((s) => s.id === spurId);
    if (!spur) throw new ProjFehler(404, 'spur_unbekannt', { text: `${String(spurId)}: no such track` });
    let start = d.start_beat;
    if (start === undefined) {
      if (!g.clip) throw arg('start_beat: the beat where the new clip starts is needed for a file source');
      start = g.clip.start_beat + g.clip.laenge_beats;
    }
    if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) throw arg('start_beat: a beat from 0 expected');
    const laenge = Math.round((clipBeatBeiSek(o.projekt, { start_beat: start }, (b.bis - b.von) / SR) - start) * 1e9) / 1e9;
    const ende = start + laenge;
    const im = spur.clips.find((c) => c.start_beat < ende - 1e-9 && c.start_beat + c.laenge_beats > start + 1e-9);
    if (im) throw new ProjFehler(409, 'ueberlappung', { text: `beat ${start}..${ende} on ${spur.id} is taken by ${im.id}; give another start_beat` });
    let q: { sha256: string; pfad_hinweis: string };
    if (g.clip) q = { sha256: g.clip.quelle.sha256, pfad_hinweis: g.clip.quelle.pfad_hinweis };
    else q = { sha256: await sha256Datei(g.pfad!), pfad_hinweis: g.pfad! };
    const name = typeof d.name === 'string' && d.name !== '' ? d.name.slice(0, 80) : `${g.name} ${(b.von / SR).toFixed(2)}s`.slice(0, 80);
    const vorher = new Set(spur.clips.map((c) => c.id));
    const w = await zugang.aendern({ rev: r, label: typeof d.label === 'string' && d.label !== '' ? d.label.slice(0, 80) : `Wave range to clip`,
      befehle: [{ befehl: 'clip_aus_bereich', spur_id: spur.id, art: 'audio', start_beat: start, laenge_beats: laenge, sha256: q.sha256, pfad_hinweis: q.pfad_hinweis,
        name, offset_s: Math.round(b.von / SR * 1e9) / 1e9, ...(g.clip?.bearbeitung ? { bearbeitung: g.clip.bearbeitung } : {}) }] }, quelle);
    if (w.code !== 200) return w;
    const neuP = (w.j as { projekt?: Projekt }).projekt;
    const neuClip = neuP?.spuren.find((s) => s.id === spur.id)?.clips.find((c) => !vorher.has(c.id));
    return { code: 200, j: { rev: (w.j as { rev: number }).rev, clip_id: neuClip?.id ?? null, spur_id: spur.id, start_beat: start, laenge_beats: laenge, offset_s: b.von / SR,
      text: `${neuClip?.id ?? 'clip'}: frames ${b.von}..${b.bis} of ${g.herkunft} placed at beat ${start} on ${spur.id} (${laenge} beats, offset ${(b.von / SR).toFixed(4)} s, nothing rendered)` } };
  };

  // ---- Wave Editor extended: markers, slices, stutter (design §6.1, §6.6) ----------------------------------------------------------------------------------

  type WorteStand = { worte: WortFrames[] | null; stand: 'vorhanden' | 'neu' | 'keins'; t?: Worte };
  const TRANSKRIPT = ['auto', 'nein', 'neu'] as const;
  type TranskriptWahl = typeof TRANSKRIPT[number];
  const transkriptWahl = (x: unknown): TranskriptWahl => {
    if (x === undefined) return 'auto';
    if (!TRANSKRIPT.includes(x as TranskriptWahl)) throw arg('transkript: auto (default: run one when there is none), nein (stored one only) or neu (run again) expected');
    return x as TranskriptWahl;
  };

  /** The words of a source in its frames (Befund 17). A file is looked up by the sha256 of its bytes (the key the vox routes use); a clip or a decoded sha by the
   *  sha256 of the WAV of its samples, which is written for the run and removed again. `auto` runs ONE whisper pass when there is no transcript. */
  const worteFuer = async (g: Gelesen, wahl: TranskriptWahl, quelle: 'andreas' | 'cypher', sprache?: string): Promise<WorteStand> => {
    const dienst = opt.worte;
    if (!dienst) return { worte: null, stand: 'keins' };
    const frames = g.daten.length / 2;
    const sha = g.pfad ? await sha256Datei(g.pfad) : wavSha(g.daten);
    let da: Worte | null;
    try { da = dienst.vorhanden(sha); } catch (e) {
      if (e instanceof WorteUngueltig) throw new WaveFehler(409, 'transkript_ungueltig', `the stored transcript is not a valid schema 1 file; run it again with transkript neu (${e.message})`);
      throw e;
    }
    if (da && wahl !== 'neu') return { worte: woerterInFrames(da, 0, frames), stand: 'vorhanden', t: da };
    if (wahl === 'nein') return { worte: null, stand: 'keins' };
    let pfad = g.pfad ?? '', temp = false;
    if (!g.pfad) {
      pfad = (await schreibeWav(g.daten, path.join(zugang.arbeitsordner(), 'wave_worte'), 'wave')).pfad;
      temp = true;
    }
    try {
      const r = await dienst.transkribiere({ pfad, sha, ...(wahl === 'neu' ? { neu: true } : {}), ...(sprache ? { sprache } : {}), kiGestoppt: ctx.kiGestoppt, quelleCypher: quelle === 'cypher' });
      return { worte: woerterInFrames(r.t, 0, frames), stand: 'neu', t: r.t };
    } catch (e) {
      // refused because a run is going on: that run may read the very same content-addressed WAV, so it stays
      if ((e as { code?: unknown; status?: unknown }).code === 429 || (e as { status?: unknown }).status === 429) temp = false;
      throw e;
    } finally { if (temp) { try { fs.rmSync(pfad, { force: true }); } catch { /* best effort */ } } }
  };

  const pruefeSprache = (x: unknown): string | undefined => {
    if (x === undefined) return undefined;
    if (typeof x !== 'string' || !/^(auto|[a-z]{2,3})$/.test(x)) throw arg('sprache: auto or a language code such as en or de expected');
    return x === 'auto' ? undefined : x;
  };
  const quelleArg = (x: unknown): Koerper => {
    if (typeof x !== 'object' || x === null || Array.isArray(x)) throw arg('quelle: {clip_id} or {pfad} or {sha} expected');
    return x as Koerper;
  };
  const zaehle = (m: Marker[]): string => MARKER_ARTEN.map((a) => [a, m.filter((x) => x.art === a).length] as const).filter(([, n]) => n > 0).map(([a, n]) => `${n} ${a}`).join(', ') || 'no markers';

  const markerRoute = async (d: Koerper, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'quelle', 'arten', 'empfindlichkeit', 'pause_ms', 'schwelle_db', 'einheit', 'transkript', 'sprache');
    const arten = d.arten === undefined ? (['wort', 'anschlag', 'pause'] as MarkerArt[]) : d.arten;
    if (!Array.isArray(arten) || arten.length === 0 || arten.some((a) => !(MARKER_ARTEN as readonly unknown[]).includes(a))) throw arg(`arten: a list of ${MARKER_ARTEN.join(', ')} expected`);
    const wahl = transkriptWahl(d.transkript), sprache = pruefeSprache(d.sprache);
    const g = await lade(quelleArg(d.quelle));
    const mitWorten = arten.includes('wort') || arten.includes('silbe');
    const w: WorteStand = mitWorten ? await worteFuer(g, wahl, quelle, sprache) : { worte: null, stand: 'keins' };
    const marker = findeMarker(g.daten, { arten: arten as MarkerArt[], worte: w.worte,
      ...(d.empfindlichkeit !== undefined ? { empfindlichkeit: d.empfindlichkeit as number } : {}), ...(d.pause_ms !== undefined ? { pause_ms: d.pause_ms as number } : {}),
      ...(d.schwelle_db !== undefined ? { schwelle_db: d.schwelle_db as number } : {}), ...(d.einheit !== undefined ? { einheit: d.einheit as 'wort' | 'silbe' } : {}) });
    const frames = g.daten.length / 2;
    const woerterText = mitWorten && w.stand === 'keins' ? '; no transcript for the word markers (transkript auto runs one, nein only reads a stored one)' : mitWorten ? `; transcript ${w.stand === 'neu' ? 'made now' : 'from the store'}` : '';
    return { code: 200, j: { marker, frames, sekunden: frames / SR, ...(mitWorten ? { transkript: w.stand, ...(w.t ? { sprache: w.t.sprache } : {}) } : {}),
      text: `${g.herkunft}: ${zaehle(marker)} in ${(frames / SR).toFixed(2)} s${woerterText}` } };
  };

  const pruefeMarker = (x: unknown): Marker[] => {
    if (!Array.isArray(x) || x.length > 5000) throw arg('marker: a list of at most 5000 markers {art, frame, bis?, text?} expected');
    return x.map((m, i) => {
      if (typeof m !== 'object' || m === null || Array.isArray(m)) throw arg(`marker[${i}]: {art, frame} expected`);
      const k = m as Koerper;
      if (!(MARKER_ARTEN as readonly unknown[]).includes(k.art)) throw arg(`marker[${i}].art: ${MARKER_ARTEN.join(', ')} expected`);
      if (!Number.isInteger(k.frame) || (k.frame as number) < 0) throw arg(`marker[${i}].frame: a whole frame from 0 expected`);
      if (k.bis !== undefined && (!Number.isInteger(k.bis) || (k.bis as number) < (k.frame as number))) throw arg(`marker[${i}].bis: a whole frame not before frame expected`);
      if (k.text !== undefined && typeof k.text !== 'string') throw arg(`marker[${i}].text: a text expected`);
      return { art: k.art as MarkerArt, frame: k.frame as number, ...(k.bis !== undefined ? { bis: k.bis as number } : {}), ...(typeof k.text === 'string' ? { text: k.text } : {}),
        ...(k.zweifel === true ? { zweifel: true } : {}), ...(typeof k.staerke === 'number' ? { staerke: k.staerke } : {}) };
    });
  };
  const SCHNITT_ARTEN = ['wort', 'silbe', 'anschlag', 'pause', 'hand', 'raster'] as const;

  /** Slices from markers or a grid, no audio needed (the page edits markers and asks what slices they make). */
  const scheibenRoute = (d: Koerper): Antwort => {
    nurSchluessel(d, 'frames', 'marker', 'art', 'raster');
    if (!Number.isInteger(d.frames) || (d.frames as number) < 1) throw arg('frames: the length of the audio in frames expected');
    const frames = d.frames as number;
    if (!(SCHNITT_ARTEN as readonly unknown[]).includes(d.art)) throw arg(`art: ${SCHNITT_ARTEN.join(', ')} expected`);
    const art = d.art as SchnittArt;
    const scheiben = art === 'raster' ? scheibenAusRaster(frames, d.raster as number) : scheibenAusMarkern(pruefeMarker(d.marker), frames, art);
    return { code: 200, j: { scheiben, text: `${scheiben.length} slices by ${art}${scheiben.some((x) => x.name) ? `: ${scheiben.map((x, i) => x.name ?? `t${zweistellig(i + 1)}`).join(' ')}` : ''}` } };
  };

  /** The slices of `bereich_kit {schnitt}`: found by the same detectors as `marker` (or from markers the page edited), in one call. */
  const findeScheiben = async (g: Gelesen, roh: unknown, quelle: 'andreas' | 'cypher'): Promise<{ scheiben: Scheibe[]; transkript?: string }> => {
    if (typeof roh !== 'object' || roh === null || Array.isArray(roh)) throw arg('schnitt: {art: wort | silbe | anschlag | pause | raster, ...} expected');
    const d = roh as Koerper;
    nurSchluessel(d, 'art', 'marker', 'empfindlichkeit', 'pause_ms', 'schwelle_db', 'raster', 'transkript', 'sprache');
    if (!(SCHNITT_ARTEN as readonly unknown[]).includes(d.art)) throw arg(`schnitt.art: ${SCHNITT_ARTEN.join(', ')} expected`);
    const art = d.art as SchnittArt, frames = g.daten.length / 2;
    if (art === 'raster') {
      if (d.raster !== undefined && !RASTER_ANZAHL.includes(d.raster as number)) throw arg(`schnitt.raster: one of ${RASTER_ANZAHL.join(', ')} expected`);
      return { scheiben: scheibenAusRaster(frames, (d.raster as number | undefined) ?? 8) };
    }
    let marker: Marker[], stand: string | undefined;
    if (d.marker !== undefined) marker = pruefeMarker(d.marker);
    else {
      const wort = art === 'wort' || art === 'silbe';
      const w = wort ? await worteFuer(g, transkriptWahl(d.transkript), quelle, pruefeSprache(d.sprache)) : { worte: null, stand: 'keins' as const };
      if (wort && (!w.worte || !w.worte.some((x) => !x.zweifel))) {
        throw new WaveFehler(422, 'keine_worte', 'no usable word in the transcript of this audio: transkript auto runs one (GPU), or cut by pauses or hits instead');
      }
      if (wort) stand = w.stand;
      marker = findeMarker(g.daten, { arten: art === 'silbe' ? ['wort', 'silbe'] : [art], worte: w.worte, ...(art === 'silbe' ? { einheit: 'silbe' as const } : {}),
        ...(d.empfindlichkeit !== undefined ? { empfindlichkeit: d.empfindlichkeit as number } : {}), ...(d.pause_ms !== undefined ? { pause_ms: d.pause_ms as number } : {}),
        ...(d.schwelle_db !== undefined ? { schwelle_db: d.schwelle_db as number } : {}) });
    }
    const scheiben = scheibenAusMarkern(marker, frames, art);
    if (scheiben.length === 0) throw new WaveFehler(422, 'keine_scheiben', `no ${art} found to cut at; change the sensitivity, the pause length or the unit`);
    return { scheiben, ...(stand ? { transkript: stand } : {}) };
  };

  /** Where a new clip of `laenge` beats goes: the track (given, or the one of the source clip) and the start (given, or right behind the source clip). */
  const platz = (o: ReturnType<typeof offen>, d: Koerper, g: Gelesen, laengeSek: number): { spur: Projekt['spuren'][number]; start: number; laenge: number } => {
    let spurId = d.spur_id;
    if (spurId === undefined) {
      const eigene = g.clip ? o.projekt.spuren.find((s) => s.clips.some((c) => c.id === g.clip!.id)) : undefined;
      if (!eigene) throw arg('spur_id: the audio track for the new clip is needed (a file source has no track of its own)');
      spurId = eigene.id;
    }
    const spur = o.projekt.spuren.find((s) => s.id === spurId);
    if (!spur) throw new ProjFehler(404, 'spur_unbekannt', { text: `${String(spurId)}: no such track` });
    let start = d.start_beat;
    if (start === undefined) {
      if (!g.clip) throw arg('start_beat: the beat where the new clip starts is needed for a file source');
      start = g.clip.start_beat + g.clip.laenge_beats;
    }
    if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) throw arg('start_beat: a beat from 0 expected');
    const laenge = Math.round((clipBeatBeiSek(o.projekt, { start_beat: start }, laengeSek) - start) * 1e9) / 1e9;
    return { spur, start, laenge };
  };

  const stotterRoute = async (d: Koerper, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'rev', 'clip_id', 'pfad', 'bereich', 'wiederholungen', 'notenwert', 'rampe_db', 'spur_id', 'start_beat', 'name', 'label');
    schreibGuard(quelle);
    const o = offen(), r = rev(o, d.rev);
    const g = await lade({ clip_id: d.clip_id, pfad: d.pfad });
    const b = d.bereich === undefined ? { von: 0, bis: g.daten.length / 2 } : pruefeBereich(d.bereich, g.daten.length / 2);   // no range: the whole source
    const n = d.wiederholungen === undefined ? 4 : d.wiederholungen;
    const nw = (d.notenwert === undefined ? '1/16' : d.notenwert) as Notenwert;
    if (!Number.isInteger(n)) throw arg('wiederholungen: a whole number from 2 to 16 expected');
    if (typeof nw !== 'string' || !Object.hasOwn(NOTENWERTE, nw)) throw arg(`notenwert: ${Object.keys(NOTENWERTE).join(', ')} expected`);
    const p0 = platz(o, d, g, 0);   // where it goes decides the tempo: the tempo map at that beat, not the project's base tempo
    const tempo = renderBpm(o.projekt, p0.start);
    const audio = stotter(g.daten.subarray(2 * b.von, 2 * b.bis), { wiederholungen: n as number, notenwert: nw, tempo, ...(d.rampe_db !== undefined ? { rampeDb: d.rampe_db as number } : {}) });
    const frames = audio.length / 2, laengeBeats = (n as number) * NOTENWERTE[nw];
    const p = platz(o, d, g, frames / SR);
    const ende = p.start + p.laenge;
    const im = p.spur.clips.find((c) => c.start_beat < ende - 1e-9 && c.start_beat + c.laenge_beats > p.start + 1e-9);
    if (im) throw new ProjFehler(409, 'ueberlappung', { text: `beat ${p.start}..${ende} on ${p.spur.id} is taken by ${im.id}; give another start_beat` });
    const w = await schreibeWav(audio, path.join(o.ordner, 'edits'), 'stotter');
    await legeDekodiertAb(audio, w.sha256, zugang.arbeitsordner());
    const name = typeof d.name === 'string' && d.name !== '' ? d.name.slice(0, 80) : `${g.name} stutter ${n}x${nw}`.slice(0, 80);
    const vorher = new Set(p.spur.clips.map((c) => c.id));
    const a = await zugang.aendern({ rev: r, label: typeof d.label === 'string' && d.label !== '' ? d.label.slice(0, 80) : 'Wave stutter',
      befehle: [{ befehl: 'clip_aus_bereich', spur_id: p.spur.id, art: 'audio', start_beat: p.start, laenge_beats: p.laenge, sha256: w.sha256, pfad_hinweis: w.pfad, name, offset_s: 0 }] }, quelle);
    if (a.code !== 200) return a;
    const neuP = (a.j as { projekt?: Projekt }).projekt;
    const neuClip = neuP?.spuren.find((s) => s.id === p.spur.id)?.clips.find((c) => !vorher.has(c.id));
    return { code: 200, j: { rev: (a.j as { rev: number }).rev, clip_id: neuClip?.id ?? null, spur_id: p.spur.id, start_beat: p.start, laenge_beats: p.laenge, sha256: w.sha256, frames,
      text: `${neuClip?.id ?? 'clip'}: frames ${b.von}..${b.bis} of ${g.herkunft} repeated ${n}x at ${nw} (${laengeBeats} beats at ${tempo} BPM), rendered and placed at beat ${p.start} on ${p.spur.id}` } };
  };

  /** The production riser (riser sampler): the riser of a range, rendered at the tempo of the word beat and placed so that it ENDS on `wort_beat`. */
  const riserRoute = async (d: Koerper, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'rev', 'clip_id', 'pfad', 'bereich', 'wort_beat', 'einstellung', 'spur_id', 'name', 'label');
    schreibGuard(quelle);
    const o = offen(), r = rev(o, d.rev);
    const g = await lade({ clip_id: d.clip_id, pfad: d.pfad });
    const b = pruefeBereich(d.bereich, g.daten.length / 2);
    const wortBeat = d.wort_beat;
    if (typeof wortBeat !== 'number' || !Number.isFinite(wortBeat) || wortBeat < 0) throw arg('wort_beat: the beat of the word (from 0) expected');
    if (d.einstellung !== undefined && (d.einstellung === null || typeof d.einstellung !== 'object' || Array.isArray(d.einstellung))) {
      throw arg('einstellung: an object expected');
    }
    const bpm = renderBpm(o.projekt, wortBeat);
    let e: ReturnType<typeof pruefeEinstellung>;
    let audio: Float32Array | null;
    try {
      e = pruefeEinstellung({ ...RISER_VORGABE, ...(d.einstellung as object | undefined) });
      audio = await rendereRiser(g.daten.slice(2 * b.von, 2 * b.bis), e, bpm);
    } catch (x) { if (x instanceof RiserFehler) throw new WaveFehler(x.code, x.grund, x.text); throw x; }
    if (audio === null) throw new WaveFehler(422, 'bereich_zu_kurz', 'the range is under 20 ms: a riser needs a word to swell into');
    const frames = audio.length / 2;
    const laenge = Math.round(frames / RISER_SR * bpm / 60 * 1e9) / 1e9;   // beats at the tempo of the word beat
    const start = Math.round((wortBeat - laenge) * 1e9) / 1e9;
    if (start < 0) {
      throw new WaveFehler(422, 'kein_platz_vorne',
        `the riser is ${laenge} beats long and would start at beat ${start}; give a wort_beat of at least ${laenge}`);
    }
    const spur = platz(o, { spur_id: d.spur_id, start_beat: start }, g, frames / SR).spur;
    const im = spur.clips.find((c) => c.start_beat < wortBeat - 1e-9 && c.start_beat + c.laenge_beats > start + 1e-9);
    if (im) {
      throw new ProjFehler(409, 'ueberlappung', { text: `beat ${start}..${wortBeat} on ${spur.id} is taken by ${im.id}; give another wort_beat or track` });
    }
    const w = await schreibeWav(audio, path.join(o.ordner, 'edits'), 'riser');
    await legeDekodiertAb(audio, w.sha256, zugang.arbeitsordner());
    const name = typeof d.name === 'string' && d.name !== '' ? d.name.slice(0, 80) : `${g.name} riser`.slice(0, 80);
    const vorher = new Set(spur.clips.map((c) => c.id));
    const a = await zugang.aendern({ rev: r, label: typeof d.label === 'string' && d.label !== '' ? d.label.slice(0, 80) : 'Wave riser',
      befehle: [{ befehl: 'clip_aus_bereich', spur_id: spur.id, art: 'audio', start_beat: start, laenge_beats: laenge, sha256: w.sha256, pfad_hinweis: w.pfad,
        name, offset_s: 0 }] }, quelle);
    if (a.code !== 200) return a;
    const neuP = (a.j as { projekt?: Projekt }).projekt;
    const neuClip = neuP?.spuren.find((s) => s.id === spur.id)?.clips.find((c) => !vorher.has(c.id));
    const art = e.art === 'echo' ? 'Reverse Echo' : 'Pre-Verb';
    return { code: 200, j: { rev: (a.j as { rev: number }).rev, clip_id: neuClip?.id ?? null, spur_id: spur.id, start_beat: start, laenge_beats: laenge,
      sha256: w.sha256, frames, text: `${neuClip?.id ?? 'clip'}: ${art} riser of frames ${b.von}..${b.bis} of ${g.herkunft} (${laenge} beats at ${bpm} BPM), `
        + `placed at beat ${start} on ${spur.id}, ends on beat ${wortBeat}` } };
  };

  const HUELLE_MAX_SPALTEN = 4000;
  /** Min/max per column over a range, for the waveform of the extended view. */
  const huelle = async (url: URL): Promise<Antwort> => {
    const g = await lade({ clip_id: url.searchParams.get('clip_id') ?? undefined, pfad: url.searchParams.get('pfad') ?? undefined, sha: url.searchParams.get('sha') ?? undefined });
    const frames = g.daten.length / 2;
    const spalten = url.searchParams.has('spalten') ? Number(url.searchParams.get('spalten')) : 1000;
    const von = url.searchParams.has('von') ? Number(url.searchParams.get('von')) : 0, bis = url.searchParams.has('bis') ? Number(url.searchParams.get('bis')) : frames;
    if (!Number.isInteger(spalten) || spalten < 1 || spalten > HUELLE_MAX_SPALTEN) throw arg(`spalten: a whole number from 1 to ${HUELLE_MAX_SPALTEN} expected`);
    if (!Number.isInteger(von) || !Number.isInteger(bis) || von < 0 || bis > frames || bis <= von) throw new WaveFehler(422, 'bereich_ausserhalb', `${von}..${bis} is not inside 0..${frames}`);
    const min = new Array<number>(spalten).fill(0), max = new Array<number>(spalten).fill(0);
    for (let k = 0; k < spalten; k++) {
      const a = von + Math.floor(k * (bis - von) / spalten), e = Math.max(a + 1, von + Math.floor((k + 1) * (bis - von) / spalten));
      let lo = Infinity, hi = -Infinity;
      for (let i = a; i < e && i < bis; i++) { const m = (g.daten[2 * i] + g.daten[2 * i + 1]) / 2; if (m < lo) lo = m; if (m > hi) hi = m; }
      min[k] = Math.round(lo * 1e4) / 1e4; max[k] = Math.round(hi * 1e4) / 1e4;
    }
    return { code: 200, j: { frames, von, bis, spalten, min, max, name: g.name, ...(g.clip ? { clip_id: g.clip.id } : {}), text: `${g.herkunft}: ${spalten} columns over frames ${von}..${bis}` } };
  };

  /** The `pad` target of bereich_kit: {note, strom?, kit?}. The values are checked again by the rack (areas/rack/area.ts legePads). */
  const padZielVon = (p: unknown): { note: unknown; strom?: unknown; kit?: unknown } => {
    if (typeof p !== 'object' || p === null || Array.isArray(p)) throw arg('pad: {note, strom?, kit?} expected');
    const o = p as Koerper;
    for (const k of Object.keys(o)) if (!['note', 'strom', 'kit'].includes(k)) throw arg(`pad.${k}: the target has no field of that name`);
    if (typeof o.note !== 'number' || !Number.isInteger(o.note) || o.note < 0 || o.note > 255) throw arg('pad.note: a whole number from 0 to 255 expected');
    return { note: o.note, ...(o.strom !== undefined ? { strom: o.strom } : {}), ...(o.kit !== undefined ? { kit: o.kit } : {}) };
  };

  const bereichKit = async (d: Koerper, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'quelle', 'scheiben', 'schnitt', 'neu', 'kit', 'pad', 'ton_ab', 'ops');
    schreibGuard(quelle);
    if ([d.neu, d.kit, d.pad].filter((x) => x !== undefined).length !== 1) throw arg('give exactly one of neu (the name of a new kit), kit (an existing kit, the sounds go into a copy of it) or pad ({note}: the sounds go onto the pads of the running kit from that note)');
    const padZiel = d.pad === undefined ? null : padZielVon(d.pad);
    if (typeof d.quelle !== 'object' || d.quelle === null || Array.isArray(d.quelle)) throw arg('quelle: {clip_id} or {pfad} or {sha} expected');
    const g = await lade(d.quelle as Koerper);
    const frames = g.daten.length / 2;
    if ((d.scheiben === undefined) === (d.schnitt === undefined)) throw arg('give exactly one of scheiben (the ranges) or schnitt (find them: words, hits, pauses or a grid)');
    let roh: unknown = d.scheiben, transkriptStand: string | undefined;
    if (d.schnitt !== undefined) { const f = await findeScheiben(g, d.schnitt, quelle); roh = f.scheiben; transkriptStand = f.transkript; }
    if (!Array.isArray(roh) || roh.length < 1 || roh.length > 128 - ERSTE_NOTE) throw arg(`scheiben: 1 to ${128 - ERSTE_NOTE} slices {von, bis, name?} expected`);
    const scheiben = roh.map((s, i) => {
      const b = pruefeBereich(s, frames, `scheiben[${i}]`);
      const name = (s as { name?: unknown }).name;
      if (name !== undefined && typeof name !== 'string') throw arg(`scheiben[${i}].name: a text expected`);
      return { ...b, bank: bankAusText((name as string | undefined) ?? '', `t${zweistellig(i + 1)}`), ...(typeof name === 'string' && name !== '' ? { benannt: name } : {}) };
    });
    const ops = d.ops === undefined ? [] : pruefeOps(d.ops, { leerOk: true });
    const teile: Float32Array[] = [];
    for (const s of scheiben) {
      const t = g.daten.subarray(2 * s.von, 2 * s.bis);
      teile.push(ops.length ? (await wendeAnAsync(t, ops)).daten : t);
    }
    const herkunft = g.clip ? `wave-${g.clip.id}` : g.pfad ? `wave-${path.basename(g.pfad)}` : `wave-${(g.sha256 ?? '').slice(0, 12)}`;
    const ordner = { kits: opt.kits };
    for (const [i, t] of teile.entries()) {
      if (t.length / 2 > KLANG_MAX_FRAMES) throw new SchnittFehler(400, 'klang_zu_lang', `slice ${i + 1} is ${(t.length / 2 / SR).toFixed(1)} s long; a kit sound is at most ${KLANG_MAX_FRAMES / SR} s`);
    }
    if (padZiel) {
      if (!opt.rack) throw new WaveFehler(503, 'rack_nicht_verfuegbar', 'the drum rack is not served here; there is no pad to write');
      let pads;
      try {
        pads = await opt.rack.legePads({ ...padZiel, stuecke: teile.map((t, i) => ({ daten: t, quelle: `${herkunft}/${i + 1}`, ...(scheiben[i].benannt !== undefined ? { name: scheiben[i].bank } : {}) })) });
      } catch (e) { if (e instanceof KitFehler) throw new WaveFehler(e.code, e.grund, e.text); throw e; }
      return { code: 200, j: { pads: pads.map((p) => ({ note: p.note, name: p.name, frames: p.frames })), ...(transkriptStand ? { transkript: transkriptStand } : {}),
        text: `${pads.map((p) => `${p.name} (note ${p.note}, ${p.frames} frames)`).join(', ')} put on the pads of the running kit` } };
    }
    if (d.neu !== undefined) {
      if (typeof d.neu !== 'string') throw arg('neu: a kit name expected');
      const alle = new Float32Array(teile.reduce((s, t) => s + t.length, 0));
      const bereiche: { von: number; bis: number }[] = [];
      let pos = 0;
      for (const t of teile) { alle.set(t, pos); bereiche.push({ von: pos / 2, bis: (pos + t.length) / 2 }); pos += t.length; }
      const k = legeKitAusAudio({ name: d.neu, kit: d.neu, daten: alle, scheiben: bereiche, quelle: herkunft, banken: scheiben.map((s) => s.bank) }, ordner);
      return { code: 200, j: { kit: k.kit, klaenge: k.klaenge.map((x) => ({ note: x.note, name: x.name, frames: x.frames })), ...(transkriptStand ? { transkript: transkriptStand } : {}),
        text: `kit ${k.kit}: ${k.klaenge.map((x) => `${x.name} (note ${x.note})`).join(', ')}` } };
    }
    if (typeof d.kit !== 'string') throw arg('kit: a kit name expected');
    if (d.ton_ab !== undefined && (!Number.isInteger(d.ton_ab) || (d.ton_ab as number) < 0 || (d.ton_ab as number) > 127)) throw arg('ton_ab: a MIDI note 0..127 expected');
    const k = kitMitKlaengen({ kit: d.kit, ...(d.ton_ab !== undefined ? { ton_ab: d.ton_ab as number } : {}),
      klaenge: teile.map((t, i) => ({ daten: t, bank: scheiben[i].bank, quelle: `${herkunft}/${i + 1}` })) }, ordner);
    return { code: 200, j: { kit: k.kit, kopie_von: d.kit, klaenge: k.klaenge, ...(transkriptStand ? { transkript: transkriptStand } : {}),
      text: `kit ${k.kit} (a copy of ${d.kit}): ${k.klaenge.map((x) => `${x.name} (note ${x.note})`).join(', ')}` } };
  };

  // The view routes are called on every pan and zoom: the last decoded buffer of a clip stays in memory (one buffer at most, at most 230 MB).
  let letzter: { sha: string; daten: Float32Array } | null = null;
  const clipAudio = async (url: URL): Promise<{ daten: Float32Array; clip: AudioClip }> => {
    const id = url.searchParams.get('clip_id');
    if (!id) throw arg('clip_id: the id of an audio clip expected');
    const clip = audioClip(offen().projekt, id);
    if (letzter?.sha !== clip.quelle.sha256) letzter = { sha: clip.quelle.sha256, daten: await ladeAudioSha(clip.quelle.sha256, zugang.arbeitsordner()) };
    return { daten: letzter.daten, clip };
  };
  const zahlParam = (url: URL, name: string, vorgabe?: number): number => {
    const t = url.searchParams.get(name);
    if (t === null || t === '') { if (vorgabe === undefined) throw arg(`${name}: a whole number expected`); return vorgabe; }
    const x = Number(t);
    if (!Number.isInteger(x)) throw arg(`${name}: a whole number expected`);
    return x;
  };
  const spitzen = async (url: URL): Promise<Antwort> => {
    const { daten } = await clipAudio(url), frames = daten.length / 2;
    const von = zahlParam(url, 'von', 0), bis = zahlParam(url, 'bis', frames), n = zahlParam(url, 'n');
    return { code: 200, j: { frames, ...spaltenVon(daten, von, bis, n) } };
  };
  const nulldurchgaenge = async (url: URL): Promise<Antwort> => {
    const { daten } = await clipAudio(url), frames = daten.length / 2;
    const liste = (url.searchParams.get('frames') ?? '').split(',').filter((x) => x !== '').map(Number);
    if (liste.length < 1 || liste.length > 8 || liste.some((x) => !Number.isInteger(x) || x < 0 || x > frames)) throw arg(`frames: 1 to 8 whole frames in 0..${frames} expected, comma separated`);
    const radius = zahlParam(url, 'radius', 480);
    if (radius < 0 || radius > 48000) throw arg('radius: 0..48000 frames expected');
    return { code: 200, j: { frames: liste.map((f) => nulldurchgang(daten, f, radius)) } };
  };

  // ---- spectrogram ----
  const spektrumCache = new Map<string, Buffer>();                       // most recent last; sha-addressed, so a stale entry cannot exist
  const spektrumAntwort = async (url: URL, a: http.ServerResponse): Promise<void> => {
    const sp = url.searchParams, ganzZahl = (k: string, vorgabe: number): number => (sp.has(k) ? Number(sp.get(k)) : vorgabe);
    const q = { clip_id: sp.get('clip_id') ?? undefined, pfad: sp.get('pfad') ?? undefined, sha: sp.get('sha') ?? undefined };
    const breite = ganzZahl('breite', 1024), hoehe = ganzZahl('hoehe', 256);
    if (!Number.isInteger(breite) || breite < 1 || breite > SPEKTRUM_SPALTEN_MAX) throw arg(`breite: 1..${SPEKTRUM_SPALTEN_MAX} columns expected`);
    if (!Number.isInteger(hoehe) || hoehe < 2 || hoehe > SPEKTRUM_ZEILEN_MAX) throw arg(`hoehe: 2..${SPEKTRUM_ZEILEN_MAX} rows expected`);
    // the cache key needs the content: a clip and a sha name it, a file only after it is read
    const vorab = q.sha ?? (q.clip_id ? audioClip(offen().projekt, q.clip_id).quelle.sha256 : undefined);
    const schluessel = (sha: string, von: number, bis: number): string => `${sha}|${von}|${bis}|${breite}|${hoehe}`;
    const senden = (roh: Buffer): void => {
      a.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': roh.length, 'Cache-Control': 'no-store', 'X-Djk-Format': 'DJKS-v1' });
      a.end(roh);
    };
    if (vorab && sp.has('von') && sp.has('bis')) {
      const treffer = spektrumCache.get(schluessel(vorab, Number(sp.get('von')), Number(sp.get('bis'))));
      if (treffer) { senden(treffer); return; }
    }
    const g = await lade(q);
    const frames = g.daten.length / 2;
    const von = sp.has('von') ? Number(sp.get('von')) : 0, bis = sp.has('bis') ? Number(sp.get('bis')) : frames;
    const r = pruefeBereich({ von, bis }, frames);
    const sha = g.sha256 ?? crypto.createHash('sha256').update(Buffer.from(g.daten.buffer, g.daten.byteOffset, g.daten.byteLength)).digest('hex');
    const key = schluessel(sha, r.von, r.bis);
    let roh = spektrumCache.get(key);
    if (!roh) {
      roh = spektrumBytes(spektrum(g.daten, r, breite, hoehe));
      spektrumCache.set(key, roh);
      if (spektrumCache.size > 16) spektrumCache.delete(spektrumCache.keys().next().value as string);
    }
    senden(roh);
  };

  // ---- batch ----
  const dienst = new BatchDienst();
  const AUDIO_ENDUNGEN = new Set(['.wav', '.flac', '.mp3', '.ogg', '.opus', '.m4a', '.aif', '.aiff']);
  /** The folder a batch writes to: absolute, no `..`, inside the allowed roots (the nearest existing folder is checked, the rest is created). */
  const zielOrdner = (x: unknown): string => {
    if (typeof x !== 'string' || !path.isAbsolute(x) || x.split('/').includes('..')) throw arg('ziel_ordner: an absolute folder path without .. expected');
    let vorhanden = path.resolve(x);
    const rest: string[] = [];
    while (!fs.existsSync(vorhanden)) { rest.unshift(path.basename(vorhanden)); const eltern = path.dirname(vorhanden); if (eltern === vorhanden) break; vorhanden = eltern; }
    let real: string;
    try { real = loeseAuf(vorhanden, (opt.erlaubt ?? erlaubteWurzeln)()); } catch (e) {
      if (e instanceof ImportFehler) throw new WaveFehler(403, 'pfad_ausserhalb', `${x} is not inside the home folder, /media or /mnt (hidden folders are never written)`);
      throw e;
    }
    if (!fs.statSync(real).isDirectory()) throw arg(`ziel_ordner: ${real} is a file`);
    if (rest.some((t) => t.startsWith('.'))) throw new WaveFehler(403, 'pfad_ausserhalb', 'hidden folders are never written');
    return path.join(real, ...rest);
  };
  const globRegex = (m: string): RegExp => new RegExp(`^${m.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  /** The sources of a batch as `{name, lies}` (reading is lazy: a file whose output exists is never decoded). */
  const batchEingaenge = (quellen: unknown): { name: string; lies: () => Promise<BatchEingang> }[] => {
    let liste: Koerper[];
    if (Array.isArray(quellen)) liste = quellen as Koerper[];
    else if (typeof quellen === 'object' && quellen !== null) {
      const o = quellen as Koerper;
      nurSchluessel(o, 'ordner', 'muster');
      let real: string;
      try { real = loeseAuf(o.ordner, (opt.erlaubt ?? erlaubteWurzeln)()); } catch (e) {
        if (!(e instanceof ImportFehler)) throw e;
        if (e.grund === 'argument_ungueltig') throw arg('quellen.ordner: an absolute folder path expected');
        if (e.grund === 'pfad_fehlt') throw new WaveFehler(404, 'pfad_fehlt', `${String(o.ordner)} does not exist`);
        throw new WaveFehler(403, 'pfad_ausserhalb', `${String(o.ordner)} is not inside the home folder, /media or /mnt`);
      }
      if (!fs.statSync(real).isDirectory()) throw new WaveFehler(404, 'pfad_fehlt', `${real} is not a folder`);
      if (o.muster !== undefined && (typeof o.muster !== 'string' || o.muster.length > 200)) throw arg('quellen.muster: a pattern like *.wav expected');
      const re = o.muster === undefined ? null : globRegex(o.muster as string);
      liste = fs.readdirSync(real).filter((n) => !n.startsWith('.') && AUDIO_ENDUNGEN.has(path.extname(n).toLowerCase()) && (re === null || re.test(n))).sort()
        .map((n) => ({ pfad: path.join(real, n) }));
    } else throw arg('quellen: a list of sources {clip_id}|{pfad}|{sha} or a folder {ordner, muster?} expected');
    if (liste.length === 0) throw new WaveFehler(422, 'keine_quellen', 'the batch has no source file');
    if (liste.length > BATCH_MAX_QUELLEN) throw new WaveFehler(422, 'zu_viele_quellen', `at most ${BATCH_MAX_QUELLEN} sources per batch, got ${liste.length}`);
    return liste.map((q, i) => {
      if (typeof q !== 'object' || q === null || Array.isArray(q)) throw arg(`quellen[${i}]: {clip_id} or {pfad} or {sha} expected`);
      const wie = q.clip_id !== undefined ? 'clip' : q.sha !== undefined ? 'sha' : 'pfad';
      const name = String(q.clip_id ?? q.sha ?? q.pfad ?? '').slice(-80);
      return { name: wie === 'pfad' ? path.basename(String(q.pfad)) : wie === 'sha' ? String(q.sha).slice(0, 12) : String(q.clip_id), lies: async (): Promise<BatchEingang> => {
        if (name === '') throw arg(`quellen[${i}]: empty`);
        if (wie === 'pfad') {                                          // the key is the hash of the file bytes: known without decoding
          let real: string;
          try { real = loeseAuf(q.pfad, (opt.erlaubt ?? erlaubteWurzeln)()); } catch (e) {
            if (!(e instanceof ImportFehler)) throw e;
            throw e.grund === 'pfad_fehlt' ? new WaveFehler(404, 'pfad_fehlt', `${String(q.pfad)} does not exist`) : new WaveFehler(403, 'pfad_ausserhalb', `${String(q.pfad)} is not inside the home folder, /media or /mnt`);
          }
          const sha = await sha256Datei(real);
          return { name: path.basename(real, path.extname(real)), sha, lade: async () => (await lade({ pfad: real })).daten };
        }
        const g = await lade({ [wie === 'clip' ? 'clip_id' : 'sha']: wie === 'clip' ? q.clip_id : q.sha });
        return { name: g.name, sha: g.sha256!, lade: async () => g.daten };
      } };
    });
  };
  const batchStart = async (d: Koerper, quelle: 'andreas' | 'cypher'): Promise<Antwort> => {
    nurSchluessel(d, 'quellen', 'ops', 'ziel_ordner', 'format');
    schreibGuard(quelle);
    const ops = pruefeBatchOps(d.ops);
    const format = (d.format ?? 'wav24') as BatchFormat;
    if (format !== 'wav24' && format !== 'wavf32') throw arg('format: wav24 or wavf32 expected');
    const ziel = zielOrdner(d.ziel_ordner), eingaenge = batchEingaenge(d.quellen);
    await fs.promises.mkdir(ziel, { recursive: true });
    const s = dienst.start({ eingaenge, ops, ziel_ordner: ziel, format, parallel: Math.max(1, Math.min(4, os.availableParallelism() - 2)) });
    return { code: 202, j: { batch: s.id, gesamt: s.gesamt, ziel_ordner: ziel, text: `batch ${s.id} started: ${s.gesamt} file(s), ${ops.length} op(s), into ${ziel}; read the progress with GET /wave/batch/${s.id}` } };
  };
  const batchStand = (id: string): Antwort => {
    const s = dienst.stand(id);
    if (!s) throw new WaveFehler(404, 'batch_unbekannt', `no batch ${id}`);
    return { code: 200, j: { ...s, text: `batch ${s.id}: ${s.status}, ${s.fertig} of ${s.gesamt} done${s.uebersprungen ? ` (${s.uebersprungen} skipped: the output existed)` : ''}${s.fehler.length ? `, ${s.fehler.length} failed` : ''}` } };
  };

  const antworte = async (a: http.ServerResponse, f: () => Antwort | Promise<Antwort>): Promise<void> => {
    let x: Antwort;
    try { x = await f(); } catch (e) {
      if (e instanceof WaveFehler) x = { code: e.code, j: { fehler: e.grund, text: e.text } };
      else if (e instanceof SchnittFehler) x = { code: e.code, j: { fehler: e.grund, text: e.text } };
      else x = alsAntwort(e, ctx);
    }
    json(a, x.code, x.j);
  };
  const schreib = (pfad: string, f: (d: Koerper, quelle: 'andreas' | 'cypher') => Promise<Antwort>): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost',
    handler: async (q, a) => {
      const quelle = ctx.quelle();                                     // read at the start of the request
      await antworte(a, async () => f(await leseKoerper(q), quelle));
    } });
  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/wave/lies', schutz: 'offen', handler: (_q, a, url) => antworte(a, () => lies(url)) },
    { methode: 'GET', pfad: '/wave/vorhoer', schutz: 'offen', handler: async (_q, a, url) => {
      try { await vorhoer(url, a); } catch (e) {
        const x = e instanceof WaveFehler ? { code: e.code, j: { fehler: e.grund, text: e.text } } : alsAntwort(e, ctx);
        json(a, x.code, x.j);
      }
    } },
    { methode: 'GET', pfad: '/wave/spitzen', schutz: 'offen', handler: (_q, a, url) => antworte(a, () => spitzen(url)) },
    { methode: 'GET', pfad: '/wave/nulldurchgang', schutz: 'offen', handler: (_q, a, url) => antworte(a, () => nulldurchgaenge(url)) },
    { methode: 'GET', pfad: '/wave/spektrum', schutz: 'offen', handler: async (_q, a, url) => {
      try { await spektrumAntwort(url, a); } catch (e) {
        const x = e instanceof WaveFehler ? { code: e.code, j: { fehler: e.grund, text: e.text } } : alsAntwort(e, ctx);
        json(a, x.code, x.j);
      }
    } },
    { methode: 'GET', pfad: (p) => p.startsWith('/wave/batch/'), schutz: 'offen', handler: (_q, a, url) => antworte(a, () => batchStand(decodeURIComponent(url.pathname.slice('/wave/batch/'.length)))) },
    schreib('/wave/batch', batchStart),
    schreib('/wave/anwenden', anwenden),
    schreib('/wave/bereich_clip', bereichClip),
    schreib('/wave/bereich_kit', bereichKit),
    schreib('/wave/marker', markerRoute),                              // may start the one transcript run (GPU): a POST, never a link that a page can be made to follow
    schreib('/wave/scheiben', async (d) => scheibenRoute(d)),
    schreib('/wave/stotter', stotterRoute),
    { ...schreib('/wave/riser', riserRoute),
      nurAgent: 'Absicht: the agent renders the riser of a word range into a production clip (hand tool riser); the wave editor shows the clip' },
    { methode: 'GET', pfad: '/wave/huelle', schutz: 'offen', handler: (_q, a, url) => antworte(a, () => huelle(url)) },
  ];
  return { name: 'wave', routen };
}
