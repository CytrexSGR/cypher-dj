// Channel behaviour, task T2a: the runner in the page server. Per stream a role (aus, anker, folgt, frei), one global kopplung knob, one main switch.
// A 50 ms timer (like the swarm) starts one bar step in the last bar before a boundary: it moves the phases (verhalten_model.ts), renders the base
// pattern of every active stream with its offset (`(<base>).late(<cycles>)`) and writes the changed ones with ONE group write, marked
// `schreiber: "verhalten"` in strom1.von.json. A stream's base pattern is the last text written by anyone but the layer.
// State file <wirtBasis>/verhalten.json (atomic) keeps settings and phases across a restart; unlike the swarm it stays when the layer is off.
// Methods of Oberflaeche (installed by the table in server.ts under VH).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { schreibeAtomar } from '../../atomar.ts';
import { GRUND_TEXT } from '../../http/reasons.ts';
import { ALLE_STROEME } from '../../../contract/streams.ts';
import { PULT_ALIAS_STROEME } from '../../../contract/pult.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import type { Oberflaeche } from '../../server.ts';
import { istHuelle, neuerStrom, rideKnob, schrittTakt, umhuelle, type Rolle, type StromVerhalten, type VerhaltenZustand } from '../../verhalten_model.ts';
import { zielZuSetze } from '../../verhalten/targets.ts';
import { pruefeAlle, strudelGruppe } from './strudel_group.ts';
import { beatJetzt } from './strudel_group_bar.ts';

// As schwarm.ts: the step starts in the last bar before the boundary; the group write picks the bar line itself. Do not raise above one bar.
export const VORLAUF_BEATS = 4;
const TICK_MS = 50;
const FERN_BEATS = 32;   // a stored boundary is at most a few beats ahead of the clock it was made on
const DATEI = 'verhalten.json';
const SICHERN_MS = 250;
const ROLLEN: readonly Rolle[] = ['aus', 'anker', 'folgt', 'frei'];

type Pause = 'auto_aus' | 'nicht_umhuellbar' | 'kein_muster';
type Quelle = 'andreas' | 'cypher';
/** `von` is the source of whoever wrote the base: the write-back runs under it (owner amendment, plan decision 6). */
export type StromLauf = { basis: string; pausiert: Pause | null; von: Quelle };
export type VerhaltenStand = {
  an: boolean; modell: VerhaltenZustand; stroeme: Record<number, StromLauf>;
  ritt: { von: number; ziel: number; takte: number; schon: number } | null; naechsteGrenze: number | null;
  verpasst: number; laeuftSchritt: boolean; schrittLauf?: Promise<void> | null; timer: ReturnType<typeof setInterval> | null; nachLaden?: boolean; letzterBeat?: number;
  /** Knob values save at most every SICHERN_MS: time of the last save and the timer of the trailing save. */
  sichernZeit?: number; sichernTimer?: ReturnType<typeof setTimeout> | null;
};
type Fang = ReturnType<Oberflaeche['innenAntwort']>;
type Antwort = { code: number; j: Record<string, unknown> };

export function leererStand(): VerhaltenStand {
  return { an: false, modell: { seed: Math.floor(Math.random() * 2 ** 31), takt: 0, kopplung: 1, stroeme: [] }, stroeme: {}, ritt: null,
    naechsteGrenze: null, verpasst: 0, laeuftSchritt: false, timer: null };
}

const istZahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const eins = (x: unknown): x is number => istZahl(x) && x >= 0 && x <= 1;
const fehler = (code: number, f: string, text: string, extra: Record<string, unknown> = {}): Antwort => ({ code, j: { fehler: f, text, ...extra } });
const feld = (f: string, text: string): Antwort => fehler(400, 'aktion', `${f}: ${text}`, { feld: f });
// The page builds without strictNullChecks, where `if (x.ok) ... else` does not narrow the else branch: this guard does.
type SchreibFehler = { ok: false; code: number; j: Record<string, unknown> };
type Schreibe = { ok: true; ab_beat: number; verpasst: number[]; gelandet: number[] } | SchreibFehler;
const istFehler = (w: Schreibe): w is SchreibFehler => w.ok === false;
const eintrag = (v: VerhaltenStand, strom: number): StromVerhalten | undefined => v.modell.stroeme.find((s) => s.strom === strom);
const aktivEintrag = (s: StromVerhalten): boolean => s.rolle !== 'aus' && s.an;
const quelleVon = (x: unknown): Quelle => (x === 'cypher' ? 'cypher' : 'andreas');
const leer = (t: string): boolean => t.trim() === '' || t.trim() === 'silence';

