// External instruments on a device port (INTERFACES §4.14 `/k/ext/*`, §5.15 `/e/ext`): the mock holds clock, run and lead per device port, judges like the core and
// reports every change. It sends no MIDI and has no audio: a run is running at once, and an ALIGN probe hears nothing.

import { pultDevicePorts, isInputPair } from '../pult.ts';

const QUANTUM = 256;
const melde = (K, port) => { const p = K.ext.get(port); K.aus('/e/ext', [port, p.uhr, p.lauf, p.lead]); };

function befehl(pruefe, tue) {
  return (K, a, b) => {
    const p = K.ext.get(a.port);
    const grund = p ? pruefe(p, a) : 'ausserhalb_bereich';
    if (grund) return K.q(b, 6, grund);
    K.sofort(b, () => { tue(K, p, a, b); return null; });
  };
}
const schalter = (a) => (a.an === 0 || a.an === 1 ? null : 'ausserhalb_bereich');

export default {
  name: 'ext',
  init(K) {
    K.ext = new Map(pultDevicePorts.map((port) => [port, { uhr: 0, lauf: 0, lead: 0 }]));
  },
  befehle: {
    '/k/ext/clock': befehl((p, a) => schalter(a), (K, p, a) => { p.uhr = a.an; if (!a.an) p.lauf = 0; melde(K, a.port); }),
    '/k/ext/run': befehl((p, a) => schalter(a) ?? (a.an && !p.uhr ? 'ausserhalb_bereich' : null), (K, p, a) => { p.lauf = a.an ? 2 : 0; melde(K, a.port); }),
    '/k/ext/lead': befehl((p, a) => (a.samples >= 0 && a.samples <= 24000 ? null : 'ausserhalb_bereich'), (K, p, a) => { p.lead = a.samples; melde(K, a.port); }),
    '/k/ext/probe': befehl((p, a) => (!p.uhr || !isInputPair(a.paar) || a.art < 0 || a.art > 1 ? 'ausserhalb_bereich' : p.lauf ? 'ueberlappung' : null),
      (K, p, a, b) => { K.aus('/e/ext/probe', [b.id, a.port, -1, QUANTUM]); }),
  },
};
