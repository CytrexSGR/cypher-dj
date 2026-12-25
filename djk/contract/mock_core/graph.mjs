// Baukasten S16 (INTERFACES §4.10 `/k/graph/frage`, §5.12 `/e/graph`): the fake kern holds no graphs (its /erz/strom
// takes only midi:/bk: targets and and /k/kanal/graph follows the latency rule below), so it reports every graph-capable slot as empty.
// Effect chains (§1.5, §5.5i): it keeps the names and latencies of the chain slots, for the latency sum of a strip and for /zustand/chain.
import { QUELLEN, SPIELKANAELE } from './contract.mjs';
import { wertBei } from './controls.mjs';
import { pultChainExtraSlots, pultChainSeparator, pultChainSlots, pultChainStrips, pultContainerPfad, pultInstrumentStreams } from '../pult.ts';

// = osc.json graph_platz
export const SLOTS = [...SPIELKANAELE, 'fx/3', 'fx/4', 'master', ...pultInstrumentStreams.map((s) => `strom/${s}`), ...pultChainExtraSlots];

// D4: the latency the inserts of one channel take together (core net_erz.cpp, the bound of an insert stage of a production track, INS_LAT_MAX): the strip
// sounds that many samples late, nothing is compensated. The master sum stays exact (recording, limiter chain, published beat): latency 0 only.
export const LATENZ_KANAL_MAX = 128;
export const LATENZ_MASTER_MAX = 0;
const KANAL_GRAPH = [...pultContainerPfad, 'fx/3', 'fx/4', 'master', ...pultChainExtraSlots];   // = osc.json graph_kanal
const GRAPH_NAME = /^[a-z0-9_-]{1,32}$/;   // kit_name_ok of the core
const MELDE_ABSTAND_KETTE = 24000;          // /zustand/chain twice a second while a chain holds a graph
const platz = (strip, n) => (n === 1 ? strip : `${strip}${pultChainSeparator}${n}`);
const nummern = Array.from({ length: pultChainSlots }, (_, i) => i + 1);

/** The chain strip of a graph slot name, null for fx/3 and fx/4. */
const kette = (name) => pultChainStrips.find((s) => nummern.some((n) => platz(s, n) === name)) ?? null;

function meldeKette(K, strip, s) {
  const order = wertBei(K, `${strip}/order`, s);
  for (const n of nummern) {
    const p = platz(strip, n);
    // the stand-in computes no audio: nothing sleeps, nothing rings out, nothing costs
    K.aus('/zustand/chain', [strip, order, n, wertBei(K, `${p}/on`, s) >= 0.5 ? 1 : 0, wertBei(K, `${p}/mix`, s), 0, 0, 0]);
  }
}
const belegt = (K, strip) => nummern.some((n) => K.kettenGraph.has(platz(strip, n)));

export default {
  name: 'graph',
  init(K) {
    K.kettenGraph = new Map();   // slot name -> latency of its graph
    K.ketteGemeldet = 0;
  },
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
      const strip = kette(a.kanal);
      let latenz = 0;
      if (a.name !== '') {
        const g = K.cfg.graphen?.[a.name];
        if (!g) return K.q(b, 6, 'pruefung');
        if (!g.eingang) return K.q(b, 6, 'kein_eingang');
        const andere = strip === null ? 0 : nummern.map((n) => platz(strip, n))
          .filter((p) => p !== a.kanal).reduce((summe, p) => summe + (K.kettenGraph.get(p) ?? 0), 0);
        if (g.latenz + andere > (strip === 'master' ? LATENZ_MASTER_MAX : LATENZ_KANAL_MAX)) return K.q(b, 6, 'latenz');
        latenz = g.latenz;
      }
      K.sofort(b, (s) => {
        K.aus('/e/graph', [a.kanal, a.name]);
        if (strip !== null) {
          const war = belegt(K, strip);
          if (a.name === '') K.kettenGraph.delete(a.kanal);
          else K.kettenGraph.set(a.kanal, latenz);
          if (war || a.name !== '') meldeKette(K, strip, s);
        }
        return null;
      });
    },
  },
  ausgaben(K, s0) {
    if (K.kettenGraph.size === 0 || s0 - K.ketteGemeldet < MELDE_ABSTAND_KETTE) return;
    K.ketteGemeldet = s0;
    for (const strip of pultChainStrips) if (belegt(K, strip)) meldeKette(K, strip, s0);
  },
};
