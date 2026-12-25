// Broadcast page (sende.html): the `regie` event. One successful write request of either source becomes one event that says
// WHERE in the studio something was just changed, so that the page can show that place. Pure function, no server state:
// everything the table needs to know about the studio comes in through `RegieWissen`.
//
// Rules (the contract of the plan 2026-12-13-sendeansicht.md, task S1):
//  - only successful (status < 400) non-GET requests produce an event; a dry run (strudel pruefen) and the page's own
//    reading/telemetry posts produce none
//  - the event is built field by field from a whitelist; a body field that is not named here never reaches the event
//  - `label` is a short readable English text built from a fixed template and a display name (stream, machine type, fx
//    kind), never a slug, a file name, a path or a project name
//  - art 'sonst' carries no payload at all (no label, no target)

import { PLAYER_TRACKS, HALVES, HALF_TRACKS, halfOfTrack } from './loop_address.ts';
import { RAWLINE_KNOPF_NAMEN } from './rawline_knopfnamen.ts';
import { containerVonPfad, memberOfPath, pultBusPfad, pultContainerPfad, pultContainerPlayer, pultMachinePlaces, pultPlaceIds, pultPlaceKinds } from '../../../contract/pult.ts';
import { chainSlotOf } from '../../chain.ts';
export type RegieArt = 'muster' | 'regler' | 'maschine' | 'fx' | 'loop' | 'szene' | 'spur' | 'graph' | 'klang' | 'tempo' | 'auto' | 'sonst';
export interface RegieZiel { strom?: number; kanal?: string; platz?: number; spur?: number; pfad?: string; einheit?: number }
export interface RegieEreignis {
  t: number; quelle: 'cypher' | 'andreas'; art: RegieArt; ziel: RegieZiel;
  ab_beat?: number; takte?: number; text?: string; von?: number; nach?: number; param?: string; label?: string;
}
export interface RegieWissen {
  /** display name of a stream ("Stream 3 · Grand piano"), null when unknown */
  stromName(strom: number): string | null;
  /** display name of the machine type on a place ("RB-338"), null when the place holds none */
  maschinenName(platz: number): string | null;
  /** the last known value of a control path before this write, null when unknown */
  reglerAlt(pfad: string): number | null;
}
export interface RegieEingang {
  methode: string; pfad: string; status: number; quelle: 'cypher' | 'andreas';
  koerper: Record<string, unknown> | null; antwort: unknown; t: number;
}

const MAX_TEXT = 32768;
export const FX_NAMEN: Record<number, string> = { 1: 'Echo', 2: 'Flanger', 3: 'Phaser', 4: 'Filter', 5: 'Reverb', 6: 'Delay', 7: 'Ping pong', 8: 'Trans',
  9: 'Roll', 10: 'Slip roll', 11: 'Vinyl brake', 12: 'Spiral' };
const MASCHINEN_TYPEN: Record<string, string> = { rb338: 'RB-338', takt16: 'TAKT-16', lowline: 'LOWLINE', rawline: 'RAWLINE', frei: 'Box' };
const RB_PARAM: Record<string, string> = { lautstaerke: 'Volume', wellenform: 'Waveform', cutoff: 'Cutoff', resonanz: 'Resonance', env_mod: 'Env mod',
  decay: 'Decay', accent: 'Accent', tune: 'Tune' };

// pure UI traffic and read-only posts: no event at all
const STUMM = [
  /^\/seite\/fehler$/, /^\/controller\//, /^\/ansage$/, /^\/strudel\/ereignisse$/, /^\/schritte$/, /^\/vorhoeren$/, /^\/kits\/vorhoeren$/, /^\/wave\//,
  /^\/analyse\//, /^\/inhalt\/analyse/, /^\/lernen\//, /^\/hand\/(schluessel|bremse)/, /^\/sendung\/geheimnis/, /^\/kopplung/,
];

