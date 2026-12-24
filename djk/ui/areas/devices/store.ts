// I08: Konfiguration ~/.config/cypherdj[-<i>]/geraete.json. Gerätekonfiguration, kein Projektinhalt. Strikt geprüft; eine defekte Datei wird gemeldet,
// nie überschrieben. Schreiben: Temp-Datei + rename.
import fs from 'node:fs';
import { schreibeAtomar } from '../../atomar.ts';
import { profil } from './profile.ts';
import { pultDevicePorts, pultInputPairNumbers, pultInputPairs } from '../../../contract/pult.ts';

export const FORMAT = 'cypherdj-geraete/1';
export interface Latenz { samples: number; streuung: number; min: number; max: number; laeufe: number; quantum: number; rate: number; art: 'software' | 'kabel'; gemessen_am: string }
export interface AudioZuordnung { knoten: string; ports: string[] }
// kind: what is plugged in, as the setup dialog asks it (absent: set up in the INPUTS panel, or by an older build)
export const KINDS = ['instrument', 'turntable', 'mic', 'guitar', 'line'] as const;
export type Kind = typeof KINDS[number];
export const NAME_MAX = 40;
// External instruments (spec 2026-12-23 I2, I5, I6). midi_out: the MIDI cable of the instrument. `to` is the destination it goes to (a JACK port name), `channel` its MIDI
// channel, `port` the core's device port the cable got (midi_aus_<port>); one cable has one port, devices on a MIDI Thru share both. lead: how many samples early the
// core sends to this instrument, with the block size it was measured (ALIGN) or typed in at.
export interface MidiOut { to: string; channel: number; port: number }
export interface Lead { samples: number; quantum: number; by: 'align' | 'hand'; measured_at: string }
export const LEAD_MAX = 24000;   // osc.json /k/ext/lead samples
export interface Eingang { k: number; name: string; kind?: Kind; profil: string | null; audio: AudioZuordnung | null; frei_fuer_cypher: boolean; latenz: Latenz | null; midi_out?: MidiOut; lead?: Lead }
// versatz_samples (1.8 T8): how late the player's notes arrive against the music he heard, 0..48000; absent means 0. Only Andreas sets it (the measurement is his).
// folgen (controller follow): place 1 follows the focused synth (see ControllerPlatz.folgen); absent means false.
export interface MidiZuordnung { profil: string | null; port: string | null; frei_fuer_cypher: boolean; versatz_samples?: number; folgen?: boolean; encoder_faktor?: number }
export const ENCODER_FAKTOR_MIN = 0.25, ENCODER_FAKTOR_MAX = 8;
export const MIDI_VERSATZ_MAX = 48000;
// Controller places: the kern has eight raw MIDI inputs midi_ein_1..8, each with its own learn table, so the same CC of two devices never collides.
// Place 1 is `midi.port` (the playing input with its offset and release); `controller` holds the places 2..8. The key is optional: a file without
// it is a file with one place.
export const CONTROLLER_PLAETZE = 8;
// folgen: the place takes the learn entries of the synth in front (areas/controller/sequences.ts); absent means false. Place 1 keeps the same flag as midi.folgen.
// encoder_faktor: sensitivity of the knobs of this place (0.25..8) written as "faktor" into its learn table; absent = 1. Whether the knobs of the place are endless comes from the catalogue model (catalog.ts `endlos`).
export interface ControllerPlatz { platz: number; port: string; name?: string; folgen?: boolean; encoder_faktor?: number }
// weitere: entries of the file behind the last pair of this build (a file of a build with more pairs). Not used here, written back as they are.
export interface Konfig { format: typeof FORMAT; eingaenge: Eingang[]; midi: MidiZuordnung; controller?: ControllerPlatz[]; weitere?: Eingang[] }
const EINTRAEGE_MAX = 32;
/** The device part of a JACK port name as the kern sees it: "Midi-Bridge:LPD8: MIDI 1 (capture)" -> "LPD8". */
export const portGeraeteName = (port: string): string => { const t = port.split(':'); return (t.length >= 3 ? t[1] : t[0]).trim() || port; };
/** Every assigned place in order: place 1 from `midi.port`, the others from `controller`. */
/** A controller place as the lists show it: the follow flag is read with folgenVon, not carried here. */
export type ControllerZeile = Required<Omit<ControllerPlatz, 'folgen' | 'encoder_faktor'>>;
export function controllerPlaetze(k: Konfig): ControllerZeile[] {
  const aus: ControllerZeile[] = [];
  if (k.midi.port) aus.push({ platz: 1, port: k.midi.port, name: portGeraeteName(k.midi.port) });
  for (const c of k.controller ?? []) aus.push({ platz: c.platz, port: c.port, name: c.name ?? portGeraeteName(c.port) });
  return aus.sort((a, b) => a.platz - b.platz);
}

