// The machine moves of running automation tracks (SpurLauf.maschine: what is still to do). A launch goes to the core LAUNCH_LEAD_BEATS before its bar
// with that bar as ab_beat, so the core runs it on the one; a knob move is stepped from here and begins at its bar (the core has no timed knob write).
// Plain functions, called with `this` = the page server. Sent through the same area as POST /maschine/start and /maschine/live.
import type { Oberflaeche } from '../../server.ts';
import type { SpurLauf } from '../../server_kopf.ts';
import { MACHINE_KNOB, machineValueAt, type MachineKnob, type MachinePlan, type MachineSent, type MachineStart } from '../../track_machine.ts';
import { ProjFehler } from '../proj/session.ts';
import { maschineAm } from '../live/machine_am.ts';
import type { MStand } from '../live/machine.ts';
import type { PlatzNr } from '../live/machine_arg.ts';
import { replacedList, type Pending, type Replaced } from '../live/machine_launch.ts';
import type { Liegen } from './liegen.ts';

/** How far ahead of its bar a launch is handed to the core. */
export const LAUNCH_LEAD_BEATS = 2;
/** A knob value goes out this far behind its beat: a launch on the same bar brings its kit, which would undo a value that arrived before it. */
const KNOB_AFTER_BEATS = 0.05;
const TICK_MS = 20, SEND_MS = 33, EPS = 1e-6;

type Flight = { flying?: boolean; sent?: number; at?: number };
const flights = new WeakMap<MachineKnob, Flight>();
const knobKey = (m: { platz: number; einheit: number; param: string }) => `${m.platz}/${m.einheit}/${m.param}`;

export function machineBeat(this: Oberflaeche): number | null {
  return this.maschine?.beatNow() ?? (this.kern.uhr as unknown as { beat: number } | null)?.beat ?? null;
}

function drop(l: SpurLauf, m: MachinePlan): void { l.maschine = (l.maschine ?? []).filter((x) => x !== m); }
/** Whether a planned start reaches this unit. */
const reaches = (m: MachineStart, n: number): boolean => (m.einheit === undefined || m.einheit === n) && !m.ohne?.includes(n);

function refused(this: Oberflaeche, name: string, l: SpurLauf, m: MachinePlan, grund: string): void {
  drop(l, m);
  (l.maschineFehler ??= []).push({ teil: m.teil, pfad: l.fahrten[m.teil]?.ziel ?? `maschine/${m.platz}`, status: 6, grund });
  this.opt.log?.({ typ: 'spur_maschine_abgelehnt', name, ziel: l.fahrten[m.teil]?.ziel, grund });
}
const grundVon = (e: unknown): string => (e instanceof ProjFehler ? e.fehler : e instanceof Error ? e.message : String(e));

type Values = Record<string, number>;

/** The knobs the kit of pattern `muster` carries on a unit (none on a perform machine). */
function kitOf(o: Oberflaeche, platz: number, einheit: number, muster: number | null): Values {
  const e = maschineAm(o.proj.zugang.offen()?.projekt, platz as PlatzNr);
  return (muster && e && !e.m.perform ? e.spuren[einheit - 1]?.mzellen?.[muster - 1]?.regler : undefined) ?? {};
}

// read before the launch leaves: what every knob sounds at that the launch, or taking it back, can move
function knobsBefore(o: Oberflaeche, l: SpurLauf, m: MachineStart): Map<number, { before: Values; kit: Values }> {
  const units = (o.maschine!.stand().j as MStand)[String(m.platz) as `${PlatzNr}`]?.spuren ?? [];
  const ahead = valuesAtStart(l, m);
  return new Map(units.map((u, i) => {
    const einheit = i + 1;
    const kit = { ...kitOf(o, m.platz, einheit, m.muster), ...Object.fromEntries(ahead.filter((k) => k.einheit === einheit).map((k) => [k.param, k.wert])) };
    const params = new Set([...Object.keys(kitOf(o, m.platz, einheit, u.lauf.muster)), ...Object.keys(kit)]);
    const before = [...params].flatMap((p): [string, number][] => { const v = o.maschine!.knopfJetzt(m.platz, einheit, p); return v === undefined ? [] : [[p, v]]; });
    return [einheit, { before: Object.fromEntries(before), kit }];
  }));
}