// ---------- state file ----------

export function verhaltenSichern(this: Oberflaeche): void {
  const v = this.verhalten;
  try {
    const stroeme: Record<number, unknown> = {};
    for (const s of v.modell.stroeme) {
      const l = v.stroeme[s.strom];
      stroeme[s.strom] = { rolle: s.rolle, eigensinn: s.eigensinn, an: s.an, phase: s.phase, stufe: s.stufe, mikro: s.mikro,
        basis: l?.basis ?? '', von: l?.von ?? 'andreas', pausiert: l?.pausiert ?? null };
    }
    schreibeAtomar(path.join(this.wirtBasis(), DATEI), JSON.stringify({ version: 1, an: v.an, seed: v.modell.seed, takt: v.modell.takt,
      kopplung: v.modell.kopplung, ritt: v.ritt, naechste_grenze_beat: v.naechsteGrenze, verpasst: v.verpasst, stroeme }), { endung: 'neu' });
  } catch (e) { this.opt.log?.({ typ: 'verhalten_sichern_fehler', fehler: (e as Error).message }); }
}

export function verhaltenLaden(this: Oberflaeche): void {
  let d: Record<string, any>;
  try { d = JSON.parse(fs.readFileSync(path.join(this.wirtBasis(), DATEI), 'utf8')); } catch { return; }
  const ok = d && d.version === 1 && typeof d.an === 'boolean' && istZahl(d.seed) && istZahl(d.takt) && eins(d.kopplung)
    && d.stroeme && typeof d.stroeme === 'object' && Object.entries(d.stroeme).every(([k, s]: [string, any]) => (ALLE_STROEME as readonly number[]).includes(Number(k))
      && s && ROLLEN.includes(s.rolle) && eins(s.eigensinn) && typeof s.an === 'boolean' && istZahl(s.phase) && Number.isInteger(s.stufe) && istZahl(s.mikro) && typeof s.basis === 'string');
  if (!ok) { this.opt.log?.({ typ: 'verhalten_laden_fehler', text: 'verhalten.json is not usable; ignored' }); return; }
  const v = leererStand();
  v.modell = { seed: d.seed, takt: d.takt, kopplung: d.kopplung, stroeme: [] };
  for (const [k, s] of Object.entries(d.stroeme) as [string, any][]) {
    const strom = Number(k);
    v.modell.stroeme.push({ strom, rolle: s.rolle, eigensinn: s.eigensinn, an: s.an, phase: s.phase, stufe: s.stufe, mikro: s.mikro });
    if (s.rolle !== 'aus') {
      v.stroeme[strom] = { basis: s.basis, von: quelleVon(s.von), pausiert: s.pausiert === 'nicht_umhuellbar' || s.pausiert === 'kein_muster' ? s.pausiert : null };
    }
  }
  v.an = d.an;
  v.verpasst = istZahl(d.verpasst) ? d.verpasst : 0;
  v.ritt = d.ritt && istZahl(d.ritt.von) && istZahl(d.ritt.ziel) && istZahl(d.ritt.takte) && istZahl(d.ritt.schon) ? d.ritt : null;
  v.naechsteGrenze = istZahl(d.naechste_grenze_beat) ? d.naechste_grenze_beat : null;
  v.nachLaden = true;
  this.verhalten = v;
  timerAbgleich(this);
  this.opt.log?.({ typ: 'verhalten_geladen', an: v.an, takt: v.modell.takt });
}

export function verhaltenRolle(this: Oberflaeche, strom: number): Rolle {
  return eintrag(this.verhalten, strom)?.rolle ?? 'aus';
}