/** Does the controller place follow the focused synth? Place 1 by `midi.folgen`, the places 2..8 by their `controller` entry. */
export const folgenVon = (k: Konfig, platz: number): boolean => (platz === 1 ? k.midi.folgen === true : (k.controller ?? []).find((c) => c.platz === platz)?.folgen === true);

/** The factor the user set on a place (geraete.json `encoder_faktor`), or undefined when the place takes the catalogue value. */
export const encoderFaktorEigen = (k: Konfig, platz: number): number | undefined => (platz === 1 ? k.midi.encoder_faktor : (k.controller ?? []).find((c) => c.platz === platz)?.encoder_faktor);
export const encoderFaktorGueltig = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= ENCODER_FAKTOR_MIN && x <= ENCODER_FAKTOR_MAX;

export class GeraeteFehler extends Error {
  readonly grund: string;
  readonly code: number;
  readonly text: string;
  constructor(grund: string, code = 400, text = '') { super(text ? `${grund}: ${text}` : grund); this.grund = grund; this.code = code; this.text = text; }
}
export const standard = (): Konfig => ({
  format: FORMAT,
  eingaenge: pultInputPairNumbers.map((k) => ({ k, name: `Input ${k}`, profil: null, audio: null, frei_fuer_cypher: false, latenz: null })),
  midi: { profil: null, port: null, frei_fuer_cypher: false },
});

const defekt = (text: string): never => { throw new GeraeteFehler('konfig_defekt', 500, text); };
const objekt = (x: unknown, wo: string): Record<string, unknown> => (typeof x === 'object' && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : defekt(`${wo}: object expected`));
const nurSchluessel = (o: Record<string, unknown>, erlaubt: string[], wo: string): void => { for (const k of Object.keys(o)) if (!erlaubt.includes(k)) defekt(`${wo}: unknown key ${k}`); };
export const portName = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200 && !/[\t\r\n]/.test(x);

