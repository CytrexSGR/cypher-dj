// Pattern swarm, task T2: the runner in the page server. One swarm at most; its voices flock around a leader stream (see schwarm_model.ts).
// A 50 ms timer (like musterTimer) starts one generation step in the last bar before a boundary: read the step map of the streams that play,
// move the voices, render one pattern per owned stream and write the changed ones with ONE group write, so they sound from the boundary.
// State file <wirtBasis>/schwarm.json (written atomically like spuren.json) lets the swarm survive a page server restart.
// Methods of Oberflaeche (installed by the table in server.ts under SW).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { schreibeAtomar } from '../../atomar.ts';
import { GRUND_TEXT } from '../../http/reasons.ts';
import { autoAusText } from '../../auto_off_text.ts';
import { ALLE_STROEME, istBkStrom } from '../../../contract/streams.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import type { Oberflaeche } from '../../server.ts';
import {
  abstand, neuerSchwarm, rasterText, renderStrom, schritt, setzeHeim, toeneMidi,
  type Abweisung, type SchwarmZustand, type StimmeEingabe, type StimmeZustand, type Umgebung,
} from '../../schwarm_model.ts';
import { knopfRaum, knopfUmwelt, leseKnopf, KNOPF_ZU, RUHE_BEATS, type Knopf } from './schwarm_button.ts';
import { schritteKarte } from './schritte_route.ts';
import { strudelGruppe } from './strudel_group.ts';
import { beatJetzt } from './strudel_group_bar.ts';

// The step starts in the last bar before a boundary (beat > boundary - VORLAUF_BEATS). Measured by tests/schwarm_route.test.mjs on 2026-12-19
// (real check children, stand-in stream processes): one whole step (step map, move, group check, write, landing) took dauer_ms 466 to 469
// (0.93 beats at 120 BPM, 1.88 beats at 240 BPM). That is below the 2 beats of the plan's rule, so the value stays 4. The group write picks the first bar line
// at or past now + its bound itself, so a step that starts EARLIER than the last bar would land a bar EARLY: do not raise this above one bar.
// Consequence at very fast tempi: at 240 BPM a step started at the first moment of the window landed one bar late (counted in `verpasst`); the lead of 4 beats
// holds up to about 200 BPM.
export const VORLAUF_BEATS = 4;
export const VERLAUF_MAX = 32;
const KARTE_TAKTE = Math.ceil(VORLAUF_BEATS / 4) + 1;   // the map covers the bar at the boundary whenever the step starts inside the lead time
const TICK_MS = 50;
const TAKTE_ERLAUBT = [1, 2, 4, 8] as const;
const MAX_STROEME = 4;
const MAX_STIMMEN = 8;
const DATEI = 'schwarm.json';

type Takte = 1 | 2 | 4 | 8;
type Schnappschuss = { generation: number; stimmen: Pick<StimmeZustand, 'name' | 'jetzt' | 'ton' | 'neu' | 'grad'>[] };
export type SchwarmLauf = {
  modell: SchwarmZustand; takte: Takte; fuehrer: number | 'uhr'; ankerBeat: number; naechsteGrenze: number;
  /** the two knobs (schwarm_button.ts); absent: no limit on the hits and the leader is the stream the start named */
  knopf?: Knopf;
  verpasst: number; geschrieben: Record<number, string>; losgelassen: Record<number, 'fremd_geschrieben'>; pausiert: Record<number, 'auto_aus'>;
  verlauf: Schnappschuss[];
  fuehrerRaster: boolean[] | null; zurueckZu: number | null; wiederholen: { strom: number; text: string; gelesen: string }[] | null;
  laeuftSchritt: boolean; timer: ReturnType<typeof setInterval> | null;
  /** just restored from the file: the first tick with a clock skips the boundaries that passed meanwhile (not persisted) */
  nachLaden?: boolean;
  /** the beat of the last tick: a beat that goes back is a clock that began again (not persisted) */
  letzterBeat?: number;
};
type Fang = ReturnType<Oberflaeche['innenAntwort']>;

const refuse = (o: Oberflaeche, a: http.ServerResponse, code: number, fehler: string, text: string, extra: Record<string, unknown> = {}): void =>
  o.json(a, code, { fehler, text, ...extra });
const istZahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const eigene = (l: SchwarmLauf): number[] => [...new Set(l.modell.stimmen.map((s) => s.strom))];
const schnappschuss = (m: SchwarmZustand): Schnappschuss => ({ generation: m.generation,
  stimmen: m.stimmen.map((s) => ({ name: s.name, jetzt: [...s.jetzt], ton: [...s.ton], neu: [...s.neu],
    ...(s.grad ? { grad: [...s.grad] } : {}) })) });

// ---------- state file ----------

