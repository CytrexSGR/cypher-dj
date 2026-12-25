// Export and loudness helpers of the output area: the error and status table, the answer types, the export paths and ranges, and the mix controls of one
// track, group or return (reglerEinzeln, reglerGruppe, reglerReturn, stummImMix ...). Split from output.ts, which re-exports everything exported here.
import crypto from 'node:crypto';
import { beatsAusSek, hatKarte } from '../../project/tempo_rechnung.ts';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich } from '../../http/router.ts';
import { grundText } from '../../http/reasons.ts';
import {
  alleInserts, MAX_SPUREN, SAMPLERATE, sucheSpur, type Clip, type Freeze, type Gruppe, type Projekt, type Return, type Spur,
} from '../../project/model.ts';
import { externeHoerbare } from '../../project/external.ts';
import { istModulation } from '../../project/envelope.ts';
import type { MidiAusgelassen } from '../../project/export_midi.ts';
import { startKette, type StartLauf } from '../../project/machine_render.ts';
import { nachkommen, vorfahren } from '../../project/routing_rules.ts';
import { StandFehler } from '../../project/state.ts';
import { FreezeFehler, istWirt, pruefeFreezeDatei } from '../../project/freeze.ts';
import {
  pfadVon, pfadVonGruppe, reglerAusProjekt, routingRegler, RenderFehler, schluesselPlan, schluesselReturns, type Abgriff, type Pfad, type
  RenderAntwort, type SchluesselPlan,
} from '../../project/render.ts';
import { pruefeZiel, type Lautheit, type LautheitZiel, type ZielPruefung } from '../../project/loudness.ts';
import { type Abgabe } from '../../project/abgabe.ts';
import { type AnalyseQuelle } from '../../project/sound_contract.ts';
import { MergeFehler } from '../../project/merge.ts';
import { ResampleFehler } from '../../project/resample.ts';
import { type BounceArt } from '../../project/bounce.ts';
import type { AusgabeLauf } from './area.ts';
import { grundCode } from './mapping.ts';
import { ProjFehler } from './session.ts';

const STATUS: Record<string, number> = {
  argument_ungueltig: 400, pfad_fehlt: 404, pfad_ausserhalb: 403, pfad_nicht_lesbar: 403, ordner_nicht_schreibbar: 403,   // export to a chosen folder
  export_bereich: 400, spur_unbekannt: 400, keine_wirtspur: 400, spur_leer: 400, zu_gross: 400,
  kein_projekt: 409, ki_gestoppt: 409, beschaeftigt: 409, transport_laeuft: 409, nicht_geladen: 409, kein_kernstand: 409, deck_laeuft: 409,
  audio_fehlt: 409, veraltet: 409, wirt_fehlt: 409, wirt_fehler: 409, wirt_spiegel_fehler: 409, tempo_karte_nicht_aktiv: 409,
  merge_leer: 409, merge_gruppen: 409, merge_teil_solo: 409, merge_sends: 409, merge_inserts: 409, merge_freeze_noetig: 409, merge_andreas_spur: 409,
  merge_keine_spur_frei: 409, external_not_rendered: 409,
  resample_leer: 409, resample_fehler: 502,                                  // 1.10 slice 7 (T6)
  freeze_fehler: 502, render_fehler: 502, export_host_ausfall: 502, export_luecke: 502,   // plan 1.11 T13
  keine_runde: 404, kandidaten_leer: 400, platz_leer: 409, runde_veraltet: 409, vergleich_steht: 409, kein_stammbaum: 409, spur_still: 409,   // FIND SOUND
  bauweg_unbekannt: 404, station_unbekannt: 404, station_braucht: 409, bauweg_passt_nicht: 409, bauweg_fertig: 409,   // FIND SOUND part 2
  export_leer: 409, keine_arbeitsflaeche: 409,                                // file export (MIDI / per track), show folder
  bounce_nur_audio: 409, bounce_ziel_art: 409, takes_voll: 409, ersetzen_loop: 409, gruppe_unbekannt: 400,   // 1.14 slice 4 (spec D12)
  return_unbekannt: 400, freeze_noetig: 409,                                                      // ANALYZE slice 1
  referenz_unbekannt: 404, quelle_unbekannt: 404, format_falsch: 422, messung_fehler: 502, speichern_fehler: 500,   // ANALYZE slice 2
};

// text: englisch (Spec 6.34)
export class AusgabeFehler extends Error {
  readonly grund: string;
  readonly text: string;
  readonly detail: string;   // a foreign message (a thrown error): the answer carries it as detail, never inside the English text
  constructor(grund: string, text = '', detail = '') { super(text ? `${grund}: ${text}` : grund); this.grund = grund; this.text = text; this.detail = detail; }
}
// Typangabe am Namen: nur so wertet TypeScript einen Aufruf als Ende des Pfads und verengt danach (this.arr, q, e ohne Non-Null-Assertion)
export const fehl: (grund: string, text?: string, detail?: string) => never =
  (grund, text = '', detail = '') => { throw new AusgabeFehler(grund, text, detail); };