export function pruefeKonfig(j: unknown): Konfig {
  const o = objekt(j, 'file');
  nurSchluessel(o, ['format', 'eingaenge', 'midi', 'controller'], 'file');
  if (o.format !== FORMAT) defekt(`format: ${FORMAT} expected`);
  // a shorter list is filled up, a longer one keeps what this build has no pair for (spec I2: never reported as broken)
  if (!Array.isArray(o.eingaenge) || o.eingaenge.length > EINTRAEGE_MAX) defekt(`eingaenge: a list of at most ${EINTRAEGE_MAX} expected`);
  (o.eingaenge as unknown[]).forEach((x, i) => {
    const e = objekt(x, `eingaenge[${i}]`);
    nurSchluessel(e, ['k', 'name', 'kind', 'profil', 'audio', 'frei_fuer_cypher', 'latenz', 'midi_out', 'lead'], `eingaenge[${i}]`);
    if (e.k !== i + 1) defekt(`eingaenge[${i}].k: ${i + 1} expected`);
    if (typeof e.name !== 'string' || e.name.length < 1 || e.name.length > NAME_MAX) defekt(`eingaenge[${i}].name`);
    if ('kind' in e && !KINDS.includes(e.kind as Kind)) defekt(`eingaenge[${i}].kind: ${KINDS.join(', ')} expected`);
    if (e.profil !== null && (typeof e.profil !== 'string' || !profil(e.profil))) defekt(`eingaenge[${i}].profil`);
    if (typeof e.frei_fuer_cypher !== 'boolean') defekt(`eingaenge[${i}].frei_fuer_cypher`);
    if (e.frei_fuer_cypher && (e.audio === null || e.profil === null)) defekt(`eingaenge[${i}].frei_fuer_cypher: a release needs a device`);
    if (e.audio !== null) {
      const a = objekt(e.audio, `eingaenge[${i}].audio`);
      nurSchluessel(a, ['knoten', 'ports'], `eingaenge[${i}].audio`);
      if (!portName(a.knoten) || !Array.isArray(a.ports) || a.ports.length < 1 || a.ports.length > 2 || !a.ports.every(portName)) defekt(`eingaenge[${i}].audio`);
    }
    if (e.latenz !== null) {
      if (e.audio === null) defekt(`eingaenge[${i}].latenz: a latency profile needs a device`);
      const l = objekt(e.latenz, `eingaenge[${i}].latenz`);
      nurSchluessel(l, ['samples', 'streuung', 'min', 'max', 'laeufe', 'quantum', 'rate', 'art', 'gemessen_am'], `eingaenge[${i}].latenz`);
      for (const f of ['samples', 'streuung', 'min', 'max', 'laeufe', 'quantum', 'rate']) if (typeof l[f] !== 'number' || !Number.isFinite(l[f] as number) || (l[f] as number) < 0) defekt(`eingaenge[${i}].latenz.${f}`);
      if (l.art !== 'software' && l.art !== 'kabel') defekt(`eingaenge[${i}].latenz.art`);
      if (typeof l.gemessen_am !== 'string') defekt(`eingaenge[${i}].latenz.gemessen_am`);
    }
    if ('midi_out' in e) {
      if (e.audio === null) defekt(`eingaenge[${i}].midi_out: a cable needs a device`);
      const m = objekt(e.midi_out, `eingaenge[${i}].midi_out`);
      nurSchluessel(m, ['to', 'channel', 'port'], `eingaenge[${i}].midi_out`);
      if (!portName(m.to) || !Number.isInteger(m.channel) || (m.channel as number) < 1 || (m.channel as number) > 16
        || !(pultDevicePorts as readonly number[]).includes(m.port as number)) defekt(`eingaenge[${i}].midi_out`);
    }
    if ('lead' in e) {
      if (!('midi_out' in e)) defekt(`eingaenge[${i}].lead: a lead needs a cable`);
      const l = objekt(e.lead, `eingaenge[${i}].lead`);
      nurSchluessel(l, ['samples', 'quantum', 'by', 'measured_at'], `eingaenge[${i}].lead`);
      if (!Number.isInteger(l.samples) || (l.samples as number) < 0 || (l.samples as number) > LEAD_MAX || !Number.isInteger(l.quantum) || (l.quantum as number) < 16
        || (l.quantum as number) > 8192 || (l.by !== 'align' && l.by !== 'hand') || typeof l.measured_at !== 'string') defekt(`eingaenge[${i}].lead`);
    }
  });
  const cables = (o.eingaenge as { midi_out?: MidiOut }[]).flatMap((e) => (e.midi_out ? [e.midi_out] : []));
  for (const a of cables) for (const b of cables) if ((a.to === b.to) !== (a.port === b.port)) defekt('midi_out: one cable has one device port, one port one cable');
  const m = objekt(o.midi, 'midi');
  nurSchluessel(m, ['profil', 'port', 'frei_fuer_cypher', 'versatz_samples', 'folgen', 'encoder_faktor'], 'midi');
  if ('encoder_faktor' in m && !encoderFaktorGueltig(m.encoder_faktor)) defekt(`midi.encoder_faktor: a number from ${ENCODER_FAKTOR_MIN} to ${ENCODER_FAKTOR_MAX} expected`);
  if ('folgen' in m && typeof m.folgen !== 'boolean') defekt('midi.folgen: true or false expected');
  if ((m.profil !== null && (typeof m.profil !== 'string' || !profil(m.profil))) || (m.port !== null && !portName(m.port)) || typeof m.frei_fuer_cypher !== 'boolean') defekt('midi');
  if (m.frei_fuer_cypher && (m.port === null || m.profil === null)) defekt('midi: a release needs a device');
  if ('versatz_samples' in m && (!Number.isInteger(m.versatz_samples) || (m.versatz_samples as number) < 0 || (m.versatz_samples as number) > MIDI_VERSATZ_MAX)) {
    defekt(`midi.versatz_samples: an integer from 0 to ${MIDI_VERSATZ_MAX} expected`);
  }
  if ('controller' in o) {
    if (!Array.isArray(o.controller) || o.controller.length > CONTROLLER_PLAETZE - 1) defekt(`controller: a list of at most ${CONTROLLER_PLAETZE - 1} places expected`);
    const plaetze = new Set<number>(), ports = new Set<string>(m.port === null ? [] : [m.port as string]);
    (o.controller as unknown[]).forEach((x, i) => {
      const c = objekt(x, `controller[${i}]`);
      nurSchluessel(c, ['platz', 'port', 'name', 'folgen', 'encoder_faktor'], `controller[${i}]`);
      if ('encoder_faktor' in c && !encoderFaktorGueltig(c.encoder_faktor)) defekt(`controller[${i}].encoder_faktor: a number from ${ENCODER_FAKTOR_MIN} to ${ENCODER_FAKTOR_MAX} expected`);
      if ('folgen' in c && typeof c.folgen !== 'boolean') defekt(`controller[${i}].folgen: true or false expected`);
      if (!Number.isInteger(c.platz) || (c.platz as number) < 2 || (c.platz as number) > CONTROLLER_PLAETZE || plaetze.has(c.platz as number)) defekt(`controller[${i}].platz: a free place from 2 to ${CONTROLLER_PLAETZE} expected`);
      if (!portName(c.port) || ports.has(c.port)) defekt(`controller[${i}].port: a port name that no other place holds expected`);
      if ('name' in c && (typeof c.name !== 'string' || c.name.length < 1 || c.name.length > 40)) defekt(`controller[${i}].name`);
      plaetze.add(c.platz as number); ports.add(c.port as string);
    });
  }
  const k = o as unknown as Konfig;
  if (k.eingaenge.length === pultInputPairs) return k;
  const weitere = k.eingaenge.slice(pultInputPairs);
  return { ...k, eingaenge: [...k.eingaenge.slice(0, pultInputPairs), ...standard().eingaenge.slice(k.eingaenge.length)], ...(weitere.length ? { weitere } : {}) };
}

export class GeraeteSpeicher {
  readonly pfad: string;
  constructor(pfad: string) { this.pfad = pfad; }
  lies(): Konfig {
    let roh: string;
    try { roh = fs.readFileSync(this.pfad, 'utf8'); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return standard();
      throw e;
    }
    let j: unknown;
    try { j = JSON.parse(roh); } catch { return defekt('geraete.json is not valid JSON; the file was left untouched'); }
    return pruefeKonfig(j);
  }
  existiert(): boolean { return fs.existsSync(this.pfad); }
  schreibe(k: Konfig): void {
    const { weitere, ...kurz } = k;
    const file: Konfig = weitere ? { ...kurz, eingaenge: [...kurz.eingaenge, ...weitere] } : kurz;
    pruefeKonfig(file);
    schreibeAtomar(this.pfad, JSON.stringify(file, null, 1) + '\n');
  }
}