/** Page push (area `verhalten`): the same body as GET /verhalten. */
function schiebe(o: Oberflaeche): void {
  try { o.verteile({ a: 'verhalten', f: o.verhaltenLage() } as never); } catch (e) { o.opt.log?.({ typ: 'verhalten_push_fehler', fehler: (e as Error).message }); }
}
/** What the page shows apart from the bar counter: a push after a bar step only when one of these changed. */
function sicht(v: VerhaltenStand): string {
  const ritt = v.ritt ? [v.ritt.ziel, v.ritt.takte - v.ritt.schon] : null;   // the countdown too: while a ride holds its target nothing else moves
  return JSON.stringify([v.an, v.modell.kopplung, ritt, [...v.modell.stroeme].sort((a, b) => a.strom - b.strom).map((s) => [s.strom, s.rolle, s.an, s.stufe, s.mikro, v.stroeme[s.strom]?.pausiert ?? null])]);
}
/** At most one save per SICHERN_MS for a stream of knob values; the last value always lands (trailing save). */
function sichernGedrosselt(o: Oberflaeche): void {
  const v = o.verhalten;
  const jetzt = Date.now();
  if (v.sichernZeit === undefined || jetzt - v.sichernZeit >= SICHERN_MS) {
    if (v.sichernTimer) { clearTimeout(v.sichernTimer); v.sichernTimer = null; }
    v.sichernZeit = jetzt;
    o.verhaltenSichern();
    return;
  }
  if (v.sichernTimer) return;
  v.sichernTimer = setTimeout(() => { v.sichernTimer = null; v.sichernZeit = Date.now(); if (o.verhalten === v) o.verhaltenSichern(); }, SICHERN_MS - (jetzt - v.sichernZeit));
  v.sichernTimer.unref();
}

// ---------- answers ----------

export function verhaltenLage(this: Oberflaeche): Record<string, unknown> {
  const v = this.verhalten;
  const beat = beatJetzt(this.kern.uhr as never, Number(process.hrtime.bigint()));
  const aktiv = v.an && v.timer !== null;
  const stroeme = [...v.modell.stroeme].sort((a, b) => a.strom - b.strom).map((s) => {
    const l = v.stroeme[s.strom];
    let zustand: string;
    if (s.rolle === 'aus' || !s.an || !v.an) zustand = 'aus';
    else if (l?.pausiert) zustand = 'pausiert';
    else if (s.rolle === 'anker') zustand = 'anker';
    else if (s.rolle === 'folgt' && s.stufe === 0 && s.mikro === 0 && v.modell.kopplung > 0) zustand = 'gekoppelt';
    else zustand = 'laeuft';
    return { strom: s.strom, rolle: s.rolle, eigensinn: s.eigensinn, an: s.an, stufe: s.stufe, mikro: s.mikro, zustand,
      ...(zustand === 'pausiert' ? { grund: l.pausiert } : {}), basis: l?.basis ?? '' };
  });
  return { an: v.an, kopplung: v.modell.kopplung, ritt: v.ritt ? { ziel: v.ritt.ziel, takte_rest: Math.max(0, v.ritt.takte - v.ritt.schon) } : null,
    seed: v.modell.seed, takt: v.modell.takt,
    naechste_in_takten: !aktiv || beat === null || v.naechsteGrenze === null ? null : Math.max(0, Math.ceil((v.naechsteGrenze - beat) / this.proTakt() - 1e-9)),
    stroeme };
}

export async function verhaltenAntwort(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  switch (d.aktion) {
    case 'setze': { const r = await this.verhaltenSetze(d); return this.json(a, r.code, r.j); }
    case 'stopp': {
      if (d.basis_zurueck !== undefined && typeof d.basis_zurueck !== 'boolean') { const r = feld('basis_zurueck', 'true or false'); return this.json(a, r.code, r.j); }
      await warteSchritt(this.verhalten);
      const war = await this.verhaltenStopp('stopp', d.basis_zurueck !== false);
      return this.json(a, 200, { ok: true, gestoppt: war });
    }
    case 'ritt': {
      if (!eins(d.ziel)) { const r = feld('ziel', 'a number from 0 to 1'); return this.json(a, r.code, r.j); }
      if (!(istZahl(d.takte) && Number.isInteger(d.takte) && d.takte >= 1 && d.takte <= 64)) { const r = feld('takte', 'a whole number of bars from 1 to 64'); return this.json(a, r.code, r.j); }
      const v = this.verhalten;
      v.ritt = { von: v.modell.kopplung, ziel: d.ziel, takte: d.takte, schon: 0 };
      this.verhaltenSichern();
      schiebe(this);
      return this.json(a, 200, this.verhaltenLage());
    }
    case 'lage': return this.json(a, 200, this.verhaltenLage());
    default: { const r = feld('aktion', 'one of setze, ritt, stopp, lage'); return this.json(a, r.code, r.j); }
  }
}

