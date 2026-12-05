// Studio jam: one pattern, one rest or one STEP switch on one track of a module (plan B4). A change that is written while the transport plays does not
// touch the project: it waits in JamWarte, a preview playback with every waiting change is written and sent as /k/arr/laden_ab for the next bar, and when
// the kern reports the swap each change is applied to the project as an ordinary change (history, undo). Stopped (or PLAY still waiting for its first
// bar, PD11) it is applied at once. A load of the project by someone else while changes wait is followed by the pending snapshot again for the same
// bar (nachLaden), a stop applies everything that waits (PD20), Stop Cypher drops what Cypher left waiting (beiKiStopp). The kern and the project agree
// after every swap: a change that cannot be applied is dropped and the project is loaded into the kern again (anwenden). The ProjSitzung hands over
// what it owns as JamDeps; this file never reaches into it.
import fs from 'node:fs';
import path from 'node:path';
import type { Projekte } from '../../project/storage.ts';
import { BefehlFehler, type MusterMeldung, fuehreListeAus } from '../../project/commands.ts';
import type { Projekt, Spur, MidiClip } from '../../project/model.ts';
import { geraetFx } from '../../devices_parameter.ts';
import { instrumentText, jamLoopClip, jamQuelle, szeneKlingt, szenenBefehle, szenenStandVon } from '../../project/jam_state.ts';
import { JAM_SZENE_NAME_MAX, type JamSzene, type SzenenStand, modulLaenge } from '../../project/werkbank.ts';
import { grundCode } from './mapping.ts';
import { JamAufnahme } from './jam_recording.ts';
import { produktion, takes } from './jam_production.ts';
import { type Ersetzt, type JamQuelleAutor, letzteStaende } from './jam_log.ts';
import { jamTakt } from './jam_bar.ts';
import { zurueckSzene } from './jam_zurueck.ts';
import { type Ausstehend, JamWarte } from './jam_wait.ts';
import { type Quelle, type Quittung, quittungAbgelehnt } from './core_path.ts';
import { kitDa, kitKlaenge } from './kits.ts';
import { jamKarte, jamPruefung, jamSchritteAntwort } from './jam_schritte.ts';
import { bkReglerVon } from './bk_controls.ts';
import type { KernLage } from './state.ts';
import { uebersetzeAusCache } from './pattern_run.ts';
import { type Antwort, type Koerper, MAX_MUSTER_JE_AUFRUF, type Offen, type ProjOptionen, ProjFehler, REV_JETZT, graphArt,
  graphKnotenLookup, rastend, steckfeldLookup,
  surgePatchDa } from './session_helpers.ts';
import { surgeBereich } from './surge.ts';
import { szenenZielBeat, taktBeats } from './szenen_bar.ts';

// PD11: how far ahead of the bar line /k/arr/laden_ab must be sent: the kern first loads the playback file. A guess until the studio is measured
// (the real value is set here, in this one place); the lead of a plain message (10.7 ms) is too short.
export const JAM_VORLAUF_MS = 150;
const UHR_ALTER_MAX_MS = 250;   // the beat of the last /uhr is brought forward by its age, at most this far

export interface JamDeps {
  lage: KernLage;
  offen(): Offen | null;
  ladenAb(nr: number, abBeat: number, quelle: Quelle): Promise<Quittung>;
  aendern(d: Koerper, quelle: Quelle): Promise<Antwort>;
  ladeNeu(): Promise<void>;   // the project as it is now into the kern (a plain load, through the serial chain of the session)
  riegel(quelle: Quelle): void;
  seriell<T>(f: () => Promise<T>): Promise<T>;
  musterVorlauf(befehle: unknown[], p: Projekt): Promise<void>;
  projekte: Projekte;   // the project folders: the song draft is a copy of the module's folder (jam_production.ts)
  schreibeWiedergabe(p: Projekt): number | Record<string, unknown>;
  umgebung: { transienten: (sha: string) => number[] | null; presetLies: ProjOptionen['presetLies']; pluginIndex: ProjOptionen['pluginIndex'];
    ordner(slug: string): string };
  verteile(ereignis: { a: string; f: unknown }): void;
  log(zeile: Record<string, unknown>): void;
}

type Platz = { takt_ab: number | null; sofort: boolean };
type Plan = { offen: Offen; quelle: Quelle; art: 'muster' | 'ruhe' | 'szene'; eintraege: { spurId: string; befehle: unknown[] }[]; bezeichnung?: string;
  label: string; szene?: string; sammel?: string };

// The source of a state for the kern: Cypher only when every change in it is Cypher's (else Stop Cypher would refuse the work of a person)
const quelleVon = (liste: readonly Ausstehend[]): Quelle => (liste.length > 0 && liste.every((e) => e.quelle === 'cypher') ? 'cypher' : 'andreas');
const autorVon = (q: Quelle): JamQuelleAutor => (q === 'cypher' ? 'cypher' : 'andreas');
const labelVon = (e: Ausstehend): string => e.bezeichnung ?? (e.art === 'ruhe' ? 'Rest' : 'Pattern');

export class JamLauf {
  private readonly warte = new JamWarte((p, e) => this.rechne(p, e.befehle, e.quelle));
  private readonly stand = new Map<string, { autor: JamQuelleAutor; bezeichnung?: string }>();   // PD12: the last applied writer and label per track
  private readonly aufnahme: JamAufnahme;   // the log of the running take (B6): its clock, its bars, its lines in jam.jsonl
  private readonly ersetzt = new WeakMap<Ausstehend, Ersetzt>();   // PD13: the writer a pending change replaced, named in its `stand` line
  private vorStatus = 0;
  private beginnen = false;   // the transport reached status 2 and the head of the take is not written yet (the beat pair may come a cycle later)
  private sendung = 0;   // the number of the last snapshot sent with /k/arr/laden_ab (its receipt clears abBeat)

