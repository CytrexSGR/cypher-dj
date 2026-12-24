// POST /regler and the sequencer helpers of the page server: acknowledgements, bar maths, alias inserts (methods of Oberflaeche).
// Moved unchanged out of server.ts (pure move): plain functions bound to the Oberflaeche instance with `this`; server.ts installs them by a method table.
import http from 'node:http';
import path from 'node:path';
import { type Bereich } from '../../http/router.ts';
import { alsAntwort } from '../proj/area.ts';
import { stromSpur } from '../../project/model.ts';
import { type Takte } from './harmonie.ts';
import type { Felder } from '../../../conductor/src/addresses.ts';
import { GRUND_TEXT } from '../../http/reasons.ts';
import { vorlaufBeats } from '../../tempo_ramp.ts';
import { takteProLive } from '../../project/taktart_live.ts';
import { veroeffentlicheTaktart } from '../proj/taktart_output.ts';
import { abBeat } from '../../deck_operation.ts';
import { AB, abRaster, PFAD, oeffnet, kanalOffen, containerFrei, containerVonPfad, ersterFreierBeat } from '../../hand_operation.ts';
import { loeseAlias, istStromZeile, type AliasErgebnis } from '../../stream_alias.ts';
import { type Fahrt } from '../../track.ts';
import { type Spur } from '../../track.ts';
import { seqGruppe } from '../../project/seq.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { ALLE_STROEME } from '../../../contract/streams.ts';
import { PULT_ALIAS_STROEME, pultContainerPfad, pultPlaceNumbers, playerOfPlace, pultPlayerPraefix } from '../../../contract/pult.ts';
import { findeGraph } from '../../graphs.ts';
import { ueberProjekt, ueberProjektText } from '../../server_kopf.ts';
import { Oberflaeche } from '../../server.ts';
import { autoAusText } from '../../auto_off_text.ts';
import { reglerBewegtHinweise, farbeGlobalHinweis } from './path_hints.ts';
import { lockedRaise } from '../devices/place_input.ts';
import { filterRittHinweis, knopfVonPfad } from './filter_ritt.ts';
import { faderStromVon, hoechsterFaderHinweise, spielendeStroeme } from './hoechster_fader.ts';

/** The refusal text of a closed strip without a hearing check: the rule stays, the text says what Cypher can do instead. */
const kanalZuText = (typ: string | undefined): string => 'channel is closed; opening needs a valid hearing check (Ohr). '
  + 'Cypher cannot reopen a strip it closed: keep the strip open while you work on it (change its level, do not close it), or ask the human to open it';

