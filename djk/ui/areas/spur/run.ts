// Track runs of the page server: save and load of the runs, start, stop, change, pattern timers, arcs (methods of Oberflaeche).
// Moved unchanged out of server.ts (pure move): plain functions bound to the Oberflaeche instance with `this`; server.ts installs them by a method table.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { kopfWert } from '../../http/hand_stufe.ts';
import type { Felder } from '../../../conductor/src/addresses.ts';
import { GRUND_TEXT } from '../../http/reasons.ts';
import { kompiliereBogen } from '../../bogen.ts';
import { abBeat } from '../../deck_operation.ts';
import { FEHL_STATUS } from '../../hand_operation.ts';
import { istStromZeile } from '../../stream_alias.ts';
import { pruefeSpur, plane, beatZuMono, wirtRuf, faelligeMuster, SPUR_NAME, STROM_ZIEL, MAX_TAKT, type MusterPlan, type Fahrt } from '../../track.ts';
import { planeDurchlauf, type Spur } from '../../track.ts';
import type { MachinePlan } from '../../track_machine.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { ALLE_STROEME, istBkStrom } from '../../../contract/streams.ts';
import { ueberProjekt, ueberProjektText, KLANG_GRUPPEN, schleifeAusDatei } from '../../server_kopf.ts';
import type { SpurLauf } from '../../server_kopf.ts';
import type { Oberflaeche } from '../../server.ts';
import { autoAusText } from '../../auto_off_text.ts';
import { ankerAbstand, bogenPegelziele, liegenGeblieben, spurPfade } from './liegen.ts';
import { bogenPruefen } from './bogen_hints.ts';
import { pruefeAlle } from '../live/strudel_group.ts';
import { startRampenHinweise } from '../live/path_hints.ts';
import { lockedRaise } from '../devices/place_input.ts';
import { bogenHoechsterHinweise } from '../live/hoechster_fader.ts';
import { filterRittFahrten } from '../live/filter_ritt.ts';
import { schreibeAtomar } from '../../atomar.ts';
import { warteSchritt } from '../live/verhalten.ts';
import { alsAntwort } from '../proj/area.ts';
import { machineFromFile, machineLeft, machineTakeBack, machineTick, machineTimer, startReplaced } from './machine_moves.ts';
import type { Replaced } from '../live/machine_launch.ts';
import { preparedPost } from './prepared.ts';

const NACH_AB = /^nach:([a-z0-9_-]{1,32})$/;

