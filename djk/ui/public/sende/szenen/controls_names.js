// Pure helper of the broadcast scene "regler": control path -> readable English name, kind, unit and range. No DOM, node-testable.
// Path schemes: djk/contract/pult.ts (strips, aliases erz/<n>), djk/contract/controls_lines.ts (units and ranges), beat_fx_view.js (FX arts),
// color_kinds.js (Colour FX kinds). Knob names of Baukasten graphs come from GET /graph/plaetze (see knopfNamen).
// Never returns a file name, slug or path: free texts go through sauber().

import { CONTAINER } from '../../kanaele.js';
import { numberPattern, pultSendNumbers, pultBusNumbers, pultPlaceNumbers, pultMixMaster } from '../../pult.js';

export const BEAT_FX_ARTEN = ['Echo', 'Flanger', 'Phaser', 'Filter', 'Reverb', 'Delay', 'Ping pong', 'Trans', 'Roll', 'Slip roll', 'Vinyl brake', 'Spiral'];
const BEAT_FX_PARAM1 = ['Feedback', 'Feedback', 'Resonance', 'Q', 'Size', 'Tone', 'Feedback', 'Duty', null, null, null, 'Feedback'];
export const COLOR_ARTEN = ['Filter', 'Space', 'Dub echo', 'Sweep', 'Noise', 'Crush'];
const PLAETZE = Object.fromEntries(CONTAINER.map((c) => [c.pfad, `Place ${c.id}`]));
const SEND_SUFFIX = new RegExp(String.raw`^send\/(${numberPattern(1, pultSendNumbers.length)})$`);
const BUS_KOPF = new RegExp(String.raw`^bus\/(${numberPattern(1, pultBusNumbers.length)})$`);
const FX_PFAD = new RegExp(String.raw`^fx\/(${numberPattern(1, pultSendNumbers.length)})\/(.+)$`);
const RUECKWEGE = { 1: 'Beat FX 1', 2: 'Beat FX 2', 3: 'Remix', 4: 'FX 4' };

/** Beat FX art 1..12 -> 'Echo' ... 'Spiral', else null. */
export const beatFxArt = (art) => BEAT_FX_ARTEN[Number(art) - 1] ?? null;
/** Colour FX kind 0..5 -> 'Filter' ... 'Crush', else null. */
export const colorArt = (art) => COLOR_ARTEN[Number(art)] ?? null;
/** Name of the first parameter of a Beat FX art (null when the art has none). */
export const beatFxParam1 = (art) => BEAT_FX_PARAM1[Number(art) - 1] ?? null;

/** Free text safe for the screen: rejects paths, file names and slugs (snake_case / kebab-case identifiers). Returns null when unsafe. */
export function sauber(s) {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  if (!t || t.length > 60) return null;
  if (/[\/\\]/.test(t) || /\.[A-Za-z0-9]{2,5}$/.test(t)) return null;
  if (/^[A-Za-z0-9]+([_-][A-Za-z0-9]+)+$/.test(t)) return null;
  return t;
}

const E = (label, unit, min, max, extra = {}) => ({ label, unit, min, max, ...extra });
const DB = (label, min = -60, max = 0) => E(label, 'dB', min, max, { db: true });
const SW = (label) => E(label, '', 0, 1, { schalter: true });
const PCT = (label, min = 0, max = 1) => E(label, '%', min, max, { faktor: 100, dez: 0 });
const LIN = (label, unit, min, max, dez = 1) => E(label, unit, min, max, { dez });