async function launch(this: Oberflaeche, name: string, l: SpurLauf, m: MachineStart): Promise<void> {
  const bereich = this.maschine!, quelle = l.quelle === 'cypher' ? 'cypher' : 'andreas';
  const intern = { ab_beat: m.ab_beat, ...(m.ohne ? { ohne: m.ohne } : {}) };
  const wen = { platz: m.platz, ...(m.einheit ? { spur: m.einheit } : {}) };
  const thisBar = (x: { platz: number; ab_beat: number }) => x.platz === m.platz && Math.abs(x.ab_beat - m.ab_beat) < EPS;
  try {
    const ahead = valuesAtStart(l, m);   // read now: the moves leave the list once their bar has begun
    const r = await this.qs.run(l.quelle, () => {
      const knobs = knobsBefore(this, l, m), chains = bereich.ketten.merke(m.platz as PlatzNr, m.einheit ? [m.einheit] : 'alle');
      const answer = m.muster > 0 ? bereich.start({ ...wen, ...(m.kette ? { kette: m.kette } : { muster: m.muster }) }, quelle, intern)
        : bereich.stopp(wen, quelle, intern);
      // what now waits in the core for this bar: a stop of the track has to take it back (machineTakeBack)
      (l.sent ??= []).push(...bereich.pendingLaunches(m.platz).filter((x) => thisBar({ platz: m.platz, ...x }) && reaches(m, x.einheit))
        .map((x) => ({ platz: m.platz, ...x, ...knobs.get(x.einheit), ahead: ahead.filter((k) => k.einheit === x.einheit).map((k) => k.param),
          ...(chains.length ? { chains } : {}) })));
      return answer;
    });
    await sendWithStart.call(this, name, l, m, ahead, (r.j as { gestartet?: number[] }).gestartet ?? []);
    this.opt.log?.({ typ: 'spur_maschine', name, platz: m.platz, muster: m.muster, ab_beat: m.ab_beat, antwort: r.j });
  } catch (e) {
    l.sent = l.sent?.filter((x) => !thisBar(x));
    refused.call(this, name, l, m, grundVon(e));
  }
}

/** The knob values on the very bar of a start: what that start begins with (a ramp: where it starts from). */
function valuesAtStart(l: SpurLauf, m: MachineStart): (MachineKnob & { wert: number })[] {
  if (m.muster === 0) return [];
  return (l.maschine ?? []).flatMap((k) => {
    if (k.art !== 'knob' || k.platz !== m.platz || Math.abs(k.ab_beat - m.ab_beat) > EPS || !reaches(m, k.einheit)) return [];
    const wert = k.dauer_beats > 0 ? k.von : k.nach;
    return wert === undefined ? [] : [{ ...k, wert }];
  });
}

/** Sends them behind the start: the core holds them for it and sets them over the kit of the cell, before the first note, also on a unit that
 *  plays (turn() sends each again on its bar). `units` = those the start really starts. */
async function sendWithStart(this: Oberflaeche, name: string, l: SpurLauf, m: MachineStart, knobs: ReturnType<typeof valuesAtStart>,
  units: readonly number[]): Promise<void> {
  const quelle = l.quelle === 'cypher' ? 'cypher' : 'andreas';
  await Promise.all(knobs.filter((k) => units.includes(k.einheit)).map((k) => this.qs.run(l.quelle,
    () => this.maschine!.live({ platz: k.platz, spur: k.einheit, param: k.param, wert: k.wert }, quelle, true, m.ab_beat))
    .then(() => {}, (e) => { this.opt.log?.({ typ: 'spur_maschine_abgelehnt', name, ziel: l.fahrten[k.teil]?.ziel, grund: grundVon(e) }); })));
}

type Turned = { platz: number; spur: number; param: string; wert: number; shown: number };

// the knobs to set again after a unit restarts `muster` (or stops): each one that sounded differently than the restart leaves it, a knob turned
// by hand and one that only the cancelled pattern carries alike. `shown` = what the page shows after the restart (the kit, else the cancelled one).
function turnedKnobs(o: Oberflaeche, sent: MachineSent | undefined, muster: number | null): Turned[] {
  if (!sent) return [];
  const { platz, einheit } = sent, kit = kitOf(o, platz, einheit, muster);
  return Object.entries(sent.before ?? {}).flatMap(([param, wert]) => {
    const shown = kit[param] ?? sent.kit?.[param];
    return shown !== undefined && Math.abs(shown - wert) > EPS ? [{ platz, spur: einheit, param, wert, shown }] : [];
  });
}

