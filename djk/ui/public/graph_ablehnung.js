// The words for a refused graph load, one function for every place of the page that reports it (the panel window and the dock cards through waehleGraph, the GRAPH view
// picker, the REMIX place, a preset that loads a graph first). No DOM: it runs in node tests.
// The page server answers POST /graph and POST /graph/platz either with an error status and `text` (409 latenz_zu_hoch, 400, 404 ...) or with 200 and the core's `quittung`;
// a refusal of the core (status 6) carries `text` beside it since D4. The reason table below is only for an older page server that sends the bare reason.
const GRUND_TEXT = {
  latenz: 'the device has a latency that this place does not take',
  pruefung: 'the graph file is unreadable or fails the core\'s check',
  kein_eingang: 'the graph has no input node, so it cannot sit on a channel as an effect',
  ausserhalb_bereich: 'the channel or the graph name is outside what the core takes',
};
const ABGELEHNT = [4, 6, 7, 8];   // quittung states of a refused command (page server GRAPH_ABGELEHNT)

/** '' when the answer `r` ({ok, code, j}) is no refusal; else the sentence to show. A missing answer is 'no answer'; a 200 without a quittung is not a refusal here
 *  (the caller decides what a missing core answer means). */
export function graphAblehnung(r) {
  if (!r) return 'no answer';
  if (!r.ok) return String(r.j?.text ?? GRUND_TEXT[r.j?.fehler] ?? r.j?.fehler ?? r.code);
  const q = r.j?.quittung;
  if (q && ABGELEHNT.includes(q.status)) return String(r.j?.text ?? GRUND_TEXT[q.grund] ?? q.grund ?? 'the core refused it');
  return '';
}
