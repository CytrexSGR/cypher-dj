// The hand tool `spektrum` (1.15 A9, wave 31 G1): the last frame of the spectrum analyser, and with `kanal` the call that switches the analyser source,
// waits for the first fresh frame and answers it. A sibling file of the tool tables, as hand_live.ts is at its size ceiling.
import { bandMitteHz, SPEKTRUM_FRIST_MS } from '../ui/public/spectrum.js';   // 1.15 A9: one source for the band centres and the staleness limit
import { pultMixIndexListe, pultMixMaster } from '../contract/pult.ts';
import { type Json, http, fehlerAntwort, type Werkzeug, MIX_INDEX_TEXT, MIX_INDEX_MAX } from './hand_core.ts';

export const SPEKTRUM_WARTE_MS = 2500, SPEKTRUM_TAKT_MS = 100;   // the wait for the first frame after a switch, and the poll interval
const QUELLEN = ['', ...pultMixIndexListe];   // index = the value of spektrum/kanal; follows contract/pult.json mix_index like the page server's table
const WERTE = MIX_INDEX_TEXT;

// The page's {leer:false, pegel: "29 integers in 0.1 dB"} as the answer of the tool: bands with centres in Hz and dB as numbers.
function rahmenForm(r: { code: number; j: Json }): { code: number; j: Json } {
  const j = (r.j !== null && typeof r.j === 'object' ? r.j : {}) as { leer?: unknown; pegel?: unknown; alter_ms?: unknown };
  if (typeof j.leer !== 'boolean') return { code: 502, j: { fehler: 'antwort_ungueltig', text: 'GET /spektrum answered without a boolean leer', antwort: r.j } };
  if (j.leer) return r;
  const { pegel, ...rest } = j;
  if (typeof pegel !== 'string' || !/^-?\d+(,-?\d+){28}$/.test(pegel)) {
    return { code: 502, j: { fehler: 'pegel_ungueltig', text: 'the spectrum frame is not 29 integers in 0.1 dB' } };
  }
  const baender = pegel.split(',').map((x, i) => ({ hz: Math.round(bandMitteHz(i) * 10) / 10, db: Number(x) / 10 }));
  return { code: 200, j: { ...rest, veraltet: typeof j.alter_ms !== 'number' || j.alter_ms > SPEKTRUM_FRIST_MS, baender } };
}

// G1: kanal = the value of the control. Set it, then ask every 100 ms until a frame of that source that is not stale is served (the page drops the stored
// frame at the switch and serves none of the old source), at most 2.5 s; a frame that does not come is the page's own "wartet" answer.
async function schalteUndLies(kanal: number): Promise<{ code: number; j: Json }> {
  const s = await http('POST', '/regler', { pfad: 'spektrum/kanal', nach: kanal });
  const q = s.j.quittung as { status?: number } | null | undefined;
  if (s.code >= 400 || (q && [4, 6, 7, 8].includes(Number(q.status)))) return s;
  if (kanal === 0) return { code: 200, j: { leer: true, grund: 'aus', kanal_gesetzt: 0, text: `The analyser is switched off as asked: no frame is measured until spektrum is called with a kanal from 1 to ${MIX_INDEX_MAX}.` } };
  const bis = Date.now() + SPEKTRUM_WARTE_MS;
  let letzte: { code: number; j: Json } | null = null;
  for (;;) {
    const r = await http('GET', '/spektrum');
    if (r.code !== 200) return r;
    letzte = r;
    if (r.j.leer === false && r.j.kanal === QUELLEN[kanal] && typeof r.j.alter_ms === 'number' && r.j.alter_ms <= SPEKTRUM_FRIST_MS) break;
    if (Date.now() >= bis) break;
    await new Promise((ok) => setTimeout(ok, SPEKTRUM_TAKT_MS));
  }
  const f = rahmenForm(letzte);
  return f.code === 200 ? { code: 200, j: { kanal_gesetzt: kanal, ...f.j } } : f;
}

export const WERKZEUGE_SPEKTRUM: Werkzeug[] = [
  { name: 'spektrum', description: 'The last frame of the spectrum analyser: 29 bands, three per octave, with the centre of each band in Hz (1000 Hz x 2^(i/3), i = -16..12, i.e. 24.8 Hz .. 16 kHz) and its level in dB (a full-scale sine reads about 0 dB, silence about -90 or lower). '
      + 'Answers {leer:true, grund, text} while no frame is served: grund aus = the analyser is off (spektrum/kanal is 0, the value after every start of the core; the text names the call: spektrum with '
      + `kanal ${pultMixMaster + 1} for the master; a silent master is NOT the reason, it still answers frames of -90 dB or lower), grund wartet = a source is chosen and its first frame has not arrived (the window refills first), ask again after about 100 ms. `
      + 'Otherwise {leer:false, kanal (the source: deck/1, bus/2, master ...), rahmen (frame number since the last source change), alter_ms (age of the frame), veraltet (true when alter_ms is above 500 ms: the frame is stale, the analyser has stopped delivering, do not read it as the current sound), baender:[{hz, db}]}. '
      + `The source is chosen with the optional argument kanal (${WERTE}; a stream is heard through the container that plays it): the call sets it (the same as regler spektrum/kanal), waits up to 2.5 s for the first fresh frame of that source and answers it in the same call, with kanal_gesetzt added; kanal 0 switches the analyser off. Without kanal nothing is switched: the call only reads and changes nothing. `
      + 'The analyser sources are containers, buses and the master, no single Baukasten stream: to look at erz/5..7, 9 use oszilloskop (envelope) or mischung with strom (six bands per bar, sharpness).',
    inputSchema: { type: 'object', properties: { kanal: { type: 'integer', minimum: 0, maximum: MIX_INDEX_MAX, description: `the analyser source to set first: ${WERTE}` } }, additionalProperties: false },
    aktion: (a) => (a.kanal === undefined ? 'lesen' : 'kanal'),
    lauf: async (p) => {
      if (p.kanal === undefined) return rahmenForm(await http('GET', '/spektrum'));
      if (!Number.isInteger(p.kanal) || (p.kanal as number) < 0 || (p.kanal as number) > MIX_INDEX_MAX) return fehlerAntwort(400, 'argument_ungueltig', `kanal: an integer, ${WERTE}`);
      return schalteUndLies(p.kanal as number);
    } },
];