  private readonly d: JamDeps;
  // `vorAnwenden`: test seam, awaited between the swap of the kern and the apply to the project
  private readonly vorAnwenden: (() => Promise<void>) | undefined;
  private readonly vorgaenger = new WeakMap<Ausstehend, Ausstehend>();   // the entry a pending change replaced on its track (a person's comes back)
  // tracks the kern swapped and whose log line is not written yet, counted per track: the bar check leaves them alone until every apply is done
  private readonly imTausch = new Map<string, number>();
  private uhrMs: number | null = null;   // when the last /uhr came: the kern beat in lage is that old
  private readonly vorlaufMs: number;
  constructor(d: JamDeps, opt: { vorAnwenden?: () => Promise<void>; vorlaufMs?: number } = {}) {
    this.d = d; this.vorAnwenden = opt.vorAnwenden; this.vorlaufMs = opt.vorlaufMs ?? JAM_VORLAUF_MS;
    this.aufnahme = new JamAufnahme({ lage: d.lage, verteile: (e) => d.verteile(e), log: (z) => d.log(z),
      ueberspringen: (id) => this.warte.fuer(id) !== null || (this.imTausch.get(id) ?? 0) > 0 });
  }

  // ---- the routes ------------------------------------------------------------------------------------------------------------------
  async muster(d: Koerper, quelle: Quelle): Promise<Antwort> {
    this.felder(d, ['spur_id', 'code', 'bezeichnung', 'ueberschreiben', 'pruefen']);
    const spurId = this.text(d.spur_id, 'spur_id', 200), code = this.text(d.code, 'code', 8192);
    const bezeichnung = this.text(d.bezeichnung, 'bezeichnung', 200, false);
    if (d.ueberschreiben !== undefined && typeof d.ueberschreiben !== 'boolean') throw this.ungueltig('ueberschreiben: true or false expected');
    if (d.pruefen !== undefined && typeof d.pruefen !== 'boolean') throw this.ungueltig('pruefen: true or false expected');
    const pruefen = d.pruefen === true;   // wave 29 J3: the dry run writes nothing and asks nothing of Stop Cypher
    const o = this.modul();
    if (!pruefen) this.d.riegel(quelle);
    const clip = this.spurClip(o.projekt, spurId);
    const befehl = { befehl: 'clip_aus_muster', clip_id: clip.id, code, jam: true, ...(d.ueberschreiben === true ? { ueberschreiben: true } : {}) };
    await this.d.musterVorlauf([befehl], o.projekt);   // the 32-bar evaluation runs here, asynchronously; the commands below only read the cache
    if (this.d.offen() !== o) throw new ProjFehler(409, 'projekt_gewechselt');
    const berichte: MusterMeldung[] = [];
    this.rechne(o.projekt, [befehl], quelle, (m) => berichte.push(m));   // refuses on a broken pattern, hand work, a wrong target: nothing is written
    const bericht = berichte[0], loopTakte = bericht?.loop_takte ?? 1;
    const fund = this.befunde(o, befehl, quelle, spurId);   // wave 29 J2: the findings of the step map the written track takes part in
    if (pruefen) {
      return { code: 200, j: { ok: true, pruefen: true, geschrieben: false, periode_takte: bericht?.periode_takte ?? null, loop_takte: loopTakte,
        naht: bericht?.naht === true, ohne_ziel: bericht?.ohne_ziel ?? [], hinweise: [...(bericht?.hinweise ?? []), ...fund.hinweise],
        ...(bericht?.ohne_ziel_gruende ? { ohne_ziel_gruende: bericht.ohne_ziel_gruende } : {}), karte: fund.zeile, ...fund.befunde,
        ...(fund.karte_fehler ? { karte_fehler: fund.karte_fehler } : {}) } };   // a dry run never reads 'not measured' as clean
    }
    const bereich = await this.laenge(o, loopTakte, quelle);
    if ('code' in bereich) return bereich;
    const bereichGesetzt = bereich.bereichGesetzt;
    const platz = await this.plane({ offen: o, quelle, art: 'muster', eintraege: [{ spurId, befehle: [befehl] }], label: bezeichnung ?? 'Pattern',
      ...(bezeichnung !== undefined ? { bezeichnung } : {}) });
    if ('code' in platz) return platz;
    return { code: 200, j: { ...platz, periode_takte: bericht?.periode_takte ?? null, loop_takte: loopTakte, naht: bericht?.naht === true,
      ohne_ziel: bericht?.ohne_ziel ?? [], hinweise: [...(bericht?.hinweise ?? []), ...fund.hinweise],
      ...(bericht?.ohne_ziel_gruende ? { ohne_ziel_gruende: bericht.ohne_ziel_gruende } : {}),
      ...(bereichGesetzt ? { bereich_gesetzt: true } : {}),
      ...(clip.ruht === true ? { ruht: true, hinweis: 'track rests, jam {spur, stumm: false} to hear it' } : {}) } };
  }

  // The step map of the module as it would sound after the write (what waits for its bar included) and what it says about the written track.
  // A map that cannot be made says nothing: a hint never refuses a write
  private befunde(o: Offen, befehl: unknown, quelle: Quelle, spurId: string): ReturnType<typeof jamPruefung> & { karte_fehler?: string } {
    const s = o.projekt.spuren.find((x) => x.id === spurId)!;
    try {
      let basis = o.projekt;
      try { basis = this.warte.vorschau(o.projekt); } catch { /* a waiting change that no longer fits: the applied project is the base */ }
      return jamPruefung(jamKarte(this.rechne(basis, [befehl], quelle), kitKlaenge), s.nr, s.name);
    } catch (e) { return { ...jamPruefung(null, s.nr, s.name), karte_fehler: e instanceof Error && e.message ? e.message : 'no map' }; }
  }

