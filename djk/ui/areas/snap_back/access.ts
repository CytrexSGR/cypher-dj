// What TWEAK AND SNAP BACK (area.ts) reads and writes of the page server. Its writes go the way the hand's own writes go (quelle andreas);
// only a beat FX unit goes back to whoever had it before.
import type { Oberflaeche } from '../../server.ts';
import { ladePanel, normalisierePanel } from '../../graphs.ts';
import { startwerteVon } from '../../graph_startwerte.ts';
import type { MaschinenBereich } from '../live/machine.ts';
import type { FxState, SnapDeps, Source } from './area.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';

const obj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** The knob numbers of a graph whose panel shows them as a switch or a selector: they jump, they never glide. */
export function stepKnobs(graph: string): ReadonlySet<number> {
  let panel: unknown;
  try { panel = normalisierePanel(ladePanel(graph)?.panel); } catch { return new Set(); }
  const sections = obj(panel) && Array.isArray(panel.sections) ? panel.sections.filter(obj) : [];
  return new Set(sections.flatMap((s) => (Array.isArray(s.controls) ? s.controls : [])).flatMap((c) => {
    if (!obj(c) || (c.type !== 'switch' && c.type !== 'selector') || !obj(c.bind)) return [];
    const k = /^k?(\d+)$/.exec(String(c.bind.param));
    return k ? [Number(k[1])] : [];
  }));
}

export function snapAccess(this: Oberflaeche, machine: () => MaschinenBereich): SnapDeps {
  const project = () => this.proj.zugang.offen()?.projekt ?? null;
  const insertOf = (trackId: string, insert: string) => project()?.spuren.find((s) => s.id === trackId)?.inserts?.find((i) => i.art === insert);
  return {
    value: (path) => this.stand.regler[path],
    replayed: () => this.rowsReplayed,
    graphs: () => this.stand.graphen_geladen,
    steps: stepKnobs,
    project,
    projectKey: () => this.proj.zugang.offen()?.slug ?? '',
    machine,
    fx: (unit) => this.stand.fx[unit - 1] as Partial<FxState> | null,
    fxOwner: (unit) => this.fxVon(unit as 1 | 2) as Source | null,
    agentMayWrite: (key) => {
      if (key.startsWith('m/')) return true;   // machine knobs have no AUTO
      const stream = key.startsWith('fx') ? undefined : this.stromVonZielOffen(key);
      return stream === null || leseMusterStand(this.musterOrdner(stream)).autonom;   // the units follow AUTO of stream 1 (fxRiegel)
    },
    fxSend: (unit, state, by) => {
      const quelle = this.kiGestoppt ? 'andreas' : by;   // the way back must also arrive after Stop Cypher
      this.kern.sende('/k/fx', { id: Number(++this.id), quelle, einheit: unit, ...state } as never);
      this.gesendet++;
      this.angefasst.add(`fx:${unit}`);
      this.fxVon(unit as 1 | 2, by);
    },
    assigned: (unit, channel) => this.stand.fxZuweisung[unit - 1]?.[channel] === true,
    assign: (unit, channel, on) => {
      this.kern.sende('/k/fx/zuweisung', { id: Number(++this.id), quelle: 'andreas', einheit: unit, kanal: channel, an: on ? 1 : 0 } as never);
      this.gesendet++;
      this.angefasst.add(`fx:${unit}`);
    },
    insertValue: (trackId, insert, param) => {
      const i = insertOf(trackId, insert);
      if (!i) return undefined;
      if (param === 'an') return i.an === false ? 0 : 1;
      const k = /^k(\d+)$/.exec(param);
      return (i.werte as Record<string, number> | undefined)?.[param] ?? (k && i.graph ? startwerteVon(i.graph)?.[Number(k[1]) - 1] : undefined);
    },
    insertWrite: async (trackId, insert, param, value) => {
      const o = this.proj.zugang.offen(), i = insertOf(trackId, insert);
      if (!o || !i) return;
      const command = param === 'an' ? { befehl: 'insert_an', insert_id: i.id, an: value >= 0.5 } : { befehl: 'insert_param_setzen', insert_id: i.id, param, wert: value };
      await this.proj.sitzung.aendern({ rev: o.projekt.rev, label: 'Snap back', befehle: [command] }, 'andreas');
    },
  };
}
