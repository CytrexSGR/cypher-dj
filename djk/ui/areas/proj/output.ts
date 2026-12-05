// D1 S3: Bereich proj-ausgabe mit POST /proj/freeze und POST /proj/export (Spec 3.4, 2.5, 2.9, 6.2, 6.14, 6.20, 6.23, 6.25, 6.32, 6.33, 6.34, R9).
// Dockt wie jeder Bereich nur über den BereichKontext an (Spec 2.10) und über den ProjZugang der S2-Integration (area.ts: offenes Projekt,
// Verlauf, Wiedergabe, Zähler, Tempo, Freeze-Sperre, ausgabe_lauf). Der Haken `ereignis` liest /zustand/arr (Transport, geladene Wiedergabe),
// /e/freeze (Ende eines Freeze), /q (Grund eines Abbruchs) und /e/neustart (ein neuer Kern beendet jeden Freeze); jede Meldung des Kerns zählt
// als Lebenszeichen (Kern verloren: Stille). Ein Lauf zur Zeit: ein zweiter Freeze oder Export während eines laufenden antwortet 409 beschaeftigt.
// Fehlerform wie die übrigen Projekt-Routen: {fehler: <grund>, text} mit englischem text (Spec 6.34), dazu detail, wenn ein Baustein eine
// (deutsche) Prüfmeldung hat. Hat ein Lauf schon etwas gespeichert (Freeze als eigener Undo-Schritt) und scheitert danach, nennt die Antwort das in
// text und schritte, nie „nothing was changed“; unerwartete Fehler (500 intern) gehen ins Log wie in proj (Fix-Runde S3 R1).
// Sperre (Spec 6.23, 6.32, 6.33): ein Freeze hält sperreLaden() von VOR tempoAnMaster() bis nach uebernimm() und gibt sie in jedem Ausgang frei
// (finally). Unter der Sperre lehnt die S2-Integration jede wiedergabewirksame Änderung, Öffnen, Anlegen, Transport-Start und POST /tempo mit
// 409 beschaeftigt ab; was uebernimm() laden müsste, holt sie nach der Freigabe nach.
// Export (Spec 2.5, 6.20, R9): nötige Wirt-Spuren erst einfrieren (je Spur wie /proj/freeze, mit Sperre), dann eine eigene Export-Wiedergabe aus dem
// einen Zähler (nie geladen, danach gelöscht), cypherdj-render mit nice 19 und den Spur-Reglern aus project.json als Datei, WAV unter
// <projektordner>/export/ (nie ersetzt), Lautheit per ffmpeg. Die Antwort ist schmal (kein Projekt, Spec 6.31): datei, frames, spitze_db,
// regler_quelle, lufs_i, lra, true_peak_dbtp, bei Fehlschlag der Messung loudness_fehler.
// 1.10 Slice 2 (E2): POST /proj/export nimmt abgriff (produktion | set, Vorgabe produktion) und schickt immer ausdrücklich --abgriff an den Render;
// die Antwort nennt abgriff, ueber_decke und limiter_db_max. Sagt der Render einen anderen Abgriff, ist es ein render_fehler
// (render.ts leseRenderAntwort, P11).
// Lautheit je Spur (Paket 1.18, E-b, POST /proj/lautheit): derselbe Anfang (Bereich, Wirt-Freeze, Export-Wiedergabe), dann ein Render je belegter Spur
// ohne Neustart-Zustand des Kerns (--ohne-zustand): die Regler kommen allein aus einer Datei, in der alle anderen Spuren stumm stehen, dazu ein Render
// aller Spuren für die Summe. Die WAVs liegen in einem temporären Ordner und gehen im finally weg.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { erlaubteWurzeln, type Wurzel } from '../../importe.ts';
import { instanz, referenzOrdnerVorgabe, renderProgramm, wirtOrdnerVorgabe } from '../../paths.ts';
import { wirtStand } from './instrument_host.ts';
import {
  BK_PARAMETER, KENNUNG_MAX, kanonisch, spurSicht, sucheSpur, sucheStrang, wirtSlots, type Freeze, type Gruppe, type Projekt, type Spur,
} from '../../project/model.ts';
import type { Meta } from '../../project/history.ts';
import type { ResonanzStrang } from '../../project/sound_measurement.ts';
import { aendereStand } from '../../project/state.ts';
import { fehlendeProben, nichtRenderbareMaschinen, probenSatz } from '../../project/bk_files.ts';
import { graphenOrdner } from '../../graphs.ts';
import {
  brauchtFreeze, freezeBereich, freezeDateiName, FREEZE_MAX_BEATS, FREEZE_NACHLAUF_BEATS, istWirt, klingendeNoten, pruefeFreezeDatei,
  setzeFreeze,
} from '../../project/freeze.ts';
import { pfadVon, pfadVonGruppe, reglerAusProjekt, rendere, schluesselPlan, schluesselReturns, type Pfad, type RenderAntwort, type SchluesselPlan }
  from '../../project/render.ts';
import { streifenSicht } from './loudness_streifen.ts';
import { messeLautheit, type Lautheit } from '../../project/loudness.ts';
import { mitGrenze } from '../../project/pool.ts';
import { dauerMs, fristMsKarte, hatKarte, renderBpm, stempelKarte, type TempoEintrag } from '../../project/tempo_rechnung.ts';
import {
  GRUND_RUHT, OHNE_LAUTHEIT, RENDER_PARALLEL, STILLE_DB, Zeilen, leseKurve, leereReihe, messeRender, ruhendeClips, stilleAngaben, untermessgrenze, type
  GruppenLautheit, type GruppenReihe, type LautheitAntwort, type LautheitVerlauf, type Messung, type SpurLautheit, type SpurReihe,
} from './loudness_kurve.ts';
import { abZeilen } from '../../project/master_ab.ts';
import { MasterAB } from './master_ab.ts';
import { ROLLEN, istRefQuelle, quellenSchluessel, type AnalyseQuelle, type RefQuelle } from '../../project/sound_contract.ts';
import { KlangAnalyse } from './sound_analysis.ts';
import { baueRunden } from './runden.ts';
import { TaktUhr } from './sound_bar.ts';
import { KlangReferenz, dauerLesen, nameRolleLesen, refQuelleLesen } from './sound_reference.ts';
import type { AusgabeLauf, ProjZugang } from './area.ts';
import { ProjFehler } from './session.ts';
import {
  AusgabeFehler, type BounceAntwort, EXPORT_MAX_BEATS, type ExportAntwort, type ExportMidiAntwort, type ExportSpurenAntwort, LaufFehler,
  RUHE_WARTE_MS, type ResampleAntwort, type Schritt, type ZusammenfuehrAntwort, alsAntwort, analyseBeteiligte, analyseQuelleLesen,
  belegteSpuren, maschinenKlingt, brauchtEchtzeit, exportSicht, fehl, fehlendesAudio, freezeAbgelehnt, gruppeStummImMix, hatLane, kurzeFreezeAntwort,
  mitgliederVon, masterVorStufe, ohneFremdeLanen, reglerEinzeln, reglerGruppe, reglerReturn, returnGespeist, returnStummImMix, stummImMix,
} from './output_controls.ts';
import { exportiere, exportiereMidi, exportiereSpuren, zeigeExport } from './output_export.ts';
import { zusammenfuehre, bounce, resample } from './output_bounce.ts';
export * from './output_controls.ts';
export {
  STILLE_DB, kurvenFenster, kurvenReihe, ruhendeClips, untermessgrenze, type GruppenLautheit, type LautheitAntwort, type SpurLautheit,
} from './loudness_kurve.ts';

export type { ProjZugang };
type ProjOffen = NonNullable<ReturnType<ProjZugang['offen']>>;
// Was S3 vom ProjZugang der S2-Integration braucht (area.ts; Plan S3 „vorausgesetzte Schnittstellen“, nach S2int berichtigt)
export const ZUGANG_METHODEN = ['offen', 'arbeitsordner', 'haken', 'uebernimm', 'schreibeWiedergabe', 'naechsteNummer', 'tempoAnMaster',
  'sperreLaden', 'ausgabeLauf', 'beendeVorhoeren'] as const;

export interface AusgabeOptionen {
  zugabeMs?: number;              // Frist eines Freeze über seine Dauer hinaus (Vorgabe 5000, K3-Plan: Länge plus 5 s)
  stilleMs?: number;              // so lange ohne jede Meldung des Kerns während eines Freeze heißt: Kern verloren (Vorgabe 2000)
  render?: () => string[];        // Programm des Renders (Vorgabe [pfade.renderProgramm()], Tests: das Doppel)
  instanz?: () => string;         // Instanz für den Render (Vorgabe pfade.instanz())
  jetzt?: () => Date;             // Uhr für den Dateinamen (Vorgabe new Date())
  ffmpeg?: string[];              // ffmpeg für die Lautheit (Vorgabe ['ffmpeg'])
  wirtOrdner?: () => string;      // Ordner der Wirt-Status-Dateien (Vorgabe pfade.wirtOrdnerVorgabe(), der Server gibt seinen mit)
  zeitlimitMs?: number;           // Test-Haken: Zeitlimit des Merge-Renders (Vorgabe 4 · Dauer + 60 s)
  // A5: after an export; a throwing hook is logged, never fails it. ohneAufraeumen: the export went to a chosen folder, nothing is tidied
  nachExport?: (a: { slug: string; ordner: string; datei?: string; ohneAufraeumen?: boolean }) => void;
  referenzOrdner?: () => string;  // ANALYZE slice 2: the folder of the stored references (Vorgabe pfade.referenzOrdnerVorgabe())
  katalogPfad?: (sha: string) => { pfad: string; name?: string } | null;   // ANALYZE slice 2: a catalogue sha to its file (the server hands the session's)
  referenz?: Partial<import('./sound_reference.ts').KlangReferenzOptionen>;   // test hook: injected measuring, programs
  erlaubt?: () => Wurzel[];       // export to a chosen folder: the folders `ordner` may name (Vorgabe erlaubteWurzeln(): home and the mounts)
  renderParallel?: number;        // loudness: renders in flight at once (Vorgabe 2; BEHALTE 5: previous loaded + loaded + export + 2)
  streifenVoll?: boolean;         // C5-1: true = every per-strip loudness render carries the whole project (the old way; test hook and emergency switch)
  hostWarteMs?: number;           // 2026-12-04: a host stage that is still starting is waited for this long before a real-time export refuses (Vorgabe 20000)
  limiterDbtp?: () => number;     // 2026-12-04: the limiter ceiling in dBTP for ueber_decke of a real-time export (Vorgabe: kern.toml limiter_dbtp, else -1.0)
  gesundMs?: number;              // plan 1.11 T13: every host healthy this long before a real-time export starts (Vorgabe 1100: the core's 1 s hold-off)
}