  async ruhe(d: Koerper, quelle: Quelle): Promise<Antwort> {
    this.felder(d, ['spur_id', 'ruht']);
    const spurId = this.text(d.spur_id, 'spur_id', 200);
    if (typeof d.ruht !== 'boolean') throw this.ungueltig('ruht: true or false expected');
    const o = this.modul();
    this.d.riegel(quelle);
    const befehl = { befehl: 'clip_ruht', clip_id: this.spurClip(o.projekt, spurId).id, ruht: d.ruht };
    this.rechne(o.projekt, [befehl], quelle);
    const platz = await this.plane({ offen: o, quelle, art: 'ruhe', eintraege: [{ spurId, befehle: [befehl] }], label: d.ruht ? 'Rest' : 'Resume' });
    return 'code' in platz ? platz : { code: 200, j: platz };
  }

  // STEP: the track keeps its notes as hand work; applied at once, there is nothing to wait for (the notes do not change)
  async quelle(d: Koerper, quelle: Quelle): Promise<Antwort> {
    this.felder(d, ['spur_id', 'quelle']);
    const spurId = this.text(d.spur_id, 'spur_id', 200);
    if (d.quelle !== 'hand') throw this.ungueltig('quelle: only "hand" can be set');
    const o = this.modul();
    this.d.riegel(quelle);
    const befehle = [{ befehl: 'muster_hand', clip_id: this.spurClip(o.projekt, spurId).id }];
    // a pattern that waits on this track is dropped: the load of the switch replaces the snapshot of the kern with one that does not hold it
    const wartet = this.warte.fuer(spurId), weg = wartet?.art === 'muster' ? wartet : null;
    if (weg) { this.warte.nimm([weg]); this.d.verteile({ a: 'jam', f: { art: 'verworfen', spur_ids: [spurId] } }); }
    const gesendet = this.sendung;
    let r: Antwort;
    try { r = await this.d.aendern({ rev: REV_JETZT, label: 'Step', befehle }, quelle); } catch (x) { this.zurueckLegen(weg); throw x; }
    if (r.code !== 200) this.zurueckLegen(weg);
    // the switch changes no notes, so it may have loaded nothing: then the snapshot that still holds the dropped pattern is replaced here
    else if (weg && this.sendung === gesendet) await this.d.seriell(() => this.nachLaden());
    return r.code === 200 ? { code: 200, j: { ok: true } } : r;
  }

  // Scenes (plan B8). sichern reads the applied project only (pending changes are not part of a scene); starten waits for the next bar like a pattern
  async szene(d: Koerper, quelle: Quelle): Promise<Antwort> {
    this.felder(d, ['aktion', 'name', 'neu', 'nur_neu']);
    const aktion = d.aktion, name = this.text(d.name, 'name', JAM_SZENE_NAME_MAX);
    if (aktion !== 'sichern' && aktion !== 'starten' && aktion !== 'loeschen' && aktion !== 'umbenennen') {
      throw this.ungueltig('aktion: sichern, starten, loeschen or umbenennen expected');
    }
    if (d.neu !== undefined && aktion !== 'umbenennen') throw this.ungueltig('neu: only for umbenennen');
    if (d.nur_neu !== undefined && (aktion !== 'sichern' || typeof d.nur_neu !== 'boolean')) throw this.ungueltig('nur_neu: true or false, only for sichern');
    const neu = aktion === 'umbenennen' ? this.text(d.neu, 'neu', JAM_SZENE_NAME_MAX) : undefined;
    const o = this.modul();
    this.d.riegel(quelle);
    if (aktion === 'starten') return this.starte(o, name, quelle);
    const befehl = aktion === 'sichern'
      ? { befehl: 'jam_szene_setzen', name, spuren: this.szenenStaende(o.projekt), ...(d.nur_neu === true ? { nur_neu: true } : {}) }
      : aktion === 'loeschen' ? { befehl: 'jam_szene_loeschen', name } : { befehl: 'jam_szene_umbenennen', name, neu };
    const label = aktion === 'sichern' ? 'Save scene' : aktion === 'loeschen' ? 'Delete scene' : 'Rename scene';
    const r = await this.d.aendern({ rev: REV_JETZT, label: `${label} ${name}`, befehle: [befehl] }, quelle);   // the page hears of it in nachAenderung
    return r.code === 200 ? { code: 200, j: { ok: true } } : r;
  }

  // What every track of the module plays now, as a scene stores it
  private szenenStaende(p: Projekt): Record<string, SzenenStand> {
    const aus: Record<string, SzenenStand> = {};
    for (const s of p.spuren) if (s.art === 'instrument' && jamLoopClip(s)) aus[s.id] = szenenStandVon(s);
    return aus;
  }

  // Launch: every text is evaluated first (one that fails refuses the whole launch and names its track), then one pending change per differing track
  // goes to one bar with one snapshot; a track the scene names and the module lacks is skipped (szenenBefehle)
  private async starte(o: Offen, name: string, quelle: Quelle): Promise<Antwort> {
    const sz = o.projekt.werkbank?.jam_szenen?.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (!sz) throw new ProjFehler(400, 'szene_unbekannt', { detail: name });
    return this.starteSzene(o, sz, quelle, `Scene ${sz.name}`, sz.name);
  }

