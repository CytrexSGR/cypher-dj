// What the set watch (set_watch_run.ts) reads from the running page server: clock, what is on the master, the streams' pattern files, the machines, the
// filter rows, the scenes of the live project and the check child that evaluates a pattern (the one of GET /schritte). Reads only.
import type { Oberflaeche } from '../../server.ts';
import { kanalVonStrom } from '../../../contract/streams.ts';
import { leseMusterStand, leseVersatz } from '../../../generator/src/pattern_state.mjs';
import { leseHarmonie } from '../../../generator/src/harmonie_file.mjs';
import { leseSzene, SZENE_NAME } from '../../szene.ts';
import { frageKind, stromIstKit } from './schritte_route.ts';
import { standardRolle } from './gewissen.ts';
import type { StudioView } from '../history/audible.ts';
import type { SetWatchStudio, Evaluated } from './set_watch_run.ts';

export function setWatchStudio(this: Oberflaeche, view: () => StudioView): SetWatchStudio {
  const graphOf = (n: number): string | null => { const k = kanalVonStrom(n); return (k && this.stand.graphen_geladen[k]) || null; };
  return {
    view,
    clock: () => (this.kern.uhr ? { beat: Number(this.kern.uhr.beat), bpm: Number(this.kern.uhr.bpm) } : null),
    proTakt: () => this.proTakt(),
    stream: (n) => {
      const ordner = this.musterOrdner(n), m = leseMusterStand(ordner), versatz = leseVersatz(ordner), anker = this.musterAnkerTakt.get(n);
      return { text: m.text, label: m.bezeichnung || null, kit: stromIstKit.call(this, n), graph: graphOf(n), role: this.gewissen.rolleVon(n, this.gewissenRolle),
        anker: (anker !== undefined ? anker - 1 : 0) - versatz, versatz, lane: leseHarmonie(ordner, []) };
    },
    machineTracks: (place) => this.gewissen.machineTracks(place),
    filterRow: (n) => this.kernPfadVon(`erz/${n}/filter`),
    evaluate: (entries, proTakt) => frageKind.call(this, entries, proTakt) as Promise<Evaluated>,
    scene: (name) => {
      const open = this.proj.zugang.offen();
      return open?.projekt.live && SZENE_NAME.test(name) ? leseSzene(open.ordner, name) : null;
    },
    roleOf: (n, graph, kit) => this.gewissen.rolleVon(n, (s) => standardRolle({ strom: s, ziel: kit ? 'kit:' : null, graph })),
  };
}
