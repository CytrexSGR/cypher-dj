// Riser-Sampler area: a half of the loop player (four tracks) in riser layout plays voice slices as pads; the riser of a pad is rendered from its word and starts exactly its length
// before the quantised word (spec docs/superpowers/specs/2026-12-19-riser-sampler.md, interface text docs/architecture/INTERFACES.md section 20.50).
// The block is addressed as {track} (any of its tracks: 1..4 are the first half, 5..8 the second) or as {haelfte: 1|2}; `deck` is refused. Every route
// below takes `haelfte` where it shows {track}.
//   POST /riser/laden {track, quelle: {clip_id | pfad | sha}, scheiben: [{von, bis, name?}] (1..16, pad = index + 1), einstellung?}
//        -> {ok, pads: [{pad, name, frames, riser: 'rendert' | 'keiner'}]} at once; each slice (frames of the source) becomes the word cell of its pad, a
//        one-shot cell, in ONE command list (one undo step); the settings go to `riser/riser.json` of the live project. The risers render behind the answer
//        (RiserWarteschlange) and land as the one-shot cells two tracks to the right in ONE more command list (label `riser render`).
//   POST /riser/einstellen {track, ...settings}  partial update of the settings, every pad is rendered again (400 ms after the last change)
//   POST /riser/rendern {track}                 renders the stale and the failed pads again (a tempo change makes tempo-bound risers `veraltet`)
//   GET  /riser/stand?track=                    -> {ok, einstellung, panel, text, farbe, pads: [{pad, name, riser, laenge_s, laenge_beats}],
//                                                 rendert, fehler: [{pad, grund}]}
//        `panel` is the described riser panel (riser/panel.json, schema vox_riser), `text` the words of each setting
//        ("2.33 s", "8 × 1/16", option labels), `farbe` the RGB 0..127 colour of the box family (the page paints the RISER bar with it)
//   POST /riser/spielen {track, pad: 1..16}
//        -> {ok, wort_ab, riser_ab, riser: 'voll' | 'spaet' | 'zu_spaet' | 'keiner' | 'abgelehnt' | 'rendert' | 'fehler', einstieg_s, riser_grund?}
// Refusals are {ok: false, grund, text} as in the loop deck area: 409 for a state (kein_loopdeck, kein_riser, zelle_leer, keine_uhr, ki_gestoppt),
// 400 for a malformed request. A missing render program (`hall_render_fehlt`, `graph_render_fehlt`) is the state `fehler` of the pads in the answer of
// `stand`, never a refusal of `laden`. Nothing here talks to the core except the two cell starts of a press, and those go through the
// loop player area (`spurStartenAb`), so the core, the receipts and the refusals are the player's.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import type { BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { alsAntwort, leseKoerper, type ProjZugang } from '../proj/area.ts';
import { ProjFehler } from '../proj/session.ts';
import { fuehreListeAus } from '../../project/commands.ts';
import { normierePlatz } from '../../project/live.ts';
import { LOOPDECK_LABEL } from '../../project/commands_loopdeck.ts';
import { wavKopf } from '../../project/recording.ts';
import { ImportFehler, erlaubteWurzeln, loeseAuf, type Wurzel } from '../../importe.ts';
import {
  sucheClip, istHalten, LOOP_FARBEN, LOOP_MAX_FRAMES, LOOP_RASTER_BEATS, type Projekt, type Spur,
} from '../../project/model.ts';
import { dekodiereDateiAsync } from '../../sampler/file.ts';
import { leseWavStereo } from '../../wave/programme.ts';
import { EDIT_MAX_FRAMES, SR, WaveFehler } from '../../wave/model.ts';
import { ladeAudioSha } from '../../wave/render.ts';
import { HALF_TRACKS, halfOf, halfTracks } from '../live/loop_address.ts';
import { playerOf } from '../live/loop_view.ts';
import { AUDIO_BUDGET_BYTES, LoopFehler, loopdeckBereichVon, type LoopdeckBereich } from '../live/loopdeck.ts';
import { KeineUhrFehler } from '../live/loopdeck_bar.ts';
import { RISER_MIN_FRAMES, RISER_SCHLUESSEL, RISER_SR, RISER_VORGABE, RiserFehler, pruefeEinstellung, type RiserEinstellung } from '../../riser/model.ts';
import { rendereRiser } from '../../riser/render.ts';
import { fruehestensBeat, riserZeitplan } from '../../riser/zeitplan.ts';
import { riserPanel, riserTexte } from '../../riser/panel.ts';
import { schemaIndex } from '../learn/box_farbe.ts';
import {
  RISER_PADS, RiserWarteschlange, leseRiser, padZelle, riserSchluessel, riserZelle, schreibeRiser, wavFrames,
  type PadEintrag, type PadNr, type RiserAuftrag, type RiserDatei, type RiserDeck, type RiserErgebnis, type RiserWav,
} from '../../riser/storage.ts';

type Quelle = 'andreas' | 'cypher';
type Antwort = { code: number; j: unknown };
type Koerper = Record<string, unknown>;
type Offen = NonNullable<ReturnType<ProjZugang['offen']>>;
type Bezug = { ordner: string; platz: 1 | 2; quelle: Quelle };   // what a queued batch needs to find its project again
const RENDER_LABEL = 'riser render';