  // `szene` is the name written to the log as the `szene` line; a scene that is not stored (zurueck) gives none
  private async starteSzene(o: Offen, sz: JamSzene, quelle: Quelle, label: string, szene?: string, sammeln = false): Promise<Antwort> {
    const aus = szenenBefehle(sz, o.projekt);
    if (aus.length === 0) return { code: 200, j: { takt_ab: null, sofort: true, spuren: [] } };
    const alle = aus.flatMap((x) => x.befehle), nMuster = alle.filter((b) => b.befehl === 'clip_aus_muster').length;
    if (nMuster > MAX_MUSTER_JE_AUFRUF) {
      throw this.ungueltig(`the scene changes ${nMuster} pattern tracks at once; at most ${MAX_MUSTER_JE_AUFRUF} are possible`);
    }
    await this.d.musterVorlauf(alle, o.projekt);   // the 32-bar evaluations run here; the checks below only read the cache
    if (this.d.offen() !== o) throw new ProjFehler(409, 'projekt_gewechselt');
    const berichte: MusterMeldung[] = [];
    for (const x of aus) {
      try { this.rechne(o.projekt, x.befehle, quelle, (m) => berichte.push(m)); } catch (e) {
        if (e instanceof ProjFehler) throw new ProjFehler(e.code, e.fehler, { ...e.extra, spur_id: x.spurId });
        if (e instanceof BefehlFehler) throw new ProjFehler(grundCode(e.grund), e.grund, { ...(e.detail ? { detail: e.detail } : {}), spur_id: x.spurId });
        throw e;
      }
    }
    const handTakte = alle.flatMap((b) => (b.befehl === 'jam_noten_setzen' ? [Number(b.loop_beats) / 4] : []));
    const bereich = await this.laenge(o, Math.max(1, ...berichte.map((m) => m.loop_takte ?? 1), ...handTakte), quelle);
    if ('code' in bereich) return bereich;
    const platz = await this.plane({ offen: o, quelle, art: 'szene', eintraege: aus.map((x) => ({ spurId: x.spurId, befehle: x.befehle })),
      bezeichnung: sz.name, label, szene, ...(sammeln ? { sammel: label } : {}) });
    if ('code' in platz) return platz;
    return { code: 200, j: { ...platz, spuren: aus.map((x) => x.spurId), ...(bereich.bereichGesetzt ? { bereich_gesetzt: true } : {}) } };
  }

  // POST /proj/jam/zurueck {takt, take?}: what every track played at that bar of a take, launched like a scene at the next bar line (PD-C1)
  async zurueck(d: Koerper, quelle: Quelle): Promise<Antwort> {
    const o = this.modul();
    this.d.riegel(quelle);
    const takte = Math.max(1, Math.round(modulLaenge(o.projekt) / taktBeats(o.projekt.taktart)));
    const sz = zurueckSzene(this.d.umgebung.ordner(o.slug), d, takte, this.produktionsDeps().laufend());
    const { take, ...szene } = sz;
    const r = await this.starteSzene(o, szene, quelle, `Back to bar ${d.takt}`, undefined, true);   // one history entry for the whole launch
    if (r.code !== 200) return r;
    const j = r.j as Record<string, unknown>;
    const leer = Array.isArray(j.spuren) && j.spuren.length === 0;
    return { code: 200, j: { ...j, ...(leer ? { takt_ab: null, sofort: false, hinweis: 'nothing differs from what plays now' } : {}), take, takt: d.takt } };
  }

  // PD19: the module grows to a loop of `loopTakte` bars (its own history step), unless a range is set; then the answer says so
  private async laenge(o: Offen, loopTakte: number, quelle: Quelle): Promise<Antwort | { bereichGesetzt: boolean }> {
    if (4 * loopTakte <= modulLaenge(o.projekt)) return { bereichGesetzt: false };
    if (o.projekt.werkbank?.laenge_beats !== undefined) return { bereichGesetzt: true };
    const r = await this.d.aendern({ rev: REV_JETZT, label: `Length ${loopTakte} bars`,
      befehle: [{ befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: 4 * loopTakte }] }, quelle);
    return r.code !== 200 ? r : { bereichGesetzt: false };
  }

  // A project change was made: when it changed the stored scenes (a save, a delete, a rename, an undo or a redo of one) the page reads the jam again
  nachAenderung(alt: Projekt, neu: Projekt): void {
    if (JSON.stringify(alt.werkbank?.jam_szenen) !== JSON.stringify(neu.werkbank?.jam_szenen)) this.d.verteile({ a: 'jam', f: { art: 'szenen' } });
  }

  // Wave 29 J1: the step map of the module as it will sound (what waits for its bar included), with the findings of the stream map. Read-only.
  schritte(): Antwort {
    const o = this.d.offen();
    if (!o || !o.projekt.werkbank) throw new ProjFehler(409, 'kein_modul');
    let p = o.projekt;
    try { p = this.warte.vorschau(o.projekt); } catch { /* a waiting change that no longer fits: the applied project is the map */ }
    const wartet = this.warte.alle().length;
    const kopf = { modul: { slug: o.slug, name: o.projekt.name } };   // modul and ausstehend count against the byte limit of the whole answer
    return { code: 200, j: jamSchritteAntwort(jamKarte(p, kitKlaenge), kopf, wartet > 0 ? { ausstehend: wartet } : {}) };
  }

  lage(): Antwort {
    const o = this.d.offen();
    if (!o || !o.projekt.werkbank) {
      return { code: 200, j: { modul: null, tempo_bpm: o?.projekt.tempo_bpm ?? 0, laenge_takte: 0, laeuft: false,
        take: null, takt: null, spuren: [], szenen: [] } };
    }
    const p = o.projekt;
    const spuren = p.spuren.flatMap((s) => {
      const c = s.art === 'instrument' ? jamLoopClip(s) : null;
      if (!c) return [];
      const wer = this.stand.get(s.id), w = this.warte.fuer(s.id);
      const ruht = w?.art === 'ruhe' ? { ruht: (w.befehle[0] as { ruht?: boolean }).ruht === true } : {};
      return [{ spur_id: s.id, nr: s.nr, name: s.name, instrument: instrumentText(s), quelle: jamQuelle(s), ...(c.muster ? { code: c.muster.code } : {}),
        ...(wer?.bezeichnung !== undefined ? { bezeichnung: wer.bezeichnung } : {}), ...(wer ? { autor: wer.autor } : {}),
        ruht: c.ruht === true, noten_zahl: c.noten.length, loop_takte: (c.loop_beats ?? c.laenge_beats) / 4,
        ...(w ? { ausstehend: { art: w.art, takt_ab: w.taktAb, ...(w.bezeichnung !== undefined ? { bezeichnung: w.bezeichnung } : {}),
          autor: autorVon(w.quelle), ...ruht } } : {}) }];
    });
    return { code: 200, j: { modul: { slug: o.slug, name: p.name }, tempo_bpm: p.tempo_bpm, laenge_takte: Math.round(modulLaenge(p) / taktBeats(p.taktart)),
      laeuft: this.d.lage.arr?.status === 2, take: this.aufnahme.nr, takt: this.aufnahme.takt, spuren,
      szenen: (p.werkbank.jam_szenen ?? []).map((s) => {
        const wartet = this.warte.alle().find((e) => e.szene === s.name);
        return { id: s.id, name: s.name, klingt: szeneKlingt(s, p), ...(wartet ? { ausstehend_takt: wartet.taktAb } : {}) };
      }) } };
  }