export function schwarmSichern(this: Oberflaeche): void {
  const datei = path.join(this.wirtBasis(), DATEI);
  const l = this.schwarm;
  try {
    if (!l) { fs.rmSync(datei, { force: true }); return; }
    schreibeAtomar(datei, JSON.stringify({ version: 1, laeuft: true, seed: l.modell.seed, takte: l.takte, fuehrer: l.fuehrer, anker_beat: l.ankerBeat,
      naechste_grenze_beat: l.naechsteGrenze, verpasst: l.verpasst, geschrieben: l.geschrieben, losgelassen: l.losgelassen, pausiert: l.pausiert,
      zurueck_zu: l.zurueckZu, fuehrer_raster: l.fuehrerRaster, modell: l.modell, verlauf: l.verlauf, knopf: l.knopf }), { endung: 'neu' });
  } catch (e) { this.opt.log?.({ typ: 'schwarm_sichern_fehler', fehler: (e as Error).message }); }
}

export function schwarmLaden(this: Oberflaeche): void {
  let d: Record<string, any>;
  try { d = JSON.parse(fs.readFileSync(path.join(this.wirtBasis(), DATEI), 'utf8')); } catch { return; }
  if (!d || d.version !== 1 || d.laeuft !== true || this.schwarm) return;
  const m = d.modell as SchwarmZustand | undefined;
  const ok = m && Array.isArray(m.stimmen) && m.stimmen.length >= 1 && m.stimmen.every((s) => typeof s?.name === 'string' && (ALLE_STROEME as readonly number[]).includes(s.strom)
    && Array.isArray(s.jetzt) && s.jetzt.length === 16 && Array.isArray(s.heim) && Array.isArray(s.ton)) && istZahl(m.generation) && istZahl(m.seed);
  const knopf = leseKnopf(d?.knopf);
  if (!ok || !(TAKTE_ERLAUBT as readonly number[]).includes(d.takte) || !((ALLE_STROEME as readonly number[]).includes(d.fuehrer) || (knopf && d.fuehrer === 'uhr')) || !istZahl(d.naechste_grenze_beat) || !istZahl(d.anker_beat)) {
    this.opt.log?.({ typ: 'schwarm_laden_fehler', text: 'schwarm.json is not usable; ignored' });
    return;
  }
  const lauf: SchwarmLauf = { modell: m, takte: d.takte, fuehrer: d.fuehrer, ankerBeat: d.anker_beat, naechsteGrenze: d.naechste_grenze_beat,
    verpasst: istZahl(d.verpasst) ? d.verpasst : 0, geschrieben: d.geschrieben && typeof d.geschrieben === 'object' ? d.geschrieben : {},
    losgelassen: d.losgelassen && typeof d.losgelassen === 'object' ? d.losgelassen : {}, pausiert: d.pausiert && typeof d.pausiert === 'object' ? d.pausiert : {},
    verlauf: Array.isArray(d.verlauf) ? d.verlauf.slice(-VERLAUF_MAX) : [], fuehrerRaster: Array.isArray(d.fuehrer_raster) ? d.fuehrer_raster : null,
    zurueckZu: istZahl(d.zurueck_zu) ? d.zurueck_zu : null, wiederholen: null, laeuftSchritt: false, timer: null, nachLaden: true, ...(knopf ? { knopf } : {}) };
  this.schwarm = lauf;
  starteTimer(this, lauf);
  this.opt.log?.({ typ: 'schwarm_geladen', generation: m.generation });
}

// ---------- stop ----------

export async function schwarmStopp(this: Oberflaeche, grund: string): Promise<boolean> {
  const l = this.schwarm;
  if (!l) return false;
  if (l.timer) { clearInterval(l.timer); l.timer = null; }
  this.schwarm = null;
  this.schwarmSichern();   // no swarm: removes the file
  this.opt.log?.({ typ: 'schwarm_stopp', grund, generation: l.modell.generation });
  return true;
}

// ---------- state for the answers ----------

export function schwarmLage(this: Oberflaeche): Record<string, unknown> {
  const l = this.schwarm;
  if (!l) return { laeuft: false };
  const beat = beatJetzt(this.kern.uhr as never, Number(process.hrtime.bigint()));
  const proTakt = this.proTakt();
  return { laeuft: true, generation: l.modell.generation, takte: l.takte, ...(l.modell.tonart ? { tonart: l.modell.tonart } : {}),
    naechste_in_takten: beat === null ? null : Math.max(0, Math.ceil((l.naechsteGrenze - beat) / proTakt - 1e-9)), seed: l.modell.seed, verpasst: l.verpasst,
    fuehrer: { strom: l.fuehrer, raster: l.fuehrerRaster ? rasterText(l.fuehrerRaster) : null, still: l.fuehrerRaster === null },
    ...(l.knopf ? { knopf: { menge: l.knopf.menge, weite: l.knopf.weite, frei: l.knopf.frei, budget: l.knopf.budget, schlaege: l.knopf.schlaege } } : {}),
    stimmen: l.modell.stimmen.map((s) => ({ name: s.name, strom: s.strom, raster: rasterText(s.jetzt), heim: rasterText(s.heim), fern: abstand(s.jetzt, s.heim),
      neu: s.neu.map((i) => i + 1), dichte: s.dichte, ferne: s.ferne, unruhe: s.unruhe, ...((s.tonweite ?? 0) > 0 ? { tonweite: s.tonweite, toene: toeneMidi(l.modell, s) } : {}), ...(l.pausiert[s.strom] ? { pausiert: l.pausiert[s.strom] } : {}),
      ...(l.losgelassen[s.strom] ? { losgelassen: l.losgelassen[s.strom] } : {}) })),
    verlauf: l.verlauf.map((v) => v.generation) };
}

