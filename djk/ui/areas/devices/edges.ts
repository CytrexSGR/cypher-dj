// I08: Text der Kanten-Datei <shm>/eingaenge-kanten (Kern liest sie bei Änderung, Format siehe edges.h lies_eingangs_kanten). Writing: ../../atomar.ts.
import type { Konfig } from './store.ts';
import { istEchtesGeraet } from './lock.ts';

// echte = false (a test instance without the opt-in): the MIDI ports of real devices get no line, so the kern never links them (audio is not touched).
export function baueKantenText(k: Konfig, echte = true): string {
  const midi = (port: string): boolean => echte || !istEchtesGeraet(port);
  const z: string[] = [];
  for (const e of k.eingaenge) {
    if (!e.audio || e.audio.ports.length === 0) continue;
    const l = e.audio.ports[0], r = e.audio.ports[1] ?? e.audio.ports[0];   // Mono geht auf beide Seiten
    z.push(`${l}\tein_${e.k}_L`, `${r}\tein_${e.k}_R`);
  }
  // one line per device port to the cable of its instruments (the core wires these from its port to the destination, spec I5)
  const cables = new Map(k.eingaenge.flatMap((e) => (e.midi_out && midi(e.midi_out.to) ? [[e.midi_out.port, e.midi_out.to] as const] : [])));
  for (const [port, to] of cables) z.push(`midi_aus_${port}\t${to}`);
  if (k.midi.port && midi(k.midi.port)) z.push(`${k.midi.port}\tmidi_ein_1`);
  for (const c of k.controller ?? []) if (midi(c.port)) z.push(`${c.port}\tmidi_ein_${c.platz}`);   // one raw input per controller place
  return z.length ? `${z.join('\n')}\n` : '';
}