export type KlangVariante = Readonly<Record<string, number>> | { readonly projekt: Projekt };
const MAX_KLANG_VARIANTEN = 8;   // FIND SOUND: variants per rendereKlangVarianten call

const LAUF_TEXT: Record<AusgabeLauf['art'], string> = { freeze: 'a freeze', export: 'an export', lautheit: 'a loudness measurement', merge: 'a merge',
  bounce: 'a bounce', resample: 'a resample', analyse: 'an analysis' };

// Ende eines Freeze aus Sicht des Wartenden: /e/freeze (status, frames), ein neuer Kern, Stille, Frist (1.10 slice 7: ebenso /e/abgriff)
type FreezeEnde = { art: 'e_freeze'; status: number; frames: number } | { art: 'e_abgriff'; status: number; frames: number }
  | { art: 'e_export'; frames: number; luecken: number; ungesund: number; grund: string }   // plan 1.11 T13: /e/export_lauf
  | { art: 'neustart' } | { art: 'stille' } | { art: 'frist' } | { art: 'geschlossen' };

export class Ausgabe {
  readonly ctx: BereichKontext;
  readonly zugang: ProjZugang;
  readonly opt: AusgabeOptionen;
  private lauf: AusgabeLauf | null = null;
  schritte: Schritt[] = [];                                     // was der laufende Lauf schon gespeichert hat (R1)
  datei: string | null = null;                                  // die WAV des laufenden Exports, sobald sie steht (R1)
  abgriffDatei: string | null = null;                           // tap file of this run (arbeitsordner), until the WAV is made (slice 7)
  private freezeDatei: string | null = null;                            // Freeze-Datei dieses Durchlaufs, bis sie im Projekt steht (R4, F1)
  // 1.9 T12: end of the last freeze of this server (Date.now()), for the wait for the core's stop report
  private eigenFreezeEnde = 0;
  geschlossen = false;                                          // Server endet (R7): kein neuer Lauf
  renderAbbruch: AbortController | null = null;                 // laufender Export-Render, den schliesse() beendet (F4)
  abgabeAbbruch: AbortController | null = null;                 // running delivery conversions of an export, which schliesse() stops
  readonly zu = new AbortController();                          // the loudness measurements of an export (ffmpeg), which schliesse() kills
  arr: { nr: number; status: number } | null = null;
  // the core's map state (/zustand/arr/tempo_karte: 0 none, 1 aktiv, 2 uebersteuert, 3 aus); undefined = not reported. The core arms the map for a freeze or
  // a tap only in aktiv, so under 2 and 3 its audio is at constant tempo while the clip length is computed over the map.
  kartenZustand: number | undefined = undefined;
  private generation: number | null = null;
  private letzteMeldungMs = Date.now();
  private readonly wartend = new Map<string, (e: FreezeEnde) => void>();
  readonly abbruch = new Map<number, string>();

  constructor(ctx: BereichKontext, zugang: ProjZugang, opt: AusgabeOptionen = {}) { this.ctx = ctx; this.zugang = zugang; this.opt = opt; }

  // für Tests: läuft gerade etwas, wartet noch ein Freeze, merkt sich noch ein Befehl seinen Abbruchgrund?
  zustand(): { lauf: AusgabeLauf | null; wartend: number; abbruch: number } {
    return { lauf: this.lauf, wartend: this.wartend.size, abbruch: this.abbruch.size };
  }

  // Fix-Runde S3 R7: der Server endet (server.ts stoppe). Ein wartender Freeze endet sofort mit freeze_fehler (Uhr und Takt weg, die Sperre gibt sein
  // finally frei), statt den Stopp bis zur Stille-Grenze oder zur Frist zu halten; ein neuer Lauf wird abgelehnt.
  schliesse(): void {
    this.geschlossen = true;
    this.renderAbbruch?.abort(); this.abgabeAbbruch?.abort();
    this.zu.abort();
    // F4: render, delivery conversion and loudness measurement are their own process groups, they would live on
    for (const [k, w] of [...this.wartend]) { this.wartend.delete(k); w({ art: 'geschlossen' }); }
  }

  ereignis(adresse: string, f: Record<string, unknown>): void {
    this.letzteMeldungMs = Date.now();                                   // jede Meldung ist ein Lebenszeichen des Kerns
    if (adresse === '/zustand/arr') { this.arr = { nr: Number(f.nr), status: Number(f.status) }; return; }
    if (adresse === '/zustand/arr/tempo_karte') { this.kartenZustand = Number(f.zustand); return; }
    if (adresse === '/e/freeze') {
      const k = `${Number(f.spur)}:${Number(f.kennung)}`;
      const w = this.wartend.get(k);
      if (w) { this.wartend.delete(k); w({ art: 'e_freeze', status: Number(f.status), frames: Number(f.frames) }); }
      return;
    }
    if (adresse === '/e/abgriff') {                                      // 1.10 slice 7: the end of a resample's tap
      const k = `a:${Number(f.art)}:${Number(f.nr)}:${Number(f.kennung)}`;
      const w = this.wartend.get(k);
      if (w) { this.wartend.delete(k); w({ art: 'e_abgriff', status: Number(f.status), frames: Number(f.frames) }); }
      return;
    }
    if (adresse === '/e/export_lauf') {                                  // plan 1.11 T13: the end of a real-time export
      const w = this.wartend.get('export');
      if (w) {
        this.wartend.delete('export');
        w({ art: 'e_export', frames: Number(f.frames), luecken: Number(f.luecken), ungesund: Number(f.ungesund), grund: String(f.grund ?? '') });
      }
      return;
    }
    if (adresse === '/q') {
      const id = Number(f.id), st = Number(f.status);
      if (this.abbruch.has(id) && (st === 6 || st === 7)) this.abbruch.set(id, String(f.grund ?? ''));
      return;
    }
    if (adresse === '/k/willkommen') { this.generation = Number(f.generation); return; }
    // Spec 6.32: ein neuer Kern (andere Generation, wie state.ts) beendet jeden Freeze; der Kern-Stand ist unbekannt, bis er sich meldet
    if (adresse === '/e/neustart') {
      const g = Number(f.generation), alt = this.generation;
      this.generation = g;
      if (g === alt) return;
      this.arr = null;
      this.kartenZustand = undefined;
      for (const [k, w] of [...this.wartend]) { this.wartend.delete(k); w({ art: 'neustart' }); }
    }
  }

  // A project with a map is frozen or tapped only while the core plays the map (aktiv); the states 2 (uebersteuert) and 3 (aus) stay after a stop
  // until the hand switches the map on (action tempo_karte_an). Refuse instead of making audio that does not fit the clip length.
  pruefeKarteAktiv(): void {
    const z = this.kartenZustand;
    if ((z === 2 || z === 3) && hatKarte(this.offen().projekt)) {
      const wie = z === 2 ? 'overridden by a hand ramp' : 'switched off';
      fehl('tempo_karte_nicht_aktiv', `the tempo map is ${wie}; switch it on again (Map on again in the tempo lane; tool action tempo_karte_an), then retry`);
    }
  }

  offen(): ProjOffen { return this.zugang.offen() ?? fehl('kein_projekt', 'no project is open'); }
  pruefeSchreiben(): void { if (this.ctx.quelle() === 'cypher' && this.ctx.kiGestoppt()) fehl('ki_gestoppt', 'Stop Cypher is set'); }
  // S3-Fix G1: der Text nennt die Art des laufenden Laufs (Freeze, Export, Lautheitsmessung)
  pruefeFrei(): void {
    // 1.8 T9 (AK26): a recording holds the lock from before its start until its take is placed; freeze, export, loudness, merge and bounce wait for it
    // (checked before the transport state, so the refusal names the recording, not the transport)
    if (this.zugang.aufnahmeAktiv?.()) fehl('beschaeftigt', 'a recording is running; this waits until it is done');
    if (this.lauf) fehl('beschaeftigt', `${LAUF_TEXT[this.lauf.art]} is running`);
  }
  belege(l: AusgabeLauf): void {
    if (this.geschlossen) fehl('beschaeftigt', 'the server is shutting down');
    this.pruefeFrei();
    this.lauf = l;
    this.schritte = []; this.datei = null;
    this.zugang.ausgabeLauf(l);
  }
  // Fix-Runde S3 R1: jeder Fehler eines Laufs. Ein unerwarteter (Antwort 500 intern) geht ins Log wie in proj (area.ts alsAntwort); hat der
  // Lauf schon etwas gespeichert, trägt der Fehler das weiter (LaufFehler), damit die Antwort nicht „nothing was changed“ sagt.
  nachFehler(e: unknown): unknown {
    const art = this.lauf?.art ?? 'export', schritte = [...this.schritte];
    if (alsAntwort(e).code === 500) {
      this.ctx.log({ typ: 'proj_fehler', bereich: 'proj-ausgabe', lauf: art, fehler: (e as Error)?.message ?? String(e), schritte, datei: this.datei });
    }
    return schritte.length || this.datei ? new LaufFehler(e, schritte, art, this.datei) : e;
  }
  gib(): void { this.lauf = null; this.zugang.ausgabeLauf(null); }
  private sicht(p: Projekt, spurId: string): string | null {
    const s = sucheSpur(p, spurId);
    return s ? `${kanonisch(spurSicht(s, false))}@${p.tempo_bpm}${hatKarte(p) ? `@${JSON.stringify(p.tempo_karte)}` : ''}` : null;
  }