// ---------- the step map: leader and foreign onsets ----------

type Umwelt = { fuehrer: boolean[] | null; fremd: number[]; pause?: boolean } | null;   // null: no map (keep the last surroundings)
async function liesUmwelt(o: Oberflaeche, l: SchwarmLauf, grenze: number): Promise<Umwelt> {
  const r = await schritteKarte.call(o, { takte: KARTE_TAKTE });
  if ('code' in r) return null;   // 503 schritte_nicht_verfuegbar
  const k = grenze / o.proTakt() + 1 - r.karte.takt;
  if (!Number.isInteger(k) || k < 0 || k >= r.karte.takte) return null;
  if (l.knopf) return knopfUmwelt(o, l, r.karte, k);
  const eig = new Set(eigene(l));
  const fremd = new Array<number>(16).fill(0);
  const fv = r.karte.stimmen.filter((v) => v.strom === l.fuehrer);
  const spitzen = new Set<number>();
  const mitTief = fv.some((v) => v.tief);
  for (const v of fv) {
    const t = v.takte[k];
    if (mitTief) { if (v.tief) for (const s of (v.nur_tief ? t.schritte : [...t.tief.keys()])) spitzen.add(s - 1); }
    else for (const s of t.schritte) spitzen.add(s - 1);
  }
  for (const v of r.karte.stimmen) {
    if (eig.has(v.strom)) continue;
    for (const s of v.takte[k].schritte) if (s >= 1 && s <= 16) fremd[s - 1] += 1;
  }
  const fuehrer = new Array<boolean>(16).fill(false);
  for (const s of spitzen) if (s >= 0 && s < 16) fuehrer[s] = true;
  return { fuehrer: spitzen.size > 0 ? fuehrer : null, fremd };
}

// ---------- the group write ----------

// `gelesen`: the stream's pattern when the step looked at it; a stream that got another one meanwhile (a PLAY) is not written (`ueberholt`)
type Auftrag = { strom: number; text: string; gelesen: string };
type Schreibe = { ok: true; ab_beat: number; verpasst: Auftrag[]; gelandet: number[]; ueberholt: number[] } | SchreibFehler;
type SchreibFehler = { ok: false; code: number; j: Record<string, unknown> };
// The page builds without strictNullChecks, where `if (w.ok) ... else` does not narrow the else branch: this guard does.
const istFehler = (w: Schreibe): w is SchreibFehler => w.ok === false;
export async function schreibeGruppe(o: Oberflaeche, liste: Auftrag[], von: 'andreas' | 'cypher' = 'cypher'): Promise<Schreibe> {
  const fang: Fang = o.innenAntwort();
  await o.qs.run(von, () => strudelGruppe.call(o,{ muster: liste.map((x) => ({ strom: x.strom, text: x.text })) }, fang as unknown as http.ServerResponse,
    new Map(liste.map((x) => [x.strom, x.gelesen]))));
  const j = fang.j();
  if (fang.code !== 200) return { ok: false, code: fang.code, j };
  const stroeme = Array.isArray(j.stroeme) ? j.stroeme as Record<string, unknown>[] : [];
  const stand = (strom: number): unknown => { const s = stroeme.find((x) => x.strom === strom); return s ? s.verpasst : 'keine_antwort'; };
  const ueberholt = liste.filter((x) => stand(x.strom) === 'ueberschrieben').map((x) => x.strom);
  const verpasst = liste.filter((x) => stand(x.strom) !== undefined && !ueberholt.includes(x.strom));
  return { ok: true, ab_beat: Number(j.ab_beat), verpasst, gelandet: liste.filter((x) => stand(x.strom) === undefined).map((x) => x.strom), ueberholt };
}

// ---------- one generation ----------

type Lage = { gelesen: Record<number, string>; frei: number[]; still: Set<string> };

// AUTO per owned stream: off pauses its voices, on again resumes; a foreign write lets the stream go
function pruefeStroeme(o: Oberflaeche, l: SchwarmLauf): Lage {
  const gelesen: Record<number, string> = {};
  for (const s of eigene(l)) {
    if (l.losgelassen[s]) continue;
    const ordner = o.musterOrdner(s);
    const stand = leseMusterStand(ordner);
    gelesen[s] = stand.text;
    if (stand.autonom === false) l.pausiert[s] = 'auto_aus'; else delete l.pausiert[s];
    if (l.geschrieben[s] !== undefined && stand.text.trim() !== l.geschrieben[s].trim()) l.losgelassen[s] = 'fremd_geschrieben';
  }
  const frei = eigene(l).filter((s) => !l.losgelassen[s]);
  const still = new Set(l.modell.stimmen.filter((s) => l.losgelassen[s.strom] || l.pausiert[s.strom]).map((s) => s.name));
  return { gelesen, frei, still };
}

