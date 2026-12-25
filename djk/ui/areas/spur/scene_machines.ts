// The machine part of a scene save, plan and load (szene.ts in this folder). Plain functions, called with `this` = the page server. Writes go
// through the machine area as Cypher; launches and knobs ride on the restore's track (machine_moves.ts), strips are written at its anchor.
import type { Oberflaeche } from '../../server.ts';
import type { SpurLauf } from '../../server_kopf.ts';
import { pultPlaceNumbers, stripOfPlace, playerOfPlace } from '../../../contract/pult.ts';
import { platzStill } from '../../hand_operation.ts';
import { startwerteVon } from '../../graph_startwerte.ts';
import { RB_VORGABE_NORM7 } from '../../project/rb_mapping.ts';
import type { KanalZiel } from '../../project/machine_channel.ts';
import type { MachinePlan } from '../../track_machine.ts';
import { ProjFehler } from '../proj/session.ts';
import { maschineAm } from '../live/machine_am.ts';
import type { MStand } from '../live/machine.ts';
import type { PlatzNr } from '../live/machine_arg.ts';
import { machineImage, sameContent, sameMachine, contentCommands, stripChanges, launchesFor, knobsFor, isRunning,
  type Launch, type MachineState, type SavedMachine, type SavedMachines } from '../../scene_machines.ts';
import { machineTick, machineTimer, startReplaced } from './machine_moves.ts';

export type MachineAction = 'kept' | 'updated' | 'placed' | 'replaced' | 'left' | 'refused';
export interface MachineStep { platz: number; action: MachineAction; launch?: Launch[]; knobs?: number; strips?: number }
export interface MachineRefusal { platz: number; strip: string; grund: string; text: string }
export interface StripWrite { platz: number; ziel: KanalZiel; felder: Record<string, unknown> }
/** A load does not touch the strip of a place it refused or left alone. */
export const keepsStrip = (d: { action: MachineAction }): boolean => d.action === 'refused' || d.action === 'left';

const liveProject = (o: Oberflaeche) => { const p = o.proj.zugang.offen()?.projekt; return o.maschine && p?.live ? p : null; };

// what runs on the machine of a place (a waiting launch counts: it is what plays from the next bar on) and where its knobs stand
function stateOf(o: Oberflaeche, stand: MStand, platz: number): MachineState {
  const e = stand[String(platz) as `${PlatzNr}`]!, waiting = o.maschine!.pendingLaunches(platz);
  return {
    units: e.spuren.map((s, i) => {
      const w = waiting.find((x) => x.einheit === i + 1);
      return { muster: w ? w.muster : s.lauf.muster, ...(s.kette ? { kette: s.kette.muster } : {}), werte: { ...s.werte } };
    }),
    ...(e.kette ? { kette: e.kette.muster } : {}),
  };
}

/** The machines of the live container as a scene stores them; undefined when no live container is open (the scene then says nothing about them). */
export function machineSnapshot(this: Oberflaeche): SavedMachines | undefined {
  if (!liveProject(this)) return undefined;
  const stand = this.maschine!.stand().j as MStand, out: SavedMachines = {};
  for (const platz of pultPlaceNumbers) {
    const e = stand[String(platz) as `${PlatzNr}`];
    if (!e) continue;
    try { out[String(platz)] = { gruppe_id: e.gruppe_id, ...stateOf(this, stand, platz), box: this.maschine!.box(platz as PlatzNr, 'cypher') }; }
    catch (x) {
      out[String(platz)] = null;
      this.opt.log?.({ typ: 'szene_maschine_fehler', platz, text: (x as Error).message });
    }
  }
  return out;
}

interface Decision { platz: number; action: MachineAction; saved?: SavedMachine; refusal?: MachineRefusal }