export interface RiserOptionen {
  loopdeck?: LoopdeckBereich;                              // absent: the loop deck area of the same project access (server.ts melds loopdeck first)
  erlaubt?: () => Wurzel[];                                // the folders a file source may lie in (default erlaubteWurzeln(); tests hand their own)
  dekodiere?: (pfad: string) => Promise<Float32Array>;     // test hook: the decoder of a file source
  rendere?: (wort: Float32Array, e: RiserEinstellung, bpm: number) => Promise<Float32Array | null>;   // test hook: the render of a riser (default rendereRiser)
  ruheMs?: number;                                         // test hook: the quiet time before a render batch starts (default 400)
}

const TEXTE: Record<string, string> = {
  kein_loopdeck: 'No loop player: no live container is open.', zelle_leer: 'That pad is empty.', keine_uhr: 'No core clock yet.', ki_gestoppt: 'Stop Cypher is on.',
  argument_ungueltig: 'Invalid argument.', argument_unbekannt: 'Unknown argument.', zu_lang: 'A cell holds at most 60 s of audio.',
  audio_budget: 'The distinct audio of the live project would exceed 512 MiB.', riser_defekt: 'The riser file of the project is damaged.',
  kein_riser: 'Those tracks hold no riser pads: load voice slices with POST /riser/laden first.',
};
const ungueltig = (text: string): never => { throw new RiserFehler(400, 'argument_ungueltig', text); };
function nurFelder(d: Koerper, erlaubt: readonly string[]): void {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new RiserFehler(400, 'argument_unbekannt', `Unknown argument: ${k}`);
}
function ganz(d: Koerper, k: string, von: number, bis: number): number {
  const v = d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < von || v > bis) return ungueltig(`${k}: integer ${von}..${bis} expected`);
  return v;
}
const dateiTeil = (s: string): string => s.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'pad';
/** The value of a one-shot cell of a word or a riser: the colour follows the position, the file is the `pfad_hinweis`. */
const riserZellenwert = (x: { sha256: string; hinweis: string }, name: string, spur: number, zelle: number): unknown => ({
  name, farbe: ((spur - 1) * 4 + (zelle - 1)) % LOOP_FARBEN, art: 'einmal', sha256: x.sha256, gain_db: 0, pfad_hinweis: x.hinweis,
});

/** The first track of a half of the player (the block of a key of `decks` in the sidecar). */
const firstTrack = (half: number): number => (half - 1) * HALF_TRACKS + 1;
/** The group and the four tracks of a half, or null without the player. */
function blockOf(p: Projekt, half: 1 | 2): { group: NonNullable<ReturnType<typeof playerOf>>['group']; tracks: Spur[] } | null {
  const x = playerOf(p);
  return x ? { group: x.group, tracks: halfTracks(half).map((n) => x.tracks[n - 1]) } : null;
}

export class RiserBereich {
  readonly name = 'riser';
  private readonly ctx: BereichKontext;
  private readonly zugang: ProjZugang;
  private readonly o: RiserOptionen;
  private readonly queue: RiserWarteschlange<Bezug>;
  private readonly riserKette = new Map<string, number>();   // riser track -> the word beat of the riser that was sent last (pending or running until then)
  constructor(ctx: BereichKontext, zugang: ProjZugang, o: RiserOptionen = {}) {
    this.ctx = ctx; this.zugang = zugang; this.o = o;
    this.queue = new RiserWarteschlange<Bezug>({
      rendere: (wort, e, bpm) => (this.o.rendere ?? rendereRiser)(wort, e, bpm),
      vorhanden: (schluessel, b) => this.cacheDatei(schluessel, b),
      schreibe: (schluessel, daten, b) => this.schreibeCache(schluessel, daten, b),
      uebernehmen: (_deck, ergebnisse, b) => this.uebernehmen(ergebnisse, b),
      geaendert: (_deck, stand, b) => this.ctx.verteile({ a: 'riser', f: { track: firstTrack(b.platz), haelfte: b.platz, rendert: stand.rendert } }),
    }, { ruheMs: o.ruheMs });
  }

  private get deckBereich(): LoopdeckBereich {
    const b = this.o.loopdeck ?? loopdeckBereichVon(this.zugang);
    if (!b) throw new Error('riser: the loop player area must be melded first');
    return b;
  }