// ---------- base patterns ----------

/** The base of a stream from its file, or `null` when the file stays as it is (ours, or the base unchanged). Checks the wrapper once;
 * `'later'`: the check did not finish (time limit, no child), which says nothing about the pattern. */
type NeueBasis = { basis: string; von: Quelle; pausiert: Pause | null };
async function liesBasis(o: Oberflaeche, strom: number, alt: StromLauf | undefined): Promise<NeueBasis | null | 'ungueltig' | 'later'> {
  const stand = leseMusterStand(o.musterOrdner(strom));
  const text: string = stand.text;
  if (alt) {
    if (stand.schreiber === 'verhalten') return null;
    if (text.trim() === alt.basis.trim() || istHuelle(text, alt.basis)) return null;
  }
  const von = quelleVon(stand.von);
  if (leer(text)) return { basis: text, von, pausiert: 'kein_muster' };
  const r = await pruefeAlle.call(o, [{ strom, text: umhuelle(text, { stufe: 1, mikro: 0 }), bezeichnung: null }]);
  if ('code' in r) return r.vorlaeufig ? 'later' : 'ungueltig';
  return { basis: text, von, pausiert: null };
}

// ---------- writes ----------

// `gelesen`: the pattern the new text was derived from; a stream that got another one meanwhile (a PLAY) is left alone and counts neither way
type Auftrag = { strom: number; text: string; gelesen: string };
async function schreibeGruppe(o: Oberflaeche, liste: Auftrag[], quelle: Quelle, marke: boolean): Promise<Schreibe> {
  const fang: Fang = o.innenAntwort();
  await o.qs.run(quelle, () => strudelGruppe.call(o, { muster: liste.map((x) => ({ strom: x.strom, text: x.text })), ...(marke ? { schreiber: 'verhalten' } : {}) },
    fang as unknown as http.ServerResponse, new Map(liste.map((x) => [x.strom, x.gelesen])), true, !marke));   // the layer only shifts the pattern; without the marker it is the write-back
  const j = fang.j();
  if (fang.code !== 200) return { ok: false, code: fang.code, j };
  const stroeme = Array.isArray(j.stroeme) ? j.stroeme as Record<string, unknown>[] : [];
  const stand = (strom: number): unknown => { const s = stroeme.find((x) => x.strom === strom); return s ? s.verpasst : 'keine_antwort'; };
  const verpasst = liste.filter((x) => stand(x.strom) !== undefined && stand(x.strom) !== 'ueberschrieben').map((x) => x.strom);
  return { ok: true, ab_beat: Number(j.ab_beat), verpasst, gelandet: liste.filter((x) => stand(x.strom) === undefined).map((x) => x.strom) };
}

/** Writes the bases back once: the streams of `liste` whose stand carries the marker, without it, under the source of whoever wrote the base (decision 6).
 * One group write per source. It restores what stood there, so Stop Cypher and AUTO off do not hold it. Errors are logged, never thrown. */
async function basisZurueck(o: Oberflaeche, liste: number[]): Promise<void> {
  const nachQuelle = new Map<Quelle, Auftrag[]>();
  for (const strom of liste) {
    const l = o.verhalten.stroeme[strom];
    if (!l || l.basis.trim() === '') continue;
    const stand = leseMusterStand(o.musterOrdner(strom));
    if (stand.schreiber !== 'verhalten') continue;
    nachQuelle.set(l.von, [...(nachQuelle.get(l.von) ?? []), { strom, text: l.basis, gelesen: stand.text }]);
  }
  for (const [quelle, texte] of nachQuelle) {
    try {
      const w = await schreibeGruppe(o, texte, quelle, false);
      if (istFehler(w)) o.opt.log?.({ typ: 'verhalten_zurueck_fehler', code: w.code, antwort: w.j });
    } catch (e) { o.opt.log?.({ typ: 'verhalten_zurueck_fehler', fehler: (e as Error).message }); }
  }
}

// ---------- stop ----------