// Per place: keep, edit in place, put the stored machine there, or leave it. A place that sounds (its strip is open and something runs on it) never
// gets another machine and never loses its one.
function decide(this: Oberflaeche, machines: SavedMachines): Decision[] {
  const p = liveProject(this);
  if (!p) return [];
  const stand = this.maschine!.stand().j as MStand;
  return pultPlaceNumbers.flatMap((platz): Decision[] => {
    const saved = machines[String(platz)];
    if (saved === null) return [];
    const entry = p.plaetze?.[platz - 1], now = machineImage(p, platz), strip = stripOfPlace(platz)!;
    const open = !platzStill(platz, this.stand.regler).still || this.kanalFaehrt(strip);
    const plays = now !== null && open && isRunning(stateOf(this, stand, platz));
    const refuse = (grund: string, why: string): Decision[] =>
      [{ platz, action: 'refused', refusal: { platz, strip, grund, text: `place ${platz} stays as it is, its strip too: ${why}` } }];
    if (saved === undefined) {
      if (!now || !isRunning(stateOf(this, stand, platz))) return [];
      // behind a closed strip it is left alone too: the load does not open that strip
      return open ? refuse('platz_offen', `the scene has no machine there, this one plays and ${strip} is open; stop it or close the strip`)
        : [{ platz, action: 'left' }];
    }
    const want = machineImage(saved.box, 1);
    if (!want) return refuse('argument_ungueltig', 'the stored machine cannot be read');
    if (now && sameContent(want, now)) return [{ platz, action: 'kept', saved }];
    const id = entry?.typ === 'maschine' ? entry.gruppe : '';
    if (now && sameMachine(want, saved.gruppe_id, now, id)) return [{ platz, action: 'updated', saved }];
    if (entry && entry.typ !== 'leer' && entry.typ !== 'track' && entry.typ !== 'maschine') {
      return refuse('platz_belegt', `it holds a ${entry.typ} now; switch it to empty and load again`);
    }
    const deck = playerOfPlace(platz), st = deck === null ? null : this.deckStand(deck);
    if (st !== null && Number(st.z.status) >= 2) return refuse('deck_laeuft', `deck ${deck} is playing; stop it and load again`);
    if (plays) return refuse('platz_offen', `it plays another machine and ${strip} is open; close the strip and load again`);
    return [{ platz, action: now ? 'replaced' : 'placed', saved }];
  });
}

/** The places a load leaves with their strip (it refuses the machine there or leaves it alone), known before anything is written. */
export function keptPlaces(this: Oberflaeche, machines: SavedMachines): number[] {
  return decide.call(this, machines).filter(keepsStrip).map((d) => d.platz);
}

const whyNot = (x: unknown): string => (x instanceof ProjFehler ? x.fehler : (x as Error).message);

/** The structural part of a load, before the anchor is chosen: cells are written (a playing one takes over at the end of its pass), missing machines
 *  are put on their places (not launched yet). A write that fails turns its place into a refusal. `still`: is the scene still stored. */
export async function machineBuild(this: Oberflaeche, machines: SavedMachines, still: () => boolean): Promise<Decision[]> {
  const out: Decision[] = [];
  for (const d of decide.call(this, machines)) {
    try {
      if (d.action === 'placed' || d.action === 'replaced') {
        const r = await this.maschine!.einsetzen(d.platz as PlatzNr, 'cypher', d.action === 'replaced', still, () => d.saved!.box);
        if (r.code !== 200) throw new ProjFehler(r.code, String((r.j as { fehler?: string }).fehler));
      } else if (d.action === 'updated') {
        const befehle = contentCommands(machineImage(d.saved!.box, 1)!, machineImage(liveProject(this)!, d.platz)!);
        const r = await this.maschine!.befehle({ platz: d.platz, befehle, label: `Scene: machine on place ${d.platz}` }, 'cypher');
        if (r.code !== 200) throw new ProjFehler(r.code, String((r.j as { fehler?: string }).fehler));
      }
      out.push(d);
    } catch (x) {
      const grund = whyNot(x), strip = stripOfPlace(d.platz)!;
      out.push({ platz: d.platz, action: 'refused', refusal: { platz: d.platz, strip, grund, text: `place ${d.platz} could not be restored: ${grund}` } });
    }
  }
  return out;
}