/** Refuses a render while a hardware track would sound: its sound only exists on an input. `nur`: only these tracks count. */
export function ohneHardware(p: Projekt, nur?: readonly string[]): void {
  const x = externeHoerbare(p).find((s) => !nur || nur.includes(s.id));
  if (x) {
    fehl('external_not_rendered',
      `track ${x.name} plays the hardware instrument ${x.device}, which cannot be rendered: record it from its input onto an audio track, then mute it`);
  }
}

// ANALYZE: the tracks that sound in the render of these sources (the track and its key sources, the members of a group; a return or the master: every track)
export function analyseBeteiligte(p: Projekt, quellen: AnalyseQuelle[]): Spur[] {
  const aus = new Set<Spur>();
  for (const x of quellen) {
    if (x.art === 'spur') { const s = sucheSpur(p, x.id ?? ''); if (s) { aus.add(s); for (const t of schluesselPlan(p, s).spuren) aus.add(t); } }
    else if (x.art === 'gruppe') {
      const g = (p.gruppen ?? []).find((y) => y.id === x.id);
      if (g) { for (const t of mitgliederVon(p, g)) aus.add(t); for (const t of schluesselPlan(p, pfadVonGruppe(p, g)).spuren) aus.add(t); }
    } else for (const t of p.spuren) aus.add(t);
  }
  return [...aus];
}

// ANALYZE: one source of the request body, {art: 'spur' | 'gruppe' | 'return', id} or {art: 'master'}
export function analyseQuelleLesen(v: unknown, feld: string): AnalyseQuelle {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return fehl('argument_ungueltig', `${feld}: an object {art, id} is required`);
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== 'art' && k !== 'id') fehl('argument_ungueltig', `${feld}: unknown field ${k}`);
  if (o.art === 'master') {
    if (o.id !== undefined) fehl('argument_ungueltig', `${feld}.id: the master has no id`);
    return { art: 'master' };
  }
  if (o.art !== 'spur' && o.art !== 'gruppe' && o.art !== 'return') return fehl('argument_ungueltig',
    `${feld}.art: a track, a group, a return or the master expected`);
  if (typeof o.id !== 'string' || o.id === '') return fehl('argument_ungueltig', `${feld}.id: an id is required`);
  return { art: o.art, id: o.id };
}

// Ein Schritt, den dieser Lauf schon gespeichert hat (Freeze als eigener Undo-Schritt), und die WAV, wenn sie schon steht
export interface Schritt { rev: number; label: string }
// Fix-Runde S3 R1: ein Fehler, nachdem der Lauf schon etwas gespeichert hat. Die Antwort sagt das (nie „nothing was changed“) und nennt die Schritte.
export class LaufFehler extends Error {
  readonly ursache: unknown;
  readonly schritte: Schritt[];
  readonly art: AusgabeLauf['art'];
  readonly datei: string | null;
  constructor(ursache: unknown, schritte: Schritt[], art: AusgabeLauf['art'], datei: string | null) {
    super(`nach ${schritte.map((x) => x.label).join(', ')}: ${(ursache as Error)?.message ?? String(ursache)}`);
    this.ursache = ursache; this.schritte = schritte; this.art = art; this.datei = datei;
  }
  // englisch (Spec 6.34): was gespeichert ist, und beim Export, ob eine Datei steht
  stand(): string {
    const n = this.schritte.map((x) => `${x.label} (rev ${x.rev})`);
    const was = this.schritte.length === 0 ? 'no undo step was saved'
      : this.schritte.length === 1
        ? `${this.schritte[0].label} was saved as its own undo step (rev ${this.schritte[0].rev})`
        : `${n.slice(0, -1).join(', ')} and ${n.at(-1)} were saved as their own undo steps`;
    if (this.art !== 'export') return was;
    return `${was}; ${this.datei ? `the export file ${path.basename(this.datei)} was written` : 'no export file was written'}`;
  }
}

// Jeder Fehler als HTTP-Antwort {code, body: {fehler, text, detail?}}; text ist immer englisch: der eigene Text des Fehlers, wenn er einen
// englischen trägt (AusgabeFehler, FreezeFehler, StandFehler, ProjFehler mit extra.text), sonst der Rückfall aus http/gruende.ts. Deutsche
// Meldungen der S2-Bausteine (BefehlFehler, VerlaufFehler) gehen als detail mit.
/** The state text of a round that ended on an offline-render refusal that names its cause (a missing file, a machine place): the sentence and the detail. */
export function mitEinzelheit(x: { fehler: string; text: string; detail?: string }): string {
  return (x.fehler === 'probe_datei_fehlt' || x.fehler === 'maschine_nicht_offline') && x.detail ? `${x.text}: ${x.detail}` : x.text;
}