// Strip suffix -> spec. Ranges are the displayed ones (the core accepts -200 = off for dB rows; the scene shows it as "-inf").
const SUFFIX = {
  fader: DB('Fader'), trim: DB('Trim', -24, 24),
  'eq/tief': DB('Low EQ', -24, 6), 'eq/mitte': DB('Mid EQ', -24, 6), 'eq/hoch': DB('High EQ', -24, 6),
  'kill/tief': SW('Low kill'), 'kill/mitte': SW('Mid kill'), 'kill/hoch': SW('High kill'),
  filter: PCT('Filter', -1, 1), pan: PCT('Pan', -1, 1), mute: SW('Mute'), solo: SW('Solo'), pfl: SW('Cue'),
  xseite: E('Crossfader side', '', 0, 2, { dez: 0 }), ziel: E('Output', '', 0, 4, { dez: 0 }),
  'color/art': E('Colour FX type', '', -1, 5, { dez: 0, farbArt: true }),
  'komp/an': SW('Compressor'), 'komp/schwelle': DB('Compressor threshold', -60, 0), 'komp/ratio': LIN('Compressor ratio', ': 1', 1, 20),
  'komp/attack': LIN('Compressor attack', 'ms', 0.1, 100), 'komp/release': LIN('Compressor release', 'ms', 10, 1000, 0),
  'komp/makeup': DB('Compressor makeup', 0, 24), 'komp/mix': PCT('Compressor mix'), 'komp/sc': E('Compressor key', '', 0, pultPlaceNumbers.length, { dez: 0 }),
  'gate/an': SW('Gate'), 'gate/schwelle': DB('Gate threshold', -90, 0), 'gate/hysterese': DB('Gate hysteresis', 0, 24),
  'gate/ratio': LIN('Gate ratio', ': 1', 1, 100), 'gate/bereich': DB('Gate range', -120, 0), 'gate/attack': LIN('Gate attack', 'ms', 0.1, 500),
  'gate/hold': LIN('Gate hold', 'ms', 0, 2000, 0), 'gate/release': LIN('Gate release', 'ms', 1, 5000, 0),
  'util/balance': PCT('Balance', -1, 1), 'util/breite': LIN('Stereo width', '%', 0, 200, 0), 'util/bassmono': LIN('Bass mono', 'Hz', 0, 500, 0),
  'util/phase_l': SW('Phase left'), 'util/phase_r': SW('Phase right'), 'util/tausch': SW('Swap channels'), 'util/dc': SW('DC filter'),
  'mb/an': SW('Multiband'), 'mb/grenze_tief': LIN('Low band edge', 'Hz', 20, 20000, 0), 'mb/grenze_hoch': LIN('High band edge', 'Hz', 20, 20000, 0),
  'lim/an': SW('Limiter'), 'lim/decke': DB('Limiter ceiling', -60, 0), 'lim/abklingen': LIN('Limiter release', 'ms', 1, 2000, 0),
  stem: DB('Stem', -60, 6), transport: E('Transport', '', 0, 1),
};
const BAND = { tief: 'Low', mitte: 'Mid', hoch: 'High' };
const BAND_FELD = { schwelle: DB('threshold', -60, 0), ratio: LIN('ratio', ': 1', 1, 20), attack: LIN('attack', 'ms', 0.1, 500), release: LIN('release', 'ms', 1, 5000, 0),
  knie: DB('knee', 0, 24), makeup: DB('makeup', -24, 24), umgehen: SW('bypass') };
const GLOBAL = {
  xfader: PCT('Crossfader', -1, 1), 'master/pegel': DB('Master level', -60, 0), 'master/kleber': PCT('Master glue'),
  'cue/mix': PCT('Cue mix', -1, 1), 'cue/pegel': DB('Cue level', -60, 0), 'cue/split': SW('Cue split'), 'master/pfl': SW('Master cue'),
  'duck/tiefe': DB('Duck depth', -24, 0), 'duck/release': LIN('Duck release', 'ms', 50, 600, 0),
  'color/art': E('Colour FX type', '', 0, 5, { dez: 0, farbArt: true }), 'color/param': PCT('Colour FX amount'),
  keylock: SW('Key lock'), clock: SW('MIDI clock'), 'pm/fader': DB('Arrangement master', -60, 6),
  'spektrum/kanal': E('Spectrum channel', '', 0, pultMixMaster + 1, { dez: 0 }),
};

const roh = (ctx, n) => {   // stream display name: role, else instrument; null = none or unsafe
  const s = ctx?.stroeme?.[n] ?? ctx?.stroeme?.[String(n)];
  return sauber(s?.rolle) ?? sauber(s?.name);
};
const strom = (ctx, n) => { const r = roh(ctx, n); return r ? `Stream ${n} · ${r}` : `Stream ${n}`; };
const knopfName = (ctx, pfad, k) => sauber(ctx?.knopfName?.(pfad)) ?? `Knob ${k}`;