export interface MachineMoves { steps: MachineStep[]; refused: MachineRefusal[]; moves: MachinePlan[]; strips: StripWrite[] }

/** What is left to do at the anchor, from the state as it is now. `built` false (plan): a machine that is still to be put there runs nothing yet. */
export function machineMovesAt(this: Oberflaeche, decisions: Decision[], ab_beat: number, takte: number, built = true): MachineMoves {
  const out: MachineMoves = { steps: [], refused: [], moves: [], strips: [] };
  const p = liveProject(this);
  if (!p) return out;
  const stand = this.maschine!.stand().j as MStand;
  for (const d of decisions) {
    const step: MachineStep = { platz: d.platz, action: d.action };
    out.steps.push(step);
    if (d.refusal) out.refused.push(d.refusal);
    const saved = d.saved;
    if (!saved) continue;
    const want = maschineAm(saved.box, 1)!, live = maschineAm(p, d.platz as PlatzNr);
    const there = live !== null && (built || d.action === 'kept' || d.action === 'updated');
    const now: MachineState = there ? stateOf(this, stand, d.platz) : { units: saved.units.map(() => ({ muster: null, werte: {} })) };
    const launch = launchesFor(saved, now, (i, m) => (want.spuren[i]?.mzellen?.[m - 1] ?? null) !== null);
    if (launch.length > 0) step.launch = launch;
    for (const l of launch) out.moves.push({ art: 'start', teil: -1, platz: d.platz, muster: l.muster, ab_beat,
      ...(l.einheit ? { einheit: l.einheit } : {}), ...(l.kette ? { kette: l.kette } : {}) });
    if (!there) continue;
    let knobs = 0;
    saved.units.forEach((u, i) => {
      const s = live.spuren[i], g = s.geraet as { graph?: string; parameter?: Record<string, number> } | undefined;
      const resting = (param: string): number | undefined => {
        const k = /^k([1-9][0-9]?)$/.exec(param);
        return g?.parameter?.[param] ?? (k ? startwerteVon(g?.graph ?? '')?.[Number(k[1]) - 1] : (RB_VORGABE_NORM7 as Record<string, number>)[param]);
      };
      const l = launch.find((x) => x.einheit === undefined || x.einheit === i + 1);
      const kit = l && l.muster > 0 && !live.m.perform ? s.mzellen?.[l.muster - 1]?.regler : undefined;
      for (const w of knobsFor(u, now.units[i], resting, kit)) {
        knobs++;
        // a unit that is launched starts on its values; one that plays on rides there over the bars of the load
        out.moves.push({ art: 'knob', teil: -1, platz: d.platz, einheit: i + 1, param: w.param, ab_beat,
          dauer_beats: l ? 0 : takte * this.proTakt(), nach: w.nach, form: 's' });
      }
    });
    if (knobs > 0) step.knobs = knobs;
    const strips = d.action === 'kept' || d.action === 'updated' ? stripChanges(saved.box, p, d.platz) : [];
    if (strips.length > 0) step.strips = strips.length;
    out.strips.push(...strips.map((s) => ({ platz: d.platz, ...s })));
  }
  return out;
}

/** The plan of a load for POST /szene and /aufbau aktion plan: read only. */
export function machinePlanned(this: Oberflaeche, machines: SavedMachines, ab_beat: number): MachineMoves {
  return machineMovesAt.call(this, decide.call(this, machines), ab_beat, 0, false);
}

/** Runs `f` once, when the core beat reaches the anchor of the restore's track; a stopped or replaced track takes the timer with it. */
export function atAnchor(this: Oberflaeche, name: string, lauf: SpurLauf, anker: number, f: () => void): void {
  const zeit = setInterval(() => {
    if (this.spuren.has(name) && this.spuren.get(name) !== lauf) { clearInterval(zeit); return; }
    const beat = (this.kern.uhr as unknown as { beat: number } | null)?.beat;
    if (beat === undefined || beat < anker) return;
    clearInterval(zeit);
    f();
  }, 50);
  zeit.unref();
  lauf.timer.push(zeit);
}