// Render the streams that are neither paused nor let go and write the ones whose text changed. `grenze`: the beat they should sound from.
async function spiele(o: Oberflaeche, l: SchwarmLauf, lage: Lage, u: { fuehrer: boolean[] | null; fremd: number[]; pause: boolean }, grenze: number):
  Promise<{ abBeat: number | null; geschrieben: number[] } | null> {
  const maske = knopfRaum(l, u, lage.still);
  const noetig: Auftrag[] = [];
  for (const s of lage.frei) {
    if (l.pausiert[s]) continue;
    const text = renderStrom(l.modell, s, u.fuehrer, maske);
    if (l.geschrieben[s] === undefined || l.geschrieben[s].trim() !== text.trim()) noetig.push({ strom: s, text, gelesen: lage.gelesen[s] });
  }
  let abBeat: number | null = null;
  if (noetig.length > 0) {
    const w = await schreibeGruppe(o, noetig, l.knopf?.von);
    if (o.schwarm !== l) return null;
    if (w.ok) {
      abBeat = w.ab_beat;
      // an overtaken stream counts as written: the next step finds the other pattern there and lets the stream go
      for (const x of noetig) if (w.gelandet.includes(x.strom) || w.ueberholt.includes(x.strom)) l.geschrieben[x.strom] = x.text;
      if (w.verpasst.length > 0) { l.verpasst += w.verpasst.length; l.wiederholen = w.verpasst; }
      else if (abBeat > grenze) l.verpasst += 1;   // landed, but a bar late
    } else if (istFehler(w)) {
      l.verpasst += 1;
      o.opt.log?.({ typ: 'schwarm_schreibfehler', code: w.code, antwort: w.j });
      if (w.code === 409 && w.j.fehler === 'auto_aus' && typeof w.j.strom === 'number' && lage.frei.includes(w.j.strom)) l.pausiert[w.j.strom] = 'auto_aus';
      if (w.code === 409 && w.j.fehler === 'ki_gestoppt') { await o.schwarmStopp('ki_gestoppt'); return null; }
    }
  }
  return { abBeat, geschrieben: noetig.map((x) => x.strom) };
}

// The surroundings of the bar at `grenze`; a failed read keeps the last leader, foreign onsets count as none
async function umgebungBei(o: Oberflaeche, l: SchwarmLauf, grenze: number): Promise<{ fuehrer: boolean[] | null; fremd: number[]; pause: boolean }> {
  const umwelt = await liesUmwelt(o, l, grenze).catch(() => null);
  if (!umwelt) return { fuehrer: l.fuehrerRaster, fremd: new Array<number>(16).fill(0), pause: false };
  l.fuehrerRaster = umwelt.fuehrer;
  return { fuehrer: umwelt.fuehrer, fremd: umwelt.fremd, pause: umwelt.pause === true };
}

async function schrittAusfuehren(o: Oberflaeche, l: SchwarmLauf): Promise<void> {
  const t0 = Date.now();
  const grenze = l.naechsteGrenze;
  const umwelt = await umgebungBei(o, l, grenze);
  if (o.schwarm !== l) return;
  const { fuehrer, fremd } = umwelt;
  const lage = pruefeStroeme(o, l);
  const { frei, still } = lage;
  if (frei.length === 0) { await o.schwarmStopp('fremd_geschrieben'); return; }
  if (l.zurueckZu !== null) {
    const ziel = l.verlauf.find((v) => v.generation === l.zurueckZu);
    l.zurueckZu = null;
    if (ziel) {
      l.modell = { seed: l.modell.seed, generation: l.modell.generation + 1, ...(l.modell.tonart ? { tonart: l.modell.tonart } : {}), stimmen: l.modell.stimmen.map((s) => {
        const v = ziel.stimmen.find((x) => x.name === s.name);
        return v && !still.has(s.name) ? { ...s, jetzt: [...v.jetzt], ton: [...v.ton], neu: [...v.neu], tabu: [], ...(v.grad && s.grad ? { grad: [...v.grad], tabuTon: [] } : {}) } : { ...s, neu: [] };
      }) };
    }
  } else {
    const u: Umgebung = { fuehrer, fremd, pausiert: still, ...(l.knopf ? { weicht: true } : {}) };
    l.modell = schritt(l.modell, u);
  }
  const gespielt = await spiele(o, l, lage, umwelt, grenze);
  if (!gespielt) return;
  l.verlauf.push(schnappschuss(l.modell));
  if (l.verlauf.length > VERLAUF_MAX) l.verlauf.splice(0, l.verlauf.length - VERLAUF_MAX);
  l.naechsteGrenze += l.takte * o.proTakt();
  o.schwarmSichern();
  o.opt.log?.({ typ: 'schwarm_schritt', generation: l.modell.generation, dauer_ms: Date.now() - t0, grenze_beat: grenze, ab_beat: gespielt.abBeat,
    geschrieben: gespielt.geschrieben });
}

// A knob was turned: render and write at the next bar, without a generation step
async function schreibeKnopf(o: Oberflaeche, l: SchwarmLauf): Promise<void> {
  if (l.knopf) l.knopf.neu = false;
  const umwelt = await umgebungBei(o, l, Math.floor(o.abVon('takt') / o.proTakt()) * o.proTakt());
  if (o.schwarm !== l) return;
  const lage = pruefeStroeme(o, l);
  if (lage.frei.length === 0) { await o.schwarmStopp('fremd_geschrieben'); return; }
  const gespielt = await spiele(o, l, lage, umwelt, Infinity);
  if (!gespielt) return;
  o.schwarmSichern();
  o.opt.log?.({ typ: 'schwarm_knopf', menge: l.knopf?.menge, weite: l.knopf?.weite, schlaege: l.knopf?.schlaege, ab_beat: gespielt.abBeat, geschrieben: gespielt.geschrieben });
}