export async function verhaltenStopp(this: Oberflaeche, grund: string, zurueck: boolean): Promise<boolean> {
  const v = this.verhalten;
  const war = v.an;
  if (v.timer) { clearInterval(v.timer); v.timer = null; }
  v.an = false;
  v.naechsteGrenze = null;
  v.ritt = null;
  if (zurueck) await basisZurueck(this, v.modell.stroeme.map((s) => s.strom));
  this.verhaltenSichern();
  schiebe(this);
  this.opt.log?.({ typ: 'verhalten_stopp', grund, war_an: war });
  return war;
}

// ---------- timer ----------

const laeuftWas = (v: VerhaltenStand): boolean => v.an && v.modell.stroeme.some(aktivEintrag);

/** Starts the timer when the layer is on and a stream takes part, clears it otherwise. */
function timerAbgleich(o: Oberflaeche): void {
  const v = o.verhalten;
  if (!laeuftWas(v)) { if (v.timer) { clearInterval(v.timer); v.timer = null; } v.naechsteGrenze = null; return; }
  if (v.timer) return;
  if (v.naechsteGrenze === null) {
    const beat = beatJetzt(o.kern.uhr as never, Number(process.hrtime.bigint()));
    if (beat !== null) v.naechsteGrenze = Math.ceil((beat + VORLAUF_BEATS) / 4) * 4;
  }
  v.timer = setInterval(() => { void tick(o, v); }, TICK_MS);
  v.timer.unref();
}

async function tick(o: Oberflaeche, v: VerhaltenStand): Promise<void> {
  if (o.verhalten !== v) { if (v.timer) { clearInterval(v.timer); v.timer = null; } return; }
  if (v.laeuftSchritt || o.gestoppt) return;
  const beat = beatJetzt(o.kern.uhr as never, Number(process.hrtime.bigint()));
  if (beat === null) return;
  if (o.proTakt() !== 4) { await o.verhaltenStopp('taktart_nicht_4_4', true); return; }
  if (v.naechsteGrenze === null) { v.naechsteGrenze = Math.ceil((beat + VORLAUF_BEATS) / 4) * 4; return; }
  // The core clock only falls back when it began again. The stored boundary then lies far ahead, so it is anchored on the new clock.
  const zurueck = (v.letzterBeat !== undefined && beat < v.letzterBeat - 4) || (v.nachLaden === true && v.naechsteGrenze - beat > FERN_BEATS);
  v.letzterBeat = beat;
  if (zurueck) {
    v.naechsteGrenze = Math.ceil((beat + VORLAUF_BEATS) / 4) * 4;
    o.verhaltenSichern();
    o.opt.log?.({ typ: 'verhalten_neu_verankert', grenze_beat: v.naechsteGrenze });
  }
  if (v.nachLaden) {
    v.nachLaden = false;
    let n = 0;
    while (v.naechsteGrenze - VORLAUF_BEATS < beat && n++ < 100000) v.naechsteGrenze += 4;   // missed boundaries are skipped
    o.verhaltenSichern();
  }
  if (!(beat > v.naechsteGrenze - VORLAUF_BEATS)) return;
  v.laeuftSchritt = true;
  const lauf = (async () => {
    try { await schritt(o, v); }
    catch (e) {
      o.opt.log?.({ typ: 'verhalten_fehler', fehler: (e as Error).message });
      if (o.verhalten === v && v.naechsteGrenze !== null) v.naechsteGrenze += 4;   // a failed step must not repeat every 50 ms
    } finally { v.laeuftSchritt = false; v.schrittLauf = null; }
  })();
  v.schrittLauf = lauf;
  await lauf;
}

/** Waits for a step in flight, so a switch or a stop from outside never lands between its read and its write (CI 725: a step wrote its wrapper after the base was written back). Never call it from inside a step. */
export async function warteSchritt(v: VerhaltenStand): Promise<void> {
  if (v.schrittLauf) await v.schrittLauf;
}