  // ---- TO PRODUCTION (stage 2, jam_production.ts) -----------------------------------------------------------------------------------
  private produktionsDeps() {
    return { offen: () => this.d.offen(), projekte: this.d.projekte, seriell: <T>(f: () => Promise<T>) => this.d.seriell(f),
      ordner: (slug: string) => this.d.umgebung.ordner(slug),
      laufend: () => (this.aufnahme.nr !== null && this.aufnahme.takt !== null ? { take: this.aufnahme.nr, takt: this.aufnahme.takt } : undefined) };
  }
  takes(): Antwort { return takes(this.produktionsDeps()); }
  async produktion(d: Koerper, quelle: Quelle): Promise<Antwort> {
    const o = this.d.offen();
    if (o?.projekt.werkbank) this.d.riegel(quelle);   // Stop Cypher holds this write back like the others
    return produktion(this.produktionsDeps(), d);
  }

  // ---- what the session tells ---------------------------------------------------------------------------------------------------
  // The take: its head is written when the transport reaches status 2 (the kern beat is continuous over loop seams, so the bars stay on the grid),
  // its bars follow /uhr, its end is the stop (or geschlossen)
  ereignis(adresse: string, f: Record<string, unknown>): void {
    const o = this.d.offen(), modul = o?.projekt.werkbank ? o : null;
    if (adresse === '/e/regler' && modul) this.aufnahme.regler(f, modul.projekt);
    if (adresse === '/uhr') { this.uhrMs = this.d.lage.jetzt(); if (modul) this.aufnahme.beiUhr(Number(f.beat), modul.projekt); return; }
    if (adresse !== '/zustand/arr') return;
    const status = Number(f.status);
    if (status === 2 && this.vorStatus !== 2) { this.aufnahme.beende(); this.beginnen = true; }
    if (status === 2 && this.beginnen && modul) this.beginnen = !this.aufnahme.beginne(f, modul.projekt, this.d.umgebung.ordner(modul.slug));
    if (status !== 2 && status !== 1) { this.aufnahme.beende(); this.beginnen = false; }
    this.vorStatus = status;
    // PD20: the kern dropped the pending snapshot with the stop (receipt 7); what waited is applied at once
    if (status === 0 && (!this.warte.leer() || this.warte.abBeat !== null)) {
      void this.nachStopp().catch((x) => this.d.log({ typ: 'jam_stopp_fehler', fehler: (x as Error).message }));
    }
  }
  geoeffnet(o: Offen): void {
    this.geschlossen();
    this.vorStatus = this.d.lage.arr?.status ?? 0;
    if (!o.projekt.werkbank) return;
    for (const [id, s] of letzteStaende(this.d.umgebung.ordner(o.slug))) {
      this.stand.set(id, { autor: s.quelle, ...(s.bezeichnung !== undefined ? { bezeichnung: s.bezeichnung } : {}) });
    }
  }
  geschlossen(): void {
    // The module is closed or replaced: the take ends. The close stops the transport right after this (schliesseOffen), and the kern drops what
    // waits for its bar with that stop (receipt 7, the stop of /k/arr/stopp); nothing of it is applied to a closed project.
    this.aufnahme.beende(); this.beginnen = false;
    this.warte.leere(); this.stand.clear();
  }

  // ---- the bar ---------------------------------------------------------------------------------------------------------------------
  private modul(): Offen {
    const o = this.d.offen();
    if (!o || !o.projekt.werkbank) throw new ProjFehler(409, 'kein_modul');
    return o;
  }
  private spurClip(p: Projekt, spurId: string): MidiClip {
    const s: Spur | undefined = p.spuren.find((x) => x.id === spurId);
    const c = s && s.art === 'instrument' ? jamLoopClip(s) : null;
    if (!c) throw new ProjFehler(400, 'spur_unbekannt');
    return c;
  }
  private felder(d: Koerper, erlaubt: string[]): void {
    const fremd = Object.keys(d).filter((k) => !erlaubt.includes(k));
    if (fremd.length) throw this.ungueltig(`unknown field ${fremd[0]}; expected ${erlaubt.join(', ')}`);
  }
  private ungueltig(text: string): ProjFehler { return new ProjFehler(400, 'argument_ungueltig', { detail: text }); }
  private text(x: unknown, name: string, max: number): string;
  private text(x: unknown, name: string, max: number, noetig: boolean): string | undefined;
  private text(x: unknown, name: string, max: number, noetig = true): string | undefined {
    if (x === undefined && !noetig) return undefined;
    if (typeof x !== 'string' || x.trim() === '' || x.length > max) throw this.ungueltig(`${name}: a text of 1 to ${max} characters expected`);
    return x;
  }