// One retry of a missed landing, once, in the bar after the boundary it missed
async function wiederholeVerpasstes(o: Oberflaeche, l: SchwarmLauf): Promise<void> {
  const liste = (l.wiederholen ?? []).filter((x) => !l.losgelassen[x.strom] && !l.pausiert[x.strom]);
  l.wiederholen = null;
  if (liste.length === 0) return;
  const w = await schreibeGruppe(o, liste, l.knopf?.von);
  if (o.schwarm !== l) return;
  if (w.ok) for (const x of liste) if (w.gelandet.includes(x.strom) || w.ueberholt.includes(x.strom)) l.geschrieben[x.strom] = x.text;
  o.opt.log?.({ typ: 'schwarm_wiederholt', streams: liste.map((x) => x.strom), ok: w.ok });
  o.schwarmSichern();
}

// ---------- timer ----------

const FERN_BEATS = (Math.max(...TAKTE_ERLAUBT) + 2) * 4;

// The core counts from the start again: every stored beat of the old clock moves to the new one
function verankereNeu(o: Oberflaeche, l: SchwarmLauf, beat: number): void {
  l.naechsteGrenze = Math.ceil((beat + VORLAUF_BEATS) / 4) * 4;
  l.ankerBeat = l.naechsteGrenze - l.takte * 4;
  l.wiederholen = null;
  if (l.knopf && l.knopf.nullSeit !== null) l.knopf.nullSeit = beat;
  o.schwarmSichern();
  o.opt.log?.({ typ: 'schwarm_neu_verankert', grenze_beat: l.naechsteGrenze });
}

function starteTimer(o: Oberflaeche, l: SchwarmLauf): void {
  if (l.timer) clearInterval(l.timer);
  l.timer = setInterval(() => { void tick(o, l); }, TICK_MS);
  l.timer.unref();
}
async function tick(o: Oberflaeche, l: SchwarmLauf): Promise<void> {
  if (o.schwarm !== l) { if (l.timer) { clearInterval(l.timer); l.timer = null; } return; }
  if (l.laeuftSchritt || o.gestoppt) return;
  const beat = beatJetzt(o.kern.uhr as never, Number(process.hrtime.bigint()));
  if (beat === null) return;
  if (o.proTakt() !== 4) { await o.schwarmStopp('taktart_nicht_4_4'); return; }
  // back by more than a bar, or (restored from the file) a boundary further ahead than any swarm plans one
  const zurueck = (l.letzterBeat !== undefined && beat < l.letzterBeat - 4) || (l.nachLaden === true && l.naechsteGrenze - beat > FERN_BEATS);
  l.letzterBeat = beat;
  if (zurueck) verankereNeu(o, l, beat);
  if (l.nachLaden) {
    l.nachLaden = false;
    let n = 0;
    while (l.naechsteGrenze - VORLAUF_BEATS < beat && n++ < 100000) l.naechsteGrenze += l.takte * 4;   // missed boundaries are skipped
    o.schwarmSichern();
  }
  const wiederBeat = l.naechsteGrenze - l.takte * 4 + 4 - VORLAUF_BEATS;
  const faellig = beat > l.naechsteGrenze - VORLAUF_BEATS;
  const nachholen = l.wiederholen !== null && beat > wiederBeat;
  if (l.knopf) {
    if (l.knopf.menge > KNOPF_ZU) l.knopf.nullSeit = null;
    else if (l.knopf.nullSeit === null) l.knopf.nullSeit = beat;
    else if (beat - l.knopf.nullSeit >= RUHE_BEATS) { await o.schwarmStopp('ruhe'); return; }
  }
  const gedreht = l.knopf?.neu === true;
  if (!faellig && !nachholen && !gedreht) return;
  l.laeuftSchritt = true;
  try {
    if (nachholen) await wiederholeVerpasstes(o, l);
    else if (faellig) { if (l.knopf) l.knopf.neu = false; await schrittAusfuehren(o, l); }
    else await schreibeKnopf(o, l);
  } catch (e) {
    o.opt.log?.({ typ: 'schwarm_fehler', fehler: (e as Error).message });
    if (!nachholen && faellig && o.schwarm === l) l.naechsteGrenze += l.takte * 4;   // a failed step must not repeat every 50 ms
  } finally { l.laeuftSchritt = false; }
}

// ---------- POST /schwarm ----------

const lageOder = (o: Oberflaeche, a: http.ServerResponse): void => o.json(a, 200, o.schwarmLage());
const feldFehler = (o: Oberflaeche, a: http.ServerResponse, feld: string, text: string): void => refuse(o, a, 400, 'aktion', `${feld}: ${text}`, { feld });
const stromVon = (x: unknown): number | null => {
  const n = x && typeof x === 'object' ? (x as Record<string, unknown>).strom : x;
  return typeof n === 'number' && (ALLE_STROEME as readonly number[]).includes(n) ? n : null;
};