  async freeze(d: Record<string, unknown>): Promise<{ rev: number; projekt: Projekt }> {
    for (const k of Object.keys(d)) if (k !== 'spur_id' && k !== 'an') fehl('argument_ungueltig', `unknown field ${k}`);
    const spurId = d.spur_id, an = d.an;
    if (typeof spurId !== 'string' || spurId === '') return fehl('argument_ungueltig', 'spur_id: a track id is required');
    if (typeof an !== 'boolean') return fehl('argument_ungueltig', 'an: true or false is required');
    this.pruefeSchreiben();
    const o = this.offen();
    const spur = sucheSpur(o.projekt, spurId) ?? fehl('spur_unbekannt', `there is no track ${spurId}`);
    if (!istWirt(spur)) fehl('keine_wirtspur', `${spur.name} is not a Surge track`);
    if (Boolean(spur.freeze) === an) return { rev: o.projekt.rev, projekt: o.projekt };   // schon so: kein Fehler, nichts geändert
    this.belege({ art: 'freeze', spur_id: spurId });
    try {
      if (!an) return await this.setze(spurId, null, `Unfreeze ${spur.name}`, null);
      return await this.friereEinUndSetze(spurId, spur.name);
    } catch (e) { throw this.nachFehler(e); } finally { this.gib(); }
  }

  // The production hosts (djk-instrumente --arr1, --arr2) write /dev/shm/cypherdj[-i]/wirt-arr<s>.json
  // (instrument_host.py: name, pid, bereit, fehler, …). When the host of a slot is missing, no Surge plays that slot in the core and the freeze
  // would be an empty file without an error message (survey 2026-10-20), so the freeze refuses beforehand. The file alone is not
  // enough (S3-Fix W2): instrument_host.py and djk-stop never delete it, it stays with bereit:true and a dead pid (wirtLebt()). 1.9 (E3):
  // per slot; when the host lives, no fehler entry counts; when it is dead, a fatal entry names the reason (wirt_fehler).
  pruefeWirt(slots: number[]): void {
    const ordner = (this.opt.wirtOrdner ?? (() => wirtOrdnerVorgabe()))();
    for (const slot of slots) {
      const u = wirtStand(ordner, slot);
      if (u.lebt) continue;
      if (u.fatal !== null) {
        fehl('wirt_fehler', `the Surge host for slot ${slot} stopped with an error (${u.fatal}); fix it and start it with djk-instrumente --arr${slot}`);
      }
      fehl('wirt_fehlt', `the Surge host for production slot ${slot} is not running; start it with djk-instrumente --arr${slot} (agent tool: instrumente)`);
    }
  }

  // 1.9 U3 (acceptance run u3-abnahme-2, W2c): after a freeze of our own, the report "stopped" (status 0, new arrangement number) follows the
  // /e/freeze event by a moment. With two Surge tracks the export started the second freeze on the stale report "freeze running" and refused
  // transport_laeuft after the first track was already frozen. Bounded wait for the report; a transport that really runs is still refused by
  // the checks of the freeze itself, after at most this wait.
  // 1.9 T12: the same wait for a freeze, export or bounce that starts right after a freeze of this server (two proj_freeze calls in a row hit the stale
  // report). Only when our own freeze ended less than RUHE_WARTE_MS ago: a transport that nobody froze for is refused at once, without a wait.
  async warteNachEigenemFreeze(): Promise<void> {
    if (this.arr !== null && this.arr.status !== 0 && Date.now() - this.eigenFreezeEnde < RUHE_WARTE_MS) await this.warteRuhe();
  }