export function alsAntwort(e: unknown): { code: number; body: { fehler: string; text: string; detail?: string; schritte?: Schritt[] } } {
  const mit = (fehler: string, text: string, detail = ''): { fehler: string; text: string; detail?: string } =>
    (detail ? { fehler, text: text || grundText(fehler), detail } : { fehler, text: text || grundText(fehler) });
  if (e instanceof LaufFehler) {
    const x = alsAntwort(e.ursache);
    // intern: der Rückfall-Text sagt „nothing was changed“, das stimmt hier nicht
    const text = x.body.fehler === 'intern' ? `internal server error; ${e.stand()}` : `${x.body.text}; ${e.stand()}`;
    return { code: x.code, body: { ...x.body, text, schritte: e.schritte } };
  }
  if (e instanceof AusgabeFehler) return { code: STATUS[e.grund] ?? 409, body: mit(e.grund, e.text, e.detail) };
  if (e instanceof FreezeFehler || e instanceof MergeFehler || e instanceof ResampleFehler) {
    return { code: STATUS[e.grund] ?? 409, body: mit(e.grund, e.text) };
  }
  if (e instanceof StandFehler) return { code: STATUS[e.grund] ?? 409, body: mit(e.grund, e.text, e.detail) };
  if (e instanceof RenderFehler) return { code: STATUS[e.grund], body: mit(e.grund, e.text, e.message) };
  if (e instanceof ProjFehler) return { code: e.code, body: mit(e.fehler, typeof e.extra.text === 'string' ? e.extra.text : '') };
  const x = e as { grund?: unknown; fehler?: unknown; code?: unknown; message?: unknown } | null;
  if (typeof x?.grund === 'string') return { code: STATUS[x.grund] ?? grundCode(x.grund), body: mit(x.grund, '', String(x.message ?? '')) };
  if (typeof x?.fehler === 'string' && typeof x?.code === 'number') return { code: x.code, body: mit(x.fehler, '', String(x.message ?? '')) };
  return { code: 500, body: mit('intern', '', String(x?.message ?? e)) };
}

// Kern-Gründe einer Ablehnung (/q 6) oder eines Abbruchs (/q 7) des Freeze als Antwort
export function freezeAbgelehnt(grund: string, karte = false): never {
  if (grund === 'ki_gestoppt' || grund === 'ki_stopp') return fehl('ki_gestoppt', 'Stop Cypher is set');
  if (grund === 'nicht_geladen') return fehl('nicht_geladen', 'the core has not loaded the current arrangement');
  if (grund === 'ueberlappung') return fehl('transport_laeuft', 'the core is playing or already freezing; stop the transport first');
  // Spec 6.33: eine offene Tempo-Rampe (gleich aus welcher Quelle) lässt den Kern ablehnen; nichts ist geschehen, später noch einmal
  // under a map the ramp that stops a freeze is a live one of another source
  if (grund === 'tempo_rampe' && karte) {
    return fehl('beschaeftigt', 'a live tempo ramp is open (not the map of the project); let it end or stop it, then freeze again');
  }
  if (grund === 'tempo_rampe') return fehl('beschaeftigt', 'the core is still ramping the tempo; a freeze waits until the ramp is done');
  if (grund === 'abbruch') {
    return fehl('freeze_fehler', 'the core aborted the freeze (transport start or stop, loading, hand key or a tempo ramp); nothing was saved');
  }
  return fehl('freeze_fehler', `the core refused the freeze (${grund || 'no reason given'})`);
}

// 1.10 slice 7: the refusal (/q 6) or abort (/q 7) reasons of the core's tap /k/arr/abgriff as an answer (the reasons are those of net_arr_tap.cpp
// and Arrangement::abgriff: ki_gestoppt, nicht_geladen, ueberlappung, tempo_rampe, zu_gross, ausserhalb_bereich, spur_bereich, abbruch, ki_stopp)
export function abgriffAbgelehnt(grund: string, karte = false): never {
  if (grund === 'ki_gestoppt' || grund === 'ki_stopp') return fehl('ki_gestoppt', 'Stop Cypher is set');
  if (grund === 'nicht_geladen') return fehl('nicht_geladen', 'the core has not loaded the current arrangement');
  if (grund === 'ueberlappung') return fehl('transport_laeuft', 'the core is playing, freezing or already tapping; stop the transport first');
  if (grund === 'tempo_rampe' && karte) {
    return fehl('beschaeftigt', 'a live tempo ramp is open (not the map of the project); let it end or stop it, then resample again');
  }
  if (grund === 'tempo_rampe') return fehl('beschaeftigt', 'the core is still ramping the tempo; a resample waits until the ramp is done');
  if (grund === 'zu_gross') return fehl('zu_gross', 'the core accepts at most 256 beats for a resample');
  if (grund === 'abbruch') {
    return fehl('resample_fehler', 'the core aborted the resample (transport start or stop, loading, hand key or a tempo ramp); nothing was saved');
  }
  return fehl('resample_fehler', `the core refused the resample (${grund || 'no reason given'}); nothing was saved`);
}

// Peak of a finished tap file (float32 L/R interleaved) in dBFS, read in a stream; -200 for an all-zero file
export async function spitzeDbVonF32(datei: string): Promise<number> {
  let spitze = 0, rest: Buffer = Buffer.alloc(0);
  for await (const teil of fs.createReadStream(datei)) {
    const b = rest.length ? Buffer.concat([rest, teil as Buffer]) : teil as Buffer;
    const n = b.length - (b.length % 4);
    for (let i = 0; i < n; i += 4) { const x = Math.abs(b.readFloatLE(i)); if (x > spitze) spitze = x; }
    rest = b.subarray(n);
  }
  return spitze > 0 ? 20 * Math.log10(spitze) : -200;
}

