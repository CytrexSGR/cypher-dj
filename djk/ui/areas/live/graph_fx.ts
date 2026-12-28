// Graphs and beat FX of the page server: load and set graphs, FX units, assignments, latch (methods of Oberflaeche).
// Moved unchanged out of server.ts (pure move): plain functions bound to the Oberflaeche instance with `this`; server.ts installs them by a method table.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { KernWeg, quittungAbgelehnt } from '../proj/core_path.ts';
import { CHAIN_NUMBERS, CHAIN_STRIPS, chainSlotOf, mixRow, onRow } from '../../chain.ts';
export type Zeile = { pfad: string; wert: number };
import type { KernLage } from '../proj/state.ts';
import { type Bereich } from '../../http/router.ts';
import { alsAntwort } from '../proj/area.ts';
import { alleInserts, strudelGruppe, stromSpur, platzVonGruppe } from '../../project/model.ts';
import { instanz } from '../../paths.ts';
import { PFAD } from '../../hand_operation.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { istBkStrom, kanalVonStrom, stromVonKanal } from '../../../contract/streams.ts';
import { baueGraphPlaetze, parsePlatzId, type GraphPlatz } from '../../graph_slots.ts';
import { KIT_STREAMS } from '../../public/pult_derived.js';
import { kanalBelegung, stromEffekt } from '../../graph_belegt.ts';   // Wave 4: graph slots as data
import { frischwerteVon } from '../../graph_startwerte.ts';
import { findeGraph, graphTitel, reglerVonGraph, GRAPH_NAME,GRAPH_KANAELE, INSTRUMENT_KANAELE, EFFEKT_KANAELE } from '../../graphs.ts';
import { GRAPH_ABGELEHNT } from '../../server_kopf.ts';
import { Oberflaeche } from '../../server.ts';
import { FX_BEATS_KERN } from '../../project/taktart_live.ts';
import { autoAusText } from '../../auto_off_text.ts';
import { PULT_ALIAS_STROEME } from '../../../contract/pult.ts';
import { kernAblehnungText, latenzAblehnung } from '../../graph_latency.ts';   // D4: latency of a graph against the place
import { shortTitle } from '../../public/device_names.js';
const title = (graph: string): string => shortTitle(graphTitel(graph));   // what the history list says of a graph

