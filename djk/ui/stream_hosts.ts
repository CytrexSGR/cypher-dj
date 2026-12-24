// The plugin instrument host of each host stream (pult.json streams of kind "instrument"). Payload keyed by members: tied, not generated.
import { pultHostStreams } from '../contract/pult.ts';
export const STREAM_HOST: Readonly<Record<number, 'bass' | 'melodie'>> = Object.freeze({ 2: 'bass', 3: 'melodie' });
const HOST_KEYS = Object.keys(STREAM_HOST).map(Number);
if (HOST_KEYS.join() !== pultHostStreams.join()) {
  throw new Error(`stream_hosts.ts STREAM_HOST: hosts for the streams ${HOST_KEYS.join(', ')}, the console source has the host streams ${pultHostStreams.join(', ')} (djk/contract/pult.json)`);
}