export { wirtLebt } from './instrument_host.ts';

export const EXPORT_MAX_BEATS = 2048;
export const EXPORT_AUSKLANG_MAX = 64;   // longest optional export tail in beats
// plan 1.11 task 13: an active host stage (a foreign plugin in its own process) cannot be rendered offline: the export is captured in real time
export const brauchtEchtzeit = (p: Projekt): boolean => alleInserts(p).some((x) => x.insert.art === 'host' && x.insert.an);
export const ECHTZEIT_ZUGABE_MS = 15_000;   // a real-time export may take its length plus this much before it counts as lost

// sha256 über die ganze Datei, im Strom (Vorbild freeze.ts pruefeFreezeDatei)
export async function sha256Datei(datei: string): Promise<string> {
  const h = crypto.createHash('sha256');
  for await (const teil of fs.createReadStream(datei)) h.update(teil as Buffer);
  return h.digest('hex');
}

// Export-Wiedergabe: Wirt-Spuren ohne Freeze sind hier stumm (sonst wären sie vorher eingefroren worden) und fehlen, denn der Render lehnt jede
// Wirt-Spur ab (K3, Rückgabe 5).
// Slice 2 (E10), as a pure function: the export view of `p` without the lanes of every track but `s` (its own stay), or null when no other track has a
// lane (the shared export playback is already right then). 1.12 slice 5 (D9): the modulation envelopes of other tracks' clips become relative lanes, so
// they count as lanes here and are stripped too (gain and transpose envelopes are the clip's own sound and stay).
const modulierend = (c: Clip): boolean => (c.huellkurven ?? []).some((h) => istModulation(h.ziel));
// 1.10 T9: `behalte` = the tracks of the key plan (schluesselPlan): they run for a key, so their lanes stay too, or the key would differ from the mix.
export function ohneFremdeLanen(p: Projekt, s: Spur, behalte: readonly Spur[] = []): Projekt | null {
  const bleibt = (x: Spur): boolean => x.id === s.id || behalte.some((b) => b.id === x.id);
  if (!p.spuren.some((x) => !bleibt(x) && (x.automation?.length || x.clips.some(modulierend)))) return null;
  const q = exportSicht(p);
  for (const x of q.spuren) {
    if (bleibt(x)) continue;
    delete x.automation;
    x.clips = x.clips.map((c) => {
      if (!modulierend(c)) return c;
      const rest = (c.huellkurven ?? []).filter((h) => !istModulation(h.ziel));
      const ohne = { ...c };
      delete ohne.huellkurven;
      return rest.length ? { ...ohne, huellkurven: rest } : ohne;
    });
  }
  return q;
}
// B1 (ohne_master): the rows that take the production master out of a render: every master stage off and the master fader at 0 dB. The group chains and
// the returns stay as the mix has them. Empty when the master has no stage and no fader move (the render is the same either way).
export function masterVorStufe(p: Projekt): Record<string, number> {
  const r: Record<string, number> = {};
  for (const i of p.master?.inserts ?? []) r[`ins/${i.art}/${i.slot}/an`] = 0;
  if ((p.master?.fader_db ?? 0) !== 0) r['pm/fader'] = 0;
  return r;
}
export function exportSicht(p: Projekt): Projekt {
  const q = structuredClone(p);
  q.spuren = q.spuren.filter((s) => !(istWirt(s) && !s.freeze));
  return q;
}

// Audio-Clips im Bereich [von, bis), die noch nicht dekodiert sind: der Übersetzer ließe sie weg (Spec 2.8),
// der Export klänge anders. Stumme Clips lässt der Übersetzer ohnehin weg (D12), sie fehlen nicht.
export function fehlendesAudio(p: Projekt, von: number, bis: number): string[] {
  const aus: string[] = [];
  for (const s of p.spuren) for (const c of s.clips) {
    if (c.art === 'audio' && !c.stumm && c.dekodiert !== 'fertig' && c.start_beat < bis && c.start_beat + c.laenge_beats > von) aus.push(c.id);
  }
  return aus;
}

const zwei = (n: number): string => String(n).padStart(2, '0');
// <projektordner>/export/<slug>-<JJJJMMTT-hhmmss>.wav (Ortszeit), bei Gleichstand -2, -3 …
const exportStempel = (d: Date): string =>
  `${d.getFullYear()}${zwei(d.getMonth() + 1)}${zwei(d.getDate())}-${zwei(d.getHours())}${zwei(d.getMinutes())}${zwei(d.getSeconds())}`;