/** Spec for a strip suffix: a table row, or a band row mb/<band>/<field>, or a send row. Null = unknown. */
function suffixSpec(suf, ctx, zug) {
  if (SUFFIX[suf]) return SUFFIX[suf];
  let m = SEND_SUFFIX.exec(suf);
  if (m) return DB(`${RUECKWEGE[m[1]]} send`);
  m = /^mb\/(tief|mitte|hoch)\/(\w+)$/.exec(suf);
  if (m && BAND_FELD[m[2]]) return { ...BAND_FELD[m[2]], label: `${BAND[m[1]]} band ${BAND_FELD[m[2]].label}` };
  m = /^stem\/(drums|bass|vocals|other)$/.exec(suf);
  if (m) return { ...SUFFIX.stem, label: `${m[1][0].toUpperCase()}${m[1].slice(1)} stem` };
  return null;
}

/**
 * reglerInfo(pfad, ctx) -> { pfad, kind: 'fader'|'knob', name, label, unit, min, max, [db], [schalter], [faktor], [dez], [farbArt] } | null
 * ctx (all optional): { stroeme: {n: {rolle, name}}, knopfName(pfad) -> string|null }.
 * name = full readable title ("Stream 3 · Piano · Hall send"), label = the control part only ("Fader").
 */
export function reglerInfo(pfad, ctx = {}) {
  if (typeof pfad !== 'string' || !pfad) return null;
  const teile = pfad.split('/');
  const bau = (spec, kopf) => {
    const kind = spec.schalter ? 'knob' : (teile[teile.length - 1] === 'fader' ? 'fader' : 'knob');
    const { label, ...rest } = spec;
    return { pfad, kind, ...rest, label, name: kopf ? `${kopf} · ${label}` : label };
  };
  let m;
  // erz/<n>/...: stream alias
  if ((m = /^erz\/(\d+)\/(.+)$/.exec(pfad))) {
    const n = Number(m[1]), rest = m[2];
    const bk = /^bk\/(\d+)$/.exec(rest);
    if (bk) return bau(PCT(knopfName(ctx, pfad, bk[1])), strom(ctx, n));
    const s = suffixSpec(rest, ctx);
    return s ? bau(s, strom(ctx, n)) : null;
  }
  if ((m = /^strom\/(\d+)\/(bk\/(\d+)|komp\/.+)$/.exec(pfad))) {
    const n = Number(m[1]);
    if (m[3]) return bau(PCT(knopfName(ctx, pfad, m[3])), strom(ctx, n));
    const s = suffixSpec(m[2], ctx);
    return s ? bau(s, strom(ctx, n)) : null;
  }
  // place strips deck/1, deck/2, pad/1, pad/2 and buses bus/<n>
  const platz = PLAETZE[teile.slice(0, 2).join('/')];
  const bus = BUS_KOPF.test(teile.slice(0, 2).join('/')) ? `Bus ${teile[1]}` : null;
  if ((platz || bus) && teile.length > 2) {
    const rest = teile.slice(2).join('/');
    const bk = /^bk\/(\d+)$/.exec(rest);
    if (bk) return bau(PCT(knopfName(ctx, pfad, bk[1])), platz ?? bus);
    const s = suffixSpec(rest, ctx);
    return s ? bau(s, platz ?? bus) : null;
  }
  // master/*
  if (teile[0] === 'master') {
    const bk = /^master\/bk\/(\d+)$/.exec(pfad);
    if (bk) return bau(PCT(knopfName(ctx, pfad, bk[1])), 'Master');
    return GLOBAL[pfad] ? bau(GLOBAL[pfad], null) : null;
  }
  // send returns fx/<1..4>: Beat FX units 1/2 (knobs), Remix station fx/3, graph knobs on fx/3 and fx/4
  if ((m = FX_PFAD.exec(pfad))) {
    const u = Number(m[1]), rest = m[2];
    const kopf = ctx?.fxArt?.[u] && beatFxArt(ctx.fxArt[u]) && u <= 2 ? `Beat FX ${u} · ${beatFxArt(ctx.fxArt[u])}` : RUECKWEGE[u];
    const bk = /^bk\/(\d+)$/.exec(rest);
    if (bk) return bau(PCT(knopfName(ctx, pfad, bk[1])), kopf);
    const f = { notenwert: LIN('Note length', 'beat', 0.03125, 4, 2), rueckkopplung: PCT('Feedback', 0, 0.95), rueckweg: DB('Return level', -60, 0) }[rest];
    return f ? bau(f, kopf) : null;
  }
  // arrangement: spur/<n>/..., grp/<n>/..., ret/<n>/..., plug/<h>/k<m>
  if ((m = /^spur\/(\d+)\/(.+)$/.exec(pfad))) {
    const bk = /^bk\/(\d+)$/.exec(m[2]);
    const s = bk ? PCT(`Knob ${bk[1]}`) : (suffixSpec(m[2], ctx) ?? (GLOBAL[m[2]] ?? null));
    return s ? bau(s, `Track ${m[1]}`) : null;
  }
  if ((m = /^grp\/(\d+)\/(fader|pan|mute|solo|cue|send\/\d+)$/.exec(pfad))) {
    const s = m[2] === 'cue' ? SW('Cue') : suffixSpec(m[2], ctx);
    return s ? bau(m[2] === 'fader' ? DB('Fader', -60, 6) : s, `Group ${m[1]}`) : null;
  }
  if ((m = /^ret\/(\d)\/(.+)$/.exec(pfad))) {
    const hall = /^hall\/(\w+)$/.exec(m[2]);
    const s = hall ? (hall[1] === 'an' ? SW('Hall') : PCT(`Hall ${hall[1]}`)) : (m[2] === 'fader' ? DB('Fader', -60, 6) : suffixSpec(m[2], ctx));
    return s ? bau(s, `Return ${m[1]}`) : null;
  }
  if ((m = /^plug\/(\d+)\/k(\d+)$/.exec(pfad))) return bau(PCT(`Knob ${m[2]}`), `Plugin ${m[1]}`);
  if ((m = /^plugi\/(\d+)\/k(\d+)$/.exec(pfad))) return bau(PCT(`Knob ${m[2]}`), `Plugin instrument ${m[1]}`);   // ADR 052
  return GLOBAL[pfad] ? bau(GLOBAL[pfad], null) : null;
}