  // The command list on `p`, as aendern runs it (the same context), without touching `p`; a broken pattern is told with its own words in `text`
  private rechne(p: Projekt, befehle: unknown[], quelle: Quelle, musterMeldung?: (m: MusterMeldung) => void): Projekt {
    const u = this.d.umgebung, o = this.d.offen();
    try {
      return fuehreListeAus(p, befehle, {
        geraetFx, quelle, ordner: o ? u.ordner(o.slug) : '', transienten: u.transienten, graphArt, rastend,
        graphKnoten: graphKnotenLookup, steckfeldVon: steckfeldLookup,
        kitDa, presetLies: u.presetLies, surgeBereich, surgePatchDa, pluginDa: (pl) => pl.format !== 'vst3' || fs.existsSync(pl.pfad),
        musterUebersetze: uebersetzeAusCache, kitKlaenge, bkRegler: bkReglerVon, ...(musterMeldung ? { musterMeldung } : {}),
        ...(u.pluginIndex ? { pluginIndex: u.pluginIndex } : {}) }).projekt;
    } catch (e) {
      // The table text answers; the evaluation message (line and column) travels as detail
      if (e instanceof BefehlFehler && e.grund.startsWith('muster_')) throw new ProjFehler(grundCode(e.grund), e.grund, { detail: e.detail });
      throw e;
    }
  }

  // PD11: the core beat of the next bar that is at least JAM_VORLAUF_MS ahead of NOW, null when the transport does not play (status 2 only: PLAY waiting
  // for its bar counts as stopped). The beat of the last /uhr is brought forward by its age, so a call right before the send is exact
  private ziel(p: Projekt): number | null {
    const z = this.d.lage.zielLage(p.loop);
    if (z === null) return null;
    return szenenZielBeat({ ...z, kBeat: this.beatJetzt(z.kBeat, z.bpm), vorlauf: this.vorlaufMs * z.bpm / 60000, taktart: p.taktart });
  }
  // The kern beat NOW: the beat of the last /uhr brought forward by its age (at most UHR_ALTER_MAX_MS)
  private beatJetzt(beat: number, bpm: number): number {
    const alter = this.uhrMs === null ? 0 : Math.min(UHR_ALTER_MAX_MS, Math.max(0, this.d.lage.jetzt() - this.uhrMs));
    return beat + alter * bpm / 60000;
  }
  // The jam bar (1-based) that holds the core beat `kernBeat`: counted in the take, or from the start of the transport
  private taktVon(p: Projekt, kernBeat: number): number {
    const z = this.d.lage.zielLage(p.loop), arr = this.d.lage.arr;
    const u = this.aufnahme.uhr ?? (z && arr ? { startKernBeat: z.offset + arr.start_beat, taktBeats: taktBeats(p.taktart) } : null);
    return u ? jamTakt(u, kernBeat) : 0;
  }
  // The bar the kern is in now (a swap that came late was done now), undefined without a clock
  private taktJetzt(): number | undefined {
    const o = this.d.offen(), uhr = this.d.lage.uhr;
    return o && uhr && Number.isFinite(uhr.beat) ? this.taktVon(o.projekt, this.beatJetzt(uhr.beat, uhr.bpm)) : undefined;
  }

  // Place changes (one per track, a scene brings several): at the next bar while the transport plays, at once otherwise
  private async plane(a: Plan): Promise<Platz | Antwort> {
    const gesendet = await this.d.seriell(async (): Promise<Platz | null> => {
      if (this.d.offen() !== a.offen) throw new ProjFehler(409, 'projekt_gewechselt');
      this.d.riegel(a.quelle);
      const p = a.offen.projekt;
      if (this.ziel(p) === null) return null;
      this.verwirf(this.warte.bereinige(p));   // what no longer fits the project must not fail this write
      const gesetzt = a.eintraege.map((x) => {
        const e: Ausstehend = { spurId: x.spurId, art: a.art, befehle: x.befehle, quelle: a.quelle, taktAb: 0,
          ...(a.bezeichnung !== undefined ? { bezeichnung: a.bezeichnung } : {}), ...(a.szene !== undefined ? { szene: a.szene } : {}),
          ...(a.sammel !== undefined ? { sammel: a.sammel } : {}) };
        const alt = this.warte.setze(x.spurId, e);
        if (alt) this.vorgaenger.set(e, alt);
        if (alt) this.ersetzt.set(e, { quelle: autorVon(alt.quelle), ...(alt.bezeichnung !== undefined ? { bezeichnung: alt.bezeichnung } : {}) });
        return { spurId: x.spurId, alt };
      });
      try { return this.sendeStand(p); } catch (x) { for (const g of gesetzt.reverse()) this.warte.zuruecknehmen(g.spurId, g.alt); throw x; }
    });
    if (gesendet !== null) return gesendet;
    for (const x of a.eintraege) this.warte.zuruecknehmen(x.spurId, null);   // a write at once replaces what waited on this track
    const r = await this.d.aendern({ rev: REV_JETZT, label: a.label, befehle: a.eintraege.flatMap((x) => x.befehle) }, a.quelle);
    if (r.code !== 200) return r;
    for (const x of a.eintraege) this.gemerkt(x.spurId, a.art, a.quelle, a.bezeichnung);
    return { takt_ab: null, sofort: true };
  }

  // The preview of every waiting change goes to the kern for the next bar. The bar is chosen after the file is written (PD11): writing takes time and the
  // lead counts from the send. null: the transport does not play (any more). Inside the serial chain; throws when the file cannot be written
  private sendeStand(p: Projekt): Platz | null {
    const nr = this.warte.mitVorschau(() => this.d.schreibeWiedergabe(this.warte.vorschau(p)));
    if (typeof nr !== 'number') throw new ProjFehler(409, String(nr.fehler ?? 'nicht_geladen'), { detail: String(nr.detail ?? nr.text ?? '') });
    const ziel = this.ziel(p);
    if (ziel === null) return null;
    const takt = this.taktVon(p, ziel), wartend = this.warte.alle();
    for (const x of wartend) x.taktAb = takt;
    this.schicke(nr, ziel);
    this.d.verteile({ a: 'jam', f: { art: 'ausstehend', spur_ids: wartend.map((x) => x.spurId), takt_ab: takt } });
    return { takt_ab: takt, sofort: false };
  }

