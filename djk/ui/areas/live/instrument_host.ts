// Host sockets, studio state and hand brake of the page server (methods of Oberflaeche).
// Moved unchanged out of server.ts (pure move): plain functions bound to the Oberflaeche instance with `this`; server.ts installs them by a method table.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { alsAntwort } from '../proj/area.ts';
import { PLATZ_TYPEN, type PlatzTyp } from '../../project/model.ts';
import { HAND_PRUEFMODUS_TEXT } from '../../public/messages.js';
import { wirtOrdnerVorgabe } from '../../paths.ts';
import { platzStill } from '../../hand_operation.ts';
import { wirtRuf } from '../../track.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { ALLE_STROEME, istBkStrom } from '../../../contract/streams.ts';
import { pultPlaces, pultPlaceIds, pultContainerPfad, pultBusse, pultMixMaster, isPlace } from '../../../contract/pult.ts';
import { SPEKTRUM_QUELLEN, KLANG_GRUPPEN, OFFENE_DECKS } from '../../server_kopf.ts';
import type { PlaceNumber } from '../../project/model_types.ts';
import type { Pruefmodus } from '../../server_kopf.ts';
import { KLANG_FENSTER_MS, musikKlingt, type KlangZeuge } from '../../musik_klingt.ts';
import type { Oberflaeche } from '../../server.ts';
import { releaseHolds } from './controls.ts';