export function exportZiel(ordner: string, slug: string, d: Date): string {
  const stempel = exportStempel(d);
  let ziel = path.join(ordner, `${slug}-${stempel}.wav`);
  for (let n = 2; fs.existsSync(ziel); n++) ziel = path.join(ordner, `${slug}-${stempel}-${n}.wav`);
  return ziel;
}
// File export of the workbench: a NEW folder <projektordner>/export/<slug>-<JJJJMMTT-hhmmss>/ (-2, -3 ... on a tie). mkdir without `recursive` on the
// last level fails when the folder exists, so an existing folder is never reused (the loop only picks a free name, the mkdir is the claim).
// `ordnerAnlegen` false (a folder the user chose): the folder itself is never created, one that is gone is a refusal (pfad_fehlt).
export function exportOrdnerZiel(ordner: string, slug: string, d: Date, ordnerAnlegen = true): string {
  const stempel = exportStempel(d);
  if (ordnerAnlegen) fs.mkdirSync(ordner, { recursive: true });
  for (let n = 1; ; n++) {
    const ziel = path.join(ordner, n === 1 ? `${slug}-${stempel}` : `${slug}-${stempel}-${n}`);
    try { fs.mkdirSync(ziel); return ziel; } catch (e) {
      const c = (e as NodeJS.ErrnoException).code;
      if (!ordnerAnlegen && c === 'ENOENT') fehl('pfad_fehlt', 'ordner: the folder is gone');
      if (c !== 'EEXIST') throw e;
    }
  }
}

// Spec 6.31: schmale Antwort für das Werkzeug proj_freeze (Abfrage ?antwort=kurz): rev, die Spur und ihr Freeze-Feld (null nach dem Verwerfen),
// nicht das ganze Projekt. Die Seite fragt ohne Abfrage und bekommt weiter {rev, projekt}.
export function kurzeFreezeAntwort(r: { rev: number; projekt: Projekt }, spurId: string): { rev: number; spur_id: string; freeze: Freeze | null } {
  return { rev: r.rev, spur_id: spurId, freeze: sucheSpur(r.projekt, spurId)?.freeze ?? null };
}

// 1.10 Slice 2 (E2): abgriff = wo der Render den Ton abgriff (produktion: PM-Ausgang vor dem Set-Limiter, set: Ring hinter dem Limiter), ueber_decke =
// die Sample-Spitze des Exports liegt über der Limiter-Decke (P10), limiter_db_max = größte Absenkung des Set-Limiters während des Renders
// (positive dB, 0 = griff nie ein).
export type ExportAntwort = Pick<RenderAntwort, 'frames' | 'spitze_db' | 'regler_quelle'>
  & { datei: string; abgriff: Abgriff; ueber_decke: boolean; limiter_db_max?: number;
    pm_limiter_stufen?: number; pm_limiter_db_max?: number; pm_limiter_db_p95?: number; dj_schluessel?: true; echtzeit?: true; dauer_s?: number }
  & { fluechtig?: true } & Lautheit
  & { abgaben?: AbgabeErgebnis[] }   // present exactly when the request carried `abgabe`, same order
  & { cover?: string; cover_fehler?: string }   // with a cover: the copy of the image next to the master (<master>.cover.png|jpg), or why there is none
  // the three fields are present exactly when the request carried `ziel`; ziel_pruefung is the check of the master
  & { ziel?: LautheitZiel; ziel_pruefung?: ZielPruefung; ziel_ok?: boolean | null; ziel_regel?: ZielRegel };
// What ziel_ok did with the numbers (wave 22 B5): the distances of the master (measured minus target, 0.1 dB, positive = louder), the tolerance used for each
// (null: none applies, 0: any excess counts) and one sentence. Only the true peak ceiling is judged, the loudness is information.
export interface ZielRegel { lufs_abstand: number | null; lufs_toleranz_db: null; tp_abstand: number | null; tp_toleranz_db: 0 | null; text: string }
// One delivery file of an export (project/abgabe.ts): the request entry (defaults filled), the file and its loudness measured on that file;
// a delivery that could not be written has datei null and fehler, the master is a complete export anyway
export type AbgabeErgebnis = Abgabe & Lautheit & { datei: string | null; fehler?: string; ziel_pruefung?: ZielPruefung };
// File export of the workbench (POST /proj/export_midi, /proj/export_spuren): `datei` is the file name inside `ordner`
export interface ExportMidiAntwort {
  ordner: string; von_beat: number; bis_beat: number;
  dateien: { art: 'alle' | 'spur'; spur_id?: string; name: string; datei: string; noten: number }[];
  hinweise?: string[];   // what the file could not hold exactly: a bend cut at 24 semitones, parts that share a channel
  nicht_angewandt?: { spur_id: string; name: string; stufen: string[] }[];   // MIDI stages of a track the file does not hold (random ones), absent when none
  ausgelassen?: MidiAusgelassen[];   // the tracks that are not in the files and why (muted, audio, stream, machine, no note in the range); absent when none
  fluechtig?: true;  // the folder lies in /dev/shm/cypherdj* (RAM), gone at djk-stop or a reboot; only when true
}
export interface ExportSpurenAntwort {
  ordner: string; von_beat: number; bis_beat: number;
  dateien: { art: 'mix' | 'spur' | 'return'; spur_id?: string; return_id?: string; nr?: number; name: string; datei: string | null; spitze_db: number;
    stumm: boolean }[];
  abgabe?: Abgabe;   // the delivery format of the files (defaults filled), only when the request sent one: the folder then holds that format only
  fluechtig?: true;  // wave 22 B6: the folder lies in /dev/shm/cypherdj* (RAM), gone at djk-stop or a reboot; only when true
}
// 1.10 slice 5 (plan E7): a stage keyed by a DJ input (deck/1..4, erz/1) hears nothing in an export (no deck plays in the render): the answer says so,
// only when it is true
export const hatDjSchluessel = (p: Projekt): boolean => alleInserts(p).some((x) => x.insert.key?.quelle === 'deck' || x.insert.key?.quelle === 'erz');

