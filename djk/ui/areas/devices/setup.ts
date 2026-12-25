// Setting up a device once, by name (spec 2026-12-23 I2, plan slice 2): which capture inputs of the cards carry no device yet, which core pair a new device
// takes, and what it is called when the user does not type a name. Pure transitions Konfig -> Konfig, as in change.ts.
import { PROFILE, istSoftwarePort } from './profile.ts';
import { capturePairs, type AudioQuelle, type Erkennung } from './pwdump.ts';
import { GeraeteFehler, KINDS, NAME_MAX, controllerPlaetze, type Kind, type Konfig } from './store.ts';
import { setzeMidiOut, type Quelle } from './change.ts';
import { KATALOG } from '../controller/catalog.ts';
import { pultDevicePorts } from '../../../contract/pult.ts';

/** One capture pair (or a single port) of a card that carries no device. `label` is the short name of the input, `pair` its channel numbers in words ('' for a
 *  card with one pair), `channels` are its channel numbers inside its node, from 0. */
export interface FreeInput { id: string; node: string; card: string; label: string; pair: string; s8: boolean; ports: string[]; channels: number[] }

// The back panel inputs of the S8 on its ten capture channels, by the first channel of the pair. Only one of them is measured, the others are DERIVED from the
// row. 9 + 10 is no fourth row and gets no letter.
const S8_CHANNELS = 10;
const S8_JACKS: Readonly<Record<number, string>> = {
  1: 'S8 input A',   // derived, not measured
  3: 'S8 input B',   // derived, not measured
  5: 'S8 input C',   // measured 2026-12-23: a drum machine on input C arrives on 5 + 6
  7: 'S8 input D',   // derived, not measured
  9: 'S8 mic (probably)',   // a guess, not measured: the one pair that is left
};
const isS8 = (card: string): boolean => /Traktor Kontrol S8/i.test(card);

const HARDWARE = /^(alsa|bluez)_/;
// a test instance records no real sound card (the rule of lock.ts, for audio): only what a test put up itself
const wired = (q: AudioQuelle, echte: boolean): boolean => echte || (!q.usb && !HARDWARE.test(q.knoten));

/** The sources a setup may see: not one of the studio's own. Two cards of one description have no port names (pwdump.ts). */
export const present = (erk: Erkennung, echte: boolean): AudioQuelle[] => erk.audio.filter((q) => !q.knoten.startsWith('cypherdj') && wired(q, echte));
/** The sources a setup may listen to: those with port names. */
export const listenable = (erk: Erkennung, echte: boolean): AudioQuelle[] => present(erk, echte).filter((q) => q.ports.length > 0);
/** The descriptions that two or more cards share: neither of them can be offered. */
export const twinCards = (erk: Erkennung, echte: boolean): string[] => [...new Set(present(erk, echte)
  .filter((q) => q.ports.length === 0 && erk.audio.filter((x) => x.beschreibung === q.beschreibung).length > 1).map((q) => q.beschreibung))];

/** Which cards a setup shows first, by node name (`first`), and records without being asked; which of them it may pick by itself (`auto`); `missing`: the card the
 *  studio plays on has no input. First are the card of the master sink and the S8, wherever the master goes. Without either, on an unknown master, every card but
 *  Bluetooth is shown, and one is picked by itself only if it is the only one: the other could be the microphone of the room. */
export function studioCards(sources: readonly AudioQuelle[], sink: string | null): { first: (node: string) => boolean; auto: (node: string) => boolean; missing: boolean } {
  const own = masterInputs(sink);
  const known = new Set(sources.filter((q) => (own !== null && q.knoten.startsWith(own)) || isS8(q.beschreibung)).map((q) => q.knoten));
  if (known.size > 0) return { first: (node) => known.has(node), auto: (node) => known.has(node), missing: false };
  if (own !== null) return { first: () => false, auto: () => false, missing: true };
  const first = (node: string): boolean => !node.startsWith('bluez_');
  const alone = sources.filter((q) => first(q.knoten)).length === 1;
  return { first, auto: (node) => alone && first(node), missing: sources.length === 0 };
}

export function freeInputs(erk: Erkennung, k: Konfig, echte: boolean): FreeInput[] {
  const taken = new Set(k.eingaenge.flatMap((e) => e.audio?.ports ?? []));
  return listenable(erk, echte).flatMap((q) => {
    const pairs = capturePairs(q.ports), card = q.beschreibung, s8 = isS8(card), rows = s8 && q.ports.length === S8_CHANNELS;
    return pairs.flatMap((ports, i) => (ports.some((p) => taken.has(p)) ? [] : [{
      id: `${q.knoten}#${i + 1}`, node: q.knoten, card, s8, ports, channels: ports.map((_, j) => 2 * i + j),
      label: rows ? S8_JACKS[2 * i + 1] : card,
      pair: pairs.length > 1 ? `channels ${2 * i + 1}${ports.length > 1 ? ` + ${2 * i + 2}` : ''}` : '',
    }]));
  });
}

/** A MIDI destination of the setup dialog. `socket`: an instrument can hang on it; every other one is folded behind "other sockets". `full`: every device port of
 *  the core carries another cable, so this one cannot be chosen. */
export interface CableSocket { to: string; label: string; in_use: boolean; full: boolean; preset: boolean; socket: boolean }
const portLabel = (port: string): string => port.replace(/^Midi-Bridge:/, '').replace(/\s*\((playback|capture)\)$/, '');
const onPort = (part: string | null | undefined, port: string): boolean => !!part && port.includes(part);