export function fx(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): void {
  const anteil = (x: unknown) => typeof x === 'number' && x >= 0 && x <= 1;
  if (d.einheit !== 1 && d.einheit !== 2) return this.json(a, 400, { fehler: 'einheit' });
  if (typeof d.art !== 'number' || !(Number.isInteger(d.art) && d.art >= 1 && d.art <= 12)) return this.json(a, 400, { fehler: 'art' });
  if (typeof d.beats !== 'number' || !FX_BEATS_KERN.includes(d.beats)) return this.json(a, 400, { fehler: 'beats' });
  if (!anteil(d.wet) || !anteil(d.param1) || !anteil(d.param2) || !anteil(d.param3)) return this.json(a, 400, { fehler: 'wet_param' });
  if (typeof d.an !== 'boolean') return this.json(a, 400, { fehler: 'an' });
  const felder = { id: Number(++this.id), quelle: this.quelle(), einheit: d.einheit, art: d.art, beats: d.beats, wet: d.wet, param1: d.param1, param2: d.param2, param3: d.param3, an: d.an ? 1 : 0 };
  this.snap?.fxUnit(d.einheit, { art: d.art, beats: d.beats, wet: d.wet as number, param1: d.param1 as number, param2: d.param2 as number, param3: d.param3 as number, an: felder.an },
    this.quelle() as 'andreas' | 'cypher');   // tweak and snap back: before the send
  this.kern.sende('/k/fx', felder);
  this.angefasst.add(`fx:${d.einheit}`);
  this.fxVon(d.einheit as 1 | 2, this.quelle() as 'andreas' | 'cypher');
  this.gesendet++;
  this.json(a, 200, { ok: true, felder });
}
// Baukasten S16: the kern reports each graph slot (/e/graph); its word replaces what this server sent
export function merkeGraph(this: Oberflaeche, kanalKern: string, name: string): void {
  // Wave 4 (D3): the core names a stream slot strom/<n> (osc.json graph_platz), the page keys the stream as erz/<n> (POST /graph, graphen_geladen, the pickers).
  // Without the translation a stream load left a second key strom/<n> next to erz/<n>, and an outside change of a stream (the core's word) never reached the page's erz/<n> entry.
  const strom = /^strom\/([1-9][0-9]?)$/.exec(kanalKern);
  const kanal = strom ? kanalVonStrom(Number(strom[1])) : kanalKern;
  this.graphenVomKernMs = Date.now();
  if (kanal === null) return;   // a stream the page has no key for (not in alias_stroeme): nothing to keep
  const vorher = this.stand.graphen_geladen[kanal] ?? '';
  if (vorher === name) return;
  const neu = { ...this.stand.graphen_geladen };
  if (name === '') delete neu[kanal]; else neu[kanal] = name;
  delete this.graphBesitzer[kanal];   // a graph this server did not load: the owner is unknown
  this.opt.log?.({ typ: 'graph_vom_kern', kanal, vorher, name });
  this.setzeGraphenGeladen(neu);
  this.graphGedaechtnis.graphVomKern(kanal, name);   // t_383b9499
  if (name === '' && vorher !== '') this.graphGedaechtnis.kernLeert(kanal, vorher);   // the erzeuger's midi announce drops a stream's graph: it comes back
}
export function fragGraphen(this: Oberflaeche, grund: string): void {
  this.kern.sende('/k/graph/frage', { id: Number(++this.id), quelle: 'andreas' });
  this.opt.log?.({ typ: 'graphen_frage', grund });
}
// Baukasten S12: set the loaded-graph map and push it to the pages
export function setzeGraphenGeladen(this: Oberflaeche, neu: Record<string, string>): void {
  // effect chains: the reason of the overload protection belongs to the graph that was in the slot
  for (const id of Object.keys(this.stand.chain_overload)) if (neu[id] !== this.stand.graphen_geladen[id]) delete this.stand.chain_overload[id];
  this.stand.graphen_geladen = neu;
  this.verteile({ a: 'graphen', f: { geladen: neu } });
  this.buildSync(neu);   // Build Up: the run of a slot goes with its graph
  this.felderDatei.veroeffentliche();   // spec regler-ueberall: the instrument of a stream changed, so did where its fields go
}
// POST /graph {kanal, name, vorgaben?}: put a Baukasten graph on a channel or take it off (name ""). Instruments: erz/2, erz/3 through
// /erz/strom (bk:<name>, "bk:" removes: the kern replays the stream's last kit/midi target). Effects: deck/1..4, fx/3, fx/4, master,
// erz/1..3 and pad/1, pad/2 through /k/kanal/graph. A kern refusal answers 200 with the quittung (like /regler); 409 only for the Cypher pre-checks.
export async function graphLaden(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  const r = await this.graphSetzen(d, this.quelle());
  this.json(a, r.code, r.j);
}
// S17: the body of POST /graph as a function with an explicit source, shared with the Bereich bridge (bereichKontext().baukasten)
// `wieder` (restore after a kern restart, graphWieder): the graph was sounding before the restart, so Cypher's pre-checks for a NEW load (kit mode, Stop
// Cypher, AUTO off) do not apply here; the caller decides about Stop Cypher. The channel is not marked as set again either.
// `zeilen`: control rows the caller wants on the graph (a scene's values); they go out with the start rows, right behind the load.
// Wave 25 S2: after a removal the Baukasten streams (5, 6, 7, 9, 10) have no sound of their own: the answer says so (streams 1 to 3 fall back to Surge, the synth or the kit)
export function ohneInstrument(this: Oberflaeche, kanal: string): Record<string, unknown> {
  const strom = stromVonKanal(kanal);
  if (strom === null || !istBkStrom(strom) || this.stand.graphen_geladen[kanal]) return {};
  return { ohne_instrument: true, text: `stream ${strom} has no instrument now: nothing sounds there until one is loaded (graph {kanal: "${kanal}", name})` };
}
const kanalText = (kanal: unknown): string => `${String(kanal)} takes no graph. A graph goes on a strip (${CHAIN_STRIPS.join(', ')}), on a further effect slot of one, `
  + `<strip>.${CHAIN_NUMBERS[1]} to <strip>.${CHAIN_NUMBERS.at(-1)} (slot 1 is the strip name itself), or on ${GRAPH_KANAELE.filter((k) => !chainSlotOf(k)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(', ')}`;
