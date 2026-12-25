// Strudel text, stage 3 S1: the lookup behind `Kontext.bkRegler`: the knob labels (`regler_namen`) and ranges of a bk graph file, null = no such graph.
// `titel`: the name a person reads, only for a graph that has one of its own; refusals and hints say it instead of the file name.
import { findeGraph, graphTitel, reglerVonGraph, type ReglerBereiche } from '../../graphs.ts';

export function bkReglerVon(graph: string): { namen: Record<string, string>; bereiche: ReglerBereiche; titel?: string } | null {
  const g = findeGraph(graph), b = reglerVonGraph(graph), titel = graphTitel(graph);
  return g && b ? { namen: g.regler_namen, bereiche: b, ...(titel === graph ? {} : { titel }) } : null;
}