// Attaches the target check to an export answer: ziel, ziel_pruefung (the master), ziel_pruefung on every delivery entry and ziel_ok over the written files.
// ziel_ok: false when any file has tp_ueber true, else null when a written file lacks the measurement its target needs (lufs_i for a lufs_i target,
// true_peak_dbtp for a true peak target), else true. The loudness distance alone never changes it.
export function pruefeAntwortZiel(a: ExportAntwort, z: LautheitZiel): void {
  a.ziel = z;
  a.ziel_pruefung = pruefeZiel(a, z);
  for (const x of a.abgaben ?? []) x.ziel_pruefung = pruefeZiel(x, z);
  const geschrieben = (a.abgaben ?? []).filter((x) => x.datei !== null);
  const pruef = [a.ziel_pruefung, ...geschrieben.map((x) => x.ziel_pruefung!)];
  const dateien: Lautheit[] = [a, ...geschrieben];
  const fehlt = (l: Lautheit): boolean => (z.lufs_i !== undefined && l.lufs_i === null) || (z.true_peak_dbtp !== undefined && l.true_peak_dbtp === null);
  a.ziel_ok = pruef.some((p) => p.tp_ueber === true) ? false : dateien.some(fehlt) ? null : true;
  a.ziel_regel = zielRegel(a.ziel_pruefung, z);
}

function zielRegel(p: ZielPruefung, z: LautheitZiel): ZielRegel {
  const wie = (d: number, was: string): string => `${Math.abs(d)} dB ${d < 0 ? 'under' : 'over'} ${was}`;
  const teile: string[] = [];
  if (z.lufs_i !== undefined) {
    teile.push(p.lufs_abstand === null ? 'loudness not measured' : `loudness ${p.lufs_abstand === 0 ? 'on the' : wie(p.lufs_abstand, 'the')} loudness target`);
  }
  if (z.true_peak_dbtp !== undefined) {
    teile.push(p.tp_abstand === null ? 'true peak not measured' : `true peak ${p.tp_abstand === 0 ? 'at' : wie(p.tp_abstand, 'the')} ceiling`);
  }
  return { lufs_abstand: p.lufs_abstand, lufs_toleranz_db: null, tp_abstand: p.tp_abstand, tp_toleranz_db: z.true_peak_dbtp === undefined ? null : 0,
    text: `${teile.join(', ')}. ziel_ok judges only the true peak ceiling (tolerance 0 dB) and whether a needed measurement is missing; `
      + 'the loudness distance has no tolerance and never changes ziel_ok.' };
}

const STUMM_GRENZE = -120;          // INTERFACES §1.2: jeder Fader-Wert ≤ −120 dB ist stumm
export const RUHE_WARTE_MS = 3000;   // longest wait for the core's report "stopped" between two freezes of one export (1.9 U3)

// Paket 1.13 Slice 7 (D1): Antwort von POST /proj/zusammenfuehren. hinweis quellen_laenger: Inhalt einer Quelle liegt außerhalb von von..bis (D8).
export interface ZusammenfuehrAntwort {
  rev: number; projekt: Projekt; spur_id: string; quellen: string[]; datei: string; frames: number;
  lanes_verworfen: number; hinweis?: 'quellen_laenger';
}

// Package 1.14 slice 4 (spec R10): answer of POST /proj/bounce. spur_id = the track that received the clip; take_id = the lane "Before bounce" (an_ort);
// lanes_verworfen and hinweis as the merge (neue_spur only).
export interface BounceAntwort {
  art: BounceArt; rev: number; projekt: Projekt; spur_id: string; clip_id: string; datei: string; frames: number; quellen: string[];
  take_id?: string; lanes_verworfen?: number; hinweis?: 'quellen_laenger';
}

// 1.10 slice 7: the answer is always narrow (no projekt, spec 6.31): the new track, its clip, the WAV and what was tapped
export interface ResampleAntwort {
  rev: number; spur_id: string; clip_id: string; datei: string; frames: number; quelle: string; punkt: 'pre' | 'post'; von_beat: number; bis_beat: number;
}