  // Send the playback `nr` (the project with every waiting change) for the bar `ziel`; the receipt decides what happens to those changes.
  // The source is formed over every change in it
  private schicke(nr: number, ziel: number): void {
    const wartend = this.warte.alle(), marke = ++this.sendung;
    this.warte.abBeat = ziel;
    void this.d.ladenAb(nr, ziel, quelleVon(wartend)).then((q) => this.nachQuittung(q, wartend, marke),
      (x) => this.d.log({ typ: 'jam_laden_ab_fehler', fehler: (x as Error).message }));
  }

  // PD10, hook 2 (uebersetzeFuer): `p` for a live playback with the changes the kern swapped but the project has not applied yet
  fuerWiedergabe(p: Projekt): Projekt { return this.warte.fuerWiedergabe(p); }

  // PD10, hook 1: someone else loaded the project (a step, an undo, a restart of a host ...) while changes wait. The kern still holds the older snapshot
  // for the bar; a plain load leaves it in place, so it would bring the old project back. The snapshot is written again from the new project and
  // sent for the same bar, and it replaces the old one (receipt 7 for that). Runs inside the serial chain of the session: never calls `seriell`.
  async nachLaden(): Promise<void> {
    const o = this.d.offen(), ab = this.warte.abBeat;
    if (!o || ab === null || !o.projekt.werkbank || this.d.lage.arr?.status !== 2) return;
    this.verwirf(this.warte.bereinige(o.projekt));
    const nr = this.warte.mitVorschau(() => this.d.schreibeWiedergabe(this.warte.vorschau(o.projekt)));
    if (typeof nr !== 'number') { this.d.log({ typ: 'jam_nachladen_abgelehnt', fehler: nr.fehler ?? null }); return; }
    this.schicke(nr, ab);
  }

  // Stop Cypher was set (the server tells: Oberflaeche.nachKiWechsel). What Cypher left waiting is dropped now, not at its bar, where the kern would swap
  // it and the apply would be refused. The state without it goes to the kern again for the same bar (nachLaden); with nothing left it replaces the
  // snapshot that waits there
  beiKiStopp(): void {
    void this.d.seriell(async () => {
      const weg = this.warte.alle().filter((e) => e.quelle === 'cypher');
      if (weg.length === 0) return;
      const genommen = this.warte.nimm(weg);
      this.verwirf(genommen);
      const zurueck = this.holeZurueck(genommen), o = this.d.offen(), ab = this.warte.abBeat, ziel = o ? this.ziel(o.projekt) : null;
      if (zurueck.length > 0 && o && (ab === null || ziel === null || ab < ziel - 1e-9)) { this.neuSenden(); return; }   // its bar is gone: the next one
      if (zurueck.length > 0 && o && ab !== null) {   // the same bar as the snapshot that waits in the kern
        const takt = this.taktVon(o.projekt, ab);
        for (const e of zurueck) e.taktAb = takt;
        this.d.verteile({ a: 'jam', f: { art: 'ausstehend', spur_ids: zurueck.map((e) => e.spurId), takt_ab: takt } });
      }
      await this.nachLaden();
    }).catch((x) => this.d.log({ typ: 'jam_ki_stopp_fehler', fehler: (x as Error).message }));
  }

  // What a person wrote on a track and Cypher replaced waits again (the grounds: no pattern of a person is lost because an agent was stopped);
  // a replaced Cypher entry stays gone, and so does one that a newer write on the track has replaced meanwhile. Returns the ones put back
  private holeZurueck(weg: readonly Ausstehend[]): Ausstehend[] {
    const zurueck: Ausstehend[] = [];
    for (const e of weg) {
      const v = this.vorgaenger.get(e);
      if (!v || v.quelle === 'cypher' || this.warte.fuer(e.spurId)) continue;
      this.warte.setze(e.spurId, v);
      zurueck.push(v);
    }
    return zurueck;
  }

  // What waits goes to the kern again for the next bar that can be reached (the kern refused the Cypher part of a state); inside the serial chain
  private neuSenden(): void {
    const o = this.d.offen();
    if (!o || !o.projekt.werkbank) return;
    this.verwirf(this.warte.bereinige(o.projekt));
    if (this.warte.leer()) return;
    try { this.sendeStand(o.projekt); } catch (x) {   // null: the transport stopped, the stop applies what waits
      this.d.log({ typ: 'jam_neu_senden_fehler', fehler: (x as Error).message });
      this.verwirf(this.warte.nimm(this.warte.alle()));
    }
  }

  // Changes the project no longer holds a place for (their track is gone): told to the page, never applied
  private verwirf(weg: readonly Ausstehend[]): void {
    if (weg.length) this.d.verteile({ a: 'jam', f: { art: 'verworfen', spur_ids: weg.map((e) => e.spurId) } });
  }
  // A write that was taken out for a switch that then failed: it waits again (the kern still holds it), unless a newer one came
  private zurueckLegen(e: Ausstehend | null): void {
    if (!e || this.warte.fuer(e.spurId)) return;
    this.warte.setze(e.spurId, e);
    this.d.verteile({ a: 'jam', f: { art: 'ausstehend', spur_ids: [e.spurId], takt_ab: e.taktAb } });
  }

