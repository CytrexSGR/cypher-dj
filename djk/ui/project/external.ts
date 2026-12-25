// External instrument as the device of an instrument track: hardware on a MIDI cable that was set up in the new device dialog (areas/devices).
// The project holds the NAME of the device, never its port: on another machine the same name finds its own cable, and without it the track is
// silent. Its sound does not come through the track: it comes back on the input place (or the armed audio track) of the device.
// Core side: core/include/cypherdj/arr_extern_sink.h; playback key `ext` (playback.ts).
//
// Everything beside `device` is optional and absent in a track that was never opened: the channel of the device, no transpose, no offset, no
// program, the usual controller numbers. `parameter` holds only the knobs that were set: what nobody touched is not sent.

export interface ExternGeraet {
  art: 'external';
  device: string;                       // the name in geraete.json, 1..40 characters
  parameter: Record<string, number>;    // k1..k8, 0..1 = controller value 0..127
  channel?: number;                     // MIDI channel 1..16; absent = the channel of the device
  transpose?: number;                   // semitones -48..48
  offset_ms?: number;                   // -50..50, early < 0 < late, on top of what ALIGN measured
  program?: number;                     // program change 0..127 sent when the pattern starts to be heard
  bank?: number;                        // bank select 0..16383 sent before the program
  cc?: number[];                        // eight controller numbers of k1..k8, -1 = none; absent = EXTERN_CC
}

/** The controller numbers of the eight knobs unless the track names its own: what a sample groovebox of that time answers to (Korg ESX-1, MIDI
 *  implementation v1.1, table 2). It has no attack or release controller; 91 switches its effect send on above 63. */
export const EXTERN_CC: readonly number[] = [74, 71, 79, 5, 75, 91, 10, 7];
const CC_WORDS: Readonly<Record<number, string>> = { 1: 'mod', 5: 'glide', 7: 'level', 10: 'pan', 11: 'expression', 71: 'resonance',
  72: 'release', 73: 'attack', 74: 'cutoff', 75: 'eg time', 79: 'eg int', 91: 'fx send', 93: 'chorus', 94: 'delay' };
export const EXTERN_KNOBS = 8;
export const EXTERN_PREFIX = 'ext:';
export const DEVICE_MAX = 40;           // NAME_MAX of geraete.json

export const istExtern = (g: unknown): g is ExternGeraet => (g as { art?: unknown } | null | undefined)?.art === 'external';
export const externCc = (g: Pick<ExternGeraet, 'cc'>): readonly number[] => g.cc ?? EXTERN_CC;
/** The name of knob `nr` (1..8): the word of its controller number, else `CC <number>`. */
export function externKnopfName(g: Pick<ExternGeraet, 'cc'>, nr: number): string {
  const cc = externCc(g)[nr - 1] ?? -1;
  return cc < 0 ? `knob ${nr}` : CC_WORDS[cc] ?? `cc ${cc}`;
}

/** The device panel of GET /geraete/panel?art=external&device=&cc=: the eight knobs under their controller names (the same shape as a Baukasten panel). */
interface PanelParameter { name: string; label: string; min: number; max: number; vorgabe: number }
export function externPanel(device: string, cc: string | null): { panel: Record<string, unknown>; parameter: PanelParameter[] } {
  const numbers = (cc ?? '').split(',').map(Number);
  const g = cc && numbers.length === EXTERN_KNOBS && numbers.every((n) => ganz(n, -1, 119)) ? { cc: numbers } : {};
  const parameter = Array.from({ length: EXTERN_KNOBS }, (_, i) => ({ name: `k${i + 1}`, label: externKnopfName(g, i + 1), min: 0, max: 1, vorgabe: 0.5 }));
  const controls = parameter.map((p) => ({ id: p.name, type: 'knob', label: p.label, bind: { param: p.name }, default: p.vorgabe }));
  return { parameter, panel: { geraet: { art: 'external' }, title: device.slice(0, DEVICE_MAX), akzent: 'orange',
    sections: [{ id: 's1', title: 'CONTROLLERS', cols: 4, controls }] } };
}

const ganz = (x: unknown, lo: number, hi: number): boolean => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi;
const RANGES: Readonly<Record<string, readonly [number, number]>> = { channel: [1, 16], transpose: [-48, 48], program: [0, 127], bank: [0, 16383] };
export const EXTERN_OPTIONS: readonly string[] = ['channel', 'transpose', 'offset_ms', 'program', 'bank', 'cc'];