  /** The audio of a request: the decoded source of a clip, a decoded sha or a file (`pfad`). */
  private async liesQuelle(q: unknown): Promise<{ daten: Float32Array; name: string; sha256: string }> {
    if (q === null || typeof q !== 'object' || Array.isArray(q)) return ungueltig('quelle: {clip_id}, {pfad} or {sha} expected');
    const d = q as Koerper;
    nurFelder(d, ['clip_id', 'pfad', 'sha']);
    if (Object.keys(d).length !== 1) return ungueltig('quelle: give exactly one of clip_id, pfad or sha');
    const arbeit = this.zugang.arbeitsordner();
    if (d.clip_id !== undefined) {
      const p = this.zugang.offen()?.projekt;
      const g = typeof d.clip_id === 'string' && p ? sucheClip(p, d.clip_id) : undefined;
      if (!g) throw new ProjFehler(404, 'clip_unbekannt', { text: `${String(d.clip_id)}: no such clip` });
      if (g.clip.art !== 'audio') throw new WaveFehler(422, 'kein_audio', `${g.clip.id} is not an audio clip`);
      return { daten: await ladeAudioSha(g.clip.quelle.sha256, arbeit), name: g.clip.name, sha256: g.clip.quelle.sha256 };
    }
    if (d.sha !== undefined) {
      if (typeof d.sha !== 'string') return ungueltig('sha: a sha256 expected');
      return { daten: await ladeAudioSha(d.sha, arbeit), name: d.sha.slice(0, 12), sha256: d.sha };
    }
    let real: string;
    try { real = loeseAuf(d.pfad, (this.o.erlaubt ?? erlaubteWurzeln)()); } catch (e) {
      if (!(e instanceof ImportFehler)) throw e;
      if (e.grund === 'argument_ungueltig') return ungueltig('pfad: an absolute file path expected');
      if (e.grund === 'pfad_fehlt') throw new WaveFehler(404, 'pfad_fehlt', `${String(d.pfad)} does not exist`);
      throw new WaveFehler(403, 'pfad_ausserhalb', `${String(d.pfad)} is not inside the home folder, /media or /mnt (hidden folders are never read)`);
    }
    if (!fs.statSync(real).isFile()) throw new WaveFehler(404, 'pfad_fehlt', `${real} is not a file`);
    const daten = await (this.o.dekodiere ?? ((f: string) => dekodiereDateiAsync(f, EDIT_MAX_FRAMES / SR)))(real);
    if (daten.length === 0) throw new WaveFehler(422, 'format_falsch', `${path.basename(real)} holds no audio`);
    const wav = Buffer.concat([wavKopf(daten.length / 2), Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength)]);
    return { daten, name: path.basename(real, path.extname(real)), sha256: crypto.createHash('sha256').update(wav).digest('hex') };
  }

  // ---- shared pieces --------------------------------------------------------------------------------------------------------------------------

  /** The tempo a riser is rendered for and compared with: the core clock, else the project tempo. */
  private tempoJetzt(o: Offen): number { return this.deckBereich.uhrJetzt()?.bpm ?? (o.projekt.tempo_bpm || 120); }
  private deckSchluessel(o: Offen, platz: number): string { return `${o.ordner}#${platz}`; }
  private bezug(o: Offen, platz: 1 | 2, quelle: Quelle): Bezug { return { ordner: o.ordner, platz, quelle }; }

  /** The sidecar entry of a deck: `kein_riser` (409) when the project holds no riser pads on it. */
  private riserDeck(platz: number): { o: Offen; datei: RiserDatei; de: RiserDeck } {
    const o = this.zugang.offen();
    const datei = o ? leseRiser(o.ordner) : null, de = datei?.decks[String(platz)];
    if (!o || !datei || !de || Object.keys(de.pads).length === 0) throw new RiserFehler(409, 'kein_riser', TEXTE.kein_riser);
    return { o, datei, de };
  }

  /** The render jobs of `pads` of a deck: a pad whose word cell is empty or no longer the word of the sidecar, or a slice under 20 ms, has none. */
  private auftraege(o: Offen, platz: 1 | 2, de: RiserDeck, pads: PadNr[], bpm: number): RiserAuftrag[] {
    const block = blockOf(o.projekt, platz);
    if (!block) return [];
    const spuren = block.tracks, aus: RiserAuftrag[] = [];
    for (const pad of pads) {
      const e = de.pads[String(pad)], wz = padZelle(pad), z = spuren[wz.spur - 1]?.zellen?.[wz.zelle - 1];
      if (!e || e.bis - e.von < RISER_MIN_FRAMES || !z || istHalten(z) || !z.pfad_hinweis || z.sha256 !== e.wort_sha) continue;
      const datei = path.join(o.ordner, z.pfad_hinweis);
      aus.push({ pad, wortSha: e.wort_sha, wort: () => leseWavStereo(fs.readFileSync(datei)), einstellung: de.einstellung, bpm });
    }
    return aus;
  }

  /**
   * What the cells of a pad really hold, which is what plays. The sidecar is no part of the undo history, the cells are: after an undo or a redo,
   * or when a cell was replaced on the loop deck page, the two differ. `wortPasst`: the word cell is the word of the entry. `passt`: the riser cell is
   * the riser of the entry. `frames`: the length of the riser in the cell (the sidecar's when it is its riser, else read from the file of the cell);
   * null without a usable one-shot.
   */
  private zellenLage(o: Offen, spuren: Spur[], pad: PadNr, e: PadEintrag): { wortPasst: boolean; passt: boolean; frames: number | null } {
    const wz = padZelle(pad), rz = riserZelle(pad), w = spuren[wz.spur - 1]?.zellen?.[wz.zelle - 1], r = spuren[rz.spur - 1]?.zellen?.[rz.zelle - 1];
    const wortPasst = !!w && !istHalten(w) && w.sha256 === e.wort_sha;
    if (e.riser_sha === undefined) return { wortPasst, passt: true, frames: null };
    if (!r || istHalten(r)) return { wortPasst, passt: false, frames: null };
    if (r.sha256 === e.riser_sha && e.riser_frames !== undefined) return { wortPasst, passt: true, frames: e.riser_frames };
    const frames = r.art === 'einmal' && r.pfad_hinweis ? wavFrames(path.join(o.ordner, r.pfad_hinweis)) : null;
    return { wortPasst, passt: false, frames };
  }

  /** The state of every pad of a deck that still has its word: bereit, rendert, veraltet (bpm-bound at another tempo, other settings, or a riser cell
   *  that is not the riser of the sidecar), keiner, fehler. `frames` is the length of the riser that is in the cell. */
  private padLagen(o: Offen, platz: 1 | 2, de: RiserDeck): { pad: PadNr; e: PadEintrag; lage: string; frames: number | null; wortPasst: boolean }[] {
    const bpm = this.tempoJetzt(o), key = this.deckSchluessel(o, platz);
    const spuren = blockOf(o.projekt, platz)?.tracks ?? [], anTempo = de.einstellung.art === 'echo' || de.einstellung.bewegung;
    const aus: { pad: PadNr; e: PadEintrag; lage: string; frames: number | null; wortPasst: boolean }[] = [];
    for (const pad of Object.keys(de.pads).map(Number).sort((a, b) => a - b)) {
      const e = de.pads[String(pad)], wz = padZelle(pad);
      if (!spuren[wz.spur - 1]?.zellen?.[wz.zelle - 1]) continue;   // the word is gone (undo, cleared): the pad is no pad
      const q = this.queue.padStand(key, pad), eigenes = e.bpm ?? bpm, z = this.zellenLage(o, spuren, pad, e);
      let lage: string;
      if (q) lage = q.lage;
      else if (e.bis - e.von < RISER_MIN_FRAMES || !z.wortPasst) lage = 'keiner';   // too short, or not the word the sidecar knows: no riser of ours
      else if (!z.passt || e.schluessel !== riserSchluessel(e.wort_sha, de.einstellung, eigenes)
        || (anTempo && Math.abs(eigenes - bpm) > 0.005)) lage = 'veraltet';
      else lage = e.riser_sha ? 'bereit' : 'keiner';
      aus.push({ pad, e, lage, frames: z.wortPasst ? z.frames : null, wortPasst: z.wortPasst });
    }
    return aus;
  }

  // the cache of the queue: the riser WAV of a key lies in `loops/riser-<key>.wav` of the project (a key is the word and the settings, see riserSchluessel)
  private cacheDatei(schluessel: string, b: Bezug): RiserWav | null {
    const hinweis = `loops/riser-${schluessel}.wav`;
    let roh: Buffer;
    try { roh = fs.readFileSync(path.join(b.ordner, hinweis)); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    if (roh.length < 58 || (roh.length - 58) % 8 !== 0 || roh.toString('latin1', 0, 4) !== 'RIFF') return null;   // damaged: rendered and written again
    return { sha256: crypto.createHash('sha256').update(roh).digest('hex'), frames: (roh.length - 58) / 8, hinweis };
  }
  private schreibeCache(schluessel: string, daten: Float32Array, b: Bezug): RiserWav {
    const hinweis = `loops/riser-${schluessel}.wav`, abs = path.join(b.ordner, hinweis), teil = `${abs}.${process.pid}.teil`;
    const wav = Buffer.concat([wavKopf(daten.length / 2), Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength)]);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(teil, wav);
    fs.renameSync(teil, abs);
    return { sha256: crypto.createHash('sha256').update(wav).digest('hex'), frames: daten.length / 2, hinweis };
  }

  /** The commit of one batch: the changed riser cells of the finished pads in ONE command list (one undo step), then the sidecar. */
  private async uebernehmen(ergebnisse: RiserErgebnis[], b: Bezug): Promise<void> {
    const ld = this.deckBereich;
    ld.riegel(b.quelle);
    const o = this.zugang.offen();
    if (!o || o.ordner !== b.ordner || !o.projekt.live) {
      throw new LoopFehler(409, 'projekt_gewechselt', 'The live container changed while the risers were rendered.');
    }
    const block = blockOf(o.projekt, b.platz), vorher = leseRiser(o.ordner), de = vorher.decks[String(b.platz)];
    if (!block || !de) throw new LoopFehler(409, 'kein_loopdeck', TEXTE.kein_loopdeck);
    // a result counts only when the pad still holds that word and the settings of the sidecar are still those it was rendered for
    const gut = ergebnisse.filter((r) => {
      const e = de.pads[String(r.pad)];
      return e !== undefined && e.wort_sha === r.wortSha && riserSchluessel(e.wort_sha, de.einstellung, r.bpm) === r.schluessel;
    });
    const spuren = block.tracks, befehle: unknown[] = [], neue: { sha256: string; frames: number }[] = [];
    for (const r of gut) {
      const rz = riserZelle(r.pad), jetzt = spuren[rz.spur - 1].zellen?.[rz.zelle - 1];
      if (r.riser === null ? !jetzt : jetzt && !istHalten(jetzt) && jetzt.sha256 === r.riser.sha256) continue;   // the cell is as it should be
      const name = `${de.pads[String(r.pad)].name} riser`.slice(0, 64);
      const zelle = r.riser === null ? null : riserZellenwert(r.riser, name, rz.spur, rz.zelle);
      befehle.push({ befehl: 'zelle_setzen', spur_id: spuren[rz.spur - 1].id, index: rz.zelle, zelle });
      if (r.riser) neue.push({ sha256: r.riser.sha256, frames: r.riser.frames });
    }
    if (befehle.length > 0) {
      const nach = this.probe(o.projekt, befehle, b.quelle);
      if (ld.audioBytes(nach, neue) > AUDIO_BUDGET_BYTES) throw new LoopFehler(409, 'audio_budget', TEXTE.audio_budget);
      await ld.schreibe(befehle, RENDER_LABEL, b.quelle);
    }
    const datei = leseRiser(o.ordner), neu = datei.decks[String(b.platz)];   // re-read: a load may have written the sidecar while the command list went through
    if (!neu) return;
    for (const r of gut) {
      const e = neu.pads[String(r.pad)];
      if (!e || e.wort_sha !== r.wortSha) continue;
      e.schluessel = r.schluessel; e.bpm = r.bpm;
      if (r.riser) { e.riser_sha = r.riser.sha256; e.riser_frames = r.riser.frames; } else { delete e.riser_sha; delete e.riser_frames; }
    }
    schreibeRiser(o.ordner, datei);
  }

  /**
   * The first track of the riser block a learn target `modul/<A-D>/riser/...` means, null when no block holds riser pads. The stored targets keep their
   * text: their letter named the place that held the loop deck, and since the loop player no deck sits on a place. One block with pads answers every
   * letter; with two, A and C mean the first half, B and D the second (decks were placed C first, then D).
   */
  blockFor(letter: string): number | null {
    const slot = normierePlatz(letter), o = this.zugang.offen();
    if (!slot || !o || !playerOf(o.projekt)) return null;
    let datei: RiserDatei;
    try { datei = leseRiser(o.ordner); } catch { return null; }   // a damaged sidecar: no riser block, the learn target does nothing
    const mit = ([1, 2] as const).filter((half) => Object.keys(datei.decks[String(half)]?.pads ?? {}).length > 0);
    if (mit.length === 0) return null;
    return firstTrack(mit.length === 1 ? mit[0] : slot === 'A' || slot === 'C' ? 1 : 2);
  }

  /** Resolves when no riser render is waiting or running (the tests and the hand tool wait on it). */
  leer(): Promise<void> { return this.queue.leer(); }

  // ---- POST /riser/laden ----------------------------------------------------------------------------------------------------------------------

  laden(d: Koerper, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.ladenSicher(d, quelle)); }
  private async ladenSicher(d: Koerper, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['track', 'haelfte', 'quelle', 'scheiben', 'einstellung']);
    const ld = this.deckBereich;
    ld.riegel(quelle);
    const platz = halfOf(d);
    if (d.einstellung !== undefined && (d.einstellung === null || typeof d.einstellung !== 'object' || Array.isArray(d.einstellung))) {
      ungueltig('einstellung: an object expected');
    }
    const einstellung: RiserEinstellung = pruefeEinstellung({ ...RISER_VORGABE, ...(d.einstellung === undefined ? {} : (d.einstellung as object)) });
    if (!Array.isArray(d.scheiben) || d.scheiben.length < 1 || d.scheiben.length > RISER_PADS) {
      return ungueltig(`scheiben: 1..${RISER_PADS} slices {von, bis, name?} expected`);
    }
    const roh = d.scheiben.map((x: unknown): Koerper => {
      if (x === null || typeof x !== 'object' || Array.isArray(x)) return ungueltig('scheiben: {von, bis, name?} expected');
      const sch = x as Koerper;
      nurFelder(sch, ['von', 'bis', 'name']);
      if (sch.name !== undefined && (typeof sch.name !== 'string' || sch.name.trim() === '' || sch.name.length > 56)) {
        ungueltig('name: 1..56 characters expected');
      }
      return sch;
    });
    await ld.container(quelle);
    const q = await this.liesQuelle(d.quelle);
    const frames = q.daten.length / 2;
    const scheiben = roh.map((sch, i) => {
      const von = ganz(sch, 'von', 0, frames - 1), bis = ganz(sch, 'bis', von + 1, frames);
      if (bis - von > LOOP_MAX_FRAMES) throw new LoopFehler(409, 'zu_lang', TEXTE.zu_lang);
      return { pad: i + 1, von, bis, name: ((sch.name as string | undefined) ?? (roh.length > 1 ? `${q.name} ${i + 1}` : q.name)).slice(0, 56) };
    });
    const vorher = this.zugang.offen()!;
    const alt = leseRiser(vorher.ordner);   // a damaged sidecar refuses before any file or cell is written
    const nr = this.zugang.naechsteNummer(), loops = path.join(vorher.ordner, 'loops');
    const dateien: { abs: string; sha256: string; frames: number }[] = [];
    try {
      const woerter = scheiben.map((s) => {
        const daten = q.daten.slice(2 * s.von, 2 * s.bis);
        const wav = Buffer.concat([wavKopf(daten.length / 2), Buffer.from(daten.buffer, daten.byteOffset, daten.byteLength)]);
        const hinweis = `loops/${nr}-L${platz}-wort-${s.pad}-${dateiTeil(q.name)}.wav`, abs = path.join(vorher.ordner, hinweis);
        fs.mkdirSync(loops, { recursive: true });
        fs.writeFileSync(abs, wav, { flag: 'wx' });
        const sha256 = crypto.createHash('sha256').update(wav).digest('hex');
        dateien.push({ abs, sha256, frames: daten.length / 2 });
        return { ...s, sha256, hinweis, frames: daten.length / 2 };
      });
      const o = this.zugang.offen();
      if (!o || o.slug !== vorher.slug || !o.projekt.live) {
        throw new LoopFehler(409, 'projekt_gewechselt', 'The live container changed while the words were written.');
      }
      const befehle: unknown[] = [];
      const block = blockOf(o.projekt, platz);
      if (!block) throw new LoopFehler(409, 'kein_loopdeck', TEXTE.kein_loopdeck);
      const spuren = block.tracks;
      const leere = (spur: number, zelle: number): void => {   // a cell that holds something is emptied (the riser of an old word, the pads of an old load)
        if (spuren[spur - 1].zellen?.[zelle - 1]) befehle.push({ befehl: 'zelle_setzen', spur_id: spuren[spur - 1].id, index: zelle, zelle: null });
      };
      for (const w of woerter) {
        const wz = padZelle(w.pad), rz = riserZelle(w.pad);
        befehle.push({ befehl: 'zelle_setzen', spur_id: spuren[wz.spur - 1].id, index: wz.zelle, zelle: riserZellenwert(w, w.name, wz.spur, wz.zelle) });
        leere(rz.spur, rz.zelle);
      }
      for (const n of Object.keys(alt.decks[String(platz)]?.pads ?? {}).map(Number)) {
        if (n <= woerter.length) continue;
        const wz = padZelle(n), rz = riserZelle(n);
        leere(wz.spur, wz.zelle); leere(rz.spur, rz.zelle);
      }
      const nach = this.probe(o.projekt, befehle, quelle);
      if (ld.audioBytes(nach, dateien.map((x) => ({ sha256: x.sha256, frames: x.frames }))) > AUDIO_BUDGET_BYTES) {
        throw new LoopFehler(409, 'audio_budget', TEXTE.audio_budget);
      }
      await ld.schreibe(befehle, LOOPDECK_LABEL.zelle_setzen, quelle);
      const datei = leseRiser(vorher.ordner);
      const pads: { [pad: string]: PadEintrag } = {};
      for (const w of woerter) pads[String(w.pad)] = { name: w.name, quelle_sha: q.sha256, von: w.von, bis: w.bis, wort_sha: w.sha256 };
      datei.decks[String(platz)] = { einstellung, pads };
      schreibeRiser(vorher.ordner, datei);
      const nun = this.zugang.offen()!, de = datei.decks[String(platz)];
      const jobs = this.auftraege(nun, platz, de, woerter.map((w) => w.pad), this.tempoJetzt(nun));
      this.queue.stelle(this.deckSchluessel(nun, platz), jobs, { sofort: true, neu: true, bezug: this.bezug(nun, platz, quelle) });
      const mit = new Set(jobs.map((j) => j.pad));
      const pads2 = woerter.map((w) => ({ pad: w.pad, name: w.name, frames: w.frames, riser: mit.has(w.pad) ? 'rendert' : 'keiner' }));
      return { code: 200, j: { ok: true, pads: pads2 } };
    } catch (e) {
      for (const x of dateien) fs.rmSync(x.abs, { force: true });
      throw e;
    }
  }
  private probe(von: Projekt, b: unknown[], quelle: Quelle): Projekt {
    try { return fuehreListeAus(von, b, { quelle }).projekt; } catch (e) { throw this.deckBereich.fehlerVon(e); }
  }

  // ---- POST /riser/einstellen, POST /riser/rendern, GET /riser/stand -----------------------------------------------------------------------------

  einstellen(d: Koerper, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.einstellenSicher(d, quelle)); }
  private async einstellenSicher(d: Koerper, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['track', 'haelfte', ...RISER_SCHLUESSEL]);
    this.deckBereich.riegel(quelle);
    const platz = halfOf(d);
    const { o, datei, de } = this.riserDeck(platz);
    const teil: Koerper = { ...d };
    delete teil.haelfte;
    delete teil.track;
    de.einstellung = pruefeEinstellung({ ...de.einstellung, ...teil });
    schreibeRiser(o.ordner, datei);
    // every pad is rendered again for the new settings, behind the quiet time; what an older setting rendered before comes out of loops/ again
    const jobs = this.auftraege(o, platz, de, Object.keys(de.pads).map(Number), this.tempoJetzt(o));
    const key = this.deckSchluessel(o, platz);
    this.queue.stelle(key, jobs, { bezug: this.bezug(o, platz, quelle) });
    return { code: 200, j: { ok: true, einstellung: de.einstellung, rendert: this.queue.stand(key).rendert } };
  }

  rendern(d: Koerper, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.rendernSicher(d, quelle)); }
  private async rendernSicher(d: Koerper, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['track', 'haelfte']);
    this.deckBereich.riegel(quelle);
    const platz = halfOf(d);
    const { o, de } = this.riserDeck(platz), key = this.deckSchluessel(o, platz);
    // the stale pads, the failed ones and those still waiting (a new batch replaces the old one)
    const pads = this.padLagen(o, platz, de).filter((x) => x.lage === 'veraltet' || x.lage === 'fehler' || x.lage === 'rendert').map((x) => x.pad);
    const jobs = this.auftraege(o, platz, de, pads, this.tempoJetzt(o));
    if (jobs.length > 0) this.queue.stelle(key, jobs, { sofort: true, bezug: this.bezug(o, platz, quelle) });
    return { code: 200, j: { ok: true, rendert: this.queue.stand(key).rendert } };
  }

  stand(d: Koerper): Promise<Antwort> { return this.antwort(async () => this.standSicher(d)); }
  private standSicher(d: Koerper): Antwort {
    nurFelder(d, ['track', 'haelfte']);
    const platz = halfOf(d);
    const o = this.zugang.offen(), de = o ? leseRiser(o.ordner).decks[String(platz)] : undefined;
    const farbe = schemaIndex()?.families.vox_riser?.colour ?? null;   // the colour of the box family: the page paints the bar title with it
    const beschreibung = (e: RiserEinstellung) => ({ panel: riserPanel(), text: riserTexte(e), farbe });
    if (!o || !de) return { code: 200, j: { ok: true, einstellung: RISER_VORGABE, ...beschreibung(RISER_VORGABE), pads: [], rendert: 0, fehler: [] } };
    const bpm = this.tempoJetzt(o), q = this.queue.stand(this.deckSchluessel(o, platz));
    // A set loaded over the deck (or every word cell replaced by hand) leaves cells that are none of our words: then the deck holds no riser pads any more
    // and the page hides the bar. One replaced word cell among the others stays a pad ('keiner', plays alone).
    const lagen = this.padLagen(o, platz, de), keinWort = !lagen.some((x) => x.wortPasst);
    const pads = (keinWort ? [] : lagen).map(({ pad, e, lage, frames }) => {
      const laenge_s = frames === null ? null : frames / RISER_SR;
      return { pad, name: e.name, riser: lage, laenge_s, laenge_beats: laenge_s === null ? null : laenge_s * bpm / 60 };
    });
    return { code: 200, j: { ok: true, einstellung: de.einstellung, ...beschreibung(de.einstellung), pads, rendert: q.rendert, fehler: q.fehler } };
  }

  // ---- POST /riser/spielen ----------------------------------------------------------------------------------------------------------------------

  spielen(d: Koerper, quelle: Quelle): Promise<Antwort> { return this.antwort(() => this.spielenSicher(d, quelle)); }
  private async spielenSicher(d: Koerper, quelle: Quelle): Promise<Antwort> {
    nurFelder(d, ['track', 'haelfte', 'pad']);
    const ld = this.deckBereich;
    ld.riegel(quelle);
    const platz = halfOf(d), pad = ganz(d, 'pad', 1, RISER_PADS);
    const o = this.zugang.offen();
    const block = o ? blockOf(o.projekt, platz) : null;
    if (!o || !block) throw new LoopFehler(409, 'kein_loopdeck', TEXTE.kein_loopdeck);
    const spuren: Spur[] = block.tracks;
    const wz = padZelle(pad), rz = riserZelle(pad);
    const wortSpur = spuren[wz.spur - 1], riserSpur = spuren[rz.spur - 1];
    const wz0 = wortSpur?.zellen?.[wz.zelle - 1];
    if (!wortSpur || !wz0 || istHalten(wz0)) throw new LoopFehler(409, 'zelle_leer', TEXTE.zelle_leer);
    ld.startPruefen(wortSpur, wz.zelle);   // the word must be able to start; otherwise nothing is sent, not even the riser
    const { uhr, jetztMs } = ld.uhrStand();
    const eintrag = leseRiser(o.ordner).decks[String(platz)]?.pads[String(pad)];
    // The riser of the pad: its length is that of the cell (the sidecar is no part of the undo history: after an undo it may know another riser than
    // the cell holds). A riser that is rendering or failed, an empty or still-loading cell, or a cell that is not the riser of the pad plays the word alone.
    let sperre: 'rendert' | 'abgelehnt' | 'fehler' | 'keiner' | null = null, sperrGrund = '', riserFrames: number | null = null;
    const ihr = this.queue.padStand(this.deckSchluessel(o, platz), pad);
    if (ihr) { sperre = ihr.lage; sperrGrund = ihr.grund ?? ''; }
    else if (eintrag?.riser_sha !== undefined) {
      const lage = this.zellenLage(o, spuren, pad, eintrag);
      if (!lage.wortPasst) { sperre = 'keiner'; sperrGrund = 'wort_abweichend'; }
      else if (lage.frames === null) { sperre = 'keiner'; sperrGrund = 'riser_abweichend'; }
      else {
        riserFrames = lage.frames;
        try { ld.startPruefen(riserSpur, rz.zelle); } catch (e) {
          if (!(e instanceof LoopFehler)) throw e;
          sperre = e.grund === 'zelle_laedt' ? 'rendert' : 'abgelehnt'; sperrGrund = e.grund;
        }
      }
    }
    let plan;
    try {
      plan = riserZeitplan({ uhr: uhr!, jetztMs, rasterBeats: LOOP_RASTER_BEATS[block.group.loopdeck!.raster], riserFrames: sperre ? null : riserFrames });
    } catch (e) {
      if (e instanceof KeineUhrFehler) throw new LoopFehler(409, 'keine_uhr', TEXTE.keine_uhr);
      throw e;
    }
    // One launch is pending per track in the core and a riser ends on the word it was sent with. A press that sends no riser on a riser track whose
    // riser is still pending or running (its word lies ahead) stops that riser, or it would swell into the word of this press, which replaced its own.
    const kette = `${this.deckSchluessel(o, platz)}#${riserSpur.id}`, frueh = fruehestensBeat(uhr!, jetztMs), vorige = this.riserKette.get(kette);
    const stoppen = plan.riser_ab === null && vorige !== undefined && vorige > frueh + 1e-9;
    // the commands go on the wire in this turn (the sync part of spurStartenAb and spurStoppen), the riser first; then the receipts are awaited
    const pr = plan.riser_ab === null ? null : ld.spurStartenAb(riserSpur, rz.zelle, plan.riser_ab, quelle);
    const ps = stoppen ? ld.spurStoppen([riserSpur], frueh, quelle).catch(() => undefined) : null;
    const pw = ld.spurStartenAb(wortSpur, wz.zelle, plan.wort_ab, quelle);
    const [rw, rr] = await Promise.allSettled([pw, pr ?? Promise.resolve(0), ps ?? Promise.resolve()]);
    if (rw.status === 'rejected') {   // the core refused the word: a riser it took would swell into nothing
      if (rr.status === 'fulfilled' && pr !== null) {
        await ld.spurStoppen([riserSpur], frueh, quelle).catch(() => undefined);
        this.riserKette.delete(kette);
      }
      throw this.deckBereich.fehlerVon(rw.reason);
    }
    let riser: string = sperre ?? plan.riser;
    if (rr.status === 'rejected') {
      const e = this.deckBereich.fehlerVon(rr.reason);
      if (!(e instanceof LoopFehler)) throw e;
      riser = 'abgelehnt'; sperrGrund = e.grund;
    } else if (pr !== null) this.riserKette.set(kette, plan.wort_ab);
    else if (stoppen) this.riserKette.delete(kette);
    return { code: 200, j: { ok: true, wort_ab: plan.wort_ab, riser_ab: plan.riser_ab, riser,
      einstieg_s: plan.einstieg_s, ...(sperrGrund ? { riser_grund: sperrGrund } : {}) } };
  }

  // a refusal of this area is {ok: false, grund, text}; anything else goes the way of the other areas
  private async antwort(f: () => Promise<Antwort>): Promise<Antwort> {
    try { return await f(); } catch (e0) {
      const e = e0 instanceof LoopFehler || e0 instanceof RiserFehler || e0 instanceof WaveFehler ? e0 : this.deckBereich.fehlerVon(e0);
      if (e instanceof LoopFehler || e instanceof RiserFehler || e instanceof WaveFehler) {
        return { code: e.code, j: { ok: false, grund: e.grund, text: e.text } };
      }
      return alsAntwort(e, this.ctx);
    }
  }

  routen(): Route[] {
    const ctx = this.ctx;
    const post = (pfad: string, f: (d: Koerper, q: Quelle) => Promise<Antwort>): Route => ({
      methode: 'POST', pfad, schutz: 'fremdePost', handler: async (q, r: http.ServerResponse) => {
        const quelle = ctx.quelle();   // before the await (pattern of the other live routes)
        const x = await this.antwort(async () => f(await leseKoerper(q), quelle));
        json(r, x.code, x.j);
      } });
    return [
      { ...post('/riser/laden', (d, q) => this.laden(d, q)),
        nurAgent: 'Absicht: the agent cuts a vocal into slices and loads them as riser pads (hand tool riser); the page plays and sets them in the RISER bar' },
      post('/riser/spielen', (d, q) => this.spielen(d, q)),
      post('/riser/einstellen', (d, q) => this.einstellen(d, q)),
      { ...post('/riser/rendern', (d, q) => this.rendern(d, q)),
        nurAgent: 'Absicht: renders stale pads again for the agent after a tempo change; a setting changed in the RISER bar queues the render itself' },
      { methode: 'GET', pfad: '/riser/stand', schutz: 'offen', handler: async (_q, r, url) => {
        const d = Object.fromEntries(['track', 'haelfte'].flatMap((k) => (url.searchParams.has(k) ? [[k, Number(url.searchParams.get(k))]] : [])));
        const x = await this.stand(d);
        json(r, x.code, x.j);
      } },
    ];
  }
}

export function riserBereich(ctx: BereichKontext, zugang: ProjZugang, o: RiserOptionen = {}): RiserBereich { return new RiserBereich(ctx, zugang, o); }