export async function schwarmAntwort(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  switch (d.aktion) {
    case 'start': return start(this, d, a);
    case 'setze': return setze(this, d, a);
    case 'heim': return heim(this, d, a);
    case 'zurueck': return zurueck(this, d, a);
    case 'stopp': { const war = await this.schwarmStopp('stopp'); return this.json(a, 200, { ok: true, gestoppt: war }); }
    case 'lage': return lageOder(this, a);
    default: return feldFehler(this, a, 'aktion', 'one of start, setze, heim, zurueck, stopp, lage');
  }
}

async function start(o: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  if (o.schwarm) return refuse(o, a, 409, 'schwarm_laeuft', 'a swarm runs: stop it first (aktion stopp), or steer it with setze, heim and zurueck');
  if (o.kiGestoppt) return refuse(o, a, 409, 'ki_gestoppt', GRUND_TEXT.ki_gestoppt);
  if (o.proTakt() !== 4) return refuse(o, a, 409, 'taktart_nicht_4_4', 'the swarm plays 4/4 only: switch the project to 4/4, or play without a swarm');
  const fuehrer = stromVon(d.fuehrer);
  if (fuehrer === null) return feldFehler(o, a, 'fuehrer', `{strom} with one of the stream numbers ${ALLE_STROEME.join(', ')}`);
  const takte = d.takte === undefined ? 4 : d.takte;
  if (!(TAKTE_ERLAUBT as readonly unknown[]).includes(takte)) return feldFehler(o, a, 'takte', '1, 2, 4 or 8');
  if (d.seed !== undefined && !(typeof d.seed === 'number' && Number.isInteger(d.seed))) return feldFehler(o, a, 'seed', 'a whole number');
  if (!Array.isArray(d.stimmen) || d.stimmen.length < 1) return feldFehler(o, a, 'stimmen', 'a list of 1 to 8 voices {name, strom, heim, note? | toene?, dichte?, ferne?, unruhe?, meidet_fuehrer?, tonweite?, tonvorrat?}');
  if (d.stimmen.length > MAX_STIMMEN) return refuse(o, a, 400, 'zu_viele_stimmen', `at most ${MAX_STIMMEN} voices, got ${d.stimmen.length}: merge voices or start with fewer`);
  const eingaben: StimmeEingabe[] = [];
  for (const e of d.stimmen as Record<string, unknown>[]) {
    const s = e && typeof e === 'object' ? stromVon(e.strom) : null;
    if (!e || typeof e !== 'object' || typeof e.name !== 'string' || e.name === '' || typeof e.heim !== 'string' || s === null) {
      return feldFehler(o, a, 'stimmen', `every voice needs name (string), heim (16 characters of x and .) and strom (one of ${ALLE_STROEME.join(', ')})`);
    }
    for (const f of ['dichte', 'ferne', 'unruhe'] as const) if (e[f] !== undefined && !istZahl(e[f])) return feldFehler(o, a, `stimmen.${e.name}.${f}`, 'a number');
    if (e.unruhe !== undefined && !(Number.isInteger(e.unruhe) && (e.unruhe as number) >= 0 && (e.unruhe as number) <= 3)) return feldFehler(o, a, `stimmen.${e.name}.unruhe`, '0 to 3');
    if (e.toene !== undefined && !Array.isArray(e.toene)) return feldFehler(o, a, `stimmen.${e.name}.toene`, 'a list with one tone per home hit');
    if (e.tonweite !== undefined && !(Number.isInteger(e.tonweite) && (e.tonweite as number) >= 0 && (e.tonweite as number) <= 7)) return feldFehler(o, a, `stimmen.${e.name}.tonweite`, 'a whole number from 0 to 7 (scale degrees)');
    if (e.tonvorrat !== undefined && !(Array.isArray(e.tonvorrat) && e.tonvorrat.every((x) => Number.isInteger(x)))) return feldFehler(o, a, `stimmen.${e.name}.tonvorrat`, 'a list of scale degrees (whole numbers)');
    eingaben.push({ name: e.name, strom: s, heim: e.heim, ...(e.note !== undefined ? { note: e.note as string | number } : {}),
      ...(e.toene !== undefined ? { toene: e.toene as (string | number)[] } : {}), ...(e.dichte !== undefined ? { dichte: e.dichte as number } : {}),
      ...(e.ferne !== undefined ? { ferne: e.ferne as number } : {}), ...(e.unruhe !== undefined ? { unruhe: e.unruhe as number } : {}),
      ...(e.meidet_fuehrer !== undefined ? { meidet_fuehrer: e.meidet_fuehrer === true } : {}),
      ...(e.tonweite !== undefined ? { tonweite: e.tonweite as number } : {}), ...(e.tonvorrat !== undefined ? { tonvorrat: e.tonvorrat as number[] } : {}) });
  }
  const stroeme = [...new Set(eingaben.map((e) => e.strom))];
  if (stroeme.length > MAX_STROEME) return refuse(o, a, 400, 'zu_viele_stimmen', `at most ${MAX_STROEME} streams, got ${stroeme.length}: put several voices on one stream`);
  const gleich = stroeme.find((s) => s === fuehrer);
  if (gleich !== undefined) return refuse(o, a, 400, 'strom_ist_fuehrer', `stream ${gleich} is the leader: put the voices on other streams, or name another leader`, { strom: gleich });
  for (const s of stroeme) {
    if (!leseMusterStand(o.musterOrdner(s)).autonom) return refuse(o, a, 409, 'auto_aus', autoAusText(s), { strom: s });
    if (istBkStrom(s) && !o.erzeugerLebt(s)) return refuse(o, a, 409, 'strom_ohne_erzeuger', `no erzeuger process serves stream ${s}; start djk-stroeme first, or use another stream`, { strom: s });
  }
  for (const s of stroeme) {
    if (o.verhaltenRolle(s) !== 'aus') return refuse(o, a, 409, 'strom_hat_verhalten', `stream ${s} has a behaviour role: set its role to aus first (tool verhalten), or use another stream`, { strom: s });
  }
  if (d.tonart !== undefined && typeof d.tonart !== 'string') return refuse(o, a, 400, 'tonart_ungueltig', 'tonart must be text with a root and a mode like "F:minor" or "C:major"');
  const modell = neuerSchwarm(typeof d.seed === 'number' ? d.seed : Math.floor(Math.random() * 2 ** 31), eingaben, d.tonart as string | undefined);
  if ('fehler' in modell) return refuse(o, a, 400, (modell as Abweisung).fehler, (modell as Abweisung).text, (modell as Abweisung).stimme ? { stimme: (modell as Abweisung).stimme } : {});
  if (!o.kern.uhr) return refuse(o, a, 409, 'keine_uhr', 'no clock from the core yet: no bar can be picked');
  const fehlschlag = await starteLauf(o, { modell, takte: takte as Takte, fuehrer });
  if (fehlschlag) return o.json(a, fehlschlag.code, fehlschlag.j);
  lageOder(o, a);
}

