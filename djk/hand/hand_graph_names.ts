// Graph names in the agent hand, so that the owner and the agent use the same words: a tool that takes a graph id also takes the title a person reads
// ("Tape Dub", any case, with or without the word "Cypher"), an unknown or ambiguous name is refused with the three nearest names, and an answer that
// names a graph shows its title beside the id. The titles are the ones of GET /graphen (ui/graph_titles.ts); without that list everything passes as it came.
import { http, type Json } from './hand_core.ts';
import { shortTitle } from '../ui/public/device_names.js';

export type GraphName = { name: string; titel?: string };
export type Refusal = { fehler: 'graph_unbekannt' | 'graph_mehrdeutig'; text: string; nearest: string[] };

// the tools whose argument `name` is a graph (every tool: an argument `graph`, and a string "bk:<graph>")
const NAME_IS_GRAPH = new Set(['graph', 'modulation']);
// free text that may start with "bk:" without naming a graph
const FREE_TEXT = new Set(['text', 'name', 'notiz', 'kommentar', 'titel', 'beschreibung']);

const isObject = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const titleOf = (g: GraphName): string => (typeof g.titel === 'string' && g.titel !== '' ? g.titel : g.name);
const words = (g: GraphName): string[] => [g.name, titleOf(g), shortTitle(titleOf(g))].map((s) => s.toLowerCase());
const label = (g: GraphName): string => (titleOf(g) === g.name ? g.name : `${titleOf(g)} (${g.name})`);

// edit distance, two rows
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let k = 1; k <= b.length; k++) next[k] = Math.min(next[k - 1]! + 1, row[k]! + 1, row[k - 1]! + (a[i - 1] === b[k - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
const nearest = (list: readonly GraphName[], wanted: string): string[] => list.map((g) => ({ g, d: Math.min(...words(g).map((w) => distance(wanted, w) - (w.includes(wanted) ? wanted.length : 0))) }))
  .sort((a, b) => a.d - b.d || (a.g.name < b.g.name ? -1 : 1)).slice(0, 3).map((x) => label(x.g));

/** The id `given` means. An id stays as it is; else the one graph whose id, title or short title it is, in any case. */
export function resolveName(list: readonly GraphName[], given: string): { name: string; refusal?: undefined } | { refusal: Refusal; name?: undefined } {
  if (given === '' || list.length === 0 || list.some((g) => g.name === given)) return { name: given };
  const wanted = given.trim().toLowerCase();
  const hits = list.filter((g) => words(g).includes(wanted));
  if (hits.length === 1) return { name: hits[0]!.name };
  const near = hits.length > 1 ? hits.slice(0, 3).map(label) : nearest(list, wanted);
  return { refusal: hits.length > 1
    ? { fehler: 'graph_mehrdeutig', text: `${given.slice(0, 60)} names more than one graph: ${near.join(', ')}; give the id`, nearest: near }
    : { fehler: 'graph_unbekannt', text: `no graph named ${given.slice(0, 60)}; nearest: ${near.join(', ')}; call graphen with text to search`, nearest: near } };
}

// every graph name in the arguments, handed to `f`; the result takes its place
function walk(value: unknown, key: string, tool: string, top: boolean, f: (name: string) => string): unknown {
  if (typeof value === 'string') {
    if (value === '') return value;
    if (key === 'graph' || (top && key === 'name' && NAME_IS_GRAPH.has(tool))) return f(value);
    return value.startsWith('bk:') && !FREE_TEXT.has(key) ? `bk:${f(value.slice(3))}` : value;
  }
  if (Array.isArray(value)) return value.map((v) => walk(v, key, tool, false, f));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k, tool, top && key === '', f)]));
}

export function hasGraphArgs(tool: string, args: Json): boolean {
  let found = false;
  walk(args, '', tool, true, (n) => { found = true; return n; });
  return found;
}

/** The arguments with every graph name as its id, or the first refusal. */
export function resolveArgs(tool: string, args: Json, list: readonly GraphName[]): { args: Json; refusal?: undefined } | { refusal: Refusal; args?: undefined } {
  let refusal: Refusal | undefined;
  const out = walk(args, '', tool, true, (n) => { const r = resolveName(list, n); if (r.refusal) { refusal ??= r.refusal; return n; } return r.name; }) as Json;
  return refusal ? { refusal } : { args: out };
}

type Answer = { code: number; j: Json; text?: string; roh?: string };

async function graphList(): Promise<GraphName[]> {
  try {
    const r = await http('GET', '/graphen');
    return r.code === 200 && Array.isArray(r.j.graphen) ? r.j.graphen as GraphName[] : [];
  } catch { return []; }
}

/** One tool call: titles in the arguments become ids before it runs, and the answer of such a call gets the titles beside the ids, from the same list
 *  (no other call reads anything extra: the page server gives the titles in its own answers, ueberblick reads the list anyway). `graphen` does both
 *  itself (hand_graphs_knoepfe.ts). */
export async function runNamed(tool: string, args: Json, run: (args: Json) => Promise<Answer>): Promise<Answer> {
  if (tool === 'graphen' || !hasGraphArgs(tool, args)) return run(args);
  const list = await graphList();
  const r = resolveArgs(tool, args, list);
  if (r.refusal) return { code: 404, j: { ...r.refusal } };
  const answer = await run(r.args);
  if (answer.text !== undefined || answer.roh !== undefined || answer.code >= 400) return answer;
  return { ...answer, j: withTitles(tool, answer.j, list) };
}

/** The answer with `graph_titel` beside every `graph`, `belegt_titel` beside a map of places and `titel` beside the `name` of the graph tools. */
export function withTitles(tool: string, j: Json, list: readonly GraphName[]): Json {
  const titles = new Map(list.filter((g) => titleOf(g) !== g.name).map((g) => [g.name, titleOf(g)]));
  const add = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(add);
    if (!isObject(value)) return value;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = add(v);
      if (k === 'graph' && typeof v === 'string' && titles.has(v)) out.graph_titel = titles.get(v);
      if (k === 'belegt' && isObject(v)) {
        const named = Object.entries(v).filter(([, g]) => typeof g === 'string' && titles.has(g)).map(([place, g]) => [place, titles.get(g as string)]);
        if (named.length) out.belegt_titel = Object.fromEntries(named);
      }
    }
    return out;
  };
  const out = add(j) as Json;
  const name = out.name;
  return NAME_IS_GRAPH.has(tool) && typeof name === 'string' && titles.has(name) ? { ...out, titel: titles.get(name) } : out;
}