function turnBack(this: Oberflaeche, knobs: Turned[], ab_beat: number, quelle: 'andreas' | 'cypher'): void {
  if (!knobs.length) return;
  const zeit = setInterval(() => {
    const beat = machineBeat.call(this);
    // the kit of the restart counts once the core reports the cell; a beat later without that report, look anyway
    if (beat === null || beat < ab_beat + KNOB_AFTER_BEATS || (beat < ab_beat + 1 && this.maschine!.launches.waitsAt(ab_beat))) return;
    clearInterval(zeit);
    for (const { shown, ...k } of knobs) {
      if (this.maschine!.knopfJetzt(k.platz, k.spur, k.param) !== shown) continue;   // turned again meanwhile
      this.qs.run(quelle, () => this.maschine!.live(k, quelle, true)).catch((e) => this.opt.log?.({ typ: 'spur_maschine_fehler', text: grundVon(e) }));
    }
  }, TICK_MS);
  zeit.unref();
}

// after the core took the launch of these units back: its chain (kette) goes, the one it had ended comes back, and it leaves the launch history
function takenOut(this: Oberflaeche, platz: PlatzNr, gone: number[], sent: readonly MachineSent[], all: number): void {
  const bereich = this.maschine!;
  bereich.ketten.beende(platz, gone.length === all ? 'alle' : gone);
  const chains = new Set(sent.filter((x) => gone.includes(x.einheit)).flatMap((x) => x.chains ?? []));
  if (!bereich.pendingLaunches(platz).some((p) => p.ab_beat === sent[0].ab_beat)) bereich.forgetWaiting(platz);
  bereich.ketten.setzeFort([...chains].filter((k) => !(this.kiGestoppt && k.quelle === 'cypher')));
}

// what the core could not take back: what runs now (or a stop) on the same bar, and the knobs that sounded before
async function restart(this: Oberflaeche, platz: number, ab_beat: number, back: Pending[], sent: readonly MachineSent[], all: number,
  quelle: 'andreas' | 'cypher'): Promise<void> {
  const bereich = this.maschine!;
  const knobs = back.flatMap((x) => turnedKnobs(this, sent.find((s) => s.einheit === x.einheit), x.muster));
  const whole = back.length === all && back.every((x) => x.muster === back[0].muster);
  for (const x of whole ? [back[0]] : back) {
    const wen = { platz, ...(whole ? {} : { spur: x.einheit }) };
    await this.qs.run(quelle, () => (x.muster ? bereich.start({ ...wen, muster: x.muster }, quelle, { ab_beat }) : bereich.stopp(wen, quelle, { ab_beat })));
  }
  if (!whole && back.length === all) bereich.forgetWaiting(platz as PlatzNr);   // unit launches leave no history of their own
  turnBack.call(this, knobs, ab_beat, quelle);
}

/**
 * A stopped track takes every launch of its that still waits out of the core (/k/arr/zelle_verwerfen): what runs plays on as if nothing had been
 * sent, the knobs show what they showed and a chain the launch ended goes on. One the core can no longer take back is answered with what runs now
 * (or a stop) on the same bar. A launch anybody replaced since stays. Answers what keeps running (muster null = stays stopped).
 */
