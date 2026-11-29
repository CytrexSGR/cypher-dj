// Strudel text, stage 3 S1: the lookup behind `Kontext.bkRegler`: the knob labels (`regler_namen`) and ranges of a bk graph file, null = no such graph.
import { findeGraph, reglerVonGraph, type ReglerBereiche } from '../../graphs.ts';

export function bkReglerVon(graph: string): { namen: Record<string, string>; bereiche: ReglerBereiche } | null {
  const g = findeGraph(graph), b = reglerVonGraph(graph);
  return g && b ? { namen: g.regler_namen, bereiche: b } : null;
}