/** Info for a Beat FX / Colour FX / Remix move that has no control path: ziel.einheit (1, 2 = Beat FX, 3 = Remix) and a readable param. */
export function fxInfo(einheit, art, param) {
  const u = Number(einheit);
  const p = sauber(param) ?? 'Amount';
  let kopf;
  if (u === 3) kopf = 'Remix';
  else if (u === 1 || u === 2) kopf = beatFxArt(art) ? `Beat FX ${u} · ${beatFxArt(art)}` : `Beat FX ${u}`;
  else return null;
  return { kind: 'knob', unit: '%', min: 0, max: 1, faktor: 100, dez: 0, label: p, name: `${kopf} · ${p}` };
}

/** Colour FX header: 'Colour FX · Dub echo' (kind index 0..5), without index just 'Colour FX'. */
export const colorName = (art) => (colorArt(art) ? `Colour FX · ${colorArt(art)}` : 'Colour FX');

/** Text of a value: "-12.0 dB", "-inf dB", "ON", "42 %", "Dub echo". */
export function formatWert(info, wert) {
  if (!info || typeof wert !== 'number' || !Number.isFinite(wert)) return '';
  if (info.schalter) return wert >= 0.5 ? 'ON' : 'OFF';
  if (info.farbArt) return wert < 0 ? 'Follow' : (colorArt(Math.round(wert)) ?? '');
  if (info.db) return wert <= -100 ? '-inf dB' : `${wert.toFixed(1)} dB`;
  const v = wert * (info.faktor ?? 1);
  const dez = info.dez ?? 1;
  const t = v.toFixed(dez);
  return info.unit ? `${t} ${info.unit}` : t;
}

/** Value -> 0..1 on the displayed range (clamped). -inf dB maps to 0. */
export function normiere(info, wert) {
  if (!info || typeof wert !== 'number' || !Number.isFinite(wert) || info.max === info.min) return 0;
  return Math.max(0, Math.min(1, (wert - info.min) / (info.max - info.min)));
}

/**
 * knopfNamen(plaetze) -> (pfad) => string | null, from the body of GET /graph/plaetze ({plaetze:[{knopf_praefix, knoepfe:[{k,name}]}]}).
 * Stream alias erz/<n>/bk/<k> is looked up as strom/<n>/bk/<k>.
 */
export function knopfNamen(plaetze) {
  const tab = new Map();
  for (const p of plaetze?.plaetze ?? plaetze ?? []) {
    if (!p?.knopf_praefix) continue;
    for (const k of p.knoepfe ?? []) if (k?.name) tab.set(`${p.knopf_praefix}${k.k}`, k.name);
  }
  return (pfad) => tab.get(String(pfad).replace(/^erz\/(\d+)\//, 'strom/$1/')) ?? null;
}