// A new run of a name waits until the previous run's in-flight wirt call (fahre answer and halte) has settled; bounded by the wirtRuf timeout
export async function wirtFlugAbwarten(this: Oberflaeche, name: string): Promise<void> {
  const f = this.wirtImFlug.get(name);
  if (!f) return;
  await Promise.race([f, new Promise((r) => setTimeout(r, 3000))]);
}
export function wirtBasis(this: Oberflaeche): string { return this.opt.wirtOrdner ?? wirtOrdnerVorgabe(); }
export function wirtSock(this: Oberflaeche, gruppe: string): string { return path.join(this.wirtBasis(), `wirt-${gruppe}.sock`); }
// wirt-<gruppe>.json je Klang-Gruppe, null ohne (lesbare) Datei; geteilt von GET /klang und /lage.studio.klang
export function leseWirtMeldungen(this: Oberflaeche): Record<string, unknown> {
  const aus: Record<string, unknown> = {};
  for (const g of KLANG_GRUPPEN) {
    try { aus[g] = JSON.parse(fs.readFileSync(path.join(this.wirtBasis(), `wirt-${g}.json`), 'utf8')); } catch { aus[g] = null; }
  }
  return aus;
}
// The foreign plugin instrument a live host plays (status file art "plugin" plus kennung "<format>:<path>#<uid>"), with the name the plugin index
// knows it by ("Vital"); null for Surge and every other host. Used by /lage, GET /strudel, the director's labels.
export function wirtPlugin(this: Oberflaeche, gruppe: string): { art: 'plugin'; name: string; kennung: string } | null {
  const w = this.leseWirtMeldungen()[gruppe] as { art?: unknown; kennung?: unknown } | null | undefined;
  if (!w || w.art !== 'plugin' || typeof w.kennung !== 'string' || w.kennung === '') return null;
  const roh = w.kennung.replace(/^[a-z0-9]+:/, '').replace(/#.*$/, '').replace(/\/+$/, '');   // path or LV2 URI of the identity
  const vonPfad = path.basename(roh).replace(/\.(vst3|lv2)$/i, '');
  return { art: 'plugin', name: this.pluginAnzeige(w.kennung) ?? (vonPfad || 'plugin'), kennung: w.kennung };
}
// stream 2 = bass host, stream 3 = melody host
export const STROM_GRUPPE: Readonly<Record<number, string>> = { 2: 'bass', 3: 'melodie' };
// Task 4: Studio-Zustand für /lage: AUTO und Muster je Strom (Kurzform), geladener Surge-Klang je Gruppe (Name aus wirt-<g>.json)
export function studioLage(this: Oberflaeche): { stroeme: unknown[]; klang: Record<string, string | null> } {
  // S18: streams 1..3 always; a Baukasten stream (5, 6, 7, 9, 10) only while its erzeuger heartbeat is fresh
  const stroeme = ALLE_STROEME.filter((s) => !istBkStrom(s) || this.erzeugerLebt(s)).map((strom) => {
    const m = leseMusterStand(this.musterOrdner(strom));
    const pl = STROM_GRUPPE[strom] ? this.wirtPlugin(STROM_GRUPPE[strom]) : null;
    return { strom, autonom: m.autonom, von: m.von, bezeichnung: m.bezeichnung, text_kurz: m.text.slice(0, 200), ...(pl ? { instrument: { art: pl.art, name: pl.name } } : {}) };
  });
  const w = this.leseWirtMeldungen(), klang: Record<string, string | null> = {};
  for (const g of KLANG_GRUPPEN) klang[g] = (w[g] as { klang?: unknown } | null)?.klang as string | null ?? null;
  return { stroeme, klang };
}
// GET /lage (Plan Hand D5): verdichteter Stand für einen Zug
// 1.15 A7b (D11): the last spectrum frame, or {leer:true} while the selector is 0 (known from the /e/regler echo: no source has the name '') or no frame came yet.
// U1 (wave 25): an empty answer says why. The selector is 0 after every start of the core, so "off" is the usual reason; a silent master is none (a chosen
// source with no signal still delivers frames, of about -200 dB).
const QUELLEN_TEXT = `1..${pultPlaces} = containers ${pultPlaceIds[0]}..${pultPlaceIds[pultPlaceIds.length - 1]} = ${pultContainerPfad.join(', ')}, ${pultPlaces + 1}..${pultPlaces + pultBusse} = bus/1..${pultBusse}, ${pultMixMaster + 1} = master sum`;
export const SPEKTRUM_AUS = {
  leer: true, grund: 'aus',
  text: 'The analyser is off: spektrum/kanal is 0 (the value after every start of the core), so no frame is measured. '
    + `One call switches it on and answers the first frame: spektrum with kanal ${pultMixMaster + 1} (${QUELLEN_TEXT}). `
    + `Without the hand: set spektrum/kanal to ${pultMixMaster + 1} with regler (POST /regler), then ask again after about 100 ms. `
    + 'A silent master is not the reason: a chosen source with no signal still answers frames of about -90 dB or lower.' };
export function spektrum(this: Oberflaeche): Record<string, unknown> {
  const l = this.spektrumLetzt;
  const sel = this.stand.regler['spektrum/kanal'];
  if (sel === 0 || (sel === undefined && !l)) return SPEKTRUM_AUS;
  const wartet = (): Record<string, unknown> => ({ leer: true, grund: 'wartet',
    text: `The source ${SPEKTRUM_QUELLEN[sel as number] ?? 'chosen'} is selected and its first frame has not arrived yet (the window refills first): ask again after about 100 ms. `
      + 'If it stays empty, choose the source again with regler spektrum/kanal.' });
  if (!l) return wartet();
  if (sel !== undefined && l.kanal !== SPEKTRUM_QUELLEN[sel]) return wartet();   // a late frame of the previous source
  return { leer: false, kanal: l.kanal, rahmen: l.rahmen, pegel: l.pegel, alter_ms: Date.now() - l.zeit };
}
// The four places of the open live project (the only truth for what sits in each container); null without one (no project, or a production project)
export function plaetzeLage(this: Oberflaeche): readonly unknown[] | null {
  const p = this.proj.zugang.offen()?.projekt;
  return p?.live === true && p.plaetze ? structuredClone(p.plaetze) : null;
}
// The input places of the open live project with the pair each device is on now (null: not set up), for /lage; empty without an input place, so the answer of
// a studio that uses none is as before.
// A device with a kind also says it, and `unaligned` when its delay is not measured, so a recording of what is played by hand is not moved (spec I9).
export function inputsLage(this: Oberflaeche): { inputs?: { platz: number; device: string; pair: number | null; kind?: string; unaligned?: boolean; instrument?: InstrumentLage }[] } {
  const p = this.proj.zugang.offen()?.projekt;
  const inputs = (p?.live === true ? p.plaetze ?? [] : []).flatMap((e, i) => {
    if (e.typ !== 'input') return [];
    const found = this.proj.sitzung.inputOf(e.device, e.pair);
    // an instrument with a MIDI cable: its run state and lead; with a lead it needs no measured input latency (spec I9)
    const unaligned = found?.kind && found.latency === null && found.kind !== 'line' && !found.lead;
    const kind = found?.kind ? { kind: found.kind, ...(unaligned ? { unaligned: true } : {}) } : {};
    const instrument: { instrument?: InstrumentLage } = found?.midi ? { instrument: { run: found.run ?? 'stopped', channel: found.midi.channel,
      lead_ms: found.lead ? Math.round(found.lead.samples / 4.8) / 10 : null, by: found.lead?.by ?? null, outdated: found.outdated === true } } : {};
    return [{ platz: i + 1, device: e.device, pair: found?.pair ?? null, ...kind, ...instrument }];
  });
  return inputs.length ? { inputs } : {};
}
export interface InstrumentLage { run: 'stopped' | 'waiting' | 'running'; channel: number; lead_ms: number | null; by: 'align' | 'hand' | null; outdated: boolean }
// POST /plaetze {platz, typ, gruppe_id?, device?} (container core M6): one platz_setzen command through the project machinery (rev, undo, kanal_offen, playback swap).
// typ input takes the name of an assigned device; the pair it is on now is written beside it as a hint. `restore` puts back a content as it was (the device may be away).
export async function plaetzeSetzen(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  const typ = d.typ;
  if (typeof d.platz !== 'number' || !isPlace(d.platz)) return this.json(a, 400, { fehler: 'platz_ungueltig', text: `platz: integer 1..${pultPlaces} expected` });
  const platz = d.platz as PlaceNumber;
  if (typeof typ !== 'string' || !PLATZ_TYPEN.includes(typ as PlatzTyp)) return this.json(a, 400, { fehler: 'platz_ungueltig', text: `typ: one of ${PLATZ_TYPEN.join(' ')} expected` });
  if (d.gruppe_id !== undefined && typeof d.gruppe_id !== 'string') return this.json(a, 400, { fehler: 'platz_ungueltig', text: 'gruppe_id: text expected' });
  const o = this.proj.zugang.offen();
  if (!o || o.projekt.live !== true || !o.projekt.plaetze) return this.json(a, 409, { fehler: 'kein_liveprojekt', text: 'places belong to the live container' });
  const aktuell = o.projekt.plaetze[platz - 1];
  let input: { device: string; pair?: number } | null = null;
  if (typ === 'input') {
    const { device, pair } = d;
    if (typeof device !== 'string' || device === '') return this.json(a, 400, { fehler: 'platz_ungueltig', text: 'device: the name of an input device expected' });
    const found = this.proj.sitzung.inputOf(device, typeof pair === 'number' ? pair : undefined);
    if (!found && d.restore !== true) return this.json(a, 409, { fehler: 'geraet_nicht_da', text: `${device} is not set up: give it a name in the input settings first` });
    input = { device, ...(found ? { pair: found.pair } : typeof pair === 'number' ? { pair } : {}) };
  }
  if (aktuell.typ === typ && d.gruppe_id === undefined && (aktuell.typ !== 'input' || aktuell.device === input?.device)) {
    return this.json(a, 200, { ok: true, plaetze: this.plaetzeLage(), rev: o.projekt.rev });
  }
  // stems are no empty place type: the place holds a saved module (modul_einsetzen), so the bare key says where one comes from
  if (typ === 'stems' && d.gruppe_id === undefined) return this.json(a, 409, { fehler: 'modul_fehlt', text: 'a stems place holds a saved module: press PLACE on one in the MODULES tab of the library' });
  // a place that holds a SEQ deck, a loop deck or a machine is switched away without the still rule (the page mutes the group first); a SEQ or loop deck is
  // parked, a machine goes with its tracks (a box keeps its patterns)
  const parken = aktuell.typ === 'seq' || aktuell.typ === 'loops' || aktuell.typ === 'maschine';
  if (!parken) {
    const s = platzStill(platz, this.stand.regler);
    if (!s.still) return this.json(a, 409, { fehler: 'platz_offen', grund: s.offen[0].grund, kanal: s.offen[0].kanal, platz, text: s.text });
  }
  const befehl = { befehl: 'platz_setzen', platz, typ, ...(d.gruppe_id !== undefined ? { gruppe_id: d.gruppe_id } : {}), ...(input ?? {}) };
  let r: { code: number; j: Record<string, unknown> };
  // restore: the page puts back what it moved away for a machine or box that was then refused (slots_view.js machePlatzFrei)
  const change = { rev: o.projekt.rev, label: `Place ${pultPlaceIds[platz - 1]}: ${typ}`, befehle: [befehl], restore: d.restore === true };
  try { r = await this.proj.sitzung.aendern(change, this.quelle()) as typeof r; }
  catch (e) { r = alsAntwort(e, this.bereichKontext()) as typeof r; }
  if (r.code !== 200) {
    const fehler = r.j.fehler === 'typ_doppelt' ? 'typ_einmalig' : r.j.fehler;
    return this.json(a, r.code, { ...r.j, fehler });
  }
  const gain = ((r.j.hinweise ?? []) as { hinweis: string; text: string }[]).filter((h) => h.hinweis === 'gain').map((h) => h.text);
  this.json(a, 200, { ok: true, plaetze: this.plaetzeLage(), rev: r.j.rev, ...(parken ? { parken: true } : {}), ...(gain.length ? { hinweise: gain } : {}) });
}
// Review Hand M7: Cyphers Befehle tragen plan 'cypher', damit /k/abbruch sie (auch wartende Deck-Teile) trifft
export function planVon(this: Oberflaeche): string { return this.quelle() === 'cypher' ? 'cypher' : ''; }
export function setzeKiGestoppt(this: Oberflaeche, an: boolean): void {
  const war = this.kiGestoppt;
  this.kernKiGestoppt = an;
  this.nachKiWechsel(war);
}
export function setzeHandBremse(this: Oberflaeche, an: boolean): void {
  const war = this.kiGestoppt;
  this.handBremse = an;
  this.nachKiWechsel(war);
}
export function handStand(this: Oberflaeche): { gestoppt: boolean; bremse: boolean; kern_ki: boolean } {
  return { gestoppt: this.kiGestoppt, bremse: this.handBremse, kern_ki: this.kernKiGestoppt };
}
/** The voice player (voice_main.cpp) keeps its clips in a folder: the file `stopp` fades the speaking one out and drops the waiting ones. Without a clip no mark, it would stay and cut the next one off. */
function silenceVoice(folder: string): void {
  try { if (fs.readdirSync(folder).some((n) => /\.f32(\.laeuft)?$/.test(n))) fs.writeFileSync(path.join(folder, 'stopp'), ''); } catch { /* no voice player */ }
}
export function nachKiWechsel(this: Oberflaeche, war: boolean): void {
  if (this.kiGestoppt && !war) silenceVoice(path.join(this.wirtBasis(), 'stimme'));
  if (this.kiGestoppt && !war) this.fahrtEnde.clear();
  if (this.kiGestoppt && !war) releaseHolds.call(this);   // a momentary action of Cypher goes back, its pending release was just cancelled
  if (this.kiGestoppt && !war) this.snap?.stopAgent();   // and what Cypher holds with tweak and snap back lets go now
  // a pattern of Cypher that is still being checked reads this right before it writes (djk-muster --stopp-seit); an older mark refuses nothing
  if (this.kiGestoppt && !war) for (const st of ALLE_STROEME) { try { fs.writeFileSync(path.join(this.musterOrdner(st), 'ki_stopp'), String(Date.now())); } catch { /* no folder yet: nothing is being checked for this stream */ } }
  // Studio S6 F1: Stop Cypher hält auch Wirt und Muster; cypherSpurenAbbrechen also stops the pattern swarm (schwarmStopp) and the behaviour layer (verhaltenStopp, bases written back), nothing more is needed here
  if (this.kiGestoppt && !war) void this.cypherSpurenAbbrechen();
  if (this.kiGestoppt && !war) this.proj.sitzung.beiKiStopp();   // Studio jam: what Cypher left waiting for its bar is dropped now
  this.verteile({ a: 'hand', f: this.handStand() });
}
/** Music plays: an open deck runs (same test as the ear) or the arrangement plays or counts in. */
export function musikLaeuft(this: Oberflaeche): boolean {
  const st = this.proj.sitzung.lage.arr?.status;
  return OFFENE_DECKS.some((n) => Number(this.deckStand(n)?.z.status) >= 2) || st === 1 || st === 2;
}
/** The witness of "music sounds" (settings plan D11, musik_klingt.ts): decks/arrangement, a playing stream, a playing SEQ deck, the master peak of the last 2 s. */
export function klangZeuge(this: Oberflaeche): KlangZeuge {
  const seq = this.seqPlaetzeOffen().seq;
  const spitze = this.pegelPuffer.lies(KLANG_FENSTER_MS / 1000).master?.max_db;
  return {
    decksOderArr: this.musikLaeuft(),
    stromSpielt: this.gewissen.material().some((z) => z.spielt),
    seqSpielt: [...seq].some((n) => Number(this.deckStand(n)?.z.status) >= 2 || this.seqRampeLaeuft(n)),
    masterSpitzeDb2s: typeof spitze === 'number' && Number.isFinite(spitze) ? spitze : null,
  };
}
export function klingt(this: Oberflaeche): boolean { return musikKlingt(this.klangZeuge()); }
export function pruefmodusAusKonfig(this: Oberflaeche): Pruefmodus {
  const k = this.opt.kernPruefmodus;
  return k === true ? 'an' : k === false ? 'aus' : 'unbekannt';
}
export function setzePruefmodus(this: Oberflaeche, neu: Pruefmodus, quelle: string): void {
  if (neu === this.pruefmodus) return;
  this.pruefmodus = neu;
  this.opt.log?.({ typ: 'pruefmodus', stand: neu, quelle });
  this.verteile({ a: 'pruefmodus', f: { stand: neu, text: neu === 'aus' ? HAND_PRUEFMODUS_TEXT : '' } });
}
