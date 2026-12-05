// D4: the answer of POST /graph for a graph whose latency a place does not take, and the words for the other refusals of the core on that route.
// Pure: no I/O. The bound per channel is latenzMaxVonKanal (graph_slots.ts); the latency of a graph is GET /graphen `latenz` (graphLatenz, 48 kHz).
import { LATENZ_SR } from './graphs.ts';
import { LATENZ_INSERT_MAX, latenzMaxVonKanal } from './graph_slots.ts';

/** `0.5 ms` for a number of samples at the engine's rate. */
export const latenzMs = (samples: number): string => `${(samples * 1000 / LATENZ_SR).toFixed(1)} ms`;

const WO_PASST = 'FX3, FX4, a deck or pad strip and an insert of a production track';

/** The refusal text for a device with `samples` of latency on `kanal` (the core's rule: strips, sends and inserts of a production track take up to LATENZ_INSERT_MAX
 *  samples uncompensated, the master none). */
export function latenzText(kanal: string, name: string, samples: number): string {
  const max = latenzMaxVonKanal(kanal);
  const eigen = `${name} delays its signal by ${samples} samples (${latenzMs(samples)} at ${LATENZ_SR} Hz)`;
  if (samples <= max) return `the core refused ${name} for its latency, which the page server measures as ${samples} samples (${latenzMs(samples)} at ${LATENZ_SR} Hz) and ${kanal} takes up to ${max}; reload the graph list and try again`;
  // no effect place takes more: the instrument tracks of a production (up to 4096 samples) hold instrument graphs, never an effect graph
  if (samples > LATENZ_INSERT_MAX) return `${eigen}, more than any insert takes (at most ${LATENZ_INSERT_MAX} samples, ${latenzMs(LATENZ_INSERT_MAX)}): no place takes it as an effect`;
  return `${eigen}; ${kanal === 'master' ? 'the master takes none: the sum stays sample exact for the recording, the limiter chain and the published beat' : `${kanal} takes up to ${max} samples`}. It fits ${WO_PASST}`;
}

/** POST /graph: the 409 answer, or null when the place takes the graph. */
export function latenzAblehnung(kanal: string, name: string, samples: number): { code: number; j: Record<string, unknown> } | null {
  const max = latenzMaxVonKanal(kanal);
  if (!(samples > max)) return null;
  return { code: 409, j: { fehler: 'latenz_zu_hoch', kanal, graph: name, latenz_samples: samples, latenz_max: max, text: latenzText(kanal, name, samples) } };
}

/** A receipt 6 of /k/kanal/graph or /erz/strom (reason as the core names it) as the 409 for `latenz`, else as the words for `text` (null = no refusal). */
export function kernAblehnungText(grund: string, kanal: string, name: string, samples: number): string {
  if (grund === 'latenz') return latenzText(kanal, name, samples);
  if (grund === 'pruefung') return `the core refused ${name}: the graph file is unreadable or fails the core's check (the core's log names the line)`;
  if (grund === 'kein_eingang') return `the core refused ${name}: it has no input node, so it is an instrument and cannot sit on a channel as an effect`;
  if (grund === 'ausserhalb_bereich') return `the core refused ${kanal} ${name}: the channel or the graph name is outside what the core takes`;
  return `the core refused ${name} on ${kanal}${grund ? ` (${grund})` : ''}`;
}