/** The checked start of a swarm (the AI's start and the knob): one group write, then the timer runs. Null, or the refusal of the write. */
export async function starteLauf(o: Oberflaeche, anfang: Pick<SchwarmLauf, 'modell' | 'takte' | 'fuehrer' | 'knopf'>): Promise<{ code: number; j: Record<string, unknown> } | null> {
  const lauf: SchwarmLauf = { ...anfang, ankerBeat: 0, naechsteGrenze: 0, verpasst: 0, geschrieben: {}, losgelassen: {}, pausiert: {},
    verlauf: [], fuehrerRaster: null, zurueckZu: null, wiederholen: null, laeuftSchritt: true, timer: null };
  const { modell } = lauf, stroeme = eigene(lauf);
  // reserve the slot at once: a second start during the awaits below is refused
  o.schwarm = lauf;
  const frei = (): void => { if (o.schwarm === lauf) { o.schwarm = null; if (lauf.timer) clearInterval(lauf.timer); } };
  try {
    const u = await umgebungBei(o, lauf, Math.floor(o.abVon('takt') / o.proTakt()) * o.proTakt());
    const maske = knopfRaum(lauf, u, new Set());
    // generation 1 is the home patterns (the model has taken no step yet)
    const noetig = stroeme.map((s) => ({ strom: s, text: renderStrom(modell, s, u.fuehrer, maske), gelesen: leseMusterStand(o.musterOrdner(s)).text }));
    const w = await schreibeGruppe(o, noetig, lauf.knopf?.von);
    if (o.schwarm !== lauf) return { code: 409, j: { fehler: 'kein_schwarm', text: 'the swarm was stopped while it started' } };
    if (istFehler(w)) { frei(); return { code: w.code, j: w.j }; }
    for (const x of noetig) if (w.gelandet.includes(x.strom) || w.ueberholt.includes(x.strom)) lauf.geschrieben[x.strom] = x.text;
    if (w.verpasst.length > 0) { lauf.verpasst += w.verpasst.length; lauf.wiederholen = w.verpasst; }
    lauf.ankerBeat = w.ab_beat;
    lauf.naechsteGrenze = w.ab_beat + lauf.takte * o.proTakt();
    lauf.verlauf.push(schnappschuss(modell));
    lauf.laeuftSchritt = false;
    starteTimer(o, lauf);
    o.schwarmSichern();
    o.opt.log?.({ typ: 'schwarm_start', seed: modell.seed, takte: lauf.takte, fuehrer: lauf.fuehrer, streams: stroeme, ab_beat: w.ab_beat });
    return null;
  } catch (e) {
    frei();
    throw e;
  }
}

