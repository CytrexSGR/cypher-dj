// What the set watch (set_watch_run.ts) reads from the running page server: clock, what is on the master, the streams' pattern files, the machines, the
// filter rows, the scenes of the live project and the check child that evaluates a pattern (the one of GET /schritte), and for the sound check the envelope ring and the bus ring. Reads only.
import path from 'node:path';
import type { Oberflaeche } from '../../server.ts';
import { pultContainerPfad } from '../../../contract/pult.ts';
import { OhrLeser, ringKanal, takteMessen } from '../../ear.ts';
import { leseBusRing, messeLive } from '../../project/sound_live.ts';
import { LIVE_VORLAUF_FRAMES, LIVE_LAUTHEIT_FRAMES } from '../../project/sound_contract.ts';
import { shmOrdner } from '../../paths.ts';
import { kanalVonStrom } from '../../../contract/streams.ts';
import { leseMusterStand, leseVersatz } from '../../../generator/src/pattern_state.mjs';
import { leseHarmonie } from '../../../generator/src/harmonie_file.mjs';
import { leseSzene, SZENE_NAME } from '../../szene.ts';
import { frageKind, stromIstKit } from './schritte_route.ts';
import { standardRolle } from './gewissen.ts';
import type { StudioView } from '../history/audible.ts';
import type { SetWatchStudio, Evaluated } from './set_watch_run.ts';
import { runningKick, deadSide } from './set_watch_sound.ts';
import { maschineAm } from './machine_am.ts';
import type { PlatzNr } from './machine_notes.ts';
import { LIVE_FRAMES } from '../../project/sound_contract.ts';

export function setWatchStudio(this: Oberflaeche, view: () => StudioView): SetWatchStudio {
  const graphOf = (n: number): string | null => { const k = kanalVonStrom(n); return (k && this.stand.graphen_geladen[k]) || null; };
  return {
    view,
    clock: () => (this.kern.uhr ? { beat: Number(this.kern.uhr.beat), bpm: Number(this.kern.uhr.bpm) } : null),
    proTakt: () => this.proTakt(),
    ringBar: (channel) => {
      const ring = ringKanal(channel, this.huellenPfad());
      if ('fehler' in ring) return { why: `the running core writes no ring channel ${channel}` };
      const uhr = this.kern.uhr;
      if (!uhr || !(Number(uhr.bpm) > 0)) return { why: 'no core clock' };
      const proTakt = this.proTakt();
      const ms = Math.min(15000, Math.ceil(3 * proTakt * 60000 / Number(uhr.bpm)));   // the bar asked for, its lead-in, the running one
      const reader = new OhrLeser(this.huellenPfad(), [ring.slot], ms);
      const take = reader.lies(ms) === 0 ? undefined : takteMessen(reader.alle(ring.slot), { proTakt, takte: 1 }).at(-1);
      // takt counts from 1: the bar before the running one is floor(beat / proTakt); an older one is a ring that stands still
      return take && take.takt >= Math.floor(Number(uhr.beat) / proTakt) - 1 ? { take } : { why: 'no whole bar in the envelope ring' };
    },
    correlation: () => {
      const ring = this.opt.busRing ?? path.join(shmOrdner(), 'bus');
      let seen = false;
      for (const on of ['master', 'cue'] as const) {
        const x = leseBusRing(ring, LIVE_VORLAUF_FRAMES + LIVE_LAUTHEIT_FRAMES, on === 'master' ? 0 : 2);
        if (x === null) continue;
        seen = true;
        const m = messeLive(x.daten);
        if (m.stumm) continue;
        const side = deadSide(x.daten.subarray(x.daten.length - 2 * LIVE_FRAMES));
        if (side) return { why: `the ${side} channel of ${on === 'master' ? 'the master' : 'the cue bus'} is silent while the other plays (dead channel or all panned to one side)`, dead: true };
        return { correlation: m.stereo.korrelation, on };
      }
      return { why: seen ? 'master and cue are silent' : 'no bus ring of the core' };
    },
    trackRows: (n) => {
      const open = this.proj.zugang.offen();
      const spur = open?.projekt.live ? open.projekt.spuren.find((s) => s.art === 'strom' && s.strom === n) : undefined;
      const row = (name: string): number | undefined => this.stand.regler[this.kernPfadVon(`erz/${n}/${name}`) ?? `erz/${n}/${name}`];
      return { fader: row('fader') ?? spur?.fader_db ?? 0, trim: row('trim') ?? 0, mute: (row('mute') ?? (spur?.mute ? 1 : 0)) >= 0.5 };
    },
    stripOfStream: (n) => {
      const open = this.proj.zugang.offen();
      const p = open?.projekt.live ? open.projekt : null;
      const group = p?.spuren.find((s) => s.art === 'strom' && s.strom === n)?.ausgang?.id;
      const i = group === undefined ? -1 : (p!.plaetze ?? []).findIndex((x) => x.typ === 'strudel' && x.gruppe === group);
      return i < 0 ? null : pultContainerPfad[i]!;
    },
    stream: (n) => {
      const ordner = this.musterOrdner(n), m = leseMusterStand(ordner), versatz = leseVersatz(ordner), anker = this.musterAnkerTakt.get(n);
      return { text: m.text, label: m.bezeichnung || null, kit: stromIstKit.call(this, n), graph: graphOf(n), role: this.gewissen.rolleVon(n, this.gewissenRolle),
        anker: (anker !== undefined ? anker - 1 : 0) - versatz, versatz, lane: leseHarmonie(ordner, []) };
    },
    machineTracks: (place) => this.gewissen.machineTracks(place),
    machineKick: (place) => {
      const at = maschineAm(this.proj.zugang.offen()?.projekt, place as PlatzNr);
      return at !== null && runningKick(at.m, at.spuren, this.gewissen.machineSlots(place), this.stand.regler);
    },
    filterRow: (n) => this.kernPfadVon(`erz/${n}/filter`),
    evaluate: (entries, proTakt) => frageKind.call(this, entries, proTakt) as Promise<Evaluated>,
    scene: (name) => {
      const open = this.proj.zugang.offen();
      return open?.projekt.live && SZENE_NAME.test(name) ? leseSzene(open.ordner, name) : null;
    },
    roleOf: (n, graph, kit) => this.gewissen.rolleVon(n, (s) => standardRolle({ strom: s, ziel: kit ? 'kit:' : null, graph })),
  };
}