  private async warteRuhe(): Promise<void> {
    const bis = Date.now() + RUHE_WARTE_MS;
    while (Date.now() < bis) {
      const nr = this.zugang.offen()?.projekt.wiedergabe_rev;
      if (this.arr !== null && this.arr.status === 0 && this.arr.nr === nr) return;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  // Freeze an: Prüfungen, dann die Sperre (Spec 6.33: vor tempoAnMaster), Echtzeit-Durchlauf, Eintrag, Freigabe in jedem Ausgang
  private async friereEinUndSetze(spurId: string, name: string): Promise<{ rev: number; projekt: Projekt }> {
    const vorher = sucheSpur(this.offen().projekt, spurId) ?? fehl('spur_unbekannt', `there is no track ${spurId}`);
    const b = klingendeNoten(vorher) > 0 ? freezeBereich(vorher) : null;
    if (b === null) return fehl('spur_leer', `${vorher.name} has no notes that sound`);
    if (b.bis_beat - b.von_beat > FREEZE_MAX_BEATS) {
      fehl('zu_gross', `a freeze covers at most ${FREEZE_MAX_BEATS} beats (${vorher.name}: beat ${b.von_beat} to ${b.bis_beat})`);
    }
    if (this.arr === null) fehl('kein_kernstand', 'the core has not reported its arrangement state yet');
    await this.warteNachEigenemFreeze();
    if (this.arr.status !== 0) fehl('transport_laeuft', 'stop the transport first');
    this.pruefeKarteAktiv();
    this.pruefeWirt([...wirtSlots(vorher)].sort());
    // 1.9 U5 (O28): the host plays the project's Surge parameter map before the core freezes
    const spiegel = await this.zugang.wirtSpiegel?.();
    if (spiegel && spiegel.length > 0) {
      fehl('wirt_spiegel_fehler', `the Surge host did not take the parameter map (${spiegel.join('; ')}); the frozen sound would differ from the project`);
    }
    const frei = this.zugang.sperreLaden();                             // wirft 409 beschaeftigt, solange ein Öffnen oder Anlegen läuft (6.32)
    try {
      await this.zugang.beendeVorhoeren();                             // 1.14 (R8): the freeze needs the main playback loaded (nicht_geladen)
      await this.zugang.tempoAnMaster(b.von_beat);                       // master = project tempo, under a map its tempo at the start
      const r = await this.friereEin(spurId, b);
      return await this.setze(spurId, r.freeze, `Freeze ${name}`, r.sicht);
    } catch (e) {
      this.verwirfFreezeDatei();
      throw e;
    } finally { this.freezeDatei = null; this.eigenFreezeEnde = Date.now(); frei(); }
  }

  // Fix-Runde S3 R4: die Datei dieses Durchlaufs, die nie ins Projekt kam (veraltet, falsche Größe), bleibt nicht als Waise im Arbeitsordner. Nie
  // gelöscht wird eine Datei, auf die das Projekt oder ein Eintrag des Verlaufs (eine Undo-Stufe) zeigt. Fix-Runde 2 F1: nur eine Datei, die dieser
  // Durchlauf nachweislich selbst geschrieben hat (/e/freeze 0); bei /e/freeze 2 (es gab sie schon, K3 ersetzt nie), Abbruch, Frist, Stille,
  // Kern-Neustart und Server-Stopp ist freezeDatei null und nichts wird gelöscht. Grenze: schreibt ein Kern die Datei erst nach der Frist, bleibt sie.
  private verwirfFreezeDatei(): void {
    const name = this.freezeDatei;
    this.freezeDatei = null;
    if (name === null) return;
    const o = this.zugang.offen();
    if (!o) return;                                                      // RR1: ohne offenes Projekt nicht prüfbar, also bleibt die Datei
    if ((JSON.stringify(o.projekt).includes(name) || JSON.stringify(o.verlauf.eintraegeNach(-1)).includes(name))) return;
    try { fs.rmSync(path.join(this.zugang.arbeitsordner(), name), { force: true }); } catch (e) {
      this.ctx.log({ typ: 'proj_freeze_waise', datei: name, fehler: (e as Error).message });
    }
  }

  // Ein Echtzeit-Durchlauf im Kern (/k/arr/freeze, K3), Ergebnis: das Freeze-Feld (noch nicht im Projekt) und die Sicht der Spur zu Beginn.
  private async friereEin(spurId: string, b: { von_beat: number; bis_beat: number }): Promise<{ freeze: Freeze; sicht: string }> {
    const o = this.offen();
    const spur = sucheSpur(o.projekt, spurId) ?? fehl('veraltet', `track ${spurId} no longer exists`);
    const sicht = this.sicht(o.projekt, spurId) ?? fehl('veraltet', `track ${spurId} no longer exists`);
    if (this.arr === null || this.arr.nr !== o.projekt.wiedergabe_rev) {
      fehl('nicht_geladen', `the core plays arrangement ${this.arr?.nr ?? '-'}, the project is at ${o.projekt.wiedergabe_rev}`);
    }
    if (this.arr.status !== 0) fehl('transport_laeuft', 'stop the transport first');
    this.pruefeKarteAktiv();                                            // again right before the send: the ramp to the start tempo ran in between
    const arbeitsordner = this.zugang.arbeitsordner();
    const nr = spur.nr, kennung = this.zugang.naechsteNummer();         // Spec 6.25: aus dem einen Zähler der Instanz, nie zweimal
    if (!Number.isInteger(kennung) || kennung < 0 || kennung > KENNUNG_MAX) fehl('zu_gross', `freeze ids of this instance are used up (${kennung})`);
    const fristMs = Math.ceil(hatKarte(o.projekt) ? fristMsKarte(o.projekt, b.von_beat, b.bis_beat, FREEZE_NACHLAUF_BEATS + 4)
      : (b.bis_beat - b.von_beat + FREEZE_NACHLAUF_BEATS + 4) * 60_000 / o.projekt.tempo_bpm) + (this.opt.zugabeMs ?? 5000);
    const ende = this.warteAufFreeze(nr, kennung, fristMs);             // vor dem Senden: /e/freeze darf nicht vorbeilaufen
    let id = -1;
    try {
      id = this.ctx.sende('/k/arr/freeze', { quelle: this.ctx.quelle(), spur: nr, von_beat: b.von_beat, bis_beat: b.bis_beat, kennung });
      this.abbruch.set(id, '');
      // maxMs 4 s: without it warteQuittung gives up after 400 ms, and a core that answers later (a loaded machine) was reported as not answering at all
      // The stop of the server (schliesse) ends this wait too: it used to end only the wait for /e/freeze below, so a stop that came before the core's receipt
      // (a loaded machine, CI 365 to 374) was held for the whole 4 s and then answered kein_kernstand instead of freeze_fehler
      const q = await this.bisSchluss(this.ctx.warteQuittung(id, undefined, false, 4000));
      if (q === 'geschlossen') fehl('freeze_fehler', 'the server is shutting down; the freeze was abandoned and nothing was saved');
      if (q === null) fehl('kein_kernstand', 'no answer from the core to /k/arr/freeze');
      if (q.status === 6 || q.status === 7) freezeAbgelehnt(q.grund, hatKarte(this.offen().projekt));
      const e = await ende.versprechen;
      if (e.art === 'neustart') fehl('freeze_fehler', 'the core restarted during the freeze; nothing was saved');
      if (e.art === 'geschlossen') fehl('freeze_fehler', 'the server is shutting down; the freeze was abandoned and nothing was saved');
      if (e.art === 'stille') fehl('freeze_fehler', `no message from the core for ${this.opt.stilleMs ?? 2000} ms (core lost?); nothing was saved`);
      if (e.art === 'frist') fehl('freeze_fehler', `no /e/freeze within ${fristMs} ms; nothing was saved`);
      if (e.status !== 0) {
        const g = this.abbruch.get(id) ?? '';
        if (g) freezeAbgelehnt(g, hatKarte(this.offen().projekt));
        fehl('freeze_fehler', e.status === 1 ? 'the core aborted the freeze; nothing was saved' : 'the core did not write the freeze file; nothing was saved');
      }
      this.freezeDatei = freezeDateiName(nr, kennung);                   // /e/freeze 0: der Kern hat sie für diesen Lauf geschrieben (R4, F1)
      const sha256 = await pruefeFreezeDatei(arbeitsordner, nr, kennung, e.frames);
      return { freeze: { datei: freezeDateiName(nr, kennung), frames: e.frames, kennung, sha256, von_beat: b.von_beat }, sicht };
    } finally {
      ende.weg();
      this.abbruch.delete(id);
    }
  }

  // The wait `p` (a receipt), or 'geschlossen' as soon as schliesse() runs, whichever comes first; `p` itself is left to run out on its own
  private async bisSchluss<T>(p: Promise<T>): Promise<T | 'geschlossen'> {
    if (this.zu.signal.aborted) return 'geschlossen';
    let abhoeren = (): void => {};
    const zu = new Promise<'geschlossen'>((ok) => {
      const f = (): void => ok('geschlossen');
      this.zu.signal.addEventListener('abort', f, { once: true });
      abhoeren = () => this.zu.signal.removeEventListener('abort', f);
    });
    try { return await Promise.race([p, zu]); } finally { abhoeren(); }
  }

  // Wartet auf /e/freeze dieses Freeze, längstens die Frist; ein neuer Kern (ereignis) oder Stille (keine Meldung des Kerns) beendet früher
  private warteAufFreeze(spur: number, kennung: number, fristMs: number): { versprechen: Promise<FreezeEnde>; weg: () => void } {
    return this.warteAuf(`${spur}:${kennung}`, fristMs);
  }
  warteAuf(k: string, fristMs: number): { versprechen: Promise<FreezeEnde>; weg: () => void } {
    const stilleMs = this.opt.stilleMs ?? 2000;
    let uhr: ReturnType<typeof setTimeout> | undefined, takt: ReturnType<typeof setInterval> | undefined;
    this.letzteMeldungMs = Date.now();                                   // die Stille zählt ab dem Senden
    const versprechen = new Promise<FreezeEnde>((ok) => {
      const ende = (e: FreezeEnde): void => { clearTimeout(uhr); clearInterval(takt); this.wartend.delete(k); ok(e); };
      this.wartend.set(k, ende);
      uhr = setTimeout(() => ende({ art: 'frist' }), fristMs);
      takt = setInterval(() => { if (Date.now() - this.letzteMeldungMs > stilleMs) ende({ art: 'stille' }); }, Math.min(250, Math.max(10, stilleMs / 4)));
    });
    return { versprechen, weg: () => { clearTimeout(uhr); clearInterval(takt); this.wartend.delete(k); } };
  }

  // Freeze setzen oder verwerfen als eine undo-fähige Änderung. `sicht`: die Spur muss noch so sein wie beim Start des Freeze.
  private async setze(spurId: string, freeze: Freeze | null, label: string, sicht: string | null): Promise<{ rev: number; projekt: Projekt }> {
    const o = this.offen();
    if (!sucheSpur(o.projekt, spurId)) fehl('veraltet', `track ${spurId} no longer exists`);
    if (sicht !== null && this.sicht(o.projekt, spurId) !== sicht) fehl('veraltet', 'notes, device or tempo changed during the freeze; nothing was saved');
    const meta: Meta = { quelle: this.ctx.quelle(), label };
    const w = aendereStand(o.verlauf, o.projekt, setzeFreeze(o.projekt, spurId, freeze), meta, this.zugang.haken());
    if (w.eintrag !== null) {
      if (freeze !== null) this.freezeDatei = null;                      // RR1: ab hier zeigt project.json auf die Datei, sie gehört dem Projekt
      this.schritte.push({ rev: w.projekt.rev, label });                 // gespeichert: ab hier stimmt „nothing was changed“ nicht mehr (R1)
      await this.zugang.uebernimm(w, meta);
    }
    const jetzt = this.offen();
    return { rev: jetzt.projekt.rev, projekt: jetzt.projekt };
  }

  // Default range of export and loudness without von_beat/bis_beat: the loop bracket when it is on, otherwise the whole song from beat 0 to the end
  // of the last clip on any track (2026-11-06; before, the bracket was used even when off, so a fresh project always exported beats 0..32).
  // A workbench module with a remembered length (a loop range is set) exports the module length 0..laenge_beats instead: the range is for listening,
  // not for the file.
  songBereich(modul = false): { von: number; bis: number } {
    const p = this.offen().projekt;
    if (modul && p.werkbank?.laenge_beats !== undefined) return { von: 0, bis: p.werkbank.laenge_beats };
    if (p.loop.an) return { von: p.loop.von_beat, bis: p.loop.bis_beat };
    let bis = 0;
    for (const s of p.spuren) for (const c of s.clips) bis = Math.max(bis, c.start_beat + c.laenge_beats);
    return { von: 0, bis };
  }

  // Prüfungen von Export und Lautheit: nur von_beat und bis_beat, Bereich 1 bis EXPORT_MAX_BEATS Beats ab Beat 0 (default: songBereich), kein anderer
  // Lauf, kein Transport, kein Audio in Vorbereitung.
  // nurSpuren (Merge, P6): audio_fehlt zählt nur diese Spuren (Standard: alle)
  pruefeBereich(d: Record<string, unknown>, erlaubt: readonly string[] = ['von_beat', 'bis_beat'], nurSpuren?: string[], modul = false,
    mitTransport = true): { von: number; bis: number } {
    for (const k of Object.keys(d)) if (!erlaubt.includes(k)) fehl('argument_ungueltig', `unknown field ${k}`);
    for (const k of ['von_beat', 'bis_beat']) {
      if (d[k] !== undefined && (typeof d[k] !== 'number' || !Number.isFinite(d[k]))) fehl('argument_ungueltig', `${k}: a number is required`);
    }
    this.pruefeSchreiben();
    const o = this.offen();
    const vorgabe = this.songBereich(modul);
    const von = (d.von_beat as number | undefined) ?? vorgabe.von, bis = (d.bis_beat as number | undefined) ?? vorgabe.bis;
    if (!(von >= 0) || !(bis - von >= 1) || bis - von > EXPORT_MAX_BEATS) {
      fehl('export_bereich', `beat ${von} to ${bis}: the export starts at beat 0 or later and is 1 to ${EXPORT_MAX_BEATS} beats long`);
    }
    // ANALYZE: the analysis checks neither the lock nor the transport here (rendereStreifen does, later)
    if (mitTransport) {
      this.pruefeFrei();                                                 // ein laufender Freeze meldet Status 3: beschaeftigt, nicht transport_laeuft
      if (this.arr && this.arr.status !== 0) fehl('transport_laeuft', 'stop the transport first');
    }
    const fehlt = fehlendesAudio(nurSpuren ? { ...o.projekt, spuren: o.projekt.spuren.filter((s) => nurSpuren.includes(s.id)) } : o.projekt, von, bis);
    if (fehlt.length) fehl('audio_fehlt', `audio clip ${fehlt.join(', ')} is still being prepared; try again in a moment`);
    return { von, bis };
  }

  // Spec 2.5: Wirt-Spuren vorher einfrieren, eine nach der anderen (mit Sperre wie /proj/freeze, Spec 6.23, 6.33), dann die Export-Wiedergabe schreiben
  // (nie geladen; der Aufrufer löscht die Datei). was: für die Meldung „new notes … during the <was>“.
  async friereEinUndSchreibe(was: string): Promise<{ jetzt: ProjOffen; p: Projekt; w: { nr: number; datei: string } }> {
    // 1.9 (E3): the hosts of every slot that must be frozen are checked before the first freeze, so a dead second host does not leave the first track frozen
    this.pruefeWirt([...new Set(this.offen().projekt.spuren.filter(brauchtFreeze).flatMap(wirtSlots))].sort());
    let erster = true;
    for (const id of this.offen().projekt.spuren.map((s) => s.id)) {
      const s = sucheSpur(this.offen().projekt, id);
      if (!s || !brauchtFreeze(s)) continue;
      if (!erster) await this.warteRuhe();                              // 1.9 U3: the second freeze must not start on the stale report of the first one
      erster = false;
      await this.friereEinUndSetze(id, s.name);
    }
    const jetzt = this.offen();
    const p = jetzt.projekt;
    const offen = p.spuren.filter(brauchtFreeze).map((s) => s.name);
    if (offen.length) fehl('veraltet', `new notes on ${offen.join(', ')} during the ${was}; nothing was written`);
    const w = this.zugang.schreibeWiedergabe(exportSicht(p));
    // B4: checked in the same tick as the translation: every clip with note targets got its exact render, else the file holds the source or an older
    // render (an edit came in after the wait)
    if (was === 'export' && this.zugang.notenExakt && !this.zugang.notenExakt()) {
      fs.rmSync(w.datei, { force: true });
      throw this.notenRenderFehlt();
    }
    return { jetzt, p, w };
  }

  // B4: waits up to 60 s for the note renders of the open project. A render that cannot come (program missing, failed job) or does not come in time
  // refuses with noten_render_fehlt; the text says which of the causes it is.
  async wartePaNoten(): Promise<void> {
    if (this.zugang.notenBereit && !(await this.zugang.notenBereit(60_000))) throw this.notenRenderFehlt();
  }
  private notenRenderFehlt(): ProjFehler {
    // the texts are literals (tests/proj_reasons_text.test.mjs): the same words as the states noten_programm_fehlt, noten_kurve_fehlt, noten_render_fehler
    switch (this.zugang.notenFehlerGrund?.() ?? null) {
      case null: return new ProjFehler(409, 'noten_render_fehlt');
      case 'noten_programm_fehlt': return new ProjFehler(409, 'noten_render_fehlt', { text: 'cypherdj-noten is not built or not installed' });
      case 'noten_kurve_fehlt':
        return new ProjFehler(409, 'noten_render_fehlt',
          { text: 'the pitch curve of this clip is gone and cannot be recomputed here; detect the notes again' });
      default: return new ProjFehler(409, 'noten_render_fehlt', { text: 'the note edit could not be rendered; the clip plays without it' });
    }
  }

  async exportiere(d: Record<string, unknown>): Promise<ExportAntwort> { return exportiere(this, d); }

  // Slice 2 (E10): the playback for the single render of `s`: the export view without the lanes of all other tracks, the own ones stay. null if no
  // other track has a lane (the shared export playback is already right then). The caller deletes the file after the render.
  // 1.10 T10: `behalte` = the other tracks that run in this render (the members of a group entry and the key sources of its path).
  schreibeOhneFremdeLanes(p: Projekt, s: Spur, behalte: readonly Spur[] = schluesselPlan(p, s).spuren): { nr: number; datei: string } | null {
    const q = ohneFremdeLanen(p, s, behalte);
    return q ? this.zugang.schreibeWiedergabe(q) : null;
  }

  // One offline render of the loaded export playback `nr` into `aus` with a controls file: the part that lautheit() and the per-track export share.
  // The caller owns this.renderAbbruch (set before, cleared after) and removes the files.
  rendereTeil(o: { p: Projekt; nr: number; von: number; bis: number; aus: string; reglerDatei: string; regler: Record<string, number>;
    nurSchluessel: string[]; trockenAus: boolean; env?: Record<string, string> }): Promise<RenderAntwort> {
    fs.writeFileSync(o.reglerDatei, JSON.stringify(o.regler));
    const dauer = dauerMs(o.p, o.von, o.bis);
    return rendere({ programm: (this.opt.render ?? (() => [renderProgramm()]))(), nr: o.nr, von_beat: o.von, bis_beat: o.bis, bpm: renderBpm(o.p, o.von),
      aus: o.aus, arbeitsordner: this.zugang.arbeitsordner(), spurRegler: o.reglerDatei, ohneZustand: true, instanz: (this.opt.instanz ?? instanz)(),
      // 1.10: alle am PM, damit die Summe dem Standard-Export gleicht (AK24)
      zeitlimitMs: Math.ceil(4 * dauer) + 60_000, abbruch: this.renderAbbruch!.signal, abgriff: 'produktion', nurSchluessel: o.nurSchluessel,
      trockenAus: o.trockenAus, env: o.env });
  }

  async exportiereMidi(d: Record<string, unknown>): Promise<ExportMidiAntwort> { return exportiereMidi(this, d); }

  async exportiereSpuren(d: Record<string, unknown>): Promise<ExportSpurenAntwort> { return exportiereSpuren(this, d); }

  zeigeExport(d: Record<string, unknown>): { ordner: string } { return zeigeExport(this, d); }

  // Paket 1.18, E-b (POST /proj/lautheit): Lautheit je belegter Spur und als Summe, offline, auf Anfrage. Gleicher Anfang wie der Export (Bereich, Wirt-
  // Spuren einfrieren, Export-Wiedergabe). Ein Render je Spur mit --ohne-zustand und einer Regler-Datei, in der alle anderen Spuren stumm stehen
  // (Fader und Pan der Spur aus dem Projekt, Master wie ein frisch gestarteter Kern, der Limiter bleibt), dazu ein Render aller Spuren für die Summe
  // mit den Reglern des Projekts. Eine Spur mit Mute, Fader aus oder (bei irgendeinem Solo im Projekt) ohne Solo wird nicht gerendert (stumm: true). Unter
  // STILLE_DB Spitze sind die Zahlen null; liegt die Lautheit auf dem Gate-Boden von ffmpeg, ist lufs_i null und unter_messgrenze true (S3-Fix G2).
  // Curve: with `je_takte` the answer also carries `verlauf`, the loudness and true peak per window of that many bars, cut from the frame log of the
  // SAME render and the same ffmpeg pass (no render per window). The renders are independent, so up to renderParallel run at once (each is a separate
  // process at nice 19); a failure aborts the others and is thrown after they ended. A track whose clips all rest (jam `ruht`) is not rendered: it
  // plays nothing by the definition of belegteSpuren, and the entry says grund 'ruht' with the clip ids.
  async lautheit(d: Record<string, unknown>): Promise<LautheitAntwort> {
    await this.warteNachEigenemFreeze();                                 // 1.9 T12
    const { von, bis } = this.pruefeBereich(d, ['von_beat', 'bis_beat', 'je_takte', 'ohne_master']);
    if (d.ohne_master !== undefined && typeof d.ohne_master !== 'boolean') fehl('argument_ungueltig', 'ohne_master: true or false is required');
    const kurve = leseKurve(d.je_takte, this.offen().projekt.taktart, von, bis, fehl);
    const t0 = Date.now();
    if (brauchtEchtzeit(this.offen().projekt)) {
      fehl('host_insert_echtzeit', 'a plugin stage is active; the loudness measurement renders offline and cannot capture it');
    }
    this.belege({ art: 'lautheit' });
    let tmp: string | null = null;
    try {
      const { jetzt, p, w } = await this.friereEinUndSchreibe('loudness measurement');
      try {
        const dir = tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-lautheit-'));
        this.renderAbbruch = new AbortController();
        if (this.geschlossen) this.renderAbbruch.abort();
        const render = async (name: string, regler: Record<string, number>, nrW = w.nr, nurSchluessel: string[] = [], trockenAus = false): Promise<Messung> => {
          const aus = path.join(dir, `${name}.wav`);
          const r = await this.rendereTeil({ p, nr: nrW, von, bis, aus, reglerDatei: path.join(dir, `${name}.json`), nurSchluessel, trockenAus,
            regler: d.ohne_master === true ? { ...regler, ...masterVorStufe(p) } : regler });
          return messeRender(r, aus, this.opt.ffmpeg, kurve, von, p.tempo_karte, p.tempo_bpm);
        };
        // the jobs fill their places in the lists by index, so the answer keeps the order of the old serial loop whatever finishes first
        const jobs: (() => Promise<void>)[] = [];
        const spuren = new Zeilen<SpurLautheit, SpurReihe>();
        const gruppen = new Zeilen<GruppenLautheit, GruppenReihe>(), returns = new Zeilen<GruppenLautheit, GruppenReihe>();
        // E10: isolation. A lane of another track would override its base mute = 1 in the single render, so this render gets a playback without
        // the lanes of the other tracks (only written when there are some), deleted right after (BEHALTE 5 would push out the loaded playback).
        // C5-1: the playback is the reduced copy of the entry (loudness_streifen.ts); null (live project, nothing to remove) or streifenVoll: the old way
        const einzeln = async (s: Spur, behalte: readonly Spur[] | undefined, pf: Pfad, pl: SchluesselPlan,
          ...a: [string, Record<string, number>]): Promise<Messung> => {
          const q = this.opt.streifenVoll ? null : streifenSicht(p, pf, pl, s, behalte ?? pl.spuren);
          const einzel = q ? this.zugang.schreibeWiedergabe(q) : this.schreibeOhneFremdeLanes(p, s, behalte);
          try { return await render(a[0], a[1], einzel?.nr, pl.ids); } finally { if (einzel) fs.rmSync(einzel.datei, { force: true }); }
        };
        const eintrag = <T>(kopf: object, m: Messung, mehr: object = {}): T =>
          ({ ...kopf, ...m.l, spitze_db: m.r.spitze_db, stumm: m.r.spitze_db <= STILLE_DB, unter_messgrenze: m.unter, ...mehr }) as T;
        let summe!: Messung;
        jobs.push(async () => { summe = await render('summe', reglerAusProjekt(p)); });
        // S3-Fix G3: mit irgendeinem Solo im Projekt klingt im Mix nur, was Solo trägt; 1.10 wie der Mischer (arr_output.cpp Schritt 1):
        // auch ein Gruppen-Solo zählt, und ein Mitglied einer Solo-Gruppe klingt
        const lauf = this.zugang.maschinenLauf?.();
        for (const s of belegteSpuren(p, von, bis, lauf)) {
          const kopf = { spur_id: s.id, nr: s.nr, name: s.name };
          // a machine track plays its pattern from the machine launch, not from clips: it is not at rest (L3)
          const ru = maschinenKlingt(p, s, lauf) ? { ruhend: [], stumm: [], spielt: true } : ruhendeClips(s, von, bis);
          const { grund, ...ruht } = stilleAngaben(ru);
          const stumm = { ...kopf, ...OHNE_LAUTHEIT, spitze_db: -200, stumm: true, unter_messgrenze: false, ...ruht };
          // a track whose clips all rest or are muted plays nothing, whatever its mute says: the reason is the clip
          if (!ru.spielt) { spuren.fest({ ...stumm, grund: grund ?? GRUND_RUHT }); continue; }
          // E10: the base values decide only for a track without a fader/mute/solo lane (a lane can un-mute it)
          const lane = (s.automation ?? []).some((l) => l.ziel === 'fader' || l.ziel === 'mute' || l.ziel === 'solo');
          if (stummImMix(p, s) && !lane) { spuren.fest(stumm); continue; }
          const pf = pfadVon(p, s), pl = schluesselPlan(p, pf);
          spuren.job(jobs, kopf, () => einzeln(s, undefined, pf, pl, `spur-${s.nr}`, reglerEinzeln(s, p)),
            (m) => eintrag(kopf, m, ruht));
        }
        // 1.10 T10 (AK24): one entry per group with members and one per return. A group runs its members, its strip, its target chain and the returns
        // they feed; a return runs the mix with --trocken-aus (only its wet part is measured). What the mix silences is not rendered.
        for (const g of p.gruppen ?? []) {
          const mit = mitgliederVon(p, g);
          if (!mit.length) continue;
          const kopf = { gruppe_id: g.id, nr: g.nr, name: g.name };
          if (gruppeStummImMix(p, g) || mit.every((m) => stummImMix(p, m) && !hatLane(m))) {
            gruppen.fest({ ...kopf, ...OHNE_LAUTHEIT, spitze_db: -200, stumm: true, unter_messgrenze: false });
            continue;
          }
          const pf = pfadVonGruppe(p, g), sl = schluesselPlan(p, pf);
          gruppen.job(jobs, kopf, () => einzeln(mit[0], [...mit.slice(1), ...sl.spuren], pf, sl, `gruppe-${g.nr}`, reglerGruppe(g, p)),
            (m) => eintrag(kopf, m));
        }
        for (const x of p.returns ?? []) {
          const kopf = { return_id: x.id, nr: x.nr, name: x.name };
          if (returnStummImMix(p, x) || !returnGespeist(p, x)) {
            returns.fest({ ...kopf, ...OHNE_LAUTHEIT, spitze_db: -200, stumm: true, unter_messgrenze: false });
            continue;
          }
          const quellen = schluesselReturns(p, x).map((y) => `ret/${y.nr}`);
          returns.job(jobs, kopf, () => render(`return-${x.nr}`, reglerReturn(x, p), w.nr, quellen, true), (m) => eintrag(kopf, m));
        }
        await mitGrenze(jobs, Math.max(1, this.opt.renderParallel ?? RENDER_PARALLEL), () => this.renderAbbruch?.abort());
        const antwort: LautheitAntwort = { von_beat: von, bis_beat: bis, spuren: spuren.eintraege,
          summe: { ...summe.l, spitze_db: summe.r.spitze_db, unter_messgrenze: summe.unter, regler_quelle: summe.r.regler_quelle },
          gruppen: gruppen.eintraege, returns: returns.eintraege, ...(d.ohne_master === true ? { messpunkt: 'vor_master' as const } : {}),
          rechenzeit_s: Math.round((Date.now() - t0) / 100) / 10 };
        if (kurve) {
          antwort.verlauf = { je_takte: kurve.je_takte, takt_beats: kurve.takt_beats, grenzen_beat: kurve.grenzen,
            takt: kurve.grenzen.slice(0, -1).map((g) => Math.round((g / kurve.takt_beats + 1) * 100) / 100), summe: summe.reihe ?? leereReihe(kurve),
            spuren: spuren.verlauf(), gruppen: gruppen.verlauf() as LautheitVerlauf['gruppen'], returns: returns.verlauf() as LautheitVerlauf['returns'] };
        }
        this.ctx.log({ typ: 'proj_lautheit', slug: jetzt.slug, nr: w.nr, von_beat: von, bis_beat: bis, spuren: spuren.length });
        return antwort;
      } finally {
        this.renderAbbruch = null;
        fs.rmSync(w.datei, { force: true });                             // die Export-Wiedergabe verdrängt sonst die geladene (BEHALTE 5)
        if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      }
    } catch (e) { throw this.nachFehler(e); } finally { this.gib(); }
  }

  // ANALYZE window, slice 1 (POST /proj/analyse): checks that need no lock. Argument fields, Stop Cypher, open project, range (as the export, with the
  // default of songBereich), then the sources: a vanished track, group or return is refused here, before anything is rendered. The lock and the
  // transport are not looked at: a cached answer or a join with the running analysis must work while another run holds the lock.
  analyseVorpruefung(d: Record<string, unknown>): { slug: string; rev: number; von: number; bis: number; tempo_bpm: number; tempo_karte?: TempoEintrag[] } {
    for (const k of Object.keys(d)) if (!['quelle', 'vergleich', 'von_beat', 'bis_beat', 'ohne_freeze', 'ohne_master'].includes(k)) fehl('argument_ungueltig',
      `unknown field ${k}`);
    if (d.ohne_freeze !== undefined && typeof d.ohne_freeze !== 'boolean') fehl('argument_ungueltig', 'ohne_freeze: true or false is required');
    if (d.ohne_master !== undefined && typeof d.ohne_master !== 'boolean') fehl('argument_ungueltig', 'ohne_master: true or false is required');
    if (d.quelle === undefined) fehl('argument_ungueltig', 'quelle: a source {art, id} is required');
    const q = analyseQuelleLesen(d.quelle, 'quelle');
    // null = no comparison; a reference (slice 2) is allowed here and never as `quelle`
    const v: AnalyseQuelle | RefQuelle | undefined = d.vergleich === undefined || d.vergleich === null ? undefined
      : istRefQuelle(d.vergleich) ? refQuelleLesen(d.vergleich, 'vergleich') : analyseQuelleLesen(d.vergleich, 'vergleich');
    if (v && quellenSchluessel(v) === quellenSchluessel(q)) fehl('argument_ungueltig',
      'vergleich: the comparison must be another strip than quelle; a strip against itself has nothing to compare');
    const { von, bis } = this.pruefeBereich({ von_beat: d.von_beat, bis_beat: d.bis_beat }, ['von_beat', 'bis_beat'], undefined, false, false);
    const o = this.offen(), p = o.projekt;
    for (const x of v ? [q, v] : [q]) {
      if (x.art === 'spur' && !sucheSpur(p, x.id!)) fehl('spur_unbekannt', `there is no track ${x.id}`);
      if (x.art === 'gruppe' && !(p.gruppen ?? []).some((g) => g.id === x.id)) fehl('gruppe_unbekannt', `there is no group ${x.id}`);
      if (x.art === 'return' && !(p.returns ?? []).some((r) => r.id === x.id)) fehl('return_unbekannt', `there is no return ${x.id}`);
    }
    return { slug: o.slug, rev: p.rev, von, bis, tempo_bpm: p.tempo_bpm, ...stempelKarte(p) };
  }

  /** Strand 5 slice 6 (masking over all pairs): the tracks that sound in the range with the length of their insert chain. The same selection as
   *  rendereStreifen applies to a track (something plays in the range); a track the mix mutes is still listed and comes back as a silent part. */
  klingendeSpuren(von: number, bis: number): { id: string; name: string; kette: number }[] {
    const belegt = belegteSpuren(this.offen().projekt, von, bis, this.zugang.maschinenLauf?.());
    return belegt.map((s) => ({ id: s.id, name: s.name, kette: (s.inserts ?? []).length }));
  }

  /** Strand 5 slice 5 (tame resonances): where `n` new EQ bands of the strip `q` can go: the length of its chain and the EQ stage (switched on) that takes
   *  them: the first with at least `n` free bands, else the one with the most free bands (at least one); null = no EQ stage with a free band. */
  resonanzZiel(q: AnalyseQuelle, n: number): ResonanzStrang | null {
    const strang = sucheStrang(this.offen().projekt, q.art === 'master' ? 'master' : q.id ?? '');
    if (!strang) return null;
    const kette = strang.inserts ?? [];
    let beste: { insert_id: string; frei: number[] } | null = null;
    for (const i of kette) {
      if (i.art !== 'eq' || !i.an) continue;
      const frei = [1, 2, 3, 4, 5, 6, 7, 8].filter((b) => !i.werte[`b${b}/an`]);
      if (frei.length >= n) { beste = { insert_id: i.id, frei }; break; }
      if (frei.length && (!beste || frei.length > beste.frei.length)) beste = { insert_id: i.id, frei };
    }
    return { id: q.art === 'master' ? 'master' : q.id ?? '', kette: kette.length, eq: beste };
  }

  /** ANALYZE slice 1: renders the strips `quellen` (one render each, as lautheit() renders that kind) under the output lock `{art: 'analyse'}` and hands the
   *  WAVs to `nimm` while they exist. A strip the mix silences is a part with `stumm: true` and no render. Everything temporary is gone when this returns,
   *  whatever happens. Unlike lautheit() the transport may run when no track needs a freeze (the offline render does not touch the playing core). */
  async rendereStreifen<T>(quellen: AnalyseQuelle[], von: number, bis: number, ohneFreeze: boolean,
    nimm: (r: { rev: number; slug: string; tempo_bpm: number; tempo_karte?: TempoEintrag[];
      /** The model the strips were rendered from (read only: copy what is needed before the first await). */
      projekt: Projekt;
      teile: ({ name: string; datei: string; spitze_db: number; frames: number } | { name: string; stumm: true })[] }) => Promise<T>,
    opt: { ohneMaster?: boolean } = {}): Promise<T> {
    return this.analyseLauf(quellen, ohneFreeze, true, async ({ jetzt, p, w, render: render0 }) => {
      const wnr = w!.nr;
      // B1: ohne_master takes the production master stages and its fader out of every render of this call
      const render: typeof render0 = (name, regler, ...rest) => render0(name, opt.ohneMaster ? { ...regler, ...masterVorStufe(p) } : regler, ...rest);
      const teile: ({ name: string; datei: string; spitze_db: number; frames: number } | { name: string; stumm: true })[] = [];
      for (const x of quellen) {
        if (x.art === 'spur') {
          const s = sucheSpur(p, x.id ?? '') ?? fehl('spur_unbekannt', `there is no track ${x.id}`);
          // as lautheit(): the base values decide only for a track without a fader/mute/solo lane; a track with nothing in the range is not rendered
          const belegt = belegteSpuren(p, von, bis, this.zugang.maschinenLauf?.()).includes(s);
          if ((stummImMix(p, s) && !hatLane(s)) || !belegt) { teile.push({ name: s.name, stumm: true }); continue; }
          const einzel = this.schreibeOhneFremdeLanes(p, s);
          try { teile.push({ name: s.name, ...await render(`spur-${s.nr}`, reglerEinzeln(s, p), einzel?.nr ?? wnr, schluesselPlan(p, s).ids) }); }
          finally { if (einzel) fs.rmSync(einzel.datei, { force: true }); }
        } else if (x.art === 'gruppe') {
          const g = (p.gruppen ?? []).find((y) => y.id === x.id) ?? fehl('gruppe_unbekannt', `there is no group ${x.id}`);
          const mit = mitgliederVon(p, g);
          if (gruppeStummImMix(p, g) || mit.every((m) => stummImMix(p, m) && !hatLane(m))) { teile.push({ name: g.name, stumm: true }); continue; }
          const sl = schluesselPlan(p, pfadVonGruppe(p, g));
          const einzel = this.schreibeOhneFremdeLanes(p, mit[0], [...mit.slice(1), ...sl.spuren]);
          try { teile.push({ name: g.name, ...await render(`gruppe-${g.nr}`, reglerGruppe(g, p), einzel?.nr ?? wnr, sl.ids) }); }
          finally { if (einzel) fs.rmSync(einzel.datei, { force: true }); }
        } else if (x.art === 'return') {
          const r = (p.returns ?? []).find((y) => y.id === x.id) ?? fehl('return_unbekannt', `there is no return ${x.id}`);
          if (returnStummImMix(p, r) || !returnGespeist(p, r)) { teile.push({ name: r.name, stumm: true }); continue; }
          teile.push({ name: r.name, ...await render(`return-${r.nr}`, reglerReturn(r, p), wnr, schluesselReturns(p, r).map((y) => `ret/${y.nr}`), true) });
        } else {
          teile.push({ name: 'Master', ...await render('master', reglerAusProjekt(p), wnr) });
        }
      }
      return nimm({ rev: p.rev, slug: jetzt.slug, tempo_bpm: p.tempo_bpm, ...stempelKarte(p), projekt: p, teile });
    }, von, bis);
  }

  /** FIND SOUND: renders the track `spurId` (a Baukasten instrument) once per entry of `varianten` under the output lock `{art: 'analyse'}` and hands the WAVs
   *  to `nimm` while they exist. A variant is a set of knob overrides merged over the track's `geraet.parameter` (`{}` = the project's own sound);
   *  it is rendered as rendereStreifen renders a track (no freeze, the transport may run) from a copy of the export
   *  view in which only that track's knobs differ. Every playback file is deleted before the next is written (BEHALTE 5 would evict the
   *  loaded one). A track the mix silences or with nothing in the range gives `{stumm: true}` for every variant without a render.
   *  The open project is never changed. */
  /** Refuses up front what the offline render cannot play (project/bk_files.ts): a machine place of a workbench module, and a graph file (impulse,
   *  sample table) that is not in the sample folder of the graph loader. The render itself answers both only with the generic rc 4 sentence. */
  pruefeOfflineSpielbar(kandidaten: readonly Projekt[] = [], ordnerEnv?: string): void {
    const ordner = ordnerEnv ?? process.env.CYPHERDJ_BK_ORDNER ?? graphenOrdner();
    for (const p of [this.offen().projekt, ...kandidaten]) {
      const m = nichtRenderbareMaschinen(p);
      if (m.length > 0) {
        fehl('maschine_nicht_offline', 'this module holds a machine place; the offline analysis cannot play it, so the round does not start', m.join(', '));
      }
      const fehlt = fehlendeProben(p, ordner);
      if (fehlt.length > 0) {
        fehl('probe_datei_fehlt', `the file ${fehlt[0].datei} is missing in the sample folder, so the analysis cannot render`, probenSatz(fehlt, ordner));
      }
    }
  }

  async rendereKlangVarianten<T>(spurId: string, varianten: readonly KlangVariante[], von: number, bis: number,
    nimm: (r: { rev: number; slug: string; tempo_bpm: number; tempo_karte?: TempoEintrag[];
      teile: ({ datei: string; spitze_db: number; frames: number } | { stumm: true })[] }) => Promise<T>,
    opt: { env?: Record<string, string> } = {}): Promise<T> {
    const s0 = sucheSpur(this.offen().projekt, spurId) ?? fehl('spur_unbekannt', `there is no track ${spurId}`);
    if (!(s0.geraet?.art === 'intern' && s0.geraet.name === 'bk')) fehl('geraet_falsch', `${spurId} is not a Cypher Modular track`);
    if (varianten.length < 1 || varianten.length > MAX_KLANG_VARIANTEN) {
      fehl('argument_ungueltig', `varianten: 1 to ${MAX_KLANG_VARIANTEN} variants are required`);
    }
    for (const v of varianten) {
      if ('projekt' in v) {                                  // a candidate project: its track must exist there and be a bk track
        const c = sucheSpur(v.projekt, spurId);
        if (!(c?.geraet?.art === 'intern' && c.geraet.name === 'bk')) fehl('argument_ungueltig', `a candidate has no Cypher Modular track ${spurId}`);
        continue;
      }
      for (const [k, x] of Object.entries(v)) {
        if (!BK_PARAMETER.includes(k)) fehl('argument_ungueltig', `knob ${k}: only k1..k64 exist`);
        if (typeof x !== 'number' || !Number.isFinite(x) || x < 0 || x > 1) fehl('argument_ungueltig', `knob ${k}: a number from 0 to 1 is required`);
      }
    }
    this.pruefeOfflineSpielbar(varianten.flatMap((v) => 'projekt' in v ? [v.projekt] : []), opt.env?.CYPHERDJ_BK_ORDNER);
    return this.analyseLauf([{ art: 'spur', id: spurId }], true, false, async ({ jetzt, p, render }) => {
      const s = sucheSpur(p, spurId) ?? fehl('spur_unbekannt', `there is no track ${spurId}`);
      const teile: ({ datei: string; spitze_db: number; frames: number } | { stumm: true })[] = [];
      if ((stummImMix(p, s) && !hatLane(s)) || !belegteSpuren(p, von, bis, this.zugang.maschinenLauf?.()).includes(s)) {
        for (const _ of varianten) teile.push({ stumm: true });
        return nimm({ rev: p.rev, slug: jetzt.slug, tempo_bpm: p.tempo_bpm, ...stempelKarte(p), teile });
      }
      for (const [i, v] of varianten.entries()) {
        const cand = 'projekt' in v ? v.projekt : null;     // regler and key plan follow the candidate (a stage keyed by the kick keeps its source)
        const cs = cand ? sucheSpur(cand, spurId)! : s;
        const regler = reglerEinzeln(cs, cand ?? p), plan = schluesselPlan(cand ?? p, cs);
        const q = exportSicht(cand ?? p);
        const qs = q.spuren.find((x) => x.id === spurId)!;
        if (!cand) (qs.geraet as { parameter: Record<string, number> }).parameter = { ...(qs.geraet as { parameter: Record<string, number> }).parameter, ...v };
        const w = this.zugang.schreibeWiedergabe(ohneFremdeLanen(q, qs, plan.spuren) ?? q);
        try { teile.push(await render(`variante-${i + 1}`, regler, w.nr, plan.ids, false, opt.env)); }
        finally { fs.rmSync(w.datei, { force: true }); }
      }
      return nimm({ rev: p.rev, slug: jetzt.slug, tempo_bpm: p.tempo_bpm, ...stempelKarte(p), teile });
    }, von, bis);
  }

  // The run both analysis renders share: lock `{art: 'analyse'}`, checks, the project (with its export playback `w` when `mitWiedergabe`), a temporary
  // folder and `render` (one offline render of a loaded playback). Everything temporary is gone when this returns, whatever happens.
  async analyseLauf<T>(quellen: AnalyseQuelle[], ohneFreeze: boolean, mitWiedergabe: boolean,
    lauf: (k: { jetzt: ProjOffen; p: Projekt; w: { nr: number; datei: string } | null;
      render: (name: string, regler: Record<string, number>, nrW: number, nurSchluessel?: string[], trockenAus?: boolean,
        env?: Record<string, string>)
        => Promise<{ datei: string; spitze_db: number; frames: number }> }) => Promise<T>, von: number, bis: number): Promise<T> {
    await this.warteNachEigenemFreeze();
    this.belege({ art: 'analyse' });
    let tmp: string | null = null;
    try {
      if (this.arr && this.arr.status === 3) fehl('beschaeftigt', 'a freeze is running; this waits until it is done');
      const p0 = this.offen().projekt;
      if (brauchtEchtzeit(p0)) {
        fehl('host_insert_echtzeit', 'a plugin stage is active; the analysis renders offline and cannot capture it');
      }
      let jetzt: ProjOffen, p: Projekt, w: { nr: number; datei: string } | null;
      if (ohneFreeze) {
        // the window measures after every edit: it never freezes. A track that takes part and has unfrozen notes is refused; one that does not take part
        // stays out of the playback (an unfrozen Surge track does not play in the export view).
        const beteiligt = analyseBeteiligte(p0, quellen);
        const offen = beteiligt.find((s) => brauchtFreeze(s) && !(stummImMix(p0, s) && !hatLane(s)));
        if (offen) fehl('freeze_noetig', `the track ${offen.name} has to be frozen first; freeze it or measure with the tool`);
        jetzt = this.offen(); p = jetzt.projekt; w = mitWiedergabe ? this.zugang.schreibeWiedergabe(exportSicht(p)) : null;
      } else {
        if (p0.spuren.some(brauchtFreeze) && this.arr && this.arr.status !== 0) {
          fehl('transport_laeuft', 'a Surge track has unfrozen notes; stop the transport so it can be frozen first');
        }
        ({ jetzt, p, w } = await this.friereEinUndSchreibe('analysis'));
      }
      try {
        const dir = tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'djk-analyse-'));
        this.renderAbbruch = new AbortController();
        if (this.geschlossen) this.renderAbbruch.abort();
        let nr = 0;
        const render = async (name: string, regler: Record<string, number>, nrW: number, nurSchluessel: string[] = [], trockenAus = false,
          env?: Record<string, string>):
          Promise<{ datei: string; spitze_db: number; frames: number }> => {
          const aus = path.join(dir, `${++nr}-${name}.wav`);
          const r = await this.rendereTeil({ p, nr: nrW, von, bis, aus, reglerDatei: path.join(dir, `${nr}-${name}.json`), regler, nurSchluessel, trockenAus,
            env });
          return { datei: aus, spitze_db: r.spitze_db, frames: r.frames };
        };
        return await lauf({ jetzt, p, w, render });
      } finally {
        this.renderAbbruch = null;
        if (w) fs.rmSync(w.datei, { force: true });                      // die Export-Wiedergabe verdrängt sonst die geladene (BEHALTE 5)
        if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
      }
    } catch (e) { throw this.nachFehler(e); } finally { this.gib(); }
  }