/** The first thing wrong with an external device, null when it is well formed. Also the check of a device from a page or a tool: unknown keys are named. */
export function externFehler(x: unknown): { grund: 'argument_unbekannt' | 'argument_ungueltig'; text: string } | null {
  const bad = (text: string) => ({ grund: 'argument_ungueltig' as const, text });
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return bad('geraet: object expected');
  const g = x as Record<string, unknown>;
  for (const k of Object.keys(g)) {
    if (!['art', 'device', 'parameter', ...EXTERN_OPTIONS].includes(k)) return { grund: 'argument_unbekannt', text: `geraet.${k}` };
  }
  if (typeof g.device !== 'string' || g.device.length < 1 || g.device.length > DEVICE_MAX) {
    return bad(`geraet.device: the name of a device, 1..${DEVICE_MAX} characters`);
  }
  const p = g.parameter ?? {};
  if (typeof p !== 'object' || p === null || Array.isArray(p)) return bad('geraet.parameter: object expected');
  for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
    if (!/^k[1-8]$/.test(k)) return { grund: 'argument_unbekannt', text: `geraet.parameter.${k} (an external instrument has k1 to k8)` };
    if (typeof v !== 'number' || !(v >= 0 && v <= 1)) return bad(`geraet.parameter.${k}: number 0..1 expected`);
  }
  for (const [k, [lo, hi]] of Object.entries(RANGES)) if (g[k] !== undefined && !ganz(g[k], lo, hi)) return bad(`geraet.${k}: integer ${lo}..${hi} expected`);
  const offset = g.offset_ms;
  if (offset !== undefined && !(typeof offset === 'number' && offset >= -50 && offset <= 50)) return bad('geraet.offset_ms: -50..50 expected');
  if (g.cc !== undefined && !(Array.isArray(g.cc) && g.cc.length === EXTERN_KNOBS && g.cc.every((c) => ganz(c, -1, 119)))) {
    return bad('geraet.cc: a list of 8 controller numbers -1..119 expected');
  }
  return null;
}

/** The device with its keys in one order and without what is absent (a fresh object). */
export function externGeraet(x: ExternGeraet | Record<string, unknown>): ExternGeraet {
  const g = x as ExternGeraet;
  const aus: ExternGeraet = { art: 'external', device: g.device, parameter: { ...(g.parameter ?? {}) } };
  for (const k of EXTERN_OPTIONS) {
    const v = (g as unknown as Record<string, unknown>)[k];
    if (v !== undefined) (aus as unknown as Record<string, unknown>)[k] = Array.isArray(v) ? [...v] : v;
  }
  return aus;
}

/** Where the notes of a device go on this machine: its port of the core and its channel; null = not set up here or without a MIDI cable. */
export type ExternResolver = (device: string) => { port: number; channel: number } | null;

/** The playback object `ext` of a track (core: lese_extern). A device that is not set up here gets port 0: the track is silent. */
export function externWiedergabe(g: ExternGeraet, find: ExternResolver | undefined): {
  port: number; channel: number; transpose: number; offset_ms: number; program: number; bank: number; cc: number[] } {
  const ziel = find?.(g.device) ?? null;
  return { port: ziel?.port ?? 0, channel: g.channel ?? ziel?.channel ?? 1, transpose: g.transpose ?? 0, offset_ms: g.offset_ms ?? 0,
    program: g.program ?? -1, bank: g.bank ?? -1, cc: [...externCc(g)] };
}

/** The one sentence an export, bounce or render answers when a track that would sound plays hardware; null when none does. `nur` limits it to these tracks. */
export function externNichtRenderbar(p: Parameters<typeof externeHoerbare>[0], nur?: readonly string[]): string | null {
  const x = externeHoerbare(p).find((s) => !nur || nur.includes(s.id));
  return x ? `track ${x.name} plays the hardware instrument ${x.device}, which cannot be rendered: `
    + 'record it onto an audio track from its input, mute the track, then export' : null;
}

/** The external instrument tracks of a project that would sound (a muted track or a track of a muted group does not): what an offline render cannot do. */
export function externeHoerbare(p: { spuren: readonly { id: string; name: string; mute?: boolean; geraet?: unknown; ausgang?: { id: string } }[];
  gruppen?: readonly { id: string; mute?: boolean; ausgang?: { id: string } }[] }): { id: string; name: string; device: string }[] {
  const stumm = (gruppe: string | undefined): boolean => {
    const gl = p.gruppen ?? [];
    for (let g = gl.find((x) => x.id === gruppe), n = 0; g && n <= gl.length; n++) {
      if (g.mute) return true;
      g = g.ausgang ? gl.find((x) => x.id === g!.ausgang!.id) : undefined;
    }
    return false;
  };
  return p.spuren.flatMap((s) => (istExtern(s.geraet) && !s.mute && !stumm(s.ausgang?.id) ? [{ id: s.id, name: s.name, device: s.geraet.device }] : []));
}