/** Every MIDI destination, with the ones an instrument can hang on told apart, by the controller catalogue (catalog.ts) and the controllers in use: a known
 *  controller, a port on a controller place and a software port are none, a real DIN output of a controller is one (and is named so), and so is every unknown
 *  port. A cable that carries an instrument already stays one. Chosen already is a socket nothing hangs on: the S8's DIN output first (spec 3.1), else the
 *  first; sharing a cable over MIDI Thru is left to the hand. */
export function cableSockets(erk: Erkennung, k: Konfig): CableSocket[] {
  const cables = new Set(k.eingaenge.flatMap((e) => (e.midi_out ? [e.midi_out.to] : [])));
  const ports = new Set(k.eingaenge.flatMap((e) => (e.midi_out ? [e.midi_out.port] : [])));
  const learning = new Set(controllerPlaetze(k).map((c) => portLabel(c.port)));
  const list = (erk.midi_out ?? []).map((m) => {
    const controller = learning.has(portLabel(m.port)) || KATALOG.some((g) => onPort(g.midi ?? g.port_name, m.port));
    const din = KATALOG.some((g) => onPort(g.socket, m.port));
    const socket = cables.has(m.port) || din || !(controller || istSoftwarePort(m));
    const name = portLabel(m.port), label = din && !/DIN/.test(name) ? `${name} (DIN out)` : name;
    return { to: m.port, label, in_use: cables.has(m.port), full: !cables.has(m.port) && ports.size >= pultDevicePorts.length, socket };
  });
  const free = list.filter((c) => c.socket && !c.in_use && !c.full);
  const preset = free.find((c) => /S8/.test(c.label)) ?? free[0];
  return list.map((c) => ({ ...c, preset: c === preset }));
}

/** The master sink of the running studio, from the MASTER line of the start.env djk-start writes. */
export const masterOfStart = (startEnv: string): string | null => /^MASTER='?([^'\n]+)'?$/m.exec(startEnv)?.[1] ?? null;
/** How the node names of the capture inputs of the card behind `sink` (`alsa_output.<card>.<profile>[.<n>][:<port>]`, `<n>` as PipeWire appends it to a name taken
 *  twice) start; null for any other sink (silent, unknown). */
export function masterInputs(sink: string | null): string | null {
  const card = /^alsa_output\.(.+)\.[A-Za-z0-9_+-]+$/.exec((sink ?? '').replace(/:.*$/, '').replace(/\.\d+$/, ''))?.[1];
  return card ? `alsa_input.${card}.` : null;
}

/** The pair the voice player plays into (kern.toml stimme_eingang): it sounds on the master without a fader, so no device goes there. */
export function voicePairs(kernToml: string): number[] {
  const n = Number(/^\s*stimme_eingang\s*=\s*(\d+)/m.exec(kernToml)?.[1] ?? 0);
  return n > 0 ? [n] : [];
}

const free = (k: Konfig, reserved: readonly number[]) => k.eingaenge.filter((e) => e.audio === null && !reserved.includes(e.k));
export const freeSlots = (k: Konfig, reserved: readonly number[]): number => free(k, reserved).length;

const KIND_NAME: Record<Kind, string> = { instrument: 'Synth', turntable: 'Turntable', mic: 'Microphone', guitar: 'Guitar', line: 'Line' };
// one name, one device: a place finds its device by the name alone
function uniqueName(wanted: string, k: Konfig): string {
  const used = new Set(k.eingaenge.filter((e) => e.audio !== null).map((e) => e.name));
  let name = wanted, n = 2;
  while (used.has(name)) name = `${wanted.slice(0, NAME_MAX - 3)} ${n++}`;
  return name;
}
/** The name each kind would get now. */
export const defaultNames = (k: Konfig): Record<Kind, string> => Object.fromEntries(KINDS.map((kind) => [kind, uniqueName(KIND_NAME[kind], k)])) as Record<Kind, string>;

export function setUpDevice(alt: Konfig, quelle: Quelle, d: Record<string, unknown>, erk: Erkennung, reserved: readonly number[],
  echte: boolean): { konfig: Konfig; k: number; name: string } {
  if (quelle !== 'andreas') throw new GeraeteFehler('nur_andreas', 403, 'only the human sets a device up');
  const bad = (text: string): never => { throw new GeraeteFehler('argument_ungueltig', 400, text); };
  const kind = d.kind as Kind;
  if (!KINDS.includes(kind)) bad(`kind: ${KINDS.join(', ')}`);
  if (d.name !== undefined && (typeof d.name !== 'string' || d.name.trim().length > NAME_MAX)) bad(`name: 1 to ${NAME_MAX} characters`);
  const input = freeInputs(erk, alt, echte).find((f) => f.id === d.input);
  if (!input) throw new GeraeteFehler('geraet_nicht_da', 409, 'that input is not there any more, or carries a device already');
  const konfig = structuredClone(alt);
  const e = free(konfig, reserved)[0];
  if (!e) throw new GeraeteFehler('kein_eingang_frei', 409);
  const card = erk.audio.find((q) => q.knoten === input.node)!;
  e.name = uniqueName((d.name as string | undefined)?.trim() || KIND_NAME[kind], konfig);
  e.kind = kind;
  e.profil = PROFILE.find((p) => p.audio?.passt(card))?.id ?? 'pc-eingang';
  e.audio = { knoten: input.node, ports: input.ports };
  e.frei_fuer_cypher = false;
  e.latenz = null;
  // an instrument is played over its MIDI cable (spec 3.1): named in the same call
  if (d.midi_to === undefined || d.midi_to === null) return { konfig, k: e.k, name: e.name };
  if (kind !== 'instrument') bad('midi_to: only an instrument has a MIDI cable');
  return { konfig: setzeMidiOut(konfig, quelle, { k: e.k, to: d.midi_to, channel: d.midi_channel }), k: e.k, name: e.name };
}