// F2: laufende Spuren überstehen den Neustart des Seiten-Servers. Nach jeder Änderung atomar nach <wirtBasis>/spuren.json
// (tmpfs wie die Wirt-Sockets); beim Start geladen. Abgelaufene Spuren räumt spurenAufraeumen ab, sobald die Uhr da ist.
export function spurenSichern(this: Oberflaeche): void {
  const datei = path.join(this.wirtBasis(), 'spuren.json');
  const daten = [...this.spuren].map(([name, l]) => ({ name, quelle: l.quelle, anker: l.anker, ende: l.ende, fahrten: l.fahrten, gruppen: [...l.gruppen],
    ids: l.ids, teile: l.teile, muster: l.offen, ...(l.maschine?.length ? { maschine: l.maschine } : {}), ...(l.schleife ? { schleife: l.schleife } : {}), ...(l.bogen ? { bogen: l.bogen } : {}), ...(l.nach ? { nach: l.nach } : {}) }));
  try {
    schreibeAtomar(datei, JSON.stringify(daten), { endung: 'neu' });
  } catch (e) { this.opt.log?.({ typ: 'spuren_sichern_fehler', fehler: (e as Error).message }); }
}
export function spurenLaden(this: Oberflaeche): void {
  let daten: unknown;
  try { daten = JSON.parse(fs.readFileSync(path.join(this.wirtBasis(), 'spuren.json'), 'utf8')); } catch { return; }
  if (!Array.isArray(daten)) return;
  for (const x of daten as Record<string, unknown>[]) {
    if (typeof x?.name !== 'string' || !SPUR_NAME.test(x.name) || this.spuren.has(x.name) || !Number.isFinite(x.anker) || !Number.isFinite(x.ende)) continue;
    const muster = (Array.isArray(x.muster) ? x.muster : []).filter((m: MusterPlan) => Number.isFinite(m?.ab_beat) && typeof m?.text === 'string' && (ALLE_STROEME as readonly number[]).includes(m?.strom));
    const lauf: SpurLauf = { quelle: x.quelle === 'cypher' ? 'cypher' : 'andreas', anker: Number(x.anker), ende: Number(x.ende), fahrten: Array.isArray(x.fahrten) ? x.fahrten as Fahrt[] : [], timer: [], offen: muster,
      gruppen: new Set((Array.isArray(x.gruppen) ? x.gruppen : []).filter((g: unknown) => g === 'bass' || g === 'melodie') as string[]),
      ids: Array.isArray(x.ids) ? x.ids.filter(Number.isFinite) : [], teile: Array.isArray(x.teile) ? x.teile : [] };
    const schleife = schleifeAusDatei(x.schleife);   // 1.12 S7: a loop resumes its watcher from the next unsent pass
    if (schleife) lauf.schleife = schleife;
    const bg = x.bogen as SpurLauf['bogen'] | undefined;
    if (bg && typeof bg.name === 'string' && Number.isFinite(bg.takte) && Array.isArray(bg.plan)) lauf.bogen = bg;
    const maschine = machineFromFile(x.maschine);
    if (maschine.length) lauf.maschine = maschine;
    if (typeof x.nach === 'string') lauf.nach = x.nach;
    this.spuren.set(x.name, lauf);
    if (lauf.offen.length) this.musterTimer(x.name, lauf);
    if (lauf.maschine) machineTimer.call(this, x.name, lauf);
    if (lauf.schleife) this.schleifenWaechter(x.name, lauf);
  }
  if (this.spuren.size) this.opt.log?.({ typ: 'spuren_geladen', anzahl: this.spuren.size });
}
// POST /spur {spur, ab?='takt'} (Studio S6): Anker = nächste Takt- bzw. Phrasen-Eins ('phrase+1' W26: the phrase bar after the next one); Kanalzug-Fahrten als /k/teil mit
// Plan spur:<name> (ein Handgriff bricht sie im Kern ab, /spur/stopp über /k/abbruch). D8 gilt für Cyphers Spur ganz.
// intern.versatz (live scene restore only): phase offset per stream for the strom: moves of this track
// intern.state (scene restore): its values are a state (§16.1 zustand), a part that reaches the core after the anchor is made up for, not dropped
// intern.ohnePruefung (scene restore): skip the W28 B1 check (its child processes take seconds, the scene anchor is at most a bar ahead)
// intern.vorbereiten (prepared.ts): the probe of a track that is only stored; a running track of that name does not refuse it, and AUTO is asked when it plays
// intern.musterGeprueft (prepared.ts): a stored track fired by name; its patterns were evaluated when it was prepared, and a start must not wait for that again
// intern.ohneQuittung (the run, areas/live/run.ts): answer as soon as everything is sent; a key pressed meanwhile must not wait for the first move's bar
export async function spurStart(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse, intern: { versatz?: Record<number, number>; bogen?: SpurLauf['bogen']; ohnePruefung?: boolean; vorbereiten?: boolean; musterGeprueft?: boolean; state?: boolean; ohneQuittung?: boolean } = {}): Promise<void> {
  if (d.prepare !== undefined || d.start !== undefined || d.discard !== undefined) return preparedPost.call(this, d, a);
  const ab = d.ab ?? 'takt';
  const nachName = typeof ab === 'string' ? NACH_AB.exec(ab)?.[1] : undefined;   // W28 B4: ab "nach:<name>" starts at the first bar after the end of the running arc or track of that name
  if (ab !== 'takt' && ab !== 'phrase' && ab !== 'phrase+1' && nachName === undefined) {
    return this.json(a, 400, { fehler: 'ab', text: 'ab: takt, phrase or phrase+1 (the phrase bar after the next one); or nach:<name> (the first bar after the running arc or track of that name ends)' });
  }
  // 1.1 anchor: anker_takt = an absolute bar instead of ab; probe = every check, nothing sent, nothing entered
  const ankerTakt = d.anker_takt, probe = d.probe === true;
  if (d.probe !== undefined && typeof d.probe !== 'boolean') return this.json(a, 400, { fehler: 'probe', text: 'probe: boolean' });
  if (ankerTakt !== undefined) {
    if (d.ab !== undefined) return this.json(a, 400, { fehler: 'ab_und_anker', text: 'ab and anker_takt exclude each other' });
    if (typeof ankerTakt !== 'number' || !Number.isInteger(ankerTakt) || ankerTakt < 1) return this.json(a, 400, { fehler: 'anker_takt', text: 'anker_takt: integer >= 1 (an absolute bar)' });
  }
  const r = pruefeSpur(d.spur, this.fahrbar);
  if ('fehler' in r) return this.json(a, 400, { fehler: 'spur', text: r.fehler });
  // D1 S2-Integration (Spec 6.22, 6.30): Spur-Regler ändern sich nur über das Projekt, auch eine Automationsspur fährt sie nicht
  const ueber = r.spur.fahrten.findIndex((f) => ueberProjekt(f.ziel) && !istStromZeile(this.proj.zugang.offen()?.projekt ?? null, f.ziel));
  if (ueber >= 0) {
    return this.json(a, 409, { fehler: 'ueber_projekt', ziel: r.spur.fahrten[ueber].ziel, index: ueber,
      text: `${ueberProjektText(r.spur.fahrten[ueber].ziel)}, not by an automation track` });
  }
  const aliasFehler = this.spurAliasFehler(r.spur.fahrten);
  if (aliasFehler) return this.json(a, 409, aliasFehler);
  this.spurenAufraeumen();
  const quelle = this.quelle(), name = r.spur.name;   // read before the first await
  // every pattern is evaluated before anything of the track is sent or stored: a broken one would be refused at its bar, in silence. Before the anchor is
  // picked, so the check never eats into it. Not for a scene restore (ohnePruefung: its patterns were playing)
  if (!intern.ohnePruefung && !intern.musterGeprueft) {
    const kaputt = await spurMusterFehler.call(this, r.spur.fahrten);
    if (kaputt) return this.json(a, 400, kaputt);
  }
  if (quelle === 'cypher' && this.kiGestoppt) return this.json(a, 409, { fehler: 'ki_gestoppt' });
  // audio inputs (spec 2026-12-23 I12): no move of an agent's track raises an input the human did not release
  const eingang = quelle !== 'cypher' ? -1 : r.spur.fahrten.findIndex((f) => [f.von, f.nach].some((w) => typeof w === 'number'
    && lockedRaise(this.proj.sitzung.inputPlaces(), this.proj.sitzung.inputOf, this.stand.regler, f.ziel, w) !== null));
  if (eingang >= 0) return this.json(a, 409, { fehler: 'eingang_nicht_frei', ziel: r.spur.fahrten[eingang].ziel, index: eingang, text: GRUND_TEXT.eingang_nicht_frei });
  if (this.spuren.has(name) && !intern.vorbereiten) return this.json(a, 409, { fehler: 'laeuft', text: `track ${name} is running; stop it first` });
  await this.wirtFlugAbwarten(name);   // the previous run's late fahre/halte first, then this run's fahre
  if (this.spuren.has(name) && !intern.vorbereiten) return this.json(a, 409, { fehler: 'laeuft', text: `track ${name} is running; stop it first` });
  const u = this.kern.uhr as unknown as { beat: number; bpm: number; mono_ns: number } | null;
  if (!u) return this.json(a, 409, { fehler: 'keine_uhr' });
  const fruehest = this.abVon('takt'), proTaktA = this.proTakt();
  let anker = 0;
  if (nachName !== undefined) {
    const vor = this.spuren.get(nachName);
    if (!vor) return this.json(a, 409, { fehler: 'nach_ohne_bogen', name: nachName, text: `no arc or track named ${nachName} is running: nach: chains onto a running one (spuren lists them); start this one with ab: takt or phrase` });
    if (vor.schleife) return this.json(a, 409, { fehler: 'nach_ohne_bogen', name: nachName, text: `${nachName} is a loop and never ends: nach: needs an arc or a track with an end` });
    anker = Math.max(fruehest, Math.ceil(vor.ende / proTaktA - 1e-9) * proTaktA);   // the first bar line at or after its end (an arc ends on one); never before the earliest bar there is
  } else anker = ab === 'phrase+1' ? this.abVon('phrase') + 8 * proTaktA : this.abVon(ab as 'takt' | 'phrase');   // phrase = 8 bars, the grid abRaster('phrase') uses
  if (typeof ankerTakt === 'number') {
    anker = proTaktA * (ankerTakt - 1);
    if (anker < fruehest) return this.json(a, 409, { fehler: 'anker_vorbei', fruehester_takt: Math.floor(fruehest / proTaktA) + 1, text: GRUND_TEXT.anker_vorbei });
    if (anker - fruehest > proTaktA * MAX_TAKT) return this.json(a, 400, { fehler: 'anker_takt', text: `anker_takt: at most ${MAX_TAKT} bars ahead` });
  }
  // 1.1: a stream played by the multi-stream erzeuger needs its process, else the pattern would never sound
  for (const f of r.spur.fahrten) {
    const st = STROM_ZIEL.exec(f.ziel);
    if (st && istBkStrom(Number(st[1])) && !this.erzeugerLebt(Number(st[1]))) {
      return this.json(a, 409, { fehler: 'strom_ohne_erzeuger', strom: Number(st[1]), ziel: f.ziel, text: `no erzeuger process serves stream ${st[1]}; start djk-stroeme first` });
    }
  }
  const schleife = r.spur.schleife_takte !== undefined;   // 1.12 S7: pass 0 of a loop; its end is the start of pass 1
  const g = schleife ? planeDurchlauf(r.spur, anker, 0, 0, this.proTakt()) : plane(r.spur, anker, this.proTakt(), this.fahrbar);
  const stumm = new Set<string>();   // what the machine can do but nobody will hear
  for (const m of g.maschine ?? []) {   // the machine has to be there and able before anything of the track is sent
    try {
      if (!this.maschine) return this.json(a, 409, { fehler: 'maschine_fehlt', text: 'no groove machines on this server' });
      const hint = this.maschine.checkMove(m, quelle === 'cypher' ? 'cypher' : 'andreas');
      if (hint) stumm.add(hint);
    } catch (e) {
      const x = alsAntwort(e, this.bereichKontext());
      return this.json(a, x.code, { ...(x.j as object), index: m.teil, ziel: r.spur.fahrten[m.teil].ziel });
    }
  }
  // task 7.5: the spur of an arc ends with the arc, also when the last layer has no bis_takt (warte bis: spur_ende)
  if (intern.bogen) g.ende_beat = Math.max(g.ende_beat, anker + proTaktA * intern.bogen.takte);
  if (quelle === 'cypher') {
    const rampe = r.spur.fahrten.findIndex((f) => typeof f.nach === 'number' && this.rampePflicht(f.ziel, f.nach, f.takte ?? 0, f.von));
    if (rampe >= 0) return this.json(a, 409, { fehler: 'nur_rampe', ziel: r.spur.fahrten[rampe].ziel, index: rampe, text: GRUND_TEXT.nur_rampe });
    // F4: AUTO aus auf einem Strom heißt, Andreas hält ihn; Cyphers Spur darf ihn nicht berühren (Kern, Wirt, Muster)
    for (const f of intern.vorbereiten ? [] : r.spur.fahrten) {
      const st = this.stromVonZielOffen(f.ziel);
      if (st !== null && !leseMusterStand(this.musterOrdner(st)).autonom) return this.json(a, 409, { fehler: 'auto_aus', strom: st, ziel: f.ziel, text: autoAusText(st) });
    }
    // Owner decision 2026-12-16: a track of Cypher may open a closed channel (the Plan Hand D8 lock is gone, like the fader lock); the ramp rule stays
  }
  const abstand = ankerAbstand(anker, u.beat, proTaktA, r.spur.fahrten.length ? Math.min(...r.spur.fahrten.map((f) => f.ab_takt)) : 1);   // W25 F3
  if (nachName !== undefined) delete abstand.hinweise;   // chaining puts the anchor at the end of the running arc on purpose: no "anchor sooner" advice
  const hinw = [...stumm, ...(abstand.hinweise ?? []), ...startRampenHinweise.call(this, r.spur.fahrten, anker, intern.bogen ? 'arc' : 'track'),
    ...bogenHoechsterHinweise.call(this, r.spur.fahrten),   // W28 B2: a running regler ramp on a path this start moves; B3: a stream fader that ends as the highest
    ...(quelle === 'cypher' ? await filterRittFahrten.call(this, r.spur.fahrten).catch(() => []) : [])];   // W31 G4: a filter ride on a sub
  const hinweisFeld = hinw.length > 0 ? { hinweise: hinw } : {};
  if (probe) {
    const pruefung = intern.ohnePruefung ? {} : await bogenPruefen.call(this, r.spur.fahrten);   // W28 B1: per section the hints single stream writes give
    return this.json(a, 200, { ok: true, probe: true, anker_beat: anker, anker_takt: Math.floor(anker / proTaktA) + 1, ...abstand, ende_beat: g.ende_beat,
      muster: g.muster.map((m) => ({ strom: m.strom, ab_takt_absolut: Math.floor(m.ab_beat / proTaktA) + 1 })), ...maschinenFeld.call(this, name, g.maschine, quelle, true),
      ...(g.maschine ? { machine_starts: g.maschine.flatMap((m) => (m.art === 'start' ? [{ platz: m.platz, muster: m.muster || null, takt: Math.floor(m.ab_beat / proTaktA) + 1 }] : [])) } : {}),
      ...pruefung, ...hinweisFeld });
  }
  const offen = g.muster.map((m) => (intern.versatz?.[m.strom] ? { ...m, versatz: intern.versatz[m.strom] } : m));
  const lauf: SpurLauf = { quelle, anker, ende: g.ende_beat, fahrten: r.spur.fahrten, timer: [], offen, gruppen: new Set(), ids: [], teile: [] };
  if (intern.bogen) lauf.bogen = intern.bogen;
  if (nachName !== undefined) lauf.nach = nachName;
  if (schleife) {   // 1.12 S7: set before the track enters the table, so it never looks like a one-shot track (cleanup, GET /spur)
    lauf.schleife = { n: r.spur.schleife_takte as number, anker_naechster: g.ende_beat, durchlauf: 1, teilNr: g.teile.length, naechste: null,
      durchlaeufe: [{ k: 0, anfang: anker, ende: g.ende_beat, teile: g.teile.length, ...(this.proTakt() !== 4 ? { proTakt: this.proTakt() } : {}) }] };
  }
  this.spuren.set(name, lauf);
  this.spurenSichern();
  // Surge-Fahrten zuerst: scheitert ein Wirt, ist noch nichts beim Kern und die schon belegten Wirte halten an
  for (const w of g.wirt) {
    const befehl: Record<string, unknown> = { befehl: 'fahre', name: w.name, bis: w.bis, dauer: w.dauer_beats * 60 / u.bpm,
      ab: beatZuMono(u, w.ab_beat), spur: name, form: w.form, ...(w.von !== undefined ? { von: w.von } : {}) };
    // In-flight unit like sendeDurchlauf: a STOP during this await deleted the run before the group was recorded, so its halte missed
    // this wirt; the late fahre is held here, and a new run of the name waits for it (wirtFlugAbwarten)
    const antwort = await this.wirtFlug(name, async () => {
      const r = await wirtRuf(this.wirtSock(w.gruppe), befehl);
      if (this.spuren.get(name) !== lauf && r.ok) await wirtRuf(this.wirtSock(w.gruppe), { befehl: 'halte', spur: name });
      return r;
    });
    if (this.spuren.get(name) !== lauf) {   // stopped while waiting: no core part may follow the STOP's /k/abbruch
      for (const gr of lauf.gruppen) await wirtRuf(this.wirtSock(gr), { befehl: 'halte', spur: name });
      return this.json(a, 409, { fehler: 'gestoppt', name, text: `track ${name} was stopped while it started` });
    }
    if (!antwort.ok) {
      for (const gr of lauf.gruppen) await wirtRuf(this.wirtSock(gr), { befehl: 'halte', spur: name });
      this.spuren.delete(name);
      this.spurenSichern();
      return this.json(a, 409, { fehler: 'wirt', gruppe: w.gruppe, text: String(antwort.fehler ?? '') });
    }
    lauf.gruppen.add(w.gruppe);
    this.opt.log?.({ typ: 'spur_wirt', name, gruppe: w.gruppe, parameter: w.name, ab_beat: w.ab_beat, ab: befehl.ab });
    if (Number(antwort.ersetzt) > 0) this.opt.log?.({ typ: 'spur_wirt_ersetzt', name, gruppe: w.gruppe, parameter: w.name, ersetzt: Number(antwort.ersetzt) });   // F8: eine andere wartende Fahrt ging verloren
  }
  // Discrete Surge sets: one host `setze` per host and beat, same in-flight unit as fahre; the group is recorded, so spur_stopp and Stop Cypher halte it
  for (const z of g.setzen ?? []) {
    const befehl = { befehl: 'setze', werte: z.werte, ab: beatZuMono(u, z.ab_beat), spur: name };
    const antwort = await this.wirtFlug(name, async () => {
      const r = await wirtRuf(this.wirtSock(z.gruppe), befehl);
      if (this.spuren.get(name) !== lauf && r.ok) await wirtRuf(this.wirtSock(z.gruppe), { befehl: 'halte', spur: name });
      return r;
    });
    if (this.spuren.get(name) !== lauf) {
      for (const gr of lauf.gruppen) await wirtRuf(this.wirtSock(gr), { befehl: 'halte', spur: name });
      return this.json(a, 409, { fehler: 'gestoppt', name, text: `track ${name} was stopped while it started` });
    }
    if (!antwort.ok) {
      for (const gr of lauf.gruppen) await wirtRuf(this.wirtSock(gr), { befehl: 'halte', spur: name });
      this.spuren.delete(name);
      this.spurenSichern();
      return this.json(a, 409, { fehler: 'wirt', gruppe: z.gruppe, text: String(antwort.fehler ?? '') });
    }
    lauf.gruppen.add(z.gruppe);
    this.opt.log?.({ typ: 'spur_wirt_setze', name, gruppe: z.gruppe, parameter: Object.keys(z.werte), ab_beat: z.ab_beat, ab: befehl.ab });
  }
  for (const [i, t] of g.teile.entries()) {
    const kernPfad = this.kernPfadVon(t.pfad);
    if (kernPfad === null) { this.opt.log?.({ typ: 'spur_ziel_aufgeloest_nicht', name, pfad: t.pfad }); continue; }   // the strom track is gone since the start
    const felder = { id: Number(++this.id), quelle, plan: `spur:${name}`, teil: i, pfad: kernPfad, ab_beat: t.ab_beat,
      dauer_beats: t.dauer_beats, nach: t.nach, form: t.form, politik: intern.state ? 1 : t.politik, gruppe: '', hoerschein: '' };
    this.kern.sende('/k/teil', felder);
    this.gesendet++;
    lauf.ids.push(felder.id);
    lauf.teile.push({ id: felder.id, teil: i, pfad: t.pfad });
  }
  if (lauf.offen.length) this.musterTimer(name, lauf);
  if (lauf.schleife) this.schleifenWaechter(name, lauf);
  const maschine = maschinenFeld.call(this, name, g.maschine, quelle, false);
  if (g.maschine) {
    lauf.maschine = g.maschine;
    machineTimer.call(this, name, lauf);
    await machineTick.call(this, name, lauf);   // what is due at once goes out before the answer
  }
  this.spurenSichern();
  this.opt.log?.({ typ: 'spur', name, quelle, anker, teile: g.teile.length, wirt: g.wirt.length, muster: g.muster.length });
  const quittung = lauf.ids.length && !intern.ohneQuittung ? await this.warteQuittung(lauf.ids[0], g.teile[0].ab_beat) : null;
  const pruefung = intern.ohnePruefung ? {} : await bogenPruefen.call(this, r.spur.fahrten);   // W28 B1: after the start is under way, so the check never delays a move; never a refusal
  this.json(a, 200, { ok: true, name, anker_beat: anker, anker_takt: Math.floor(anker / this.proTakt()) + 1, ...abstand, ende_beat: g.ende_beat,
    teile: g.teile.length, wirt: g.wirt.length, muster: g.muster.length, ...maschine, quittung, abgelehnt: this.spurAbgelehnt(lauf), ...pruefung, ...hinweisFeld });
}
// The first pattern move of a track that does not evaluate, as the refusal of the whole track; null when all do.
async function spurMusterFehler(this: Oberflaeche, fahrten: readonly Fahrt[]): Promise<Record<string, unknown> | null> {
  const moves = fahrten.flatMap((f, index) => {
    const st = STROM_ZIEL.exec(f.ziel);
    return st ? [{ index, strom: Number(st[1]), ziel: f.ziel, ab_takt: f.ab_takt, text: f.muster as string }] : [];
  });
  if (!moves.length) return null;
  const pr = await pruefeAlle.call(this, moves.map((m) => ({ strom: m.strom, text: m.text, bezeichnung: null })));
  if (!('code' in pr)) return null;
  const m = moves[pr.eintrag ?? -1] ?? moves.find((x) => x.strom === pr.j.strom);
  const wo = m ? `fahrten[${m.index}] (${m.ziel}, bar ${m.ab_takt}): ` : '';
  return { fehler: 'muster_fehler', ...(m ? { index: m.index, strom: m.strom, ziel: m.ziel, ab_takt: m.ab_takt } : {}), text: `${wo}${String(pr.j.fehler)}; nothing of the track was started` };
}
// the answer fields of the machine moves of a start: how many, and which waiting launches its own replace (dry: nothing is taken out of other tracks)
function maschinenFeld(this: Oberflaeche, name: string, moves: MachinePlan[] | undefined, quelle: string, trocken: boolean): { machine_moves?: number; replaced?: unknown[] } {
  if (!moves) return {};
  const replaced = startReplaced.call(this, name, moves, quelle, trocken);
  return { machine_moves: moves.length, ...(replaced.length > 0 ? { replaced } : {}) };
}
// Strand 11 slice 5 (5.2): POST /szene, live scenes (files in <project folder>/szenen/, not the launcher scenes of project.json `szenen`).
// aktion sichern | ersetzen | laden | liste | zeige | loeschen. laden saves _vor_laden first, loads differing graphs at once, then runs ONE
// internal track szene-<name> as Cypher from the next bar: strom:<n> moves (with versatz), control sets or ramps, the Surge patch as host setze.
// A part a Cypher rule refuses goes into ausgelassen [{ziel, grund}]; nothing else stops.
export function innenAntwort(this: Oberflaeche): { code: number; text: string; writeHead(c: number): unknown; end(t: string): void; j(): Record<string, unknown> } {
  return { code: 0, text: '', writeHead(c: number) { this.code = c; return this; }, end(t: string) { this.text = t; },
    j() { try { return JSON.parse(this.text) as Record<string, unknown>; } catch { return {}; } } };
}
// B1: a POST route with reading aktionen (/szene, /klang) is classed by the x-djk-aktion header; a body aktion that differs from it is refused,
// so a call classed as reading (liste, zeige) cannot carry a writing aktion in its body.
export function aktionPasst(this: Oberflaeche, q: http.IncomingMessage, d: Record<string, unknown>, a: http.ServerResponse): boolean {
  const kopf = kopfWert(q.headers['x-djk-aktion']);
  if (kopf === null || d.aktion === kopf) return true;
  this.json(a, 403, { fehler: 'aktion_passt_nicht', kopf, aktion: typeof d.aktion === 'string' ? d.aktion : null, text: GRUND_TEXT.aktion_passt_nicht });
  return false;
}
// POST /spur/stopp {name} (Studio S6): wartende und laufende Fahrten der Spur enden am Ist-Wert (/k/abbruch, Wirt halte)
export async function spurStopp(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  const name = d.name;
  if (typeof name !== 'string' || !SPUR_NAME.test(name)) return this.json(a, 400, { fehler: 'name' });
  this.spurenAufraeumen();
  const lauf = this.spuren.get(name);
  if (!lauf) return this.json(a, 404, { fehler: 'keine_spur', name });
  if (this.quelle() === 'cypher' && lauf.quelle !== 'cypher') return this.json(a, 403, { fehler: 'nur_andreas', text: 'this track is the human\'s' });
  const liegen = [...liegenGeblieben.call(this, spurPfade(lauf)), ...machineLeft.call(this, lauf)];   // W25 F2: a stop keeps the values where the moves were
  const followers = wartendeNachfolger.call(this, name);
  const { felder, wirt } = await this.spurAbbrechen(name, lauf, this.quelle());
  const taken = await machineTakeBack.call(this, name, lauf);
  this.json(a, 200, { ok: true, name, felder, wirt, ...(liegen.length ? { liegen_geblieben: liegen } : {}), ...(taken.length ? { taken_back: taken } : {}),
    ...(followers.length ? { followers } : {}) });
}
// The runs chained onto `name` (ab: "nach:<name>", also over several links) that have not started yet: stopping their predecessor does not stop them.
function wartendeNachfolger(this: Oberflaeche, name: string): { name: string; takt: number; text: string }[] {
  const beat = this.kern.uhr?.beat ?? 0, namen = [name], aus: { name: string; takt: number; text: string }[] = [];
  for (const vor of namen) {
    for (const [n, l] of this.spuren) {
      if (l.nach !== vor || l.anker <= beat || namen.includes(n)) continue;
      namen.push(n);
      const takt = Math.floor(l.anker / this.proTakt()) + 1;
      aus.push({ name: n, takt, text: `${n} is chained onto ${vor} and still starts at bar ${takt}; spur_stopp {name: "${n}"} ends it` });
    }
  }
  return aus;
}
// POST /spur/aendern {name, spur, probe?} (1.12 S7, S8 plan "Festlegungen"): the new line of a running loop, checked like POST /spur (schleife_takte
// required, it may change), waits as naechste and applies from the next pass not yet sent; a later change replaces a waiting one. Only the
// owner changes a loop (MAJOR 3: nur_andreas / nur_cypher); for Cypher Stop Cypher, AUTO and D8 hold as at the start. Answer
// {ok, name, ab_beat, ab_takt, uebernaechster}: the start of the pass it applies from; uebernaechster = the next pass was already being
// sent, so it applies from the one after.
export async function spurAendern(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  const name = d.name, quelle = this.quelle();
  if (typeof name !== 'string' || !SPUR_NAME.test(name)) return this.json(a, 400, { fehler: 'name' });
  if (d.probe !== undefined && typeof d.probe !== 'boolean') return this.json(a, 400, { fehler: 'probe', text: 'probe: boolean' });
  if (quelle === 'cypher' && this.kiGestoppt) return this.json(a, 409, { fehler: 'ki_gestoppt' });
  this.spurenAufraeumen();
  const lauf = this.spuren.get(name);
  if (!lauf) return this.json(a, 404, { fehler: 'keine_spur', name });
  if (!lauf.schleife)return this.json(a, 409, { fehler: 'keine_schleife', name, text: 'only a running loop can be changed; stop and start it' });
  if (lauf.quelle !== quelle) {
    return lauf.quelle === 'cypher' ? this.json(a, 403, { fehler: 'nur_cypher', text: 'this loop is Cypher\'s' })
      : this.json(a, 403, { fehler: 'nur_andreas', text: 'this loop is the human\'s' });
  }
  const r = pruefeSpur(d.spur, this.fahrbar);
  if ('fehler' in r) return this.json(a, 400, { fehler: 'spur', text: r.fehler });
  if (r.spur.name !== name) return this.json(a, 400, { fehler: 'spur', text: `spur.name must be ${name}` });
  if (r.spur.schleife_takte === undefined) return this.json(a, 400, { fehler: 'spur', text: 'schleife_takte: a loop stays a loop (1..64)' });
  const ueber = r.spur.fahrten.findIndex((f) => ueberProjekt(f.ziel) && !istStromZeile(this.proj.zugang.offen()?.projekt ?? null, f.ziel));
  if (ueber >= 0) {
    return this.json(a, 409, { fehler: 'ueber_projekt', ziel: r.spur.fahrten[ueber].ziel, index: ueber,
      text: `${ueberProjektText(r.spur.fahrten[ueber].ziel)}, not by an automation track` });
  }
  const aliasFehler = this.spurAliasFehler(r.spur.fahrten);
  if (aliasFehler) return this.json(a, 409, aliasFehler);
  const s = lauf.schleife, uebernaechster = lauf.planend !== undefined;
  const ab = uebernaechster ? lauf.planend as number : s.anker_naechster;
  if (quelle === 'cypher') {
    for (const f of r.spur.fahrten) {
      const st = this.stromVonZielOffen(f.ziel);
      if (st !== null && !leseMusterStand(this.musterOrdner(st)).autonom) return this.json(a, 409, { fehler: 'auto_aus', strom: st, ziel: f.ziel, text: autoAusText(st) });
    }
  }
  const antwort = { ok: true, name, ab_beat: ab, ab_takt: Math.floor(ab / this.proTakt()) + 1, uebernaechster };
  if (d.probe === true) return this.json(a, 200, { ...antwort, probe: true });   // a dry run: every check, nothing waits
  s.naechste = r.spur;
  this.spurenSichern();
  this.opt.log?.({ typ: 'spur_aendern', name, quelle, ab_beat: ab, uebernaechster });
  this.json(a, 200, antwort);
}
// F5: ein Timer je Spur mit Muster-Fahrten; er schreibt, sobald der Kern-Beat ab_beat − Vorlauf erreicht hat
export function musterTimer(this: Oberflaeche, name: string, lauf: SpurLauf): void {
  const zeit = setInterval(() => {
    this.spurenAufraeumen();
    if (this.spuren.get(name) !== lauf) { clearInterval(zeit); return; }
    const beat = (this.kern.uhr as unknown as { beat: number } | null)?.beat;
    if (beat === undefined) return;
    const faellig = faelligeMuster(lauf.offen, beat);
    if (!faellig.length) return;
    lauf.offen = lauf.offen.filter((m) => !faellig.includes(m));
    this.spurenSichern();
    if (!lauf.offen.length) clearInterval(zeit);
    for (const m of faellig) this.spurMuster(name, lauf, m).catch((e) => this.opt.log?.({ typ: 'spur_muster_fehler', name, text: e instanceof Error ? e.message : String(e) }));
  }, 50);
  zeit.unref();
  lauf.timer.push(zeit);
}
// Studio S6: ein Muster der Spur über denselben Weg wie das Strudel-Feld (djk-muster, Musterkette, AUTO-Riegel für cypher)
export async function spurMuster(this: Oberflaeche, name: string, lauf: SpurLauf, m: MusterPlan): Promise<void> {
  if (this.spuren.get(name) !== lauf) return;
  const beatVorher = this.kern.uhr?.beat ?? 0;
  const fang = { code: 0, text: '', writeHead(c: number) { this.code = c; return this; }, end(t: string) { this.text = t; } };
  await this.qs.run(lauf.quelle, () => this.strudel({ text: m.text, strom: m.strom, ...(m.bezeichnung !== undefined ? { bezeichnung: m.bezeichnung } : {}) }, fang as unknown as http.ServerResponse,
    { abBeat: m.ab_beat, ...(Number.isInteger(m.versatz) ? { versatz: m.versatz } : {}) }));
  this.opt.log?.({ typ: 'spur_muster', name, strom: m.strom, ziel_beat: m.ab_beat, beat_vorher: beatVorher,
    beat_nachher: this.kern.uhr?.beat ?? 0, code: fang.code, antwort: fang.text });
  if (fang.code === 200 || this.spuren.get(name) !== lauf) return;
  // refused at its bar (AUTO off, Stop Cypher): GET /spur shows it in abgelehnt like a refused kern part, not only the log
  const teil = lauf.fahrten.findIndex((f) => Number(STROM_ZIEL.exec(f.ziel)?.[1]) === m.strom && f.muster === m.text);
  let grund = `http_${fang.code}`;
  try { grund = String((JSON.parse(fang.text) as { fehler?: unknown }).fehler ?? grund); } catch { /* no JSON */ }
  (lauf.maschineFehler ??= []).push({ teil, pfad: `strom:${m.strom}`, status: 6, grund });
}
// Eine Spur beenden: aus der Tabelle, Timer weg, /k/abbruch mit ihrem Plan, Wirt halte für ihre Gruppen
export async function spurAbbrechen(this: Oberflaeche, name: string, lauf: SpurLauf, quelle: string): Promise<{ felder: Felder; wirt: Record<string, unknown> }> {
  this.spuren.delete(name);
  this.spurenSichern();
  for (const t of lauf.timer) clearTimeout(t);
  const felder = { id: Number(++this.id), quelle, plan: `spur:${name}`, teile: '*' };
  this.kern.sende('/k/abbruch', felder);
  this.gesendet++;
  const wirt: Record<string, unknown> = {};
  for (const gr of lauf.gruppen) wirt[gr] = await wirtRuf(this.wirtSock(gr), { befehl: 'halte', spur: name });
  this.opt.log?.({ typ: 'spur_stopp', name });
  return { felder, wirt };
}
// Alle Spuren mit Quelle cypher beenden (Cyphers /abbruch und Stop Cypher); Andreas' Spuren bleiben
export async function cypherSpurenAbbrechen(this: Oberflaeche): Promise<Replaced[]> {
  this.abbruchZahl++;   // first, before any wait: the module removal, the stem blend and the plugin ramp of Cypher read it at their next step
  this.planHalt(this.kiGestoppt ? 'stopp_cypher' : 'abbruch');   // the visible plan first: nothing of it arms while the rest is taken back
  await warteSchritt(this.verhalten);
  await this.verhaltenStopp('abbruch', true);   // the behaviour layer: /abbruch and Stop Cypher end it and write the bases back (under the base writer's source, so Stop Cypher does not refuse it)
  await this.schwarmStopp('abbruch');   // the pattern swarm is Cypher's too: /abbruch and Stop Cypher end it (its streams keep their last pattern)
  void this.runArea?.end('agent');   // a run Cypher started ends too; the sound stays
  this.spurenAufraeumen();
  const taken = await Promise.all([...this.spuren].filter(([, l]) => l.quelle === 'cypher').map(async ([name, l]) => {
    await this.spurAbbrechen(name, l, 'cypher');
    return machineTakeBack.call(this, name, l);
  }));
  // Task 3: Cyphers Klang-Fahrten (POST /klang fahre) tragen die Spur klang-<gruppe> und stehen in keiner Tabelle; ein fehlender Wirt ist kein Fehler
  await Promise.all(KLANG_GRUPPEN.map((g) => wirtRuf(this.wirtSock(g), { befehl: 'halte', spur: `klang-${g}` }, 1000)));
  return taken.flat();
}
// Spuren, deren Ende + 1 Beat im Kern-Beat vorbei ist, fallen aus der Tabelle (Kern-Beat statt Wanduhr: ein
// Tempowechsel darf eine noch laufende Spur nicht verwaisen lassen)
export function spurenAufraeumen(this: Oberflaeche): void {
  const beat = (this.kern.uhr as unknown as { beat: number } | null)?.beat;
  if (beat === undefined) return;
  let weg = false;
  for (const [name, l] of this.spuren) if (!l.schleife && !l.maschine?.length && l.ende + 1 < beat) { for (const t of l.timer) clearTimeout(t); this.spuren.delete(name); weg = true; }
  if (weg) this.spurenSichern();
}
export function spurListe(this: Oberflaeche): Record<string, unknown>[] {
  this.spurenAufraeumen();
  return [...this.spuren].map(([name, l]) => ({ name, quelle: l.quelle, anker_beat: l.anker, ende_beat: l.ende, fahrten: l.fahrten,
    abgelehnt: this.spurAbgelehnt(l), ...(l.schleife ? this.schleifenInfo(l.schleife) : {}), ...(l.bogen ? { bogen: this.bogenInfo(l) } : {}) }));
}
// Teile der Spur, deren letzte Kern-Quittung ein Fehlstatus ist (GET /spur und Antwort von POST /spur)
export function spurAbgelehnt(this: Oberflaeche, l: SpurLauf): { teil: number; pfad: string; status: number; grund: string }[] {
  const kern = l.teile.flatMap((t) => {
    const y = this.quittungen.get(t.id)?.at(-1);
    return y && FEHL_STATUS.has(Number(y.status)) ? [{ teil: t.teil, pfad: t.pfad, status: Number(y.status), grund: String(y.grund ?? '') }] : [];
  });
  return [...kern, ...(l.maschineFehler ?? [])];
}
// Task 7.5: where the arc stands and what changes next, from the core beat (the page has no arc logic). takt_im_bogen 0 = not started yet.
export function bogenInfo(this: Oberflaeche, l: SpurLauf): Record<string, unknown> {
  const b = l.bogen as NonNullable<SpurLauf['bogen']>;
  const beat = (this.kern.uhr as unknown as { beat: number } | null)?.beat ?? null;
  const im = beat === null ? 0 : Math.max(0, Math.min(b.takte, Math.floor((beat - l.anker) / this.proTakt()) + 1));
  const naechst = b.plan.filter((z) => z.takt > im).reduce<number | null>((m, z) => (m === null || z.takt < m ? z.takt : m), null);
  const naechste = naechst === null ? null : { in_takten: naechst - im, text: b.plan.filter((z) => z.takt === naechst).map((z) => z.text).join('; ') };
  return { name: b.name, takte: b.takte, takt_im_bogen: im, naechste };
}
// Task 7.5: POST /bogen. The flat body is the arc (name, takte, schichten, bruch?, fahrten?) plus ab, anker_takt, probe. It compiles to one spur body and
// goes through spurStart, so every spur rule holds. Answer: the spur answer plus kompiliert (the spur body) and plan.
export async function bogenStart(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  if (d.schleife !== undefined || d.schleife_takte !== undefined) return this.json(a, 400, { fehler: 'bogen_schleife', text: GRUND_TEXT.bogen_schleife });
  const { ab, anker_takt, probe, ...bogen } = d;
  const k = kompiliereBogen(bogen, this.fahrbar);
  if ('fehler' in k) return this.json(a, 400, { fehler: 'bogen', text: k.text });
  const fang = this.innenAntwort();
  const rein: Record<string, unknown> = { spur: k.spur };
  if (ab !== undefined) rein.ab = ab;
  if (anker_takt !== undefined) rein.anker_takt = anker_takt;
  if (probe !== undefined) rein.probe = probe;
  const ziele = bogenPegelziele.call(this, k.spur.fahrten);   // W26 N4: read BEFORE the start, spurStart waits for the core clock and the first move would already have changed the fader value
  await this.spurStart(rein, fang as unknown as http.ServerResponse, { bogen: { name: k.spur.name, takte: (bogen as { takte: number }).takte, plan: k.plan } });
  const j = fang.j();
  // a pattern refusal counts its line in the compiled text (an arc wraps each layer): that text comes with it
  if (j.fehler === 'muster_fehler' && typeof j.index === 'number') return this.json(a, fang.code, { ...j, muster: k.spur.fahrten[j.index]?.muster });
  if (fang.code !== 200) return this.json(a, fang.code, j);
  const hinweise = [...(Array.isArray(j.hinweise) ? j.hinweise : []), ...(ziele.hinweise ?? [])];
  this.json(a, 200, { ...j, kompiliert: k.spur, plan: k.plan, ...(ziele.pegelziele ? { pegelziele: ziele.pegelziele } : {}), ...(hinweise.length > 0 ? { hinweise } : {}) });
}
