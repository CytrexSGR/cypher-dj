// Baukasten S16 (INTERFACES §4.10 `/k/graph/frage`, §5.12 `/e/graph`): the fake kern holds no graphs (its /erz/strom
// takes only midi:/bk: targets and and /k/kanal/graph follows the latency rule below), so it reports every graph-capable slot as empty.
import { QUELLEN, SPIELKANAELE } from './contract.mjs';
import { ALLE_STROEME } from '../streams.ts';

export const SLOTS = [...SPIELKANAELE, 'fx/3', 'fx/4', 'master', ...ALLE_STROEME.filter((s) => s !== 1).map((s) => `strom/${s}`)];   // = osc.json graph_platz

// D4: the latency a channel insert takes (core net_erz.cpp, LATENZ_KANAL_MAX = the bound of an insert stage of a production track, INS_LAT_MAX): the strip
// sounds that many samples late, nothing is compensated. The master sum stays exact (recording, limiter chain, published beat): latency 0 only.
export const LATENZ_KANAL_MAX = 128;
export const LATENZ_MASTER_MAX = 0;
const KANAL_GRAPH = ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'fx/3', 'fx/4', 'master'];   // = osc.json graph_kanal
const GRAPH_NAME = /^[a-z0-9_-]{1,32}$/;   // kit_name_ok of the core

export default {
  name: 'graph',
  init() {},
  befehle: {
    '/k/graph/frage': (K, a, b) => {
      if (!QUELLEN.includes(a.quelle)) return K.q(b, 6, 'ausserhalb_bereich');
      for (const s of SLOTS) K.aus('/e/graph', [s, '']);
      K.q(b, 1);
      K.q(b, 3);
    },
    // The mock reads no graph files: `cfg.graphen` is its table { name: { eingang: bool, latenz: samples } }; a name outside it is an unreadable graph (pruefung).
    '/k/kanal/graph': (K, a, b) => {
      if (!KANAL_GRAPH.includes(a.kanal) || (a.name !== '' && !GRAPH_NAME.test(a.name))) return K.q(b, 6, 'ausserhalb_bereich');
      if (a.name !== '') {
        const g = K.cfg.graphen?.[a.name];
        if (!g) return K.q(b, 6, 'pruefung');
        if (!g.eingang) return K.q(b, 6, 'kein_eingang');
        if (g.latenz > (a.kanal === 'master' ? LATENZ_MASTER_MAX : LATENZ_KANAL_MAX)) return K.q(b, 6, 'latenz');
      }
      K.sofort(b, () => { K.aus('/e/graph', [a.kanal, a.name]); return null; });
    },
  },
};
