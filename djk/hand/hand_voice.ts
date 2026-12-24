// The tool stimme after voice_build.py has written the loop (strand 11 task 7.10): cut it and load the cut's slice device on the stream channel.
// Without `scheiben` the cut has exactly one slice per phrase (bounds given by hand: the grid method only knows RASTER_ZAHLEN). Loop and cut stay when a
// later step is refused, and the refusal says so.
import { geraetName } from '../ui/sampler/device.ts';
import { fehlerAntwort, http, type Json } from './hand_core.ts';

export async function stimmeSchneidenUndLaden(p: Json, phrasen: number, ausgabe: string): Promise<{ code: number; j: Json }> {
  let scheiben: Json;
  if (p.scheiben !== undefined) scheiben = { methode: 'raster', scheiben: p.scheiben };
  else {
    let frames: unknown;
    try { frames = (JSON.parse(ausgabe.trim().split('\n').at(-1)!) as Json).frames; } catch { /* reported below */ }
    if (typeof frames !== 'number') return fehlerAntwort(500, 'stimme_bauen_gescheitert', `no frame count in the output of stimme_bauen: ${ausgabe.slice(0, 200)}`, { getan: ['loop'], loop: p.name });
    scheiben = { methode: 'hand', grenzen: Array.from({ length: phrasen + 1 }, (_, i) => Math.round(i * (frames as number) / phrasen)) };
  }
  const schnitt = await http('POST', '/sampler/schnitt', { quelle: { art: 'loop', ref: p.name }, name: p.name, ...scheiben });
  const sid = (schnitt.j.schnitt as Json | undefined)?.id;
  if (schnitt.code !== 200 || typeof sid !== 'string') return schnitt.code === 200 ? fehlerAntwort(502, 'schnitt_ohne_id', 'the page server answered the cut without an id') : schnitt;
  const graph = geraetName(sid);
  const g = await http('POST', '/graph', { kanal: p.kanal, name: graph });
  const q = g.j.quittung as { status: number; grund?: string } | null | undefined;
  if (g.code !== 200 || !q || ![2, 3, 5].includes(q.status)) {
    const grund = g.code !== 200 ? String(g.j.fehler ?? 'graph_abgelehnt') : q ? q.grund || 'graph_nicht_bestaetigt' : 'keine_quittung';
    const text = String(g.j.text ?? (q ? `the kern did not accept the graph (status ${q.status})` : 'the kern did not answer the graph load in time'));
    return fehlerAntwort(g.code !== 200 ? g.code : 409, grund, `${text}. Loop and cut exist: load them with graph {kanal: "${String(p.kanal)}", name: "${graph}"}`,
      { getan: ['loop', 'schnitt'], loop: p.name, schnitt: sid, graph });
  }
  return { code: 200, j: { loop: p.name, schnitt: sid, graph, kanal: p.kanal, noten: 'note n-1 = phrase n' } };
}