async function schritt(o: Oberflaeche, v: VerhaltenStand): Promise<void> {
  const t0 = Date.now();
  const grenze = v.naechsteGrenze as number;
  const vorSicht = sicht(v);
  // (1) AUTO and foreign writes, per stream that takes part (the awaits come first, the model moves without an await in between)
  const gelesen = new Map<number, string>();   // the pattern each base was taken from
  const unchecked = new Set<number>();   // a new pattern whose check did not finish: not written this bar, asked again on the next
  for (const s of v.modell.stroeme.filter(aktivEintrag)) {
    const l = v.stroeme[s.strom];
    if (!l) continue;
    const stand = leseMusterStand(o.musterOrdner(s.strom));
    gelesen.set(s.strom, stand.text);
    const neu = await liesBasis(o, s.strom, l);
    if (o.verhalten !== v) return;
    if (neu === 'later') unchecked.add(s.strom);
    else if (neu === 'ungueltig') { l.basis = stand.text; l.von = quelleVon(stand.von); l.pausiert = 'nicht_umhuellbar'; }
    else if (neu) { l.basis = neu.basis; l.von = neu.von; l.pausiert = neu.pausiert; }
    if (stand.autonom === false) l.pausiert = 'auto_aus';
    else if (l.pausiert === 'auto_aus') l.pausiert = null;
  }
  // (1b) the ride: kopplung moves one bar step towards the target (rideKnob says how far); the ride ends after its last bar
  if (v.ritt) {
    v.ritt.schon++;
    v.modell = { ...v.modell, kopplung: rideKnob(v.ritt.von, v.ritt.ziel, v.ritt.takte, v.ritt.schon) };
    if (v.ritt.schon >= v.ritt.takte) v.ritt = null;
  }
  // (2) the model step over the streams that are not paused
  const aktiv = new Set(v.modell.stroeme.filter((s) => aktivEintrag(s) && v.stroeme[s.strom] && !v.stroeme[s.strom].pausiert).map((s) => s.strom));
  v.modell = schrittTakt(v.modell, aktiv);
  // (3) the texts that differ from the files
  const noetig: Auftrag[] = [];
  for (const s of v.modell.stroeme) {
    if (!aktiv.has(s.strom) || !s.an || unchecked.has(s.strom)) continue;
    const text = umhuelle(v.stroeme[s.strom].basis, s);
    if (leseMusterStand(o.musterOrdner(s.strom)).text.trim() !== text) noetig.push({ strom: s.strom, text, gelesen: gelesen.get(s.strom) });
  }
  // (4) one group write, as Cypher (AUTO off and Stop Cypher hold it)
  let abBeat: number | null = null;
  if (noetig.length > 0) {
    const w = await schreibeGruppe(o, noetig, 'cypher', true);
    if (o.verhalten !== v) return;
    if (!istFehler(w)) {
      abBeat = w.ab_beat;
      v.verpasst += w.verpasst.length;
      if (w.verpasst.length === 0 && abBeat > grenze) v.verpasst += 1;   // landed, but a bar late
    } else {
      v.verpasst += 1;
      o.opt.log?.({ typ: 'verhalten_schreibfehler', code: w.code, antwort: w.j });
      if (w.code === 409 && w.j.fehler === 'auto_aus' && typeof w.j.strom === 'number' && v.stroeme[w.j.strom]) v.stroeme[w.j.strom].pausiert = 'auto_aus';
      if (w.code === 409 && w.j.fehler === 'ki_gestoppt') { await o.verhaltenStopp('ki_gestoppt', true); return; }
    }
  }
  // (5)
  if (v.naechsteGrenze !== null) v.naechsteGrenze += 4;
  o.verhaltenSichern();
  if (sicht(v) !== vorSicht) schiebe(o);
  o.opt.log?.({ typ: 'verhalten_schritt', takt: v.modell.takt, dauer_ms: Date.now() - t0, grenze_beat: grenze, ab_beat: abBeat, geschrieben: noetig.map((x) => x.strom) });
}

// ---------- setze ----------

type Eingabe = { strom: number; rolle?: Rolle; eigensinn?: number; an?: boolean };

