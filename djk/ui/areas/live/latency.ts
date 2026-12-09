// Rollslip task 12: tells the core the latency a plugin host declares, per MIDI stream (/k/latenz erz/<m> <samples>, spec 3.5).
// A foreign instrument comes back late by its own latency, so the core writes the notes of the stream that plays it that many samples earlier.
// The host writes `latenz_samples` into its status file (hosts/carla/instrument_host.py, plugin slot 0); the generator of a stream announces its MIDI target
// ("midi:<port>:<channel>") in lebt.json. The port says the host: djk-instrumente runs midi_aus_1 -> bass and midi_aus_2 -> melodie (ports 3 and 4 have no
// consumer). Pure decision plus injected I/O: this file reads no file and sends nothing itself; server.ts wires it and a poll calls `pruefe`.
import { ALLE_STROEME } from '../../../contract/streams.ts';

/** MIDI port of a stream target -> the instrument host (status file wirt-<gruppe>.json) behind it. */
export const PORT_WIRT: Readonly<Record<number, string>> = { 1: 'bass', 2: 'melodie' };
/** The largest latency the core accepts (/k/latenz, INTERFACES 4.7). */
export const LATENZ_MAX = 48000;

/** What the status file of a host says that matters here. */
export interface WirtMeldung { bereit?: unknown; latenz_samples?: unknown }

export interface LatenzOptionen {
  verbunden: () => boolean;
  /** The target the generator of this stream announced ("midi:1:1", "kit:..." or "bk:..."), null when none did. */
  ziel: (strom: number) => string | null;
  /** The status file of an instrument host, null without a readable one. */
  host: (gruppe: string) => WirtMeldung | null;
  /** One /k/latenz to the core; false when it could not be sent (not connected). */
  sende: (ziel: string, samples: number) => boolean;
}

/** The MIDI port of a "midi:<port>:<channel>" target, null for any other target. */
export function midiPortVonZiel(ziel: string | null): number | null {
  const m = ziel === null ? null : /^midi:(\d+):\d+$/.exec(ziel);
  return m ? Number(m[1]) : null;
}

export class LatenzSender {
  private readonly o: LatenzOptionen;
  // stream -> samples the core was told (a core that was never told counts 0, but the page may not know that)
  private readonly gesendet = new Map<number, number>();
  constructor(o: LatenzOptionen) { this.o = o; }

  /** What the host declares: a whole number of samples in 0..48000; a missing or odd value is 0 (the host declares none). */
  static samplesVon(w: WirtMeldung): number {
    const n = Number(w.latenz_samples);
    return Number.isFinite(n) ? Math.min(LATENZ_MAX, Math.max(0, Math.round(n))) : 0;
  }

  /** Compare every stream with what the core was told and send the differences. An unready or missing host leaves its streams as they are. */
  pruefe(): void {
    if (!this.o.verbunden()) return;
    for (const strom of ALLE_STROEME) {
      const port = midiPortVonZiel(this.o.ziel(strom));
      const gruppe = port === null ? undefined : PORT_WIRT[port];
      let gewollt: number | null;
      if (gruppe === undefined) {   // no instrument host behind this stream (any more): back to 0 if the core was told otherwise
        const war = this.gesendet.get(strom);
        gewollt = war !== undefined && war !== 0 ? 0 : null;
      } else {
        const w = this.o.host(gruppe);
        gewollt = w !== null && w.bereit === true ? LatenzSender.samplesVon(w) : null;
      }
      if (gewollt === null || this.gesendet.get(strom) === gewollt) continue;
      if (this.o.sende(`erz/${strom}`, gewollt)) this.gesendet.set(strom, gewollt);
    }
  }

  /** The core restarted and counts 0 again: forget what it was told and say it again. */
  neuSenden(): void {
    this.gesendet.clear();
    this.pruefe();
  }
}