export async function machineTakeBack(this: Oberflaeche, name: string, l: SpurLauf): Promise<Replaced[]> {
  const sent = l.sent ?? [], bereich = this.maschine, out: Replaced[] = [];
  l.sent = [];
  if (!bereich || !sent.length) return out;
  // under Stop Cypher the take back is the human's: Cypher may not send then
  const quelle = l.quelle === 'cypher' && !this.kiGestoppt ? 'cypher' : 'andreas';
  const beat = machineBeat.call(this) ?? 0;
  for (const platz of new Set(sent.map((x) => x.platz))) {
    const pending = bereich.pendingLaunches(platz);
    // Stop Cypher: the core has dropped Cypher's waiting launches itself already and reports nothing waiting
    const waiting = sent.filter((x) => x.platz === platz && (pending.some((p) => p.einheit === x.einheit && p.muster === x.muster
      && Math.abs(x.ab_beat - p.ab_beat) < EPS) || (this.kiGestoppt && l.quelle === 'cypher' && x.ab_beat > beat && !pending.some((p) => p.einheit === x.einheit))));
    const units = (bereich.stand().j as MStand)[String(platz) as `${PlatzNr}`]?.spuren ?? [];
    for (const ab_beat of new Set(waiting.map((x) => x.ab_beat))) {
      const these = waiting.filter((x) => x.ab_beat === ab_beat);
      const back: Pending[] = these.map((x) => ({ einheit: x.einheit, muster: units[x.einheit - 1]?.lauf.muster ?? null, ab_beat }));
      try {
        const gone = await this.qs.run(quelle, () => bereich.launches.verwerfe(platz as PlatzNr,
          these.map((x) => ({ einheit: x.einheit, werte: x.before ?? {} })), ab_beat, quelle));
        if (gone.length) takenOut.call(this, platz as PlatzNr, gone, these, units.length);
        // a silent unit already had the knobs that went along with the start: give it the old ones
        turnBack.call(this, back.filter((x) => gone.includes(x.einheit) && x.muster === null).flatMap((x) => {
          const s = these.find((y) => y.einheit === x.einheit);
          return (s?.ahead ?? []).flatMap((param) => (s!.before?.[param] === undefined ? []
            : [{ platz, spur: x.einheit, param, wert: s!.before[param], shown: s!.before[param] }]));
        }), beat, quelle);
        const rest = back.filter((x) => !gone.includes(x.einheit));
        if (rest.length) await restart.call(this, platz, ab_beat, rest, these, units.length, quelle);
        out.push(...replacedList(platz, back, this.proTakt()).map((r) => ({ ...r, track: name })));
      } catch (e) { this.opt.log?.({ typ: 'spur_maschine_fehler', name, text: grundVon(e) }); }
    }
  }
  if (out.length) this.opt.log?.({ typ: 'spur_maschine_zurueck', name, taken_back: out });
  return out;
}

async function turn(this: Oberflaeche, name: string, l: SpurLauf, m: MachineKnob, beat: number, f: Flight): Promise<void> {
  if (m.von === undefined) m.von = this.maschine!.knopfJetzt(m.platz, m.einheit, m.param) ?? m.nach;   // begins where the knob stands at its bar
  const { wert, fertig } = machineValueAt(m, m.von, beat);
  if (!fertig && (wert === f.sent || Date.now() - (f.at ?? 0) < SEND_MS)) return;
  f.flying = true; f.sent = wert; f.at = Date.now();
  const quelle = l.quelle === 'cypher' ? 'cypher' : 'andreas';
  try {
    await this.qs.run(l.quelle, () => this.maschine!.live({ platz: m.platz, spur: m.einheit, param: m.param, wert }, quelle, true));
    if (fertig) { drop(l, m); this.spurenSichern(); }
  } catch (e) { refused.call(this, name, l, m, grundVon(e)); }
  f.flying = false;
}

/** Everything that is due now; resolves when it is answered (spurStart waits for it, the timer does not). */
export function machineTick(this: Oberflaeche, name: string, l: SpurLauf): Promise<unknown> {
  const beat = machineBeat.call(this), arbeit: Promise<void>[] = [];
  if (beat === null || !this.maschine || this.spuren.get(name) !== l) return Promise.resolve();
  const proTakt = this.proTakt(), belegt = new Set<string>();
  for (const m of l.maschine ?? []) {
    if (m.art === 'start') {
      if (beat < m.ab_beat - LAUNCH_LEAD_BEATS) continue;
      if (beat > m.ab_beat + proTakt) { refused.call(this, name, l, m, 'verspaetet'); continue; }
      // the core holds one launch per track: sent now, this one would drop a launch that waits for an earlier beat. That one runs first.
      if (this.maschine.pendingLaunches(m.platz).some((x) => reaches(m, x.einheit) && x.ab_beat < m.ab_beat - EPS)) continue;
      drop(l, m);
      this.spurenSichern();
      arbeit.push(launch.call(this, name, l, m));
      continue;
    }
    const k = knobKey(m);
    if (belegt.has(k)) continue;   // one move per knob at a time, in time order
    belegt.add(k);
    if (beat < m.ab_beat + KNOB_AFTER_BEATS) continue;
    if (beat > m.ab_beat + m.dauer_beats + proTakt) { refused.call(this, name, l, m, 'verspaetet'); continue; }
    let f = flights.get(m);
    if (!f) flights.set(m, (f = {}));
    if (!f.flying) arbeit.push(turn.call(this, name, l, m, beat, f));
  }
  return Promise.all(arbeit);
}

export function machineTimer(this: Oberflaeche, name: string, l: SpurLauf): void {
  const zeit = setInterval(() => {
    this.spurenAufraeumen();
    if (this.spuren.get(name) !== l || !l.maschine?.length) { clearInterval(zeit); return; }
    machineTick.call(this, name, l).catch((e) => this.opt.log?.({ typ: 'spur_maschine_fehler', name, text: grundVon(e) }));
  }, TICK_MS);
  zeit.unref();
  l.timer.push(zeit);
}

