// The measured picture of a modular echo or reverb graph: as a stage of the arrangement (a delay return, an insert in a track, group or the
// master) from the live tap in front of the stage and behind it; as the effect of a channel of the DJ view from the tap of that channel, which has
// no point in front of the graph. Only the synced delay has a computed model behind, its graph is read here (face/wet_model.js).
import { createWetPicture } from './wet_picture.js';
import { wetKind, syncDelayEcho } from './wet_model.js';
import { CONTAINER } from '../kanaele.js';

// the point of the live tap that stands for a DJ channel: the places by their path, the master by its name; the send busses have none
const tapOfChannel = (kanal) => (kanal === 'master' || CONTAINER.some((c) => c.pfad === kanal) ? kanal : null);

const TITLE = { echo: 'MEASURED REPEATS', tail: 'MEASURED TAIL' };

/** The picture of one stage into `host`, or null for a graph that does neither. insert() -> the stage as the project has it now ({graph, slot, an,
 *  werte}) or null when it is gone. */
export function stageWetPicture(host, { insert, feed }) {
  const first = insert(), mode = wetKind(first?.graph);
  if (!mode || !first.slot) return null;
  const point = (end) => { const i = insert(); return i?.slot ? `ins/bk/${i.slot}:${end}` : null; };
  return createWetPicture(host, {
    mode, title: TITLE[mode], out: () => point('out'), input: () => point('in'),
    quiet: () => (insert()?.an === false ? 'THE STAGE IS OFF' : null),
    model: first.graph === 'fx-delay-sync' ? () => ({ echo: syncDelayEcho(insert()?.werte) }) : () => null,
    note: 'Measured in front of this stage (in) and behind it (out).',
    ...(feed === undefined ? {} : { feed }),
  });
}

/** The picture of the effect graph on a DJ channel into `host`, or null for a graph that does neither and for a channel without a tap (the send
 *  busses FX3 and FX4). The tap of a strip is what leaves the whole channel in front of its fader: the dry sound with the effect. */
export function channelWetPicture(host, { kanal, graph, feed }) {
  const mode = wetKind(graph), tap = tapOfChannel(kanal);
  if (!mode || !tap) return null;
  return createWetPicture(host, {
    mode, title: TITLE[mode], out: () => tap,
    note: kanal === 'master' ? 'Measured on the master output: everything that plays, with the effect in it.'
      : 'Measured behind the whole channel strip, in front of its fader: the dry sound with the effect in it. No tap in front of the effect.',
    ...(feed === undefined ? {} : { feed }),
  });
}