// Spuren, die im Bereich [von, bis) etwas spielen: ein Clip, der ihn berührt (MIDI-Clips mit Noten), oder ein Freeze, der ihn berührt. Eine Wirt-Spur
// ohne Freeze spielt nicht (exportSicht lässt sie weg). A machine track of a workbench module counts when the machine launch (startKette) runs a slot
// that holds notes on it; the render range does not matter, the machine runs from the render start.
// `lauf`: what the machine runs in the Studio (the same value the render plays, ProjZugang.maschinenLauf); absent = pattern 1 (spec R1, R5).
export function maschinenKlingt(p: Projekt, s: Spur, lauf?: StartLauf | null): boolean {
  const start = startKette(p, lauf);
  if (!start || !s.mzellen || !s.ausgang) return false;
  const gruppe = (p.gruppen ?? []).find((g) => g.id === s.ausgang!.id);
  return !!gruppe?.maschine && start.laeufe.some(([slot]) => (s.mzellen![slot - 1]?.noten.length ?? 0) > 0);
}
export function belegteSpuren(p: Projekt, von: number, bis: number, lauf?: StartLauf | null): Spur[] {
  return p.spuren.filter((s) => {
    if (maschinenKlingt(p, s, lauf)) return true;
    if (s.freeze) {
      const f0 = s.freeze.von_beat ?? 0;
      const f1 = hatKarte(p) ? f0 + beatsAusSek(p, f0, s.freeze.frames / SAMPLERATE) : f0 + (s.freeze.frames / SAMPLERATE) * (p.tempo_bpm / 60);
      return f0 < bis && f1 > von;
    }
    if (istWirt(s)) return false;
    return s.clips.some((c) => c.start_beat < bis && c.start_beat + c.laenge_beats > von && (c.art === 'audio' || c.noten.length > 0));
  });
}

// Spur-Regler für den Render EINER Spur (Datei --spur-regler): alle anderen Slots stumm, Solo überall aus, Fader und Pan der Spur aus dem Projekt,
// ihr Mute auch (eine stumme Spur rendert Stille). Pfade und Wertebereiche wie lies_spur_regler (render.cpp).
// Does the mix silence this track from the project's own state (mute, fader off, a solo elsewhere)? 1.10: a group solo counts, a member of a solo group sounds.
// Nested groups (decision 1): a solo on X lets X, all its descendants and all its ancestors play. A track sounds under a solo when it carries it
// or when a group above it (its target, that group's target, ...) does;
// a group sounds when it carries the solo, a group above it does, or a track or group below it does.
// Mute acts downwards through the render chain (reglerEinzeln, schluesselRegler set the mute of every group above) and wins over a solo.
const gruppeVon = (p: Projekt, id: string): Gruppe | undefined => (p.gruppen ?? []).find((g) => g.id === id);
const soloImMix = (p: Projekt): boolean => p.spuren.some((x) => x.solo) || (p.gruppen ?? []).some((g) => g.solo);
const spurSoloKlingt = (p: Projekt, s: Spur): boolean =>
  s.solo || (!!s.ausgang && [s.ausgang.id, ...vorfahren(p, s.ausgang.id)].some((id) => gruppeVon(p, id)?.solo));
const gruppeSoloKlingt = (p: Projekt, g: Gruppe): boolean => {
  if (g.solo || vorfahren(p, g.id).some((id) => gruppeVon(p, id)?.solo)) return true;
  const n = nachkommen(p, g.id);
  return n.gruppen.some((id) => gruppeVon(p, id)?.solo) || p.spuren.some((m) => m.solo && n.spuren.includes(m.id));
};
export function stummImMix(p: Projekt, s: Spur): boolean {
  return s.mute || s.fader_db <= STUMM_GRENZE || (soloImMix(p) && !spurSoloKlingt(p, s));
}

// the controls of the key sources of a plan (see reglerEinzeln): the tracks follow the project's own state, the key groups take fader, pan and mute from it
function schluesselRegler(p: Projekt, sl: SchluesselPlan, r: Record<string, number>): void {
  for (const t of sl.spuren) spurGrund(p, t, r);
  for (const t of sl.vor) r[`spur/${t.nr}/mute`] = t.mute ? 1 : 0;   // row `sc`: only the track's own mute stops its voices
  const solo = soloImMix(p);
  for (const g of sl.gruppen) {
    r[`grp/${g.nr}/fader`] = g.fader_db; r[`grp/${g.nr}/pan`] = g.pan; r[`grp/${g.nr}/mute`] = g.mute || (solo && !gruppeSoloKlingt(p, g)) ? 1 : 0;
  }
}
export const hatLane = (t: Spur): boolean => (t.automation ?? []).some((l) => l.ziel === 'fader' || l.ziel === 'mute' || l.ziel === 'solo');
// is a group on the way to the master muted? A group takes no mute lane, so nothing un-mutes it.
export const mutedThroughGroup = (p: Projekt, s: Spur): boolean =>
  !!s.ausgang && [s.ausgang.id, ...vorfahren(p, s.ausgang.id)].some((id) => gruppeVon(p, id)?.mute);
// a track that runs in an isolated render: the base value of its mute is the project's own state, except for a track with a fader/mute/solo lane (the lane can
// un-mute it, E10: then the track's own mute only)
function spurGrund(p: Projekt, t: Spur, r: Record<string, number>): void {
  r[`spur/${t.nr}/mute`] = (hatLane(t) ? t.mute : stummImMix(p, t)) ? 1 : 0; r[`spur/${t.nr}/fader`] = t.fader_db; r[`spur/${t.nr}/pan`] = t.pan;
}