  // The kern answered for one sent snapshot: 3 (swapped) and 5 (the bar had passed: swapped at once) put its changes into the project; 7 means a newer
  // snapshot replaced it (its changes ride on that one) or the transport stopped (nachStopp); a refusal drops them; no receipt or a late 1 is a kern that
  // did not say (the project stays the truth): apply them at once
  private async nachQuittung(q: Quittung, gesendet: readonly Ausstehend[], marke: number): Promise<void> {
    if (q !== null && q.status === 7) return;
    if (marke === this.sendung) this.warte.abBeat = null;   // nothing newer was sent: the kern holds no snapshot for a bar any more
    if (quittungAbgelehnt(q)) {
      // A state with Cypher entries: only those go; the rest was refused with them and goes again as andreas' for the next bar that can be reached
      const ki = gesendet.filter((e) => e.quelle === 'cypher'), weg = this.warte.nimm(ki.length > 0 ? ki : gesendet);
      if (weg.length === 0) return;
      this.d.log({ typ: 'jam_laden_ab_abgelehnt', grund: q?.grund ?? null, spuren: weg.map((e) => e.spurId) });
      this.verwirf(weg);
      if (ki.length > 0) this.holeZurueck(weg);
      if (ki.length > 0 && this.warte.alle().length > 0) await this.d.seriell(async () => this.neuSenden());
      return;
    }
    const eigene = this.warte.schalte(gesendet);
    if (eigene.length === 0) return;
    if (q === null || q.status === 1) this.d.log({ typ: 'jam_ohne_quittung', spuren: eigene.map((e) => e.spurId) });
    // The bar of the log line and of `geschaltet`: the one the kern swapped at (receipt 3); a late swap (5) was done in the bar the kern is in now
    const takt = q !== null && q.status === 5 ? this.taktJetzt() ?? eigene[0].taktAb : eigene[0].taktAb;
    await this.anwenden(eigene, takt, q !== null && q.status === 3 ? takt : (this.taktJetzt() ?? this.aufnahme.takt ?? undefined));
  }

  // PD20: the transport stopped; the kern dropped its pending snapshot, so every change that waits goes into the project now (one history entry each)
  private async nachStopp(): Promise<void> {
    const eigene = this.warte.schalte(this.warte.alle());
    this.warte.abBeat = null;
    if (eigene.length) await this.anwenden(eigene);
  }

  // Each swapped change as an ordinary project change; the changes of one scene launch are one project change (one history entry, label `Scene <name>`).
  // Until one is in the project the loads of others add it (JamWarte.fuerWiedergabe, PD10 hook 2).
  private async anwenden(eigene: readonly Ausstehend[], taktAb?: number, logTakt?: number): Promise<void> {
    // The tracks are protected from the bar check until every group is applied and every line is written (a track may be in two swaps at once)
    for (const e of eigene) this.imTausch.set(e.spurId, (this.imTausch.get(e.spurId) ?? 0) + 1);
    try { await this.anwendenGruppen(eigene, taktAb, logTakt); } finally {
      for (const e of eigene) {
        const n = (this.imTausch.get(e.spurId) ?? 1) - 1;
        if (n > 0) this.imTausch.set(e.spurId, n); else this.imTausch.delete(e.spurId);
      }
    }
  }
  private async anwendenGruppen(eigene: readonly Ausstehend[], taktAb?: number, logTakt?: number): Promise<void> {
    if (this.vorAnwenden) await this.vorAnwenden();
    const geschaltet: string[] = [], verworfen: string[] = [], geloggt: Ausstehend[] = [], gruppen = new Map<string | Ausstehend, Ausstehend[]>();
    let misslungen = false;
    for (const e of eigene) {
      const k = e.sammel !== undefined ? `sammel:${e.sammel}` : e.art === 'szene' && e.szene !== undefined ? `szene:${e.szene}` : e;
      gruppen.set(k, [...(gruppen.get(k) ?? []), e]);
    }
    for (const g of gruppen.values()) {
      const [erste] = g;
      let gut = false;
      try {
        const label = erste.sammel ?? (erste.art === 'szene' ? `Scene ${erste.szene}` : labelVon(erste));
        const r = await this.d.aendern({ rev: REV_JETZT, label, befehle: g.flatMap((e) => e.befehle) }, erste.quelle);
        gut = r.code === 200;
        if (!gut) this.d.log({ typ: 'jam_anwenden_abgelehnt', spur: erste.spurId, spuren: g.map((e) => e.spurId), antwort: r.j });
      } catch (x) {
        this.d.log({ typ: 'jam_anwenden_fehler', spur: erste.spurId, spuren: g.map((e) => e.spurId), fehler: (x as Error).message });
      } finally { for (const e of g) this.warte.fertig(e); }
      if (!gut) misslungen = true;
      for (const e of g) {
        if (!gut) { verworfen.push(e.spurId); continue; }
        this.gemerkt(e.spurId, e.art, e.quelle, e.art === 'szene' ? e.szene : e.bezeichnung);
        geschaltet.push(e.spurId); geloggt.push(e);
      }
    }
    const offen = this.d.offen();
    if (logTakt !== undefined && offen && geloggt.length) {
      for (const n of new Set(geloggt.flatMap((e) => (e.szene !== undefined ? [e.szene] : [])))) this.aufnahme.szene(n, logTakt);   // before the `stand` lines
      this.aufnahme.schalte(geloggt.map((e) => {
        const bez = this.stand.get(e.spurId)?.bezeichnung, ers = this.ersetzt.get(e);
        return { spurId: e.spurId, quelle: autorVon(e.quelle), ...(bez !== undefined ? { bezeichnung: bez } : {}), ...(ers ? { ersetzt: ers } : {}) };
      }), logTakt, offen.projekt);
    }
    if (geschaltet.length) this.d.verteile({ a: 'jam', f: { art: 'geschaltet', spur_ids: geschaltet, ...(taktAb !== undefined ? { takt_ab: taktAb } : {}) } });
    if (verworfen.length) this.d.verteile({ a: 'jam', f: { art: 'verworfen', spur_ids: verworfen } });
    // The kern swapped what the project does not hold: both agree again by loading the project as it is (the others were applied normally above)
    if (misslungen) {
      try { await this.d.ladeNeu(); } catch (x) { this.d.log({ typ: 'jam_neu_laden_fehler', fehler: (x as Error).message }); }
    }
  }

  private gemerkt(spurId: string, art: string, quelle: Quelle, bezeichnung?: string): void {
    const alt = this.stand.get(spurId);
    const b = art === 'muster' || art === 'szene' ? bezeichnung : alt?.bezeichnung;
    this.stand.set(spurId, { autor: autorVon(quelle), ...(b !== undefined ? { bezeichnung: b } : {}) });
  }
}