  /** Loudness-matched A/B of the master chain: two offline renders of the range, A = the project's master as it is, B = every master insert stage
   *  switched off (the rows abZeilen gives for side b). Returns the revision they were rendered from and both integrated loudnesses (a silent or
   *  gate-floor part has `lufs_i` null). Like the analysis it takes the analysis lock, never freezes and writes nothing to the project. */
  async rendereMasterAB(von: number, bis: number, ffmpeg?: string[]): Promise<{ rev: number; a: Lautheit; b: Lautheit }> {
    return this.analyseLauf([{ art: 'master' }], true, true, async ({ p, w, render }) => {
      const basis = reglerAusProjekt(p);
      const ohneStufen = Object.fromEntries(abZeilen(p, 'b', { leiser: null, db: 0 }).filter((z) => z.pfad !== 'pm/fader').map((z) => [z.pfad, z.wert]));
      const messe = async (x: { datei: string; spitze_db: number }): Promise<Lautheit> => {
        if (x.spitze_db <= STILLE_DB) return OHNE_LAUTHEIT;
        const l = await messeLautheit(x.datei, ffmpeg ?? this.opt.ffmpeg, 120_000);
        if (l.loudness_fehler) throw new AusgabeFehler('render_fehler', `the loudness measurement failed: ${l.loudness_fehler}`);
        return untermessgrenze(l).l;
      };
      const a = await render('master', basis, w!.nr);
      const b = await render('master-b', { ...basis, ...ohneStufen }, w!.nr);
      return { rev: p.rev, a: await messe(a), b: await messe(b) };
    }, von, bis);
  }