/** The route's `setze` (also the entry of the page targets of task T2b): validation, guards, bases, then apply. */
export async function verhaltenSetze(this: Oberflaeche, d: Record<string, unknown>, gedrosselt = false): Promise<Antwort> {
  const o = this;
  const v = o.verhalten;
  await warteSchritt(v);
  // --- validation
  const strom = (x: unknown): number | null => (typeof x === 'number' && (ALLE_STROEME as readonly number[]).includes(x) ? x : null);
  const eingaben: Eingabe[] = [];
  const roh: Record<string, unknown>[] = [];
  if (d.strom !== undefined && d.stroeme !== undefined) return feld('stroeme', 'give strom or stroeme, not both');
  if (d.stroeme !== undefined) {
    if (!Array.isArray(d.stroeme) || d.stroeme.length < 1 || d.stroeme.length > PULT_ALIAS_STROEME.length) return feld('stroeme', `a list of 1 to ${PULT_ALIAS_STROEME.length} entries {strom, rolle?, eigensinn?, an?}`);
    for (const e of d.stroeme) roh.push(e && typeof e === 'object' ? e as Record<string, unknown> : {});
  } else if (d.strom !== undefined) roh.push({ strom: d.strom, rolle: d.rolle, eigensinn: d.eigensinn, an: d.an });
  else for (const f of ['rolle', 'eigensinn']) if (d[f] !== undefined) return feld(f, 'needs strom (or use stroeme)');
  const hauptAn = d.strom === undefined ? d.an : undefined;   // `an` next to `strom` is that stream's switch; without `strom` it is the main switch
  for (const e of roh) {
    const s = strom(e.strom);
    if (s === null) return feld('strom', `one of the stream numbers ${ALLE_STROEME.join(', ')}`);
    if (eingaben.some((x) => x.strom === s)) return feld('stroeme', `stream ${s} appears twice`);
    if (e.rolle !== undefined && !ROLLEN.includes(e.rolle as Rolle)) return feld('rolle', 'one of aus, anker, folgt, frei');
    if (e.eigensinn !== undefined && !eins(e.eigensinn)) return feld('eigensinn', 'a number from 0 to 1');
    if (e.an !== undefined && typeof e.an !== 'boolean') return feld('an', 'true or false');
    eingaben.push({ strom: s, ...(e.rolle !== undefined ? { rolle: e.rolle as Rolle } : {}), ...(e.eigensinn !== undefined ? { eigensinn: e.eigensinn as number } : {}),
      ...(e.an !== undefined ? { an: e.an as boolean } : {}) });
  }
  if (d.kopplung !== undefined && !eins(d.kopplung)) return feld('kopplung', 'a number from 0 to 1');
  if (d.seed !== undefined && !(typeof d.seed === 'number' && Number.isInteger(d.seed))) return feld('seed', 'a whole number');
  if (hauptAn !== undefined && typeof hauptAn !== 'boolean') return feld('an', 'true or false');
  if (eingaben.length === 0 && d.kopplung === undefined && d.seed === undefined && hauptAn === undefined) {
    return feld('setze', 'nothing to set: give strom or stroeme with rolle, eigensinn or an, or kopplung, seed, an');
  }
  // --- the state after the call, as far as the guards need it
  const danach = (s: number): { rolle: Rolle; an: boolean } => {
    const e = eingaben.find((x) => x.strom === s);
    const alt = eintrag(v, s);
    return { rolle: e?.rolle ?? alt?.rolle ?? 'aus', an: e?.an ?? alt?.an ?? true };
  };
  const hauptDanach = hauptAn ?? v.an;
  // --- guards
  const schwarmStroeme = o.schwarm ? new Set(o.schwarm.modell.stimmen.map((s) => s.strom)) : new Set<number>();
  for (const e of eingaben) {
    if (e.rolle !== undefined && e.rolle !== 'aus' && schwarmStroeme.has(e.strom)) {
      return fehler(409, 'strom_im_schwarm', `stream ${e.strom} carries voices of the swarm: stop the swarm (tool schwarm, aktion stopp) or pick another stream`, { strom: e.strom });
    }
  }
  const schaltetEin = hauptAn === true && !v.an
    || (hauptDanach && eingaben.some((e) => { const n = danach(e.strom), alt = eintrag(v, e.strom); return n.rolle !== 'aus' && n.an && !(alt && alt.rolle !== 'aus' && alt.an); }));
  if (schaltetEin || hauptAn === true) {
    if (o.kiGestoppt) return fehler(409, 'ki_gestoppt', `${GRUND_TEXT.ki_gestoppt} The layer writes as Cypher: turn it on again after Stop Cypher is released.`);
    if (o.proTakt() !== 4) return fehler(409, 'taktart_nicht_4_4', 'the behaviour layer plays 4/4 only: switch the project to 4/4, or play without the layer');
  }
  // --- bases: every stream that gets a role other than aus (and has none yet, or a foreign text) is read and checked once; a refusal changes nothing
  const basen = new Map<number, NeueBasis>();
  for (const e of eingaben) {
    if (danach(e.strom).rolle === 'aus') continue;
    const neu = await liesBasis(o, e.strom, v.stroeme[e.strom]);
    if (neu === 'ungueltig') {
      return fehler(400, 'nicht_umhuellbar', `stream ${e.strom}: write the pattern as one expression so that it can be shifted (several statements or $: lines cannot be wrapped)`, { strom: e.strom });
    }
    if (neu === 'later') return fehler(503, 'check_unfinished', `stream ${e.strom}: the check of the pattern did not finish: nothing was changed, try again`, { strom: e.strom });
    if (neu) basen.set(e.strom, neu);
  }
  // --- apply
  if (d.seed !== undefined) v.modell = { ...v.modell, seed: d.seed as number };
  if (d.kopplung !== undefined) { v.modell = { ...v.modell, kopplung: d.kopplung as number }; v.ritt = null; }
  const zurueck: number[] = [];
  for (const e of eingaben) {
    let s = eintrag(v, e.strom);
    if (!s) { s = neuerStrom(e.strom); v.modell = { ...v.modell, stroeme: [...v.modell.stroeme, s] }; }
    const vorher = { rolle: s.rolle, an: s.an };
    if (e.eigensinn !== undefined) s.eigensinn = e.eigensinn;
    if (e.rolle !== undefined) s.rolle = e.rolle;
    if (e.an !== undefined) s.an = e.an;
    if (s.rolle === 'anker' && vorher.rolle !== 'anker') { s.phase = 0; s.stufe = 0; s.mikro = 0; }   // an anchor stands at zero: the next bar writes the bare base
    const nb = basen.get(e.strom);
    if (s.rolle !== 'aus') {
      if (nb) v.stroeme[e.strom] = nb;
      else if (!v.stroeme[e.strom]) {   // role given again with the file unchanged: keep the base the file shows
        const stand = leseMusterStand(o.musterOrdner(e.strom));
        v.stroeme[e.strom] = { basis: stand.text, von: quelleVon(stand.von), pausiert: leer(stand.text) ? 'kein_muster' : null };
      }
    }
    // off for this stream (role aus, or the switch): the base goes back once, role, knobs and phase stay (a role aus drops the phase)
    if ((s.rolle === 'aus' && vorher.rolle !== 'aus') || (!s.an && vorher.an && s.rolle !== 'aus')) zurueck.push(e.strom);
  }
  if (zurueck.length > 0) await basisZurueck(o, zurueck);
  for (const e of eingaben) {
    const s = eintrag(v, e.strom);
    if (s && s.rolle === 'aus') { s.phase = 0; s.stufe = 0; s.mikro = 0; delete v.stroeme[e.strom]; }
  }
  if (hauptAn === false) await o.verhaltenStopp('aus', true);
  else if (hauptAn === true && !v.an) { v.an = true; v.naechsteGrenze = null; }
  else if (hauptAn === true) v.an = true;
  timerAbgleich(o);
  if (gedrosselt) sichernGedrosselt(o); else o.verhaltenSichern();
  schiebe(o);
  o.opt.log?.({ typ: 'verhalten_setze', an: v.an, strom: eingaben.map((e) => e.strom) });
  return { code: 200, j: o.verhaltenLage() };
}

// ---------- page targets (controller knobs and switches, `modul/strudel/...`) ----------

/** A learned target reaches the layer: turned into a `setze` or `stopp` body (verhalten/targets.ts) and run as the human (`andreas`), not awaited.
 * Returns false when the target means nothing; a guard that refuses later is logged. Knob values save at most every 250 ms. */
export function verhaltenGreife(this: Oberflaeche, ziel: string, wert: number): boolean {
  const body = zielZuSetze(ziel, wert, this.verhaltenLage());
  if (!body) return false;
  const knopf = body.aktion === 'setze' && (body.kopplung !== undefined || body.eigensinn !== undefined) && body.rolle === undefined && body.an === undefined;
  void this.qs.run('andreas', async () => {
    if (body.aktion === 'stopp') { await warteSchritt(this.verhalten); await this.verhaltenStopp('ziel', true); return; }
    const r = await this.verhaltenSetze(body, knopf);
    if (r.code !== 200) this.opt.log?.({ typ: 'verhalten_ziel_abgelehnt', ziel, code: r.code, antwort: r.j });
  }).catch((e: unknown) => this.opt.log?.({ typ: 'verhalten_ziel_fehler', ziel, fehler: (e as Error)?.message ?? String(e) }));
  return true;
}