// 1.10 T10: does the mix silence this group from the project's own state (mute, fader off, a solo elsewhere)? A solo on one of its members keeps it sounding.
export function gruppeStummImMix(p: Projekt, g: Gruppe): boolean {
  // mute and fader off act downwards
  const obenStumm = vorfahren(p, g.id).some((id) => { const v = gruppeVon(p, id); return !!v && (v.mute || v.fader_db <= STUMM_GRENZE); });
  return g.mute || obenStumm || g.fader_db <= STUMM_GRENZE || (soloImMix(p) && !gruppeSoloKlingt(p, g));
}
// 1.10 T10: does the mix silence this return (mute, fader off, a solo on another return)? A solo on a track or group does not silence a return (P7).
export function returnStummImMix(p: Projekt, x: Return): boolean {
  return x.mute || x.fader_db <= STUMM_GRENZE || ((p.returns ?? []).some((y) => y.solo) && !x.solo);
}
// Does any track or group send into this return above the mute threshold? A return nothing feeds renders silence (lautheit, per-track export, analysis).
export function returnGespeist(p: Projekt, x: Return): boolean {
  return [...p.spuren, ...(p.gruppen ?? [])].some((t) => (t.sends ?? []).some((sd) => sd.id === x.id && sd.db > STUMM_GRENZE));
}
// 1.10 T10: the members of a group, the strips of its entry. Nested: the tracks of the group and of every group below it.
export const mitgliederVon = (p: Projekt, g: Gruppe): Spur[] => pfadVonGruppe(p, g).spuren;
// 1.10 T10 (AK24): the controls for the render of ONE group: its members run as the mix has them (mute, fader, pan; the project's solo decides through
// stummImMix), every other track is muted, the group strip with its fader, balance and fade, the master, the returns the members and the group feed, and
// the key sources of the stages on that path (schluesselPlan of the whole path). The same mechanics as a track entry with several tracks.
export function reglerGruppe(g: Gruppe, p: Projekt): Record<string, number> {
  const r: Record<string, number> = {};
  for (let n = 1; n <= MAX_SPUREN; n++) { r[`spur/${n}/mute`] = 1; r[`spur/${n}/solo`] = 0; }
  // a return solo elsewhere does not act in a group entry: routingRegler sets solo 0 (the T9 convention of the isolated renders)
  const pfad: Pfad = pfadVonGruppe(p, g);
  const sl = schluesselPlan(p, pfad);
  for (const t of pfad.spuren) spurGrund(p, t, r);
  // the group strips of the path (the group, below and above it): fader, pan and the mix's mute
  schluesselRegler(p, { ...sl, gruppen: [...sl.gruppen, ...pfad.gruppen] }, r);
  if ((p.master?.fader_db ?? 0) !== 0) r['pm/fader'] = p.master.fader_db;
  Object.assign(r, routingRegler(p, { nur: pfad, schluessel: sl }));
  return r;
}
// 1.10 T10 (AK24): the controls for the render of ONE return as the mix feeds it: the controls of the project (tracks, groups, master, solo),
// every other return muted, except the key returns of the stages on the path (schluesselReturns): they keep the project's mute and run through the
// mask. The render runs with --trocken-aus, so only the wet part is left.
export function reglerReturn(x: Return, p: Projekt): Record<string, number> {
  const r = reglerAusProjekt(p);
  const schl = new Set(schluesselReturns(p, x).map((y) => y.id));
  for (const y of p.returns ?? []) if (y.id !== x.id && !schl.has(y.id)) r[`ret/${y.nr}/mute`] = 1;
  return r;
}

export function reglerEinzeln(s: Spur, p?: Projekt): Record<string, number> {
  const r: Record<string, number> = {};
  for (let n = 1; n <= MAX_SPUREN; n++) {
    r[`spur/${n}/mute`] = n === s.nr ? (s.mute ? 1 : 0) : 1;
    r[`spur/${n}/solo`] = 0;
  }
  r[`spur/${s.nr}/fader`] = s.fader_db;
  r[`spur/${s.nr}/pan`] = s.pan;
  if (p) {   // 1.10: Ziel-Kette der Spur (Gruppe, PM); andere Gruppen tragen keine klingende Spur und bleiben auf der Vorgabe
    // the whole chain
    for (const g of pfadVon(p, s).gruppen) { r[`grp/${g.nr}/fader`] = g.fader_db; r[`grp/${g.nr}/pan`] = g.pan; r[`grp/${g.nr}/mute`] = g.mute ? 1 : 0; }
    if ((p.master?.fader_db ?? 0) !== 0) r['pm/fader'] = p.master.fader_db;
    // 1.10 T9 (AK24): the key sources of the stages on the path run (the render-only mask silences them): their state is the project's own, so a
    // source the PROJECT mutes stays muted and its key stays silent, as in the sum. A key group takes its fader, pan and mute from the project too.
    const sl = schluesselPlan(p, s);
    schluesselRegler(p, sl, r);
    Object.assign(r, routingRegler(p, { nur: s, schluessel: sl }));   // 1.10 slice 3: the track's sends and the returns it feeds (spec 5.10)
  }
  return r;
}