export async function graphSetzen(this: Oberflaeche, d: Record<string, unknown>, quelle: string, o: { wieder?: boolean; zeilen?: Zeile[] } = {}): Promise<{ code: number; j: Record<string, unknown> }> {
  const kanal = d.kanal, name = d.name;
  if (typeof kanal !== 'string' || !GRAPH_KANAELE.includes(kanal)) return { code: 400, j: { fehler: 'ausserhalb_bereich', text: kanalText(kanal) } };
  if (typeof name !== 'string' || (name !== '' && !GRAPH_NAME.test(name))) return { code: 400, j: { fehler: 'name' } };
  if (d.vorgaben !== undefined && typeof d.vorgaben !== 'boolean') return { code: 400, j: { fehler: 'vorgaben' } };
  if (name !== '') this.graphEmptied.delete(kanal);   // a load attempt, refused or not: the slot was not left empty on purpose
  // Container core M9 (D2): the stream channels erz/<n> take an instrument graph (the stream of the Erzeuger) or an effect graph (a bk insert on the strom
  // track); pad/1, pad/2 are container strips now and take effects only. The kind decides the way: the graph being loaded, on removal the one loaded now
  // (an instrument graph of the stream, else the bk insert of its strom track).
  const stromKanal = stromVonKanal(kanal);
  const insertGraph = stromKanal !== null ? this.bkInsertVonStrom(stromKanal)?.graph ?? '' : '';
  const jetzt = this.stand.graphen_geladen[kanal] || insertGraph;
  const istInstrument = (n: string): boolean => findeGraph(n)?.art === 'instrument';
  const neuG = name !== '' ? findeGraph(name) : null;
  if (name !== '' && !neuG) return { code: 404, j: { fehler: 'unbekannt' } };
  const instrument = neuG ? neuG.art === 'instrument' : jetzt !== '' ? istInstrument(jetzt)
    : stromKanal !== null ? INSTRUMENT_KANAELE.includes(kanal) : !EFFEKT_KANAELE.includes(kanal);
  const erz = instrument && INSTRUMENT_KANAELE.includes(kanal);
  if (instrument && KIT_STREAMS.some((n) => kanal === `erz/${n}`)) return { code: 400, j: { fehler: 'kein_midi_strom', text: `stream ${KIT_STREAMS[0]} runs a drum kit: its notes are kit indices, an instrument graph would get them as MIDI notes` } };
  if (instrument && /^pad\//.test(kanal)) return { code: 400, j: { fehler: 'ausserhalb_bereich', text: `${kanal} is a container strip: instrument graphs run on the stream channels erz/<n>` } };
  if (neuG && !(instrument ? INSTRUMENT_KANAELE : EFFEKT_KANAELE).includes(kanal)) return { code: 400, j: { fehler: 'falsche_art', art: neuG.art } };
  // one graph per channel: an effect does not go onto a channel whose stream plays an instrument graph, nor the other way round (on erz/<n> the effect side is the bk insert)
  if (neuG && jetzt !== '' && jetzt !== name && istInstrument(jetzt) !== instrument) {
    // the refusal names the slot the other tools name (GET /graph/plaetze, graphen belegt): strom/<n> for the instrument of a stream, ins/bk/<slot> for its effect insert
    const b = kanalBelegung(this.proj.zugang.offen()?.projekt ?? null, this.stand.graphen_geladen, (n) => findeGraph(n)?.art ?? null)[kanal];
    const art = istInstrument(jetzt) ? 'instrument' : 'effekt', platz = b?.platz ?? kanal;
    const alle = stromKanal !== null && art === 'effekt' ? stromEffekt(this.proj.zugang.offen()?.projekt ?? null, stromKanal)?.alle ?? [platz] : [platz];
    const wo = platz === kanal ? '' : art === 'effekt' && stromKanal !== null ? ` (${alle.length > 1 ? 'slots' : 'slot'} ${alle.join(', ')}, the insert${alle.length > 1 ? 's' : ''} of the strom track of stream ${stromKanal}; graph_plaetze lists ${alle.length > 1 ? 'them' : 'it'} there)` : ` (slot ${platz})`;
    return { code: 409, j: { fehler: 'belegt', kanal, graph: jetzt, art, platz, text: `${kanal} carries the ${instrument ? 'effect' : 'instrument'} graph ${graphTitel(jetzt)}${wo}: take it off first with graph {kanal: "${kanal}", name: ""}` } };
  }
  // D4: an effect graph whose latency exceeds the place is refused before anything reaches the core (no default rows, no load message). The strips, the sends and the effect
  // insert of every stream channel erz/<n> take up to 128 samples uncompensated, the master none (latenzMaxVonKanal). A strip with an effect chain takes that for the SUM of its slots.
  const andere = this.chainLatenzAndere(kanal);
  if (neuG && !instrument) { const l = latenzAblehnung(kanal, name, neuG.latenz, andere); if (l) return l; }
  const strom = erz ? (stromKanal as number) : 0;
  // S15 (break 7): a stream whose erzeuger runs in kit mode sends kit indices, a graph would get wrong or no notes. Unknown mode passes.
  // Cypher is refused; Andreas's own page loads and gets a warning (no lock in his tools without his yes).
  let warnung: string | undefined;
  if (erz && name !== '' && leseMusterStand(this.musterOrdner(strom)).status?.noten === 'kit') {
    const text = `stream ${strom} runs in kit mode (notes are kit indices): load the instruments first (tool instrumente, or djk-instrumente --instanz <i>), then load the graph`;
    if (quelle === 'cypher' && !o.wieder) return { code: 400, j: { fehler: 'kein_midi_strom', strom, text } };
    warnung = text;
  }
  if (quelle === 'cypher' && !o.wieder) {
    if (this.kiGestoppt) return { code: 409, j: { fehler: 'ki_gestoppt' } };
    if (erz && !leseMusterStand(this.musterOrdner(strom)).autonom) return { code: 409, j: { fehler: 'auto_aus', strom, text: autoAusText(strom) } };
  }
  // S18: streams 5..10 are played by the multi-stream erzeuger (djk/start/djk-stroeme). Without a fresh heartbeat nobody would
  // play the graph: say so instead of loading a silent one. Taking a graph off never needs the process (the kern replays the stored target).
  // Not for the restore after a kern restart (`wieder`): the heartbeat is written once per bar and only after the first /uhr, so right after a restart it is
  // stale (or the process restarts with the kern) and every Baukasten stream was refused, silently. The graph sounded before; the erzeuger plays it again
  // once it ticks (this was the loss of streams 5 to 9 after a restart, kanban t_383b9499).
  if (erz && name !== '' && istBkStrom(strom) && !o.wieder && !this.erzeugerLebt(strom)) {
    return { code: 409, j: { fehler: 'kein_erzeuger', strom, text: `no erzeuger process serves stream ${strom} (${kanal}); start it with djk/start/djk-stroeme${instanz() ? ` --instanz ${instanz()}` : ''}` } };
  }
  // An effect graph on a stream channel is a project edit (bk insert on the strom track), not a message to the core
  if (!instrument && stromKanal !== null) return this.graphAlsInsert(stromKanal, kanal, name, quelle === 'cypher' ? 'cypher' : 'andreas');
  // Graph defaults: the rows of the knobs the graph defines go to the kern, at their `vorgabe`, in ONE batch RIGHT BEHIND the load message: the core puts
  // the new graph in 10 ms after the load and leaves the knobs of the graph that sits there alone until then, so the old one never hears them and the new
  // one never plays with the old ones. A refused load puts the rows back. Only when the graph name changes (reloading the same graph or unloading leaves
  // every knob alone) and not when the caller sets its own rows (project restore, scene: vorgaben false). An effect-chain slot that was empty also
  // starts switched on and fully wet; so does a new effect on a slot the overload protection holds off.
  const zeilen: Zeile[] = [];
  if (name !== '' && d.vorgaben !== false && name !== this.stand.graphen_geladen[kanal] && this.kern.zustand === 'verbunden') {
    zeilen.push(...startZeilen(kanal, name));
    if (jetzt === '' && chainSlotOf(kanal)) {
      for (const pfad of [onRow(kanal), mixRow(kanal)]) if ((this.stand.regler[pfad] ?? 1) !== 1) zeilen.push({ pfad, wert: 1 });
    } else if (this.stand.chain_overload[kanal] && (this.stand.regler[onRow(kanal)] ?? 1) < 0.5) zeilen.push({ pfad: onRow(kanal), wert: 1 });
  }
  zeilen.push(...(o.zeilen ?? []));
  const vorher = zeilen.map((z) => ({ pfad: z.pfad, wert: this.stand.regler[z.pfad] ?? rowDefault(z.pfad) }));
  const id = Number(++this.id);
  if (!o.wieder) this.angefasst.add(`graph:${kanal}`);   // set again since the last restore plan: a pending restore leaves this channel alone
  if (erz) this.kern.sende('/erz/strom', { id, quelle, strom, ziel: `bk:${name}` });
  else this.kern.sende('/k/kanal/graph', { id, quelle, kanal, name });
  this.gesendet++;
  const rows = zeilen.length ? this.schiebeVorgaben(zeilen, quelle) : null;   // sent within the call, before the receipt of the load
  const quittung = await this.warteQuittung(id, undefined, false, 4000);   // a sampler graph loads up to 64 MiB in the net thread before it answers
  const r = rows ? await rows : null;
  const geschrieben = r ? { gesendet: r.length, abgelehnt: r.filter((x) => quittungAbgelehnt(x.quittung)).length } : null;
  if (quittung && [2, 3, 5].includes(quittung.status)) {   // /k/kanal/graph answers 1, 2, 3 at once and the wait can return on the 2 (measured on d)
    const neu = { ...this.stand.graphen_geladen };
    if (name === '') { delete neu[kanal]; this.graphEmptied.add(kanal); } else neu[kanal] = name;
    this.setzeGraphenGeladen(neu);
    this.buildLoaded(kanal, name);
    if (name === '') delete this.graphBesitzer[kanal]; else this.graphBesitzer[kanal] = quelle;   // after the push: merkeGraph is not involved here
    this.merkeNeustartStand();
    this.graphGedaechtnis.graphGesetzt(kanal, name, quelle);   // t_383b9499: survives djk-stop
  } else if (quittung && GRAPH_ABGELEHNT.includes(quittung.status) && vorher.length) {
    await this.schiebeVorgaben(vorher, quelle);   // the graph that stays keeps its own values (no answer at all keeps the new rows: the load may still happen)
  }
  // a refusal of the core: `latenz` (the core's word beats the page's measurement: an older page server state, a race) is the same 409 as the pre-check, every other reason
  // keeps the 200 with the quittung like /regler and carries a `text` a player understands
  if (quittung && GRAPH_ABGELEHNT.includes(quittung.status)) {
    const grund = typeof quittung.grund === 'string' ? quittung.grund : '';
    const samples = neuG?.latenz ?? 0;
    if (grund === 'latenz') return { code: 409, j: { fehler: 'latenz_zu_hoch', kanal, graph: name, latenz_samples: samples, text: kernAblehnungText('latenz', kanal, graphTitel(name), samples, andere) } };
    return { code: 200, j: { ok: true, kanal, name, quittung, text: kernAblehnungText(grund, kanal, graphTitel(name), samples) } };
  }
  // an instrument graph sounds in a container only through a strom track that reads its stream: say so when none does (a hint, not a refusal)
  const ohneSpur = erz && name !== '' && !this.stromSpurDa(strom);
  const offen = this.proj.zugang.offen()?.projekt, modulDa = offen?.live ? strudelGruppe(offen) : null;
  const spurHinweis = modulDa && platzVonGruppe(offen!, modulDa.id) !== null ? 'loaded; the stream gets its track with the first pattern' : 'kein_strudel_modul';
  return { code: 200, j: { ok: true, kanal, name, quittung, ...(o.zeilen && geschrieben ? { zeilen: geschrieben } : {}), ...(warnung ? { warnung } : {}), ...(ohneSpur ? { hinweis: spurHinweis } : {}), ...(name === '' && erz ? ohneInstrument.call(this, kanal) : {}) } };
}
// The strom track of stream n in a placed strudel module of the open live project (none: no strudel module, or no track for the stream yet)
export function stromSpurDa(this: Oberflaeche, strom: number): boolean {
  const o = this.proj.zugang.offen();
  if (!o?.projekt.live) return false;
  const g = strudelGruppe(o.projekt);
  return !!g && platzVonGruppe(o.projekt, g.id) !== null && stromSpur(o.projekt, strom) !== null;
}
// The bk insert (effect graph) on the strom track of stream n, if any
export function bkInsertVonStrom(this: Oberflaeche, strom: number): { id: string; graph: string; pos: number; spur_id: string } | null {
  const o = this.proj.zugang.offen();
  const s = o ? stromSpur(o.projekt, strom) : undefined;
  const pos = s?.inserts?.findIndex((i) => i.art === 'bk') ?? -1;
  return s && pos >= 0 ? { id: s.inserts![pos].id, graph: s.inserts![pos].graph ?? '', pos, spur_id: s.id } : null;
}
// Effect graph on erz/<n> (D2): a bk insert on the strom track as ONE project step of the caller (undo removes it); name '' removes the insert.
// Needs the strudel module (kein_strudel_modul) and creates the strom track on demand, like POST /strudel. The restore after a core restart does not
// replay it: the project translator carries inserts. graphen_geladen holds no entry for it (the project is the truth).
export async function graphAlsInsert(this: Oberflaeche, strom: number, kanal: string, name: string, quelle: 'andreas' | 'cypher'): Promise<{ code: number; j: Record<string, unknown> }> {
  const o = this.proj.zugang.offen();
  if (!o || o.projekt.live !== true) return { code: 409, j: { fehler: 'kein_liveprojekt', text: 'an effect graph on a stream is an insert of its strom track in the live project' } };
  const modul = strudelGruppe(o.projekt);
  if (!modul || platzVonGruppe(o.projekt, modul.id) === null) return { code: 409, j: { fehler: 'kein_strudel_modul', strom, text: 'no place holds the strudel module; place it with POST /plaetze' } };
  const da = this.bkInsertVonStrom(strom);
  if (name === '') {
    if (!da) return { code: 200, j: { ok: true, kanal, name: '', entfernt: false, ...ohneInstrument.call(this, kanal) } };
    // the channel holds one graph: taking it off removes every bk insert of the strom track (a track can carry several through project edits), as ONE step
    const weg = (stromSpur(o.projekt, strom)?.inserts ?? []).filter((i) => i.art === 'bk');
    const r = await this.proj.sitzung.aendern({ rev: o.projekt.rev, label: `Stream ${strom} effect off`, befehle: weg.map((i) => ({ befehl: 'insert_entfernen', insert_id: i.id })) }, quelle);
    return r.code === 200 ? { code: 200, j: { ok: true, kanal, name: '', entfernt: true, ...(weg.length > 1 ? { inserts_entfernt: weg.length } : {}), ...ohneInstrument.call(this, kanal) } } : { code: r.code, j: r.j };
  }
  if (da?.graph === name) return { code: 200, j: { ok: true, kanal, name, insert_id: da.id, unveraendert: true } };
  try { await this.sorgeFuerStromSpur(strom, quelle); } catch (e) { const r = alsAntwort(e, this.bereichKontext()); return { code: r.code, j: r.j }; }
  const jetztOffen = this.proj.zugang.offen()!;
  const spur = stromSpur(jetztOffen.projekt, strom)!;
  const bk = this.bkInsertVonStrom(strom);
  const befehl = bk ? { befehl: 'insert_setzen', strang_id: spur.id, pos: bk.pos, art: 'bk', graph: name, ersetzen: true }
    : { befehl: 'insert_setzen', strang_id: spur.id, pos: (spur.inserts ?? []).length, art: 'bk', graph: name };
  const r = await this.proj.sitzung.aendern({ rev: jetztOffen.projekt.rev, label: `Stream ${strom} effect ${title(name)}`, befehle: [befehl] }, quelle);
  if (r.code !== 200) return { code: r.code, j: r.j };
  return { code: 200, j: { ok: true, kanal, name, insert_id: this.bkInsertVonStrom(strom)?.id ?? null } };
}
// The start rows of graph `name` on `kanal`: every knob the graph defines at the panel default, else its `vorgabe`: a graph sounds as its panel shows it,
// loaded by the page or by a tool.
export function startZeilen(kanal: string, name: string): Zeile[] {
  const b = reglerVonGraph(name);
  if (!b) return [];
  // the panel default per knob, else the graph's vorgabe, over them its `anfang` map: these rows go out only when a graph is put on fresh
  const start = frischwerteVon(name);
  const strom = stromVonKanal(kanal);   // the knobs of a stream's instrument graph are the rows strom/<n>/bk/<k> (container core M9)
  return Object.entries(b).map(([nr, r]) => ({ pfad: `${strom !== null ? `strom/${strom}` : kanal}/bk/${nr}`, wert: start?.[Number(nr) - 1] ?? r.vorgabe })).filter((z) => PFAD.test(z.pfad));
}
// The value a control row has that the core has not reported (it reports a row once it has left its default)
const rowDefault = (pfad: string): number => (pfad.endsWith('/on') || pfad.endsWith('/mix') ? 1 : pfad.endsWith('/order') ? 0 : 0.5);
// Writes the rows of a graph, as ONE batch due at once, waited for until the end status of every row
export function schiebeVorgaben(this: Oberflaeche, zeilen: Zeile[], quelle: string): ReturnType<KernWeg['setzeRegler']> {
  return this.kernWeg().setzeReglerSofort(zeilen, quelle === 'cypher' ? 'cypher' : 'andreas');
}
export function kernWeg(this: Oberflaeche): KernWeg {
  // KernWeg only reads the clock (beat, bpm) of its lage: this server keeps it in kern.uhr
  const uhr = this;
  this.kernWegInstanz ??= new KernWeg(this.bereichKontext(), { get uhr() { return (uhr.kern.uhr as { beat: number; bpm: number } | null) ?? null; } } as unknown as KernLage);
  return this.kernWegInstanz;
}
// Plan Hand T7 (Review M3): Cyphers FX nur bei AUTO an und ohne Stop Cypher (der Kern nimmt /k/fx auch gestoppt an)
export function fxRiegel(this: Oberflaeche, a: http.ServerResponse): boolean {
  if (this.quelle() !== 'cypher') return false;
  if (this.kiGestoppt) { this.json(a, 409, { fehler: 'ki_gestoppt' }); return true; }
  if (!leseMusterStand(this.musterOrdner()).autonom) { this.json(a, 409, { fehler: 'auto_aus', strom: 1, text: autoAusText(1) }); return true; }
  return false;
}
// Ohr T18: /k/fx/routing an den Kern; gibt die Kennung zurück
export function fxRoutingSenden(this: Oberflaeche, routing: 'post_fader' | 'insert', quelle: string): { id: number; quelle: string; routing: number } {
  const felder = { id: Number(++this.id), quelle, routing: routing === 'insert' ? 1 : 0 };
  this.kern.sende('/k/fx/routing', felder);
  this.gesendet++;
  return felder;
}
// May unit `einheit` (1..3) take the channel at all: a core channel of its list, or a stream erz/<n> (its row erz/<n>/fx/<u>).
// The check of fxZuweisung, also asked by scenes.
export function fxKanalMoeglich(this: Oberflaeche, einheit: number, kanal: string): boolean {
  const strom = /^erz\/([1-9][0-9]?)$/.exec(kanal);
  if (strom) return (PULT_ALIAS_STROEME as readonly number[]).includes(Number(strom[1]));
  return (einheit === 3 ? Oberflaeche.FX3_ZUWEISUNG_KANAL : Oberflaeche.FX_ZUWEISUNG_KANAL).includes(kanal);
}
// POST /fx/zuweisung {einheit 1..3, kanal, an}. A core channel (the containers, the master for units 1 and 2) goes to the core as
// /k/fx/zuweisung and the answer waits for the receipt: a refusal is a 409 with the core's reason, never ok. A stream channel erz/<n>
// is no core channel (the core has no stream channels): its FX 1 to 3 are the rows spur/<nr>/fx/<u> of its strom track, so the call
// is the write of the alias row erz/<n>/fx/<u> (AUTO, project follow and receipt as for any alias row).
export async function fxZuweisung(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  if (d.einheit !== 1 && d.einheit !== 2 && d.einheit !== 3) return this.json(a, 400, { fehler: 'einheit' });
  if (typeof d.kanal !== 'string' || !this.fxKanalMoeglich(d.einheit, d.kanal)) return this.json(a, 400, { fehler: 'kanal' });
  if (typeof d.an !== 'boolean') return this.json(a, 400, { fehler: 'an' });
  if (d.kanal.startsWith('erz/')) {
    const fang = this.innenAntwort();
    await this.regler({ pfad: `${d.kanal}/fx/${d.einheit}`, nach: d.an ? 1 : 0, takte: 0 }, fang as unknown as http.ServerResponse);
    const q = fang.j().quittung as { status: number; grund: string } | null | undefined;
    if (fang.code === 200 && q?.status === 6) return this.json(a, 409, { fehler: q.grund || 'abgelehnt', kanal: d.kanal, einheit: d.einheit });
    return this.json(a, fang.code, fang.j());
  }
  const felder = { id: Number(++this.id), quelle: this.quelle(), einheit: d.einheit, kanal: d.kanal, an: d.an ? 1 : 0 };
  this.snap?.fxAssign(d.einheit, d.kanal, d.an, this.quelle() as 'andreas' | 'cypher');
  this.kern.sende('/k/fx/zuweisung', felder);
  this.angefasst.add(`fx:${d.einheit}`);
  this.gesendet++;
  const quittung = await this.warteQuittung(felder.id);
  if (quittung?.status === 6) return this.json(a, 409, { fehler: quittung.grund || 'abgelehnt', kanal: d.kanal, einheit: d.einheit, quittung });
  this.fxVon(d.einheit as 1 | 2 | 3, this.quelle() as 'andreas' | 'cypher');
  this.json(a, 200, { ok: true, felder, quittung });
}
// Wer eine Einheit zuletzt gesetzt hat (fx_von.json im Muster-Ordner, je Einheit ein Schlüssel "1"/"2"): die
// Seite schreibt andreas, djk-fx (Slice 4) cypher.
export function fxVon(this: Oberflaeche, einheit: 1 | 2 | 3, von?: 'andreas' | 'cypher'): string | null {
  const datei = path.join(this.musterOrdner(), 'fx_von.json');
  let stand: Record<string, { von: string; zeit: number }> = {};
  try { stand = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { /* noch keine Datei */ }
  if (von) {
    stand[String(einheit)] = { von, zeit: Date.now() };
    try { fs.mkdirSync(this.musterOrdner(), { recursive: true }); fs.writeFileSync(datei, JSON.stringify(stand)); } catch { /* ohne Datei: AUTO aus lässt sie stehen */ }
    return von;
  }
  return stand[String(einheit)]?.von ?? null;
}
// AUTO aus (Andreas 2026-09-28: „effekte laufen besser immer aus“): je Einheit klingt ein laufender, von Cypher
// gesetzter Effekt aus; einen von Andreas gesetzten fasst das nicht an. Beide Einheiten unabhängig geprüft.
export function fxCypherAuslaufen(this: Oberflaeche): void {
  for (const einheit of [1, 2] as const) {
    const f = this.stand.fx[einheit - 1] as Record<string, unknown> | null;
    if (!f || f.an !== 1 || this.fxVon(einheit) !== 'cypher') continue;
    const felder = { id: Number(++this.id), quelle: this.quelle(), einheit, art: f.art, beats: f.beats, wet: f.wet, param1: f.param1, param2: f.param2, param3: f.param3, an: 0 };
    this.kern.sende('/k/fx', felder);
    this.gesendet++;
    this.opt.log?.({ typ: 'fx_auslaufen', einheit });
  }
}
// Wave 4 lane A (D1/D2): every graph slot as one record (graph_slots.ts); the loaded names and knob values are the page server's own state
export function graphPlaetze(this: Oberflaeche, ebene?: 'pult' | 'modul'): GraphPlatz[] {
  const bekannt = new Map<string, ReturnType<typeof findeGraph>>();
  const graph = (n: string) => { if (!bekannt.has(n)) bekannt.set(n, findeGraph(n)); return bekannt.get(n) ?? null; };
  const alle = baueGraphPlaetze({ projekt: this.proj.zugang.offen()?.projekt ?? null, geladen: this.stand.graphen_geladen, regler: this.stand.regler, graph });
  return ebene ? alle.filter((p) => p.ebene === ebene) : alle;
}
// POST /graph/platz {id, name|null}: load (name) or clear (null) the graph of ONE slot by its id. It decides the way by the slot family and calls the paths that exist:
// console and streams go through graphSetzen (POST /graph), project inserts and bk tracks are project steps (insert_setzen / insert_entfernen / spur_aendern).
// The answers are the ones of those paths plus unbekannter_platz (404) and falsche_art (400, the graph kind does not fit the slot).
export async function graphPlatzSetzen(this: Oberflaeche, d: Record<string, unknown>, quelle: string): Promise<{ code: number; j: Record<string, unknown> }> {
  const id = d.id, name = d.name;
  if (typeof id !== 'string') return { code: 400, j: { fehler: 'id' } };
  if (name !== null && typeof name !== 'string') return { code: 400, j: { fehler: 'name' } };
  const platz = parsePlatzId(id);
  if (!platz) return { code: 404, j: { fehler: 'unbekannter_platz', id } };
  const neu = name ?? '';
  if (neu !== '' && !GRAPH_NAME.test(neu)) return { code: 400, j: { fehler: 'name' } };
  const neuG = neu !== '' ? findeGraph(neu) : null;
  if (neu !== '' && !neuG) return { code: 404, j: { fehler: 'unbekannt' } };
  const eintrag = this.graphPlaetze().find((p) => p.id === id);
  if (!eintrag) return { code: 404, j: { fehler: 'unbekannter_platz', id } };   // an insert or track slot whose insert or track is gone
  if (eintrag.arten.length === 0) return { code: 400, j: { fehler: 'falsche_art', text: `${id} takes no graph` } };
  if (neuG && !eintrag.arten.includes(neuG.art)) return { code: 400, j: { fehler: 'falsche_art', art: neuG.art } };
  const projektQuelle = quelle === 'cypher' ? 'cypher' : 'andreas';
  const vorgaben = typeof d.vorgaben === 'boolean' ? { vorgaben: d.vorgaben } : {};
  if (platz.familie === 'konsole') return this.graphSetzen({ kanal: id, name: neu, ...vorgaben }, quelle);
  if (platz.familie === 'strom') {
    const kanal = kanalVonStrom(platz.strom) as string;
    // an empty stream slot has nothing to clear: POST /graph on erz/<n> with "" would take the effect insert of the strom track off instead
    if (neu === '' && !this.stand.graphen_geladen[kanal]) return { code: 200, j: { ok: true, kanal, name: '', unveraendert: true } };
    return this.graphSetzen({ kanal, name: neu, ...vorgaben }, quelle);
  }
  const o = this.proj.zugang.offen();
  if (!o) return { code: 404, j: { fehler: 'unbekannter_platz', id } };
  if (platz.familie === 'insert') {
    const da = alleInserts(o.projekt).find((x) => x.insert.art === 'bk' && x.insert.slot === platz.slot);
    if (!da) return { code: 404, j: { fehler: 'unbekannter_platz', id } };
    if (neu === '') {
      const r = await this.proj.sitzung.aendern({ rev: o.projekt.rev, label: `${id} effect off`, befehle: [{ befehl: 'insert_entfernen', insert_id: da.insert.id }] }, projektQuelle);
      return r.code === 200 ? { code: 200, j: { ok: true, id, name: '', entfernt: true } } : { code: r.code, j: r.j };
    }
    if (da.insert.graph === neu) return { code: 200, j: { ok: true, id, name: neu, insert_id: da.insert.id, unveraendert: true } };
    const pos = (da.strang.inserts ?? []).findIndex((i) => i.id === da.insert.id);
    const r = await this.proj.sitzung.aendern({ rev: o.projekt.rev, label: `${id} effect ${title(String(neu))}`, befehle: [{ befehl: 'insert_setzen', strang_id: da.strangId, pos, art: 'bk', graph: neu, ersetzen: true }] }, projektQuelle);
    if (r.code !== 200) return { code: r.code, j: r.j };
    const jetzt = this.proj.zugang.offen();   // `ersetzen` makes a new stage (new id, maybe a new pool slot) at the same position
    const neuer = jetzt ? alleInserts(jetzt.projekt).filter((x) => x.strangId === da.strangId)[pos]?.insert : undefined;
    return { code: 200, j: { ok: true, id, name: neu, insert_id: neuer?.id ?? null, ...(neuer ? { platz_id: `ins/bk/${neuer.slot}` } : {}) } };
  }
  // a bk instrument track: its device is the graph, there is no empty state (take the track away or switch the device instead)
  const spur = o.projekt.spuren.find((x) => x.nr === platz.nr && x.geraet?.art === 'intern' && x.geraet.name === 'bk');
  if (!spur) return { code: 404, j: { fehler: 'unbekannter_platz', id } };
  if (neu === '') return { code: 400, j: { fehler: 'nicht_leerbar', text: `${id} is the device of an instrument track: switch the device or delete the track` } };
  if ((spur.geraet as { graph: string }).graph === neu) return { code: 200, j: { ok: true, id, name: neu, spur_id: spur.id, unveraendert: true } };
  const r = await this.proj.sitzung.aendern({ rev: o.projekt.rev, label: `${id} instrument ${title(String(neu))}`, anfang: true, befehle: [{ befehl: 'spur_aendern', spur_id: spur.id, geraet: { art: 'intern', name: 'bk', graph: neu } }] }, projektQuelle);
  return r.code === 200 ? { code: 200, j: { ok: true, id, name: neu, spur_id: spur.id } } : { code: r.code, j: r.j };
}