export function merkeQuittung(this: Oberflaeche, f: Felder): void {
  if (f.quelle === 'cypher') { this.cypherQuittungen.push(f); if (this.cypherQuittungen.length > 20) this.cypherQuittungen.shift(); }
  const id = Number(f.id), l = this.quittungen.get(id) ?? [];
  if ([4, 6, 7, 8].includes(Number(f.status))) {   // abgelehnt, abgebrochen: das Ende dieser Fahrt gibt es nicht
    for (const [pfad, teile] of this.fahrtEnde) {
      const rest = teile.filter((e) => e.id !== id);
      if (rest.length) this.fahrtEnde.set(pfad, rest); else this.fahrtEnde.delete(pfad);
    }
  }
  l.push(f); this.quittungen.set(id, l);
  if (this.quittungen.size > 200) this.quittungen.delete(this.quittungen.keys().next().value as number);
}
// Upper bound of every receipt wait (ms): a core that never answers ends the wait here. CYPHERDJ_QUITTUNG_KAPPE_MS shortens it for the page-test shards of alles.sh:
// their server has a core stand-in only where a test builds one, so every other wait ran into the full 4 s (a sampler or loop-deck test spends 20 to 60 s of its
// run in these waits; the shard wall time does not depend on the load). The default stays 4 s: the operation never sets the variable.
// A maxMs of up to 4 s (the sampler graph load) is cut to the same bound; a longer maxMs (a recording's count-in) keeps its own length.
// The bound only applies while no core clock (kern.uhr) ever came: a test with a core stand-in has it answer on its own beat (the draft of a jam take needs
// that wait whole), so there the 4 s stay. Measured: plaetze_route 319 s -> 139 s, regler_alias_route_zwei 263 s -> 104 s; sampler_route and jam_fix_b do not gain.
function quittungKappeMs(): number {
  const v = Number(process.env.CYPHERDJ_QUITTUNG_KAPPE_MS);
  return Number.isInteger(v) && v >= 200 ? Math.min(v, 4000) : 4000;
}
function maxMsBegrenzt(maxMs: number | undefined, kappe: number): number | undefined {
  return maxMs !== undefined && maxMs <= 4000 ? Math.min(maxMs, kappe) : maxMs;
}
const GNADE_MS = 1500;
// Erste Quittung mit Status ≠ 1 (angenommen). Review Hand M2: Ablehnungen am Start (ki_stopp, regler_beim_menschen …)
// kommen erst zum ab_beat; darum bis ab_beat + ¼ Beat warten (höchstens 4 s), dann die letzte; null, wenn keine kam.
// bisEnde: nur der Endstatus zählt (nicht 1 angenommen, nicht 2 gestartet): ein Teil belegt seinen Stellwerk-Platz bis dahin (1.10 Slice 3, P11)
// maxMs: longer wait without abBeat for slow loads (S12: sampler graphs)
// ersteGenuegt (loop deck, M4 fix): the first receipt of any status ends the wait (status 1, accepted and pending, is an answer); maxMs is then only
// the upper bound for no receipt at all
// opt.quittungFristMs (unset in operation; test servers with no core behind them): while NO receipt at all has arrived the wait ends after that long, with or
// without a core clock. A stand-in core answers within it; once any receipt is there the limits above apply unchanged, and a maxMs above 4 s is never cut.
export async function warteQuittung(this: Oberflaeche, id: number, abBeat?: number, bisEnde = false, maxMs?: number, ersteGenuegt = false): Promise<{ status: number; grund: string } | null> {
  const t0 = Date.now();
  let tReif = 0;   // wall time at which the core clock first passed abBeat + 1/4 beat
  const kappe = this.kern.uhr == null ? quittungKappeMs() : 4000;   // only where no core clock ever came: a stand-in core answers on its beat, that wait stays whole
  maxMs = maxMsBegrenzt(maxMs, kappe);
  const frist = (maxMs ?? 0) <= 4000 ? this.opt?.quittungFristMs : undefined;
  for (;;) {
    const l = this.quittungen.get(id);
    const x = l?.find((q) => (ersteGenuegt ? true : bisEnde ? Number(q.status) > 2 : Number(q.status) !== 1));
    if (x) return { status: Number(x.status), grund: String(x.grund ?? '') };
    if (frist !== undefined && !l && Date.now() - t0 >= frist) return null;
    const beat = (this.kern.uhr as unknown as { beat: number } | null)?.beat ?? 0;
    const beatReif = abBeat !== undefined && beat >= abBeat + 0.25;
    if (beatReif && tReif === 0) tReif = Date.now();
    // The clock reaches ab + 1/4 beat in wall time only when its ticks arrive in time. Under load a core (or its stand-in) delivers a burst of ticks first and
    // answers the command after them: the clock is past the window although no end status came yet (CI 248/250: the refusal of a held fader missed by 60 ms).
    // For the end status (bisEnde), and while no receipt at all has come, the window therefore only counts as over GNADE_MS after the clock passed it;
    // a healthy core has answered before.
    const gnade = (bisEnde || l === undefined) && beatReif && Date.now() - tReif < GNADE_MS;
    const faellig = abBeat === undefined ? Date.now() - t0 >= (maxMs ?? 400) : beatReif && !gnade;   // S12: maxMs for slow loads (sampler graphs)
    if (faellig || Date.now() - t0 >= Math.max(kappe, maxMs ?? 0)) {
      const y = l?.at(-1);
      return y ? { status: Number(y.status), grund: String(y.grund ?? '') } : null;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}
// warteQuittung up to ab_beat and past it: the core checks "loop stays in the material" and the AUTO stop only when it executes at ab_beat,
// which can lie more than 4 s ahead on a coarse grid (16 beats = 7.5 s at 128 BPM); the plain 4 s cap would return the 'accepted' receipt
export function warteBisAb(this: Oberflaeche, id: number, ab: number): Promise<{ status: number; grund: string } | null> {
  const u = this.kern.uhr as unknown as { beat: number; bpm: number } | null;
  // the cap is only the end of the wait for a core that never answers (the wait itself ends at ab_beat + 1/4 beat): computed at the slowest tempo a ramp can
  // reach (60 BPM), so a tempo ramp downwards after the send cannot make the 'accepted' receipt come too early
  const ms = u ? Math.max(0, (ab - u.beat) * 60000 / Math.min(u.bpm > 0 ? u.bpm : 60, 60)) : 0;
  return this.warteQuittung(id, ab, false, ms + 1000);
}
// Beats per bar of the open project (studio-taktart): its meter n/4, 4 with no project open or an invalid meter
export function proTakt(this: Oberflaeche): number { return takteProLive(this.proj.zugang.offen()?.projekt?.taktart); }
// Publishes the meter: file `taktart` in every stream folder for the generator, SSE `taktart` for the page. The first call always runs (it
// removes a stale file of a crash); later calls only when the value changed, so a 4/4 session writes and emits nothing.
export function meldeTaktart(this: Oberflaeche): void {
  const n = this.proTakt();
  this.meldeTaktartAnKern();
  if (this.taktartVeroeffentlicht && n === this.letzteTaktart) return;
  this.taktartVeroeffentlicht = true;
  veroeffentlicheTaktart(ALLE_STROEME.map((st) => this.musterOrdner(st)), n, undefined, (ordner, e) => this.opt.log?.({ typ: 'taktart_datei_fehler', ordner, text: e.message }));
  if (n !== this.letzteTaktart) { this.letzteTaktart = n; this.verteile({ a: 'taktart', f: { proTakt: n } }); }
}
// Tells the core the meter (time signature phase 2, /k/taktart): only when it differs from the last value SENT TO THE CORE, 4 at the start and after a new core generation
// (the core counts 4 until told). So a 4/4 session and a session with no project never send it: the OSC to a 4/4 core stays as it was. Not connected: nothing is
// sent and nothing remembered; the new-generation branch of vomKern sends it when the core says hello.
export function meldeTaktartAnKern(this: Oberflaeche): void {
  const n = this.proTakt();
  if (n === this.letzteKernTaktart || this.kern.zustand !== 'verbunden') return;
  this.kern.sende('/k/taktart', { id: Number(++this.id), quelle: 'andreas', beats: n });
  this.gesendet++;
  this.letzteKernTaktart = n;
  this.kernTaktartBekannt = true;
}
// Restart gap: a page server that starts while the core keeps running does not know what the core counts. The first /takt with takt > 1 tells (beat = n * (takt - 1)):
// the assumption "4" is replaced by that n once, and the project's meter is sent if it differs. A core that counts 4 gets nothing, so a 4/4 session stays silent.
// Once learned or once the page server told the core itself, later /takt (the bars of a change in flight) do not count.
export function lerneKernTaktart(this: Oberflaeche, takt: number, beat: number): void {
  if (this.kernTaktartBekannt || !(takt > 1) || !Number.isFinite(beat)) return;
  const q = beat / (takt - 1), n = Math.round(q);
  if (Math.abs(q - n) > 1e-6 || n < 2 || n > 12) return;
  this.kernTaktartBekannt = true;
  this.letzteKernTaktart = n;
  this.meldeTaktartAnKern();
}
export function harmonieTakte(this: Oberflaeche): Takte {
  const pt = this.proTakt(), u = this.kern.uhr as unknown as { beat: number } | null;
  return { takt: Math.floor(this.abVon('takt') / pt) + 1, phrase: Math.floor(this.abVon('phrase') / pt) + 1, jetzt: Math.floor((u?.beat ?? 0) / pt) + 1 };
}
// Ziel-Beat der Master-Uhr zur Zeitangabe ab (D2): jetzt + Vorlauf, dann aufs Raster 1/4/16
export function abVon(this: Oberflaeche, ab: string): number {
  const u = this.kern.uhr as unknown as { beat: number; bpm: number } | null;
  const beat = u?.beat ?? 0, bpm = u?.bpm ?? 128;
  return abBeat(beat, vorlaufBeats(bpm), abRaster(ab, this.proTakt()) as number);                  // ein Vorlauf (tempo_ramp.ts), derselbe wie im Bereich proj
}
// POST /regler {pfad, nach, takte?=0, ab?='takt', form?='s'} → /k/teil (D3); D8 Öffnen-Sperre für cypher
// Container core M8: `erz/<n>/...` is alias vocabulary: stream_alias.ts resolves it onto the strom track rows (the /k/teil carries the resolved row),
// onto a project insert (komp, bk insert: a project edit, no ramp) or refuses it. The hearing guard runs on the four container strips only,
// by the type of the place that feeds them (containerFrei, table D3); strom rows are never gated.
// Strand 11 (4.3) ramp rule for Cypher: a raise of master/pegel, a bus fader or a loops/stems/machine container fader/trim by more than 6 dB must be a ramp of
// at least one bar. `von` = the start of a track move; else the level the page last saw (unknown level: no check, the core's own limits stay).
export function rampePflicht(this: Oberflaeche, pfad: string, nach: number, takte: number, von?: number): boolean {
  if (takte >= 1) return false;
  const bus = /^bus\/\d+\/fader$/.test(pfad);
  let streifen = false;
  if (!bus && pfad !== 'master/pegel') {
    const platz = /\/(fader|trim)$/.test(pfad) ? containerVonPfad(pfad) : null;
    const projekt = this.proj.zugang.offen()?.projekt ?? null;
    const typ = platz !== null && projekt?.live ? projekt.plaetze?.[platz - 1]?.typ : undefined;
    streifen = typ === 'loops' || typ === 'stems' || typ === 'maschine';
  }
  if (!bus && !streifen && pfad !== 'master/pegel') return false;
  const jetzt = von ?? this.stand.regler[pfad];
  // unknown level (right after a page restart): treat it as quiet, so a set above -20 dB still needs a ramp
  return typeof jetzt === 'number' ? nach - jetzt > 6 : nach > -20;
}
// Policy 1 of /k/teil: carried out at once when it arrives after its beat, instead of being dropped as too late. For switches, and for a press of the
// owner on a stem key (measured: 2 of 200 presses were dropped as zu_spaet, the click was lost).
const spaetAusfuehren = (pfad: string, takte: number, quelle: string): boolean => pfad === 'keylock' || pfad === 'clock' || /(^|\/)color\/art$/.test(pfad)
  || (takte === 0 && /\/(komp|gate)\/an$/.test(pfad))
  || (takte === 0 && quelle === 'andreas' && pfad.includes('/stem/'));   // only the player rows have stems
export async function regler(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse, werkzeug: string | null = null): Promise<void> {
  const pfad = d.pfad, nach = d.nach, takte = d.takte ?? 0, ab = d.ab ?? 'takt', form = d.form ?? 's';
  if (typeof pfad !== 'string' || !PFAD.test(pfad)) return this.json(a, 400, { fehler: 'pfad' });
  const projekt = this.proj.zugang.offen()?.projekt ?? null;
  // D1 S2-Integration (Spec 6.22): Spur-Regler ändern sich nur über das Projekt (/proj/aendern, spur_aendern) und über den Rückweg /e/regler
  // mit Halter mensch; PFAD bleibt Vokabular (Vertragstest), aber hier kommt nichts durch, sonst fuhre Cypher am Projekt vorbei.
  // The rows of a strom track are the one exception (C1 carve-out): they take direct writes and ramps, the project follows (sitzung.rueckweg).
  if (ueberProjekt(pfad) && !istStromZeile(projekt, pfad)) return this.json(a, 409, { fehler: 'ueber_projekt', text: ueberProjektText(pfad) });
  if (typeof nach !== 'number' || !Number.isFinite(nach)) return this.json(a, 400, { fehler: 'nach' });
  if (typeof takte !== 'number' || !(takte >= 0 && takte <= 64)) return this.json(a, 400, { fehler: 'takte' });
  if (typeof ab !== 'string' || !(ab in AB)) return this.json(a, 400, { fehler: 'ab' });
  if (form !== 's' && form !== 'linear') return this.json(a, 400, { fehler: 'form' });
  if (this.quelle() === 'cypher') {
    const st = this.stromVonZielOffen(pfad);   // the alias form first: erz/<n>/... still means stream n; a row spur/<nr>/... of a strom track too
    if (st !== null && !leseMusterStand(this.musterOrdner(st)).autonom) return this.json(a, 409, { fehler: 'auto_aus', strom: st, text: autoAusText(st) });
  }
  if (this.quelle() === 'cypher' && this.rampePflicht(pfad, nach, takte)) return this.json(a, 409, { fehler: 'nur_rampe', pfad, text: GRUND_TEXT.nur_rampe });
  let alias = loeseAlias(projekt, pfad, (k) => this.graphArt(k), (z) => this.hostSlot(z));
  const aliasStrom = Number(/^erz\/(\d+)\//.exec(pfad)?.[1]);
  if (alias.art === 'fehler' && alias.code === 'keine_strom_spur' && (PULT_ALIAS_STROEME as readonly number[]).includes(aliasStrom)) {
    // R9: the module is placed but stream n has no track yet: the alias creates it (the way POST /strudel does), then writes
    try { await this.sorgeFuerStromSpur(aliasStrom, this.quelle()); } catch (e) { const r = alsAntwort(e, this.bereichKontext()); return this.json(a, r.code, r.j); }
    alias = loeseAlias(this.proj.zugang.offen()?.projekt ?? null, pfad, (k) => this.graphArt(k), (z) => this.hostSlot(z));
  }
  if (alias.art === 'fehler') {
    const strom = aliasStrom;
    return this.json(a, 409, { fehler: alias.code, text: alias.text, ...(alias.code === 'kein_strudel_modul' ? { strom } : {}) });
  }
  if (alias.art === 'insert') return await this.aliasInsert(alias, pfad, nach, takte, a);
  const kernPfad = alias.art === 'zeile' ? alias.pfad : pfad;
  const kernWert = nach;
  // audio inputs (spec 2026-12-23 I12): an input the human did not release is never opened or cued by the agent; turning it down is free
  if (this.quelle() === 'cypher' && lockedRaise(this.proj.sitzung.inputPlaces(), this.proj.sitzung.inputOf, this.stand.regler, kernPfad, kernWert) !== null) {
    return this.json(a, 409, { fehler: 'eingang_nicht_frei', pfad, text: GRUND_TEXT.eingang_nicht_frei });
  }
  let hoerscheinId = '';
  const platz = this.quelle() === 'cypher' ? containerVonPfad(pfad) : null;
  if (platz !== null && oeffnet(this.stand.regler, pfad, kernWert)) {
    const typ = projekt?.live ? projekt.plaetze?.[platz - 1]?.typ : undefined;
    const riegel = containerFrei(typ, this.deckStand(platz) !== null);
    if (riegel === 'frei' && typ === 'seq') this.opt.log?.({ typ: 'seq_frei', pfad });
    if (riegel !== 'frei') {
      // Ohr T10: a track container needs a valid hearing check of the player with its number (key deck/<N>, §4.5)
      const kanal = `${pultPlayerPraefix}/${playerOfPlace(platz)}`;   // the hearing key of the place's player (pult.json binding)
      const st = this.deckStand(platz);
      const inhalt = st ? `${st.f.material_id}/${Math.round(st.f.basis_bpm * 1000)}_r${st.f.fassung}` : '';
      const beat = this.kern.uhr?.beat ?? 0;
      const schein = this.hoerscheinstelle.gueltig(kanal, inhalt, beat);
      if (!schein) {
        const letzterSchein = this.hoerscheinstelle.letzter(platz);
        // Plan seq-fader-frei D6 (2): a SEQ deck place that still holds a stopped track: eject it, the next call then opens (the first one still fails)
        // seq_geleert only when the core ACCEPTED the unload (receipt 1..3); a refusal (deck_hoerbar, nicht_geladen) or no receipt reports nothing, and the guard is lifted so a retry sends again
        let geleert = typ === 'seq' && /\/(fader|trim)$/.test(pfad) && this.seqDeckAufraeumen(platz, this.quelle(), true);
        if (geleert) {
          const eintrag = this.seqEntladen.get(platz);
          const q = eintrag ? await this.warteQuittung(eintrag.id) : null;
          if (!q || ![1, 2, 3].includes(q.status)) { this.seqEntladen.delete(platz); geleert = false; }
        }
        return this.json(a, 409, { fehler: 'kein_hoerschein', text: kanalZuText(typ),
          urteil: letzterSchein?.urteil ?? null, gruende: letzterSchein?.gruende ?? [], ...(geleert ? { seq_geleert: true } : {}) });
      }
      hoerscheinId = schein.hs_id;
    }
  }
  const proTakt = this.proTakt();   // read once per request
  let abBeat = this.abVon(ab), verschobenAuf: number | undefined;
  const id = Number(++this.id);
  if (this.quelle() === 'cypher') {
    const beat = this.kern.uhr?.beat ?? 0;
    const offen = (this.fahrtEnde.get(pfad) ?? []).filter((e) => e.ab + e.dauer >= beat);   // Abgelaufenes räumt sich hier ab (keyed by the path as asked: the alias for erz/<n>)
    const frei = ersterFreierBeat(offen, abBeat, takte * proTakt);
    if (frei !== abBeat) { abBeat = frei; verschobenAuf = frei; }
    offen.push({ id, ab: abBeat, dauer: takte * proTakt });
    this.fahrtEnde.set(pfad, offen);
  }
  // Keylock 3b (NITPICK): der Knopf mit Politik 1 (zu spät -> sofort ausgeführt, Quittung 5 statt 4 zu_spaet)
  const felder = { id, quelle: this.quelle(), plan: this.planVon(), teil: 0, pfad: kernPfad, ab_beat: abBeat,
    dauer_beats: takte * proTakt, nach: kernWert, form: form === 's' ? 1 : 0, politik: spaetAusfuehren(pfad, takte, this.quelle()) ? 1 : 0, gruppe: '', hoerschein: hoerscheinId };
  this.kern.sende('/k/teil', felder);
  this.gesendet++;
  // W25 F1: where the path stands when the ramp starts, as far as the page server knows (the value the core last reported). Not for a ramp that waits behind
  // another one (it starts from the end of that one) and not without a known value: then the field is absent.
  const standJetzt = this.stand.regler[kernPfad] ?? this.stand.regler[pfad];
  const von = takte > 0 && verschobenAuf === undefined && typeof standJetzt === 'number' && Number.isFinite(standJetzt) ? standJetzt : undefined;
  const hinweise = this.quelle() === 'cypher' ? reglerBewegtHinweise.call(this, pfad) : [];
  if (this.quelle() === 'cypher' && pfad === 'color/art') hinweise.push(...farbeGlobalHinweis(this.stand.regler, kernWert));   // the global type turns every channel with a COLOR knob out: say so (own types per channel exist)
  const stromFader = this.quelle() === 'cypher' && takte > 0 ? faderStromVon.call(this, pfad) : null;   // W28 B3: a ramp that makes a stream the highest fader
  if (stromFader !== null) hinweise.push(...hoechsterFaderHinweise.call(this, new Map([[stromFader, kernWert]]), spielendeStroeme.call(this)));   // W28 B2: a running arc or track that moves this path; read before the wait for the core
  const knopf = this.quelle() === 'cypher' && takte > 0 ? knopfVonPfad.call(this, pfad) : null;   // W31 G4: a ride on a filter knob of a sub stream; the step map child runs while the core answers
  const rittHinweis = knopf ? filterRittHinweis.call(this, knopf.strom, knopf.name, 'knopf').catch(() => null) : null;
  const quittung = await this.warteQuittung(felder.id, verschobenAuf !== undefined ? undefined : felder.ab_beat);   // verschoben: nur das kurze Fenster (Sofort-Ablehnungen des Kerns), nicht bis zum Startbeat
  const ritt = rittHinweis ? await rittHinweis : null;
  if (ritt) hinweise.push(ritt);
  const trimPlatz = /\/trim$/.test(pfad) ? containerVonPfad(pfad) : null;
  if (trimPlatz !== null) this.trimMerken(trimPlatz, werkzeug, kernWert, takte, quittung);   // W26 E6b: only weiter's own trim write is remembered
  this.json(a, 200, { ok: true, felder, ...(von !== undefined ? { von } : {}), ...(verschobenAuf !== undefined ? { verschoben_auf: verschobenAuf } : {}), quittung,
    ...(hinweise.length > 0 ? { hinweise } : {}) });
}
// erz/<n>/komp/* and the knobs of a bk effect graph live in a project insert of the strom track: the value goes through the project as the caller's
// source (undo, save); a ramp has no row to ride on, so takte must be 0 (the insert rows were `ueber_projekt` for ramps already).
export async function aliasInsert(this: Oberflaeche, al: Extract<AliasErgebnis, { art: 'insert' }>, pfad: string, nach: number, takte: unknown, a: http.ServerResponse): Promise<void> {
  if (takte !== 0) return this.json(a, 409, { fehler: 'rampe_ueber_projekt', text: `${pfad} is a project insert value: it is set, not ramped (takte 0)` });
  const o = this.proj.zugang.offen();
  const ins = o?.projekt.spuren.find((s) => s.id === al.spur_id)?.inserts?.find((i) => i.art === al.insert);
  if (!o || !ins) return this.json(a, 409, { fehler: al.insert === 'komp' ? 'keine_komp_stufe' : 'kein_graph', text: 'the insert is gone' });
  const befehl = al.param === 'an' ? { befehl: 'insert_an', insert_id: ins.id, an: nach >= 0.5 }
    : { befehl: 'insert_param_setzen', insert_id: ins.id, param: al.param, wert: nach };
  const r = await this.proj.sitzung.aendern({ rev: o.projekt.rev, label: `Strom ${al.strom} ${pfad.split('/').slice(2).join('/')}`, befehle: [befehl] }, this.quelle() as 'andreas' | 'cypher');
  if (r.code !== 200) return this.json(a, r.code, r.j);
  this.json(a, 200, { ok: true, insert_id: ins.id, param: al.param, wert: nach });
}
// The kind of the graph on a channel for the alias resolver: the loaded graph (instrument or effect), or an effect graph that sits as a bk insert on the strom track
export function graphArt(this: Oberflaeche, kanal: string): 'instrument' | 'effekt' | null {
  const name = this.stand.graphen_geladen[kanal] ?? '';
  if (name !== '') return findeGraph(name)?.art === 'instrument' ? 'instrument' : 'effekt';
  const n = /^erz\/(\d+)$/.exec(kanal)?.[1];
  const o = this.proj.zugang.offen();
  const s = n && o ? stromSpur(o.projekt, Number(n)) : undefined;
  return s?.inserts?.some((i) => i.art === 'bk') ? 'effekt' : null;
}
// The row the core knows for an automation target: the path itself, or the strom row of an erz/<n> alias. null: no plain row (no strom track, insert).
export function kernPfadVon(this: Oberflaeche, pfad: string): string | null {
  const al = loeseAlias(this.proj.zugang.offen()?.projekt ?? null, pfad, (k) => this.graphArt(k));
  if (al.art === 'keiner') return pfad;
  return al.art === 'zeile' ? al.pfad : null;
}
// POST /spur targets: an erz/<n> alias must resolve onto a plain strom row now (checked at the start; resolved again where the part is sent)
export function spurAliasFehler(this: Oberflaeche, fahrten: { ziel: string }[]): Record<string, unknown> | null {
  for (const [index, f] of fahrten.entries()) {
    if (!/^erz\//.test(f.ziel)) continue;
    const al = loeseAlias(this.proj.zugang.offen()?.projekt ?? null, f.ziel, (k) => this.graphArt(k));
    if (al.art === 'fehler') return { fehler: al.code, ziel: f.ziel, index, text: al.text };
    if (al.art === 'insert') return { fehler: 'kein_alias_ziel', ziel: f.ziel, index, text: 'an automation track moves plain strom rows only (not an insert value)' };
  }
  return null;
}
// Plan seq-fader-frei: the places of the open LIVE project that carry a SEQ deck, and the places with a track on the deck player
// (same expressions as /hoeren)
export function seqPlaetzeOffen(this: Oberflaeche): { seq: Set<number>; geladen: Set<number> } {
  const op = this.proj.zugang.offen();
  const seq = new Set<number>(op?.projekt.live ? pultPlaceNumbers.filter((n) => seqGruppe(op.projekt, n) !== undefined) : []);
  const geladen = new Set<number>(pultPlaceNumbers.filter((n) => { const pl = playerOfPlace(n); return pl !== null && this.deckStand(pl) !== null; }));
  return { seq, geladen };
}
export function merkeNachgeladen(this: Oberflaeche, z: Record<string, unknown>): void {
  const n = Number(z.deck), vor = this.stand.decks[String(n)] as Record<string, unknown> | undefined;
  if (!(Number(z.status) >= 1)) this.seqNachgeladen.delete(n);
  else if (vor !== undefined && (!(Number(vor.status) >= 1) || Oberflaeche.deckSchluessel(vor) !== Oberflaeche.deckSchluessel(z))) this.seqNachgeladen.add(n);
}
export function startSteht(this: Oberflaeche, n: number): boolean {
  const ab = this.startGeplant.get(n);
  if (ab === undefined) return false;
  if ((this.kern.uhr?.beat ?? 0) <= ab + 1) return true;
  this.startGeplant.delete(n);
  return false;
}
export function seqDeckAufraeumen(this: Oberflaeche, n: number, quelle: string, spaet: boolean): boolean {
  if (!this.seqPlaetzeOffen().seq.has(n)) return false;
  if ((spaet && this.seqNachgeladen.has(n)) || this.startSteht(n)) return false;
  const st = this.deckStand(n);
  if (st === null || Number(st.z.status) >= 2 || kanalOffen(this.stand.regler, pultContainerPfad[n - 1])) return false;
  const schluessel = `${Oberflaeche.deckSchluessel(st.z)}|${Number(st.z.status)}`;
  const vorher = this.seqEntladen.get(n);
  if (vorher && vorher.schluessel === schluessel && Date.now() - vorher.t < 5000) return false;
  let id = 0;
  try {
    id = Number(++this.id);
    this.kern.sende('/k/deck/entladen', { id, quelle, deck: n });
  } catch (e) {
    this.opt.log?.({ typ: 'seq_aufraeumen_fehler', deck: n, text: (e as Error).message });
    return false;   // a failed send is no error of the SEQ write or of the fader call
  }
  this.gesendet++;
  this.seqEntladen.set(n, { schluessel, t: Date.now(), id });
  this.opt.log?.({ typ: 'seq_aufgeraeumt', deck: n });
  return true;
}
// Plan seq-fader-frei D4: a SEQ deck sits on place n and a part of Cypher on deck/n/fader or deck/n/trim is planned or running
// (fahrtEnde holds Cypher's parts only)
export function seqRampeLaeuft(this: Oberflaeche, n: number): boolean {
  if (!this.seqPlaetzeOffen().seq.has(n)) return false;
  const beat = this.kern.uhr?.beat ?? 0;
  const deck = playerOfPlace(n);
  if (deck === null) return false;
  return [`${pultPlayerPraefix}/${deck}/fader`, `${pultPlayerPraefix}/${deck}/trim`].some((pfad) => (this.fahrtEnde.get(pfad) ?? []).some((e) => e.ab + e.dauer >= beat));
}