const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
const ganzIn = (x: unknown, lo: number, hi: number): number | undefined => (typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi ? x : undefined);
const abBeatVon = (antwort: unknown): number | undefined => {
  if (typeof antwort !== 'object' || antwort === null) return undefined;
  const a = antwort as { ab_beat?: unknown; felder?: { ab_beat?: unknown } | null };
  return num(a.ab_beat) ?? num(a.felder?.ab_beat);
};
/** a name a person reads: letters, digits, blanks and a few marks; anything that looks like a path, a file or a slug is dropped */
export function lesbar(x: unknown, max = 40): string | null {
  if (typeof x !== 'string') return null;
  const s = x.replace(/\s+/g, ' ').trim();
  if (!s || s.length > max || !/^[\p{L}\p{N} ()'+&·,-]+$/u.test(s)) return null;
  if (/^[a-z0-9]+(-[a-z0-9]+)+$/.test(s)) return null;   // kebab-case slug
  return s;
}

/** the control path of a /regler write → readable control name (never the path itself) */
export function reglerName(pfad: string): string {
  const t: [RegExp, string][] = [
    [/\/fader$/, 'Fader'], [/\/trim$/, 'Trim'], [/\/pan$/, 'Pan'], [/\/mute$/, 'Mute'], [/\/solo$/, 'Solo'], [/\/pfl$/, 'Cue'],
    [/\/eq\/tief$/, 'Low EQ'], [/\/eq\/mitte$/, 'Mid EQ'], [/\/eq\/hoch$/, 'High EQ'],
    [/\/kill\/tief$/, 'Low kill'], [/\/kill\/mitte$/, 'Mid kill'], [/\/kill\/hoch$/, 'High kill'],
    [/\/filter$/, 'Filter'], [/\/send\/(\d+)$/, 'Send'], [/\/xseite$/, 'Crossfader side'], [/\/stem\//, 'Stem level'],
    [/color\/art$/, 'Colour FX type'], [/color\/param$/, 'Colour FX amount'], [/^xfader$/, 'Crossfader'], [/^master\/pegel$/, 'Master level'],
    [/^master\/kleber$/, 'Master glue'], [/^spektrum\/kanal$/, 'Analyser source'], [/\/komp\//, 'Compressor'], [/\/gate\//, 'Gate'],
    [/\/lim\//, 'Limiter'], [/\/mb\//, 'Multiband'], [/\/util\//, 'Utility'], [/^fx\/\d\/notenwert$/, 'Note value'], [/^fx\/\d\/rueckkopplung$/, 'Feedback'],
    [/^fx\/\d\/rueckweg$/, 'Return'], [/\/hall\//, 'Reverb'], [/\/bk\/\d+$/, 'Knob'], [/^keylock$/, 'Keylock'], [/^duck\//, 'Ducking'],
    [/\/on$/, 'Effect on'], [/\/mix$/, 'Effect mix'], [/\/order$/, 'Effect order'],   // effect chains; last, the compressor's mix is taken above
  ];
  for (const [re, n] of t) { const m = re.exec(pfad); if (m) return n === 'Send' && m[1] ? `Send ${m[1]}` : n; }
  return 'Control';
}
function artVonPfad(pfad: string): 'fx' | 'regler' { return /^fx\/|^color\/|\/color\/|\/fx\/\d$/.test(pfad) ? 'fx' : 'regler'; }
// a knob or switch of an effect-chain slot (deck/1.2/bk/3, master.2/on) belongs to its strip: the same path on the strip itself
const aufStreifen = (pfad: string): string => {
  const m = /^(.+?)\/(bk\/\d+|on|mix)$/.exec(pfad), s = m ? chainSlotOf(m[1]) : null;
  return m && s ? `${s.strip}/${m[2]}` : pfad;
};
// the place a control path belongs to: a strip of the console table, or a player row (deck/3 is the player of place C)
function platzVonRegler(voll: string): number | null {
  const pfad = aufStreifen(voll), spieler = memberOfPath('player', pfad);
  return containerVonPfad(pfad) ?? (spieler ? (pultContainerPlayer as readonly (number | null)[]).indexOf(spieler.member) + 1 : null);
}
/** a place as the page names it: by its letter, the loop player by its name */
const platzName = (n: number): string => (pultPlaceKinds[n - 1] === 'loops' ? 'Loop player' : `Deck ${pultPlaceIds[n - 1]}`);
function zielVonPfad(pfad: string): RegieZiel {
  const z: RegieZiel = { pfad };
  const platz = platzVonRegler(pfad), bus = memberOfPath('bus', pfad);
  let m: RegExpExecArray | null;
  if (platz !== null) { z.kanal = pultContainerPfad[platz - 1]; z.platz = platz; }
  else if ((m = /^(?:erz|strom)\/(\d+)\//.exec(pfad))) { z.strom = Number(m[1]); z.kanal = `erz/${m[1]}`; }
  else if (bus) z.kanal = pultBusPfad[bus.member - 1];
  else if ((m = /^spur\/(\d+)\//.exec(pfad))) z.spur = Number(m[1]);
  else if ((m = /^fx\/(\d)\//.exec(pfad))) z.einheit = Number(m[1]);
  return z;
}
function wer(voll: string, w: RegieWissen): string {
  const pfad = aufStreifen(voll);
  let m: RegExpExecArray | null;
  if ((m = /^(?:erz|strom)\/(\d+)\//.exec(pfad))) return w.stromName(Number(m[1])) ?? `Stream ${m[1]}`;
  if ((m = /^deck\/(\d+)\//.exec(pfad))) return `Deck ${m[1]}`;
  if ((m = /^pad\/(\d+)\//.exec(pfad))) return `Pad ${m[1]}`;
  if ((m = /^bus\/(\d+)\//.exec(pfad))) return `Bus ${m[1]}`;
  const ort = memberOfPath('place', pfad);   // the places without an older label: by their letter
  if (ort?.rest) return platzName(ort.member);
  if ((m = /^spur\/(\d+)\//.exec(pfad))) return `Track ${m[1]}`;
  if ((m = /^grp\/(\d+)\//.exec(pfad))) return `Group ${m[1]}`;
  if ((m = /^ret\/(\d)\//.exec(pfad))) return `Return ${m[1]}`;
  if ((m = /^fx\/(\d)\//.exec(pfad))) return `Beat FX ${m[1]}`;
  if (/^color\/|\/color\//.test(pfad)) return 'Colour FX';
  if (/^master\/|^pm\//.test(pfad)) return 'Master';
  return 'Mixer';
}

type Bau = (e: RegieEingang, w: RegieWissen) => Omit<RegieEreignis, 't' | 'quelle'> | null;
interface Eintrag { test: (pfad: string) => boolean; bau: Bau }
const exakt = (...p: string[]) => (pfad: string) => p.includes(pfad);
const vor = (pre: string) => (pfad: string) => pfad === pre || pfad.startsWith(`${pre}/`);

const MASCHINE_TAT: Record<string, string> = { neu: 'new machine', leeren: 'cleared', start: 'launch', stopp: 'stop', fill: 'fill', raster: 'grid', zelle: 'pattern cell',
  noten: 'notes', schritt: 'step', muster: 'pattern', note: 'note', aufnahme: 'recording', aufnahme_zurueck: 'recording undone', aufnahme_quant: 'recording setting', aufnahme_nachquant: 'recording requantised', befehle: 'edit', live: 'knob',
  kanal: 'channel', text: 'text edit', modul: 'module', ins_studio: 'sent to the studio' };
const LOOPDECK_TAT: Record<string, string> = { start: 'launch', sprung: 'jump', stopp: 'stop', szene: 'scene', laden: 'load a loop', zelle: 'cell', bewegen: 'move',
  raster: 'grid', spur: 'track', effekt: 'effect', leeren: 'cleared', neu: 'new deck' };

const TABELLE: Eintrag[] = [
  { test: exakt('/strudel'), bau: (e, w) => {
    const d = e.koerper ?? {};
    if (d.pruefen === true) return null;   // dry run: nothing was written
    const strom = ganzIn(d.strom, 1, 16);
    const text = typeof d.text === 'string' && d.text.length <= MAX_TEXT ? d.text : undefined;
    const name = strom !== undefined ? (w.stromName(strom) ?? `Stream ${strom}`) : 'Stream';
    return { art: 'muster', ziel: strom !== undefined ? { strom, kanal: `erz/${strom}` } : {}, ...(text !== undefined ? { text } : {}),
      ...(abBeatVon(e.antwort) !== undefined ? { ab_beat: abBeatVon(e.antwort) } : {}), label: `${name}: new pattern` };
  } },
  { test: exakt('/strudel/autonom'), bau: (e, w) => {
    const d = e.koerper ?? {}, strom = ganzIn(d.strom, 1, 16);
    if (strom === undefined || typeof d.an !== 'boolean') return null;
    return { art: 'auto', ziel: { strom, kanal: `erz/${strom}` }, nach: d.an ? 1 : 0, label: `${w.stromName(strom) ?? `Stream ${strom}`}: AUTO ${d.an ? 'on' : 'off'}` };
  } },
  { test: exakt('/strudel/gruppe'), bau: () => ({ art: 'muster', ziel: {}, label: 'Stream group: new pattern' }) },
  { test: exakt('/regler'), bau: (e, w) => {
    const d = e.koerper ?? {}, pfad = d.pfad;
    if (typeof pfad !== 'string' || pfad.length > 80 || !/^[a-z0-9_/.]+$/.test(pfad)) return null;
    const nach = num(d.nach), takte = num(d.takte), von = w.reglerAlt(pfad), param = reglerName(pfad);
    return { art: artVonPfad(pfad), ziel: zielVonPfad(pfad), ...(von !== null ? { von } : {}), ...(nach !== undefined ? { nach } : {}),
      ...(takte !== undefined && takte > 0 ? { takte } : {}), ...(abBeatVon(e.antwort) !== undefined ? { ab_beat: abBeatVon(e.antwort) } : {}),
      param, label: `${wer(pfad, w)}: ${param}` };
  } },
  { test: vor('/maschine'), bau: (e, w) => {
    const verb = e.pfad.slice('/maschine/'.length), d = e.koerper ?? {};
    const platz = ganzIn(d.platz, 1, pultMachinePlaces), spur = ganzIn(d.spur, 1, 16);
    const typ = platz !== undefined ? w.maschinenName(platz) : null;
    const wo = platz !== undefined ? `Machine ${pultPlaceIds[platz - 1]}${typ ? ` (${typ})` : ''}` : 'Machine';
    const tat = MASCHINE_TAT[verb] ?? 'edit';
    const o: Omit<RegieEreignis, 't' | 'quelle'> = { art: 'maschine', ziel: { ...(platz !== undefined ? { platz } : {}), ...(spur !== undefined ? { spur } : {}) }, label: `${wo}: ${tat}` };
    const ab = abBeatVon(e.antwort);
    if (ab !== undefined) o.ab_beat = ab;
    if (verb === 'live') {
      const wert = num(d.wert), p = typeof d.param === 'string' ? d.param : '';
      const km = /^k([1-9][0-9]?)$/.exec(p);
      const name = RB_PARAM[p] ?? (km ? `Knob ${km[1]}` : undefined);
      if (wert !== undefined) o.nach = wert;
      if (name) {
        o.param = name;
        // a RAWLINE knob shows its panel name in the label; `param` stays `Knob n` (the broadcast scene reads the number from it)
        const tafel = km && typ === MASCHINEN_TYPEN.rawline ? RAWLINE_KNOPF_NAMEN[Number(km[1])] : undefined;
        o.label = `${wo}: ${tafel ?? name}`;
      }
    }
    if (verb === 'start') { const m = ganzIn(d.muster, 1, 16); if (m !== undefined) o.label = `${wo}: launch pattern ${m}`; }
    if (verb === 'fill' && (d.an === 0 || d.an === 1)) o.label = `${wo}: fill ${d.an ? 'on' : 'off'}`;
    return o;
  } },
  { test: exakt('/fx'), bau: (e) => {
    const d = e.koerper ?? {}, einheit = ganzIn(d.einheit, 1, 2), art = ganzIn(d.art, 1, 12);
    if (einheit === undefined) return null;
    const name = art !== undefined ? FX_NAMEN[art] : undefined;
    const wet = num(d.wet);
    return { art: 'fx', ziel: { einheit }, ...(wet !== undefined ? { nach: wet, param: 'Wet' } : {}),
      label: `Beat FX ${einheit}${name ? `: ${name}` : ''}${typeof d.an === 'boolean' ? (d.an ? ' on' : ' off') : ''}` };
  } },
  { test: exakt('/fx/zuweisung'), bau: () => ({ art: 'fx', ziel: {}, label: 'Beat FX: channel assignment' }) },
  { test: exakt('/fx/routing'), bau: () => ({ art: 'fx', ziel: {}, label: 'Beat FX: routing' }) },
  { test: vor('/loopdeck'), bau: (e) => {
    const verb = e.pfad.slice('/loopdeck/'.length), d = e.koerper ?? {};
    // the event places a track of the loop player by its half (`einheit`) and its lane inside the half (`spur`)
    const track = ganzIn(d.track, 1, PLAYER_TRACKS);
    const half = track === undefined ? ganzIn(d.haelfte, 1, HALVES) : halfOfTrack(track), lane = track === undefined ? undefined : (track - 1) % HALF_TRACKS + 1;
    const name = track !== undefined ? `Loop player track ${track}` : `Loop player${half !== undefined ? ` tracks ${(half - 1) * HALF_TRACKS + 1} to ${half * HALF_TRACKS}` : ''}`;
    const o: Omit<RegieEreignis, 't' | 'quelle'> = { art: 'loop', ziel: { ...(half !== undefined ? { einheit: half } : {}), ...(lane !== undefined ? { spur: lane } : {}) },
      label: `${name}: ${LOOPDECK_TAT[verb] ?? 'edit'}` };
    const ab = abBeatVon(e.antwort);
    if (ab !== undefined) o.ab_beat = ab;
    return o;
  } },
  { test: exakt('/loop'), bau: (e) => {
    const d = e.koerper ?? {}, beats = ganzIn(d.beats, 1, 128);
    if (d.aktion === 'rec') return { art: 'loop', ziel: {}, ...(beats !== undefined ? { takte: beats / 4 } : {}), label: `Recording${beats !== undefined ? ` ${beats} beats` : ''} into the loop library` };
    return { art: 'loop', ziel: {}, label: 'Loop library: edit' };
  } },
  { test: exakt('/loops/aus-katalog'), bau: () => ({ art: 'loop', ziel: {}, label: 'Loop library: new loop' }) },
  { test: exakt('/szene', '/aufbau'), bau: (e) => (/^(liste|zeige|plan)$/.test(String(e.koerper?.aktion)) ? null : {   // a read is no show event
    art: 'szene', ziel: {}, ...(abBeatVon(e.antwort) !== undefined ? { ab_beat: abBeatVon(e.antwort) } : {}), label: e.pfad === '/szene' ? 'Scene change' : 'Build-up' }) },
  { test: exakt('/spur', '/spur/aendern', '/spur/stopp', '/bogen'), bau: (e) => {
    const d = e.koerper ?? {};
    if (d.prepare === true || d.discard !== undefined || d.probe === true) return null;   // stored for later or a dry run: nothing plays
    const sp = (typeof d.spur === 'object' && d.spur !== null ? d.spur : {}) as { fahrten?: unknown };
    const fahrten = Array.isArray(sp.fahrten) ? sp.fahrten : [];
    let takte: number | undefined;
    for (const f of fahrten) { const t = num((f as { takte?: unknown } | null)?.takte); if (t !== undefined && (takte === undefined || t > takte)) takte = t; }
    const ab = abBeatVon(e.antwort);
    const label = e.pfad === '/spur/stopp' ? 'Automation stopped' : e.pfad === '/bogen' ? 'Arc started'
      : e.pfad === '/spur/aendern' ? 'Automation changed' : `Automation started${fahrten.length ? ` (${fahrten.length} move${fahrten.length === 1 ? '' : 's'})` : ''}`;
    return { art: 'spur', ziel: {}, ...(takte !== undefined && takte > 0 ? { takte } : {}), ...(ab !== undefined ? { ab_beat: ab } : {}), label };
  } },
  { test: exakt('/graph', '/graph/platz', '/graphen/modulation', '/presets/anwenden'), bau: (e, w) => {
    const d = e.koerper ?? {}, genannt = typeof d.kanal === 'string' ? d.kanal : '', slot = chainSlotOf(genannt);
    const k = slot && slot.slot > 1 ? slot.strip : genannt;
    const kanal = /^(erz|strom|deck|bus)\/\d{1,2}$/.test(k) || (pultContainerPfad as readonly string[]).includes(k) ? k : undefined;
    const strom = kanal && /^(erz|strom)\//.test(kanal) ? Number(kanal.split('/')[1]) : undefined;
    const wo = strom !== undefined ? (w.stromName(strom) ?? `Stream ${strom}`) : 'Instrument';
    return { art: 'graph', ziel: { ...(kanal ? { kanal: strom !== undefined ? `erz/${strom}` : kanal } : {}), ...(strom !== undefined ? { strom } : {}) },
      label: e.pfad === '/graphen/modulation' ? `${wo}: modulation` : `${wo}: instrument graph` };
  } },
  { test: exakt('/graph/chain'), bau: (e, w) => {
    const s = chainSlotOf(String(e.koerper?.channel ?? ''));
    return s ? { art: 'graph', ziel: { kanal: s.strip }, label: `${wer(`${s.strip}/on`, w)}: effect chain` } : null;
  } },
  { test: exakt('/klang'), bau: (e, w) => {
    const d = e.koerper ?? {};
    if (!['lade', 'setze', 'fahre', 'param'].includes(String(d.aktion))) return null;
    const strom = d.gruppe === 'bass' ? 2 : d.gruppe === 'melodie' ? 3 : undefined;
    const tat = d.aktion === 'lade' ? 'new sound' : d.aktion === 'fahre' ? 'sound sweep' : 'sound edit';
    return { art: 'klang', ziel: strom !== undefined ? { strom, kanal: `erz/${strom}` } : {}, label: `${strom !== undefined ? (w.stromName(strom) ?? `Stream ${strom}`) : 'Synth'}: ${tat}` };
  } },
  { test: exakt('/tempo'), bau: (e, w) => {
    const bpm = num((e.koerper ?? {}).bpm);
    return { art: 'tempo', ziel: {}, ...(bpm !== undefined ? { nach: bpm } : {}), ...(abBeatVon(e.antwort) !== undefined ? { ab_beat: abBeatVon(e.antwort) } : {}),
      label: bpm !== undefined ? `Tempo to ${Math.round(bpm * 10) / 10} BPM` : 'Tempo change' };
  } },
];

/** One finished request → one regie event, or null (a read, a refused write, a dry run, page telemetry). */
export function klassiere(e: RegieEingang, w: RegieWissen): RegieEreignis | null {
  if (e.methode === 'GET' || e.methode === 'HEAD' || e.methode === 'OPTIONS') return null;
  if (!(e.status >= 200 && e.status < 400)) return null;
  if (STUMM.some((re) => re.test(e.pfad))) return null;
  const k = TABELLE.find((x) => x.test(e.pfad));
  if (!k) return { t: e.t, quelle: e.quelle, art: 'sonst', ziel: {} };   // no payload, no label
  const o = k.bau(e, w);
  if (o === null) return null;
  return { t: e.t, quelle: e.quelle, ...o };
}