  /** Writes one line to the server log (the analysis route logs its runs through the output area). */
  protokolliere(z: Record<string, unknown>): void { this.ctx.log(z); }

  async zusammenfuehre(d: Record<string, unknown>): Promise<ZusammenfuehrAntwort> { return zusammenfuehre(this, d); }

  async bounce(d: Record<string, unknown>): Promise<BounceAntwort> { return bounce(this, d); }

  async resample(d: Record<string, unknown>): Promise<ResampleAntwort> { return resample(this, d); }

}

export async function leseKoerper(q: http.IncomingMessage): Promise<Record<string, unknown>> {
  try { return await koerper(q); } catch (e) {                         // RR2: http/transport.ts meldet deutsch, der text bleibt englisch (6.34)
    const m = (e as Error).message;
    throw new AusgabeFehler('argument_ungueltig', m === 'zu groß' ? 'unreadable request body (larger than 32 KiB)'
      : m === 'kein Objekt' ? 'unreadable request body (not a JSON object)' : 'unreadable request body (no valid JSON)');
  }
}

export function ausgabeBereich(ctx: BereichKontext, zugang: ProjZugang, opt: AusgabeOptionen = {}): Bereich & { ausgabe: Ausgabe } {
  for (const m of ZUGANG_METHODEN) {
    if (typeof (zugang as unknown as Record<string, unknown> | undefined)?.[m] !== 'function') {
      throw new Error(`proj-ausgabe: der ProjZugang der S2-Integration hat kein ${m}() (areas/proj/area.ts)`);
    }
  }
  const a = new Ausgabe(ctx, zugang, opt);
  const ref = new KlangReferenz({ ordner: opt.referenzOrdner ?? (() => referenzOrdnerVorgabe()), katalogPfad: opt.katalogPfad ?? (() => null),
    ffmpeg: opt.ffmpeg, ...opt.referenz });
  const k = new KlangAnalyse(a, { ffmpeg: opt.ffmpeg, referenz: ref });
  // FIND SOUND: the one round of the open project
  const uhr = new TaktUhr();
  const rr = baueRunden(ctx, a, zugang, uhr);
  // master A/B: needs the output area for the two renders and the access for the transient rows (absent without a core connection: refused)
  const ab = new MasterAB({ ausgabe: a, marke: zugang.masterAbMarke, quelle: () => ctx.quelle(), log: (z) => ctx.log(z),
    zugang: { offen: () => zugang.offen(),
      hoereMaster: zugang.hoereMaster ?? (async () => fehl('kein_kernstand', 'there is no connection to the core that could switch the sound')),
      beiSchliessen: (f) => zugang.beiSchliessen(f), beiStand: (f) => zugang.beiStand(f), beiNeustart: (f) => zugang.beiNeustart?.(f) } });
  const sek = (x: number): string => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, '0')}`;
  // POST /analyse/referenz/merken: the measurement of a file range, or of a strip of the open project, is stored under a name and a role
  const merken = async (d: Record<string, unknown>): Promise<unknown> => {
    const datei = d.quelle !== undefined, projekt = d.projekt !== undefined;
    for (const x of Object.keys(d)) if (!['name', 'rolle', 'quelle', 'dauer_s', 'projekt'].includes(x)) fehl('argument_ungueltig', `unknown field ${x}`);
    if (datei === projekt) return fehl('argument_ungueltig', 'exactly one of quelle (a file) and projekt (a strip) is required');
    const { name, rolle } = nameRolleLesen(d.name, d.rolle);   // before the measuring: a bad name costs nothing
    if (datei) {
      const q = refQuelleLesen(d.quelle, 'quelle');
      if (q.art !== 'datei') return fehl('argument_ungueltig', 'quelle: a file is required (a stored reference is already stored)');
      const m = await ref.messe(q, dauerLesen(d.dauer_s));
      const datei_ = q.pfad ?? '';
      const b = m.bereich;
      const herkunft = `${datei_ ? path.basename(datei_) : m.name} ${b ? `${sek(b.von_s)}-${sek(b.bis_s)}` : ''}`.trim();
      return { referenz: ref.merke({ name, rolle, messung: m, herkunft }) };
    }
    if (d.dauer_s !== undefined) return fehl('argument_ungueltig', 'dauer_s: only for a file');
    const p = d.projekt;
    if (!p || typeof p !== 'object' || Array.isArray(p)) return fehl('argument_ungueltig', 'projekt: an object {quelle, von_beat?, bis_beat?} is required');
    const po = p as Record<string, unknown>;
    for (const x of Object.keys(po)) if (!['quelle', 'von_beat', 'bis_beat'].includes(x)) fehl('argument_ungueltig', `projekt: unknown field ${x}`);
    const aufruf = { quelle: po.quelle, von_beat: po.von_beat, bis_beat: po.bis_beat, ohne_freeze: true };
    const slug = a.analyseVorpruefung(aufruf).slug;
    const x = await k.analysiere(aufruf);
    const { zeitbild: _weg, ...m } = x.quelle;
    return { referenz: ref.merke({ name, rolle, messung: m, herkunft: `${slug}: ${x.quelle.name}, beats ${x.von_beat}-${x.bis_beat}` }) };
  };
  type Handler = (q: http.IncomingMessage, r: http.ServerResponse) => Promise<void>;
  const antworte = (f: (d: Record<string, unknown>, kurz: boolean) => Promise<unknown>): Handler => async (q, r) => {
    const kurz = new URL(q.url ?? '/', 'http://seite').searchParams.get('antwort') === 'kurz';
    try { json(r, 200, await f(await leseKoerper(q), kurz)); } catch (e) { const x = alsAntwort(e); json(r, x.code, x.body); }
  };
  return {
    name: 'proj-ausgabe',
    ausgabe: a,
    routen: () => [
      { methode: 'POST', pfad: '/proj/freeze', schutz: 'fremdePost', handler: antworte(async (d, kurz) => {
        const x = await a.freeze(d);
        return kurz ? kurzeFreezeAntwort(x, d.spur_id as string) : x;
      }) },
      { methode: 'POST', pfad: '/proj/export', schutz: 'fremdePost', handler: antworte((d) => a.exportiere(d)) },
      { methode: 'POST', pfad: '/proj/lautheit', schutz: 'fremdePost', handler: antworte((d) => a.lautheit(d)) },
      { methode: 'POST', pfad: '/proj/analyse', schutz: 'fremdePost', handler: antworte((d) => k.analysiere(d)) },
      { methode: 'POST', pfad: '/proj/master_ab', schutz: 'fremdePost', handler: antworte((d) => ab.steuere(d)) },
      { methode: 'GET', pfad: '/proj/master_ab', schutz: 'offen', handler: async (_q, r) => {
        try { json(r, 200, ab.lage()); } catch (e) { const x = alsAntwort(e); json(r, x.code, x.body); }
      } },
      ...rr.routen,
      { methode: 'POST', pfad: '/analyse/referenz/messen', schutz: 'fremdePost', handler: antworte(async (d) => {
        for (const x of Object.keys(d)) if (x !== 'quelle' && x !== 'dauer_s') fehl('argument_ungueltig', `unknown field ${x}`);
        return { messung: await ref.messe(refQuelleLesen(d.quelle, 'quelle'), dauerLesen(d.dauer_s)) };
      }) },
      { methode: 'GET', pfad: '/analyse/referenzen', schutz: 'offen', handler: async (_q, r) => {
        try { json(r, 200, { referenzen: ref.liste(), rollen: [...ROLLEN] }); } catch (e) { const x = alsAntwort(e); json(r, x.code, x.body); }
      } },
      { methode: 'POST', pfad: '/analyse/referenz/merken', schutz: 'fremdePost', handler: antworte(merken) },
      { methode: 'POST', pfad: '/analyse/referenz/loeschen', schutz: 'fremdePost', handler: antworte(async (d) => {
        for (const x of Object.keys(d)) if (x !== 'id') fehl('argument_ungueltig', `unknown field ${x}`);
        if (typeof d.id !== 'string' || d.id === '') return fehl('argument_ungueltig', 'id: the id of a stored reference is required');
        ref.loesche(d.id);
        return { ok: true };
      }) },
      { methode: 'POST', pfad: '/proj/export_midi', schutz: 'fremdePost', handler: antworte(async (d) => a.exportiereMidi(d)) },
      { methode: 'POST', pfad: '/proj/export_spuren', schutz: 'fremdePost', handler: antworte((d) => a.exportiereSpuren(d)) },
      { methode: 'POST', pfad: '/proj/export_zeige', schutz: 'fremdePost', handler: antworte(async (d) => a.zeigeExport(d)) },
      { methode: 'POST', pfad: '/proj/zusammenfuehren', schutz: 'fremdePost', handler: antworte(async (d, kurz) => {
        const x = await a.zusammenfuehre(d);
        if (!kurz) return x;
        const { projekt: _projekt, ...schmal } = x;                              // Spec 6.31: schmal ohne projekt
        return schmal;
      }) },
      { methode: 'POST', pfad: '/proj/resample', schutz: 'fremdePost', handler: antworte((d) => a.resample(d)) },
      { methode: 'POST', pfad: '/proj/bounce', schutz: 'fremdePost', handler: antworte(async (d, kurz) => {
        const x = await a.bounce(d);
        if (!kurz) return x;
        const { projekt: _projekt, ...schmal } = x;                              // R1: short answer without projekt
        return schmal;
      }) },
    ],
    ereignis: (ad, f) => { a.ereignis(ad, f); uhr.nimm(ad, f); rr.klang.ereignis(ad, f); rr.mix.ereignis(ad, f); },
  };
}