function setze(o: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): void {
  const l = o.schwarm;
  if (!l) return refuse(o, a, 409, 'kein_schwarm', 'no swarm runs: start one with aktion start');
  const namen = l.modell.stimmen.map((s) => s.name);
  let stimme: StimmeZustand | undefined;
  if (d.stimme !== undefined) {
    stimme = l.modell.stimmen.find((s) => s.name === d.stimme);
    if (!stimme) return refuse(o, a, 400, 'stimme_unbekannt', `no voice named ${String(d.stimme)}; voices: ${namen.join(', ')}`, { stimmen: namen });
  }
  const unruheOk = (x: unknown): boolean => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 3;
  if (d.dichte !== undefined && !(istZahl(d.dichte) && d.dichte >= 0 && d.dichte <= 16)) return feldFehler(o, a, 'dichte', 'a number from 0 to 16');
  if (d.ferne !== undefined && !(istZahl(d.ferne) && d.ferne >= 0 && d.ferne <= 16)) return feldFehler(o, a, 'ferne', 'a number from 0 to 16');
  if (d.unruhe !== undefined && !unruheOk(d.unruhe)) return feldFehler(o, a, 'unruhe', '0 to 3');
  if (d.tonweite !== undefined && !(Number.isInteger(d.tonweite) && (d.tonweite as number) >= 0 && (d.tonweite as number) <= 7)) return feldFehler(o, a, 'tonweite', 'a whole number from 0 to 7');
  if (d.unruhe_alle !== undefined && !unruheOk(d.unruhe_alle)) return feldFehler(o, a, 'unruhe_alle', '0 to 3');
  if (d.takte !== undefined && !(TAKTE_ERLAUBT as readonly unknown[]).includes(d.takte)) return feldFehler(o, a, 'takte', '1, 2, 4 or 8');
  let fuehrer: number | undefined;
  if (d.fuehrer !== undefined) {
    const s = stromVon(d.fuehrer);
    if (s === null) return feldFehler(o, a, 'fuehrer', `{strom} with one of the stream numbers ${ALLE_STROEME.join(', ')}`);
    if (eigene(l).includes(s)) return refuse(o, a, 400, 'strom_ist_fuehrer', `stream ${s} carries voices of the swarm: name a stream the swarm does not own`, { strom: s });
    fuehrer = s;
  }
  if ((d.dichte !== undefined || d.ferne !== undefined || d.unruhe !== undefined || d.tonweite !== undefined) && !stimme) {
    return feldFehler(o, a, 'stimme', `dichte, ferne, unruhe and tonweite need a voice name (voices: ${namen.join(', ')}); unruhe_alle sets every voice`);
  }
  if (['dichte', 'ferne', 'unruhe', 'tonweite', 'unruhe_alle', 'takte', 'fuehrer'].every((k) => d[k] === undefined)) {
    return feldFehler(o, a, 'setze', 'nothing to set: give dichte, ferne, unruhe or tonweite with stimme, or unruhe_alle, takte or fuehrer');
  }
  if (stimme) {
    if (d.dichte !== undefined) stimme.dichte = d.dichte as number;
    if (d.ferne !== undefined) stimme.ferne = d.ferne as number;
    if (d.unruhe !== undefined) stimme.unruhe = d.unruhe as number;
    if (d.tonweite !== undefined) {
      if ((d.tonweite as number) > 0 && (!l.modell.tonart || !stimme.grad)) {
        return refuse(o, a, 400, 'tonart_ungueltig', l.modell.tonart ? `voice ${stimme.name} has no tones that fit a scale (note names or MIDI numbers): start it with note or toene` : 'this swarm has no tonart: tones wander only when start gave tonart like "F:minor"; stop and start again with it');
      }
      stimme.tonweite = d.tonweite as number;
      if (stimme.grad && stimme.tabuTon === undefined) stimme.tabuTon = [];
    }
  }
  if (d.unruhe_alle !== undefined) for (const s of l.modell.stimmen) s.unruhe = d.unruhe_alle as number;
  if (d.takte !== undefined) l.takte = d.takte as Takte;
  if (fuehrer !== undefined && l.knopf) { l.knopf.autoFuehrer = false; l.knopf.letzterKick = null; }   // a named leader ends the automatic choice
  if (fuehrer !== undefined && fuehrer !== l.fuehrer) { l.fuehrer = fuehrer; l.fuehrerRaster = null; for (const s of l.modell.stimmen) s.profil = null; }
  o.schwarmSichern();
  lageOder(o, a);
}

function heim(o: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): void {
  const l = o.schwarm;
  if (!l) return refuse(o, a, 409, 'kein_schwarm', 'no swarm runs: start one with aktion start');
  if (d.stimmen !== undefined && !(Array.isArray(d.stimmen) && d.stimmen.every((n) => typeof n === 'string'))) return feldFehler(o, a, 'stimmen', 'a list of voice names');
  const r = setzeHeim(l.modell, d.stimmen as string[] | undefined);
  if ('fehler' in r) return refuse(o, a, 400, r.fehler, r.text, { stimmen: l.modell.stimmen.map((s) => s.name) });
  l.modell = r;
  o.schwarmSichern();
  lageOder(o, a);
}

function zurueck(o: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): void {
  const l = o.schwarm;
  if (!l) return refuse(o, a, 409, 'kein_schwarm', 'no swarm runs: start one with aktion start');
  const g = d.generation;
  const gens = l.verlauf.map((v) => v.generation);
  if (!(typeof g === 'number' && gens.includes(g))) {
    return refuse(o, a, 400, 'generation_unbekannt', `generation ${String(g)} is not kept; kept: ${gens.length ? `${gens[0]} to ${gens[gens.length - 1]}` : 'none'}`, { verlauf: gens });
  }
  l.zurueckZu = g;
  o.schwarmSichern();
  lageOder(o, a);
}