async function writeStrips(this: Oberflaeche, name: string, strips: StripWrite[]): Promise<void> {
  for (const s of strips) {
    try { await this.qs.run('cypher', () => this.maschine!.kanal({ platz: s.platz, ziel: s.ziel, ...s.felder }, 'cypher')); }
    catch (x) { this.opt.log?.({ typ: 'szene_maschine_kanal', name, platz: s.platz, ziel: s.ziel, grund: whyNot(x) }); }
  }
}

// A newer load is the newest word on the places it restores: what an earlier restore track has not sent yet is taken back.
function takeBack(this: Oberflaeche, name: string, steps: MachineStep[]): void {
  const places = new Set(steps.filter((s) => !keepsStrip(s)).map((s) => s.platz));
  for (const [n, l] of this.spuren) {
    if (n !== name && n.startsWith('szene-') && l.quelle === 'cypher' && l.maschine) l.maschine = l.maschine.filter((x) => !places.has(x.platz));
  }
}

/** Running tracks that still hold machine targets on places this load restored: they play on over the restore, so the answer names them. */
export function tracksHolding(this: Oberflaeche, name: string, steps: MachineStep[]): string[] {
  const restored = new Set(steps.filter((s) => !keepsStrip(s)).map((s) => s.platz));
  return [...this.spuren].flatMap(([n, l]) => {
    const places = [...new Set((l.maschine ?? []).map((m) => m.platz).filter((p) => restored.has(p)))].sort((a, b) => a - b);
    if (n === name || !places.length) return [];
    const stop = l.quelle === 'cypher' ? `spur_stopp {name: "${n}"} ends it` : "it is the human's track";
    return [`track ${n} is still running and holds targets on place ${places.join(', ')}: it will change what this load restored; ${stop}`];
  });
}

/** Running tracks whose moves still to come write a stream or path this load restored: they play on over the restore, so the answer names them. */
export function tracksWriting(this: Oberflaeche, name: string, stroeme: string[], pfade: string[]): string[] {
  const restored = new Set([...stroeme.map((s) => `strom:${s}`), ...pfade]);
  const beat = this.kern.uhr?.beat ?? 0, proTakt = this.proTakt();
  return [...this.spuren].flatMap(([n, l]) => {
    const ziele = [...new Set(l.fahrten.filter((f) => restored.has(f.ziel)
      && (l.schleife || l.anker + (f.ab_takt - 1 + (f.takte ?? 0)) * proTakt > beat)).map((f) => f.ziel))];
    if (n === name || !ziele.length) return [];
    const stop = l.quelle === 'cypher' ? `spur_stopp {name: "${n}"} ends it` : "it is the human's track";
    return [`track ${n} is still running and will change ${ziele.slice(0, 6).join(', ')}${ziele.length > 6 ? ', ...' : ''} this load restored; ${stop}`];
  });
}

/** Hands the launches and knobs to the restore's track and arms the strips; answers the waiting launches these replace. */
export async function machineStart(this: Oberflaeche, name: string, lauf: SpurLauf, m: MachineMoves, anker: number): Promise<unknown[]> {
  takeBack.call(this, name, m.steps);
  if (m.strips.length > 0) atAnchor.call(this, name, lauf, anker, () => void writeStrips.call(this, name, m.strips));
  if (m.moves.length === 0) return [];
  const replaced = startReplaced.call(this, name, m.moves, 'cypher', false);
  lauf.maschine = [...(lauf.maschine ?? []), ...m.moves];
  machineTimer.call(this, name, lauf);
  await machineTick.call(this, name, lauf);
  this.spurenSichern();
  return replaced;
}