/**
 * The launches other tracks still hold that a new launch on `bis` replaces, taken out of them (dry = only named). `nurDort` = only those on that very
 * beat (a new track against a running one); else all up to it (a launch by hand is the newest word). Cypher never takes the human's out.
 */
export function plannedReplaced(this: Oberflaeche, platz: number, einheiten: number[], bis: number, quelle: string,
  o: { ausser?: string; nurDort?: boolean; trocken?: boolean } = {}): Replaced[] {
  const aus: Replaced[] = [], alle = this.maschine?.units(platz) ?? [];
  let geaendert = false;
  for (const [name, l] of this.spuren) {
    if (name === o.ausser || (quelle === 'cypher' && l.quelle !== 'cypher')) continue;
    for (const m of l.maschine ?? []) {
      if (m.art !== 'start' || m.platz !== platz || m.ab_beat > bis + EPS || (o.nurDort && m.ab_beat < bis - EPS)) continue;
      const trifft = alle.filter((n) => einheiten.includes(n) && reaches(m, n));
      if (!trifft.length) continue;
      aus.push({ platz, muster: m.muster || null, takt: Math.floor(m.ab_beat / this.proTakt() + EPS) + 1, spuren: trifft, track: name });
      if (o.trocken) continue;
      m.ohne = [...(m.ohne ?? []), ...trifft];
      if (!alle.some((n) => reaches(m, n))) drop(l, m);
      geaendert = true;
    }
  }
  if (geaendert) this.spurenSichern();
  return aus;
}

/** What the launches of a new track replace: waiting ones of the core at the time each is sent, and the same bar of another track. */
export function startReplaced(this: Oberflaeche, name: string, moves: readonly MachinePlan[], quelle: string, trocken: boolean): Replaced[] {
  const aus = new Map<string, Replaced>();
  for (const m of moves) {
    if (m.art !== 'start') continue;
    const kern = (this.maschine?.pendingLaunches(m.platz) ?? []).filter((x) => reaches(m, x.einheit) && x.ab_beat >= m.ab_beat - EPS   // an earlier one runs first (machineTick)
      && (x.muster !== (m.muster || null) || Math.abs(x.ab_beat - m.ab_beat) > EPS));
    const plan = plannedReplaced.call(this, m.platz, (this.maschine?.units(m.platz) ?? []).filter((n) => reaches(m, n)), m.ab_beat, quelle, { ausser: name, nurDort: true, trocken });
    for (const r of [...replacedList(m.platz, kern, this.proTakt()), ...plan]) aus.set(JSON.stringify(r), r);
  }
  return [...aus.values()];
}

/** A hand on a machine knob ends the move of a track that is turning it (later moves of the track stay). */
export function machineHand(this: Oberflaeche, platz: number, einheit: number, param: string): void {
  const beat = machineBeat.call(this), k = knobKey({ platz, einheit, param });
  if (beat === null) return;
  for (const [name, l] of this.spuren) {
    const weg = (l.maschine ?? []).filter((m) => m.art === 'knob' && knobKey(m) === k && m.ab_beat <= beat);
    if (!weg.length) continue;
    for (const m of weg) drop(l, m);
    this.spurenSichern();
    this.opt.log?.({ typ: 'spur_maschine_hand', name, ziel: `maschine/${k}` });
  }
}

/** The knobs a stopped track was turning, with the value they keep. */
export function machineLeft(this: Oberflaeche, l: SpurLauf): Liegen[] {
  return [...new Set(l.fahrten.map((f) => f.ziel))].flatMap((pfad) => {
    const m = MACHINE_KNOB.exec(pfad);
    if (!m) return [];
    const wert = this.maschine?.knopfJetzt(Number(m[1]), Number(m[2]), m[3]);
    return [wert === undefined ? { pfad } : { pfad, wert }];
  });
}

/** The moves of spuren.json that are sound (the file can hold anything). */
export function machineFromFile(x: unknown): MachinePlan[] {
  return (Array.isArray(x) ? x : []).filter((m: Record<string, unknown> | null) => (m?.art === 'start' || m?.art === 'knob')
    && [m.ab_beat, m.platz, m.teil, m.art === 'start' ? m.muster : m.nach].every((v) => Number.isFinite(v))) as unknown as MachinePlan[];
}
