// Live dock: the pure card model of the EFFECTS tab (DJ and LIVE). One function turns a live snapshot into the generic cards of the dock;
// the rest are menu entries and knob value conversions. No DOM, no I/O (tested in Node: tests/live_dock_model.test.mjs).
// The rule this model carries: an instrument is only the subtitle of a card (with CHANGE, the front knobs, OPEN), never a chip;
// an effect is only a chip named like the effect; the word INSERT labels nothing.
//
// Snapshot: { strome: [stream numbers of the placed Strudel module], regler: {path: value}, geladen: {channel: graphName}, graphen: [{name, art, kategorie?, prinzip?, regler_namen?}],
//   front: {graphName: [{param, name, vorgabe}]}, hostNamen: {channel: name},
//   hostFront: {channel: {name?, knoepfe: [{param, name, vorgabe}]}} (plate knobs of a host instrument; absent while loading or without controls), inhalt: {channel: text}, gewaehlt: channel,
//   limiter: {gebaut, grund}, chain: chain_state.js, now: ms }.
// A strip with an effect chain (pult.json chain_strips) carries `chain` (chain_model.js chainOf) and shows it as the chip row of chain_row.js; a stream
// channel holds one effect, shown as one chip in the head with + INSERT.
import { GRAPH_KANAL_ART, KOMP_SCHLUESSEL, KOMP_PRESETS, graphWahlOptionen, instrumentQuellen } from '../effects.js';
import { KOMP_SECHS } from '../comp_controls_table.js';
import { SPEKTRUM_QUELLEN } from '../spectrum.js';
import { pultPlaceColour } from '../pult.js';
import { CONTAINER, BUSSE, STROEME, fxIndex, stromKanal, stromName } from '../kanaele.js';
import { pultStreamSendTargets } from '../pult.js';
import { INSTRUMENT_KIND_STREAMS } from '../pult_derived.js';
import { CHAIN_STRIPS } from '../chain_names.js';
import { chainOf } from './chain_model.js';
import { deviceShort, deviceTip, SHORT_MAX } from '../device_names.js';

/** [id, short label, name, colour] of the four container cards, in the order of the tabs. */
export const LIVE_KANAELE = CONTAINER.map((c, i) => [c.pfad, c.id, c.id, pultPlaceColour[i]]);
/** The channel cards of the dock: the four containers, then the aliases of the streams of the placed Strudel module (`strome`: the stream numbers of the
 *  module rows; none when no module is placed). A stream without an alias strip has no card. Card = [id, short label, name, colour]. */
export const liveKanaele = (strome = []) => [...LIVE_KANAELE,
  ...[...new Set(strome)].filter((n) => STROEME.includes(n)).sort((a, b) => a - b).map((n) => [stromKanal(n), `S${n}`, stromName(n), 'var(--c)'])];
/** The effect returns (cards of the EFFECTS row). */
export const LIVE_RUECKGAENGE = pultStreamSendTargets.map((k) => [k, k.split('/')[1], `FX${k.split('/')[1]}`, 'var(--c2)']);
/** Mixer index of a channel (komp/sc = index + 1); a copy of FX_INDEX of effects_gemeinsam.js (a page module); the test binds it to FX_REITER. */
export const FX_INDEX = Object.fromEntries(CONTAINER.map((c) => [c.pfad, fxIndex(c.pfad)]));

/** The most knobs a live card shows for a graph or a host plate. The project docks keep MAX_FRONT (6) of dock/bausteine.js. */
export const LIVE_FRONT_MAX = 8;
const BUS_KANAELE = [...BUSSE];
const SURGE_HOST_KANAELE = INSTRUMENT_KIND_STREAMS.map(stromKanal);   // streams 2 (bass) and 3 (melody) play a host instrument while no graph is loaded
const CHIP_ZEICHEN = SHORT_MAX;   // a stream card has room for a whole title; only a longer name of his own is cut

const wert = (stand, pfad, vorgabe = 0) => stand?.regler?.[pfad] ?? vorgabe;
const an = (stand, pfad) => wert(stand, pfad) >= 0.5;
const geladenVon = (stand, kanal) => stand?.geladen?.[kanal] ?? '';
const kuerze = (name) => (name.length > CHIP_ZEICHEN ? `${name.slice(0, CHIP_ZEICHEN)}…` : name);

/** The kind of the graph loaded on a channel: null for an empty name, the graph's own `art` from the /graphen list,
 *  and for an unknown name the kind the channel's picker offers. */
export function graphArtVon(kanal, name, graphen) {
  if (!name) return null;
  const g = (graphen ?? []).find((x) => x && x.name === name);
  if (g && (g.art === 'instrument' || g.art === 'effekt')) return g.art;
  return GRAPH_KANAL_ART[kanal] ?? null;
}

function knoepfeVon(stand, kanal, name, graph, hoechstens) {
  const liste = graph ? stand?.front?.[graph] : null;
  if (!Array.isArray(liste)) return [];
  return liste.slice(0, hoechstens).map((k) => ({ param: `bk:${k.param}`, name: k.name, titel: `${k.name} of ${name}`, vorgabe: k.vorgabe }));
}
function hostKnoepfe(stand, kanal, name) {
  const liste = stand?.hostFront?.[kanal]?.knoepfe;
  if (!Array.isArray(liste)) return [];
  return liste.slice(0, LIVE_FRONT_MAX).map((k) => ({ param: `host:${k.param}`, name: k.name, titel: `${k.name} of ${name}`, vorgabe: k.vorgabe }));
}
function effektChip(kanal, name, graph) {
  return { teil: 'insert', text: kuerze(deviceShort(graph)), titel: `Effect ${deviceTip(graph)} on ${name}`, an: true, art: 'effekt', gr: false };
}
const schluesselName = (sc) => KOMP_SCHLUESSEL.find(([w]) => w === sc)?.[1] ?? `#${sc}`;

function kanalKarte(stand, [id, kurz, name, farbe]) {
  const graph = geladenVon(stand, id);
  const art = graphArtVon(id, graph, stand?.graphen);
  const instrument = art === 'instrument' || GRAPH_KANAL_ART[id] === 'instrument';
  const effekt = art === 'effekt' ? graph : '';
  const sc = wert(stand, `${id}/komp/sc`);
  const teile = [];
  const chain = CHAIN_STRIPS.includes(id) ? chainOf(stand, id) : null;
  if (effekt && !chain) teile.push(effektChip(id, name, effekt));
  // a Strudel stream (erz/<n>) has a compressor but no gate and no utility stage in the core: those chips wrote paths the server refuses (2026-12-18)
  const strom = /^erz\/\d+$/.test(id);
  if (!strom) teile.push({ teil: 'gate', text: 'GATE', titel: `Gate of ${name}`, an: an(stand, `${id}/gate/an`), art: 'gate', gr: true, grSkala: 60 });
  teile.push({ teil: 'komp', text: 'COMP', titel: `Compressor of ${name}${sc !== 0 ? ` · KEY ${schluesselName(sc)}` : ''}`, an: an(stand, `${id}/komp/an`), art: 'komp', gr: true, grSkala: 24 });
  if (!strom) teile.push({ teil: 'util', text: 'UTIL', titel: `Utility of ${name}`, an: true, art: 'util', gr: false });
  const spielt = stand?.inhalt?.[id] ?? '–';
  const karte = {
    id, art: 'kanal', kurz, name, farbe, teile, plus: null, ...(chain ? { chain } : {}),
    meter: id, pegelText: true, menue: true, aktiv: id === stand?.gewaehlt,
  };
  if (instrument) {
    const hostArt = GRAPH_KANAL_ART[id] === 'instrument' && SURGE_HOST_KANAELE.includes(id);
    const hostFront = !graph && hostArt ? stand?.hostFront?.[id] : null;
    const untertitel = art === 'instrument' ? deviceShort(graph)
      : !graph && hostArt ? (hostFront?.name ?? stand?.hostNamen?.[id] ?? 'Surge XT') : 'No instrument';
    return {
      ...karte, untertitel, untertitelArt: 'instrument', untertitelTitel: `Instrument of ${name}${art === 'instrument' ? `: ${deviceTip(graph)}` : ''}`,
      inhalt: { text: spielt, titel: spielt, laeuft: spielt.startsWith('▶') },
      wechsel: true, auf: true,
      knoepfe: art === 'instrument' ? knoepfeVon(stand, id, name, graph, LIVE_FRONT_MAX) : hostFront ? hostKnoepfe(stand, id, name) : [],
      knopfGruppe: null,
    };
  }
  const komp = ['schwelle', 'ratio', 'mix'].map((f) => KOMP_SECHS.find((r) => r.feld === f));
  return {
    ...karte, untertitel: spielt, untertitelArt: 'inhalt', untertitelTitel: `What plays on ${name}`,
    inhalt: null, wechsel: false, auf: false,
    knoepfe: komp.map((r) => ({ param: `komp/${r.feld}`, name: r.name.slice(0, r.feld === 'schwelle' ? 3 : undefined), titel: `Compressor ${r.feld === 'schwelle' ? 'threshold' : r.feld} of ${name}`, vorgabe: kVonWert(`komp/${r.feld}`, r.vorgabe) })),
    knopfGruppe: 'COMP',
  };
}

function rueckKarte(stand, [id, kurz, name, farbe]) {
  const graph = geladenVon(stand, id);
  return {
    id, art: 'ret', kurz, name, farbe, untertitel: deviceShort(graph) || 'No effect', untertitelArt: 'effekt', untertitelTitel: `Effect of ${name}${graph ? `: ${deviceTip(graph)}` : ''}`,
    inhalt: null, teile: [], plus: null, wechsel: true, auf: !!graph,
    knoepfe: knoepfeVon(stand, id, name, graph, 4), knopfGruppe: null, meter: null, pegelText: false, menue: false, aktiv: false,
  };
}

function masterKarte(stand) {
  const graph = geladenVon(stand, 'master');
  const effekt = graphArtVon('master', graph, stand?.graphen) === 'effekt' ? graph : '';
  const teile = [];
  teile.push(
    { teil: 'glue', text: 'GLUE', titel: 'Master glue compressor', an: wert(stand, 'master/kleber') >= 0.005, art: 'glue', gr: false },
    { teil: 'limiter', text: 'LIMITER', titel: 'Master limiter', an: true, art: 'limiter', gr: true, grSkala: 24 },
    ...BUS_KANAELE.map((b, i) => ({
      teil: b, text: `BUS ${i + 1}`, titel: `Bus ${i + 1}`, an: an(stand, `${b}/mb/an`) || an(stand, `${b}/lim/an`), art: 'bus', gr: false, abschnitt: 'BUS',
    })),
  );
  return {
    id: 'master', art: 'master', kurz: '', name: 'MASTER', farbe: '', untertitel: '', untertitelArt: null, untertitelTitel: '',
    inhalt: null, teile, plus: null, chain: chainOf(stand, 'master'), wechsel: false, auf: true,
    knoepfe: [
      { param: 'pegel', name: 'LEVEL', titel: 'Master level', vorgabe: 1 },   // 1 = the handle position of 0 dB (kernZuX of master/pegel)
      { param: 'kleber', name: 'GLUE', titel: 'Master glue compressor', vorgabe: 0 },
      ...(effekt ? knoepfeVon(stand, 'master', 'MASTER', effekt, 4) : []),
    ],
    knopfGruppe: null, grMeter: { teil: 'limiter', skala: 24, titel: 'Gain reduction of the master limiter' },
    meter: 'master', pegelText: true, menue: false, aktiv: false,
  };
}

/** The cards of the dock for one snapshot. */
export function liveModell(stand, kanaele = liveKanaele(stand?.strome)) {
  return {
    zeilen: [
      { key: 'kanaele', titel: 'CHANNELS', w: 'dock-kanaele', karten: kanaele.map((k) => kanalKarte(stand, k)) },
      { key: 'fx', titel: 'EFFECTS', w: 'dock-fx', karten: LIVE_RUECKGAENGE.map((k) => rueckKarte(stand, k)) },
    ],
    master: [masterKarte(stand)],
  };
}

/** The rebuild key of a model: what changes the shape of the cards. The subtitle of an 'inhalt' card is what plays and refreshes in place. Values, `an`, `aktiv`, `inhalt`, `plus.aus` and the cells of a chain refresh in place and are not in it. */
export function gestaltLive(modell) {
  const karten = [...modell.zeilen.flatMap((z) => z.karten.map((k) => [z.key, k])), ...modell.master.map((k) => ['master', k])];
  return JSON.stringify(karten.map(([zeile, k]) => [
    zeile, k.id, k.name, k.untertitelArt === 'inhalt' ? null : k.untertitel, k.untertitelArt, k.teile.map((t) => [t.teil, t.text, t.art]), !!k.plus, !!k.chain, k.wechsel, k.auf,
    k.knoepfe.map((x) => x.param), k.knopfGruppe, !!k.grMeter,
  ]));
}

// ---------- knob conversions ----------
/** Range of a front knob: `komp/<field>` (table of the compressor) and `kleber` (0..1). null for the others (`bk:<param>` is 0..1 as it is). */
export function knopfBereich(param) {
  if (param === 'kleber') return { min: 0, max: 1, text: (w) => (w < 0.005 ? 'OFF' : `${Math.round(w * 100)}%`) };
  if (typeof param === 'string' && param.startsWith('komp/')) {
    const r = KOMP_SECHS.find((x) => x.feld === param.slice(5));
    if (r) return { min: r.min, max: r.max, text: r.text };
  }
  return null;
}
const zwischen = (x) => Math.min(1, Math.max(0, x));
export function wertVonK(param, k) {
  const b = knopfBereich(param);
  return b ? b.min + zwischen(k) * (b.max - b.min) : k;
}
export function kVonWert(param, w) {
  const b = knopfBereich(param);
  return b ? zwischen((w - b.min) / (b.max - b.min)) : w;
}

// ---------- menus ----------
/** The entries of the menu of one chip. `karte` is the card (the channel id is `karte.id`), `teil` the chip, `stand` the snapshot. */
export function chipPunkte(karte, teil, stand) {
  const k = karte.id;
  const schalter = (text, aktion, extra = {}) => ({ text, aktion, ...extra });
  if (teil === 'gate') return [schalter(an(stand, `${k}/gate/an`) ? 'Bypass' : 'Enable', 'gate-an')];
  if (teil === 'komp') {
    const sc = wert(stand, `${k}/komp/sc`);
    return [
      schalter(an(stand, `${k}/komp/an`) ? 'Bypass' : 'Enable', 'komp-an'),
      { gruppe: true, text: 'Key source' },
      ...KOMP_SCHLUESSEL.filter(([w]) => w === 0 || w !== FX_INDEX[k] + 1)
        .map(([w, n]) => schalter(`${w === sc ? '✓ ' : ''}${n}`, 'komp-sc', { wert: w })),
      { gruppe: true, text: 'Presets' },
      ...Object.keys(KOMP_PRESETS).map((n) => schalter(n, 'komp-preset', { wert: n })),
      schalter('Gain reduction history', 'komp-verlauf'),
    ];
  }
  if (teil === 'util') {
    return [['Ø L', 'util/phase_l'], ['Ø R', 'util/phase_r'], ['SWAP', 'util/tausch'], ['DC', 'util/dc']]
      .map(([text, feld]) => schalter(`${an(stand, `${k}/${feld}`) ? '✓ ' : ''}${text}`, 'util-schalter', { wert: feld }));
  }
  if (teil === 'insert') return [schalter('Change effect…', 'effekt-wechsel'), schalter('Remove', 'effekt-weg')];
  if (typeof teil === 'string' && teil.startsWith('bus/')) {
    const gebaut = stand?.limiter?.gebaut === true;
    return [
      schalter(an(stand, `${teil}/mb/an`) ? 'MULTIBAND off' : 'MULTIBAND on', 'bus-mb'),
      schalter(an(stand, `${teil}/lim/an`) ? 'LIMITER off' : 'LIMITER on', 'bus-lim', gebaut ? {} : { aus: true, titel: stand?.limiter?.grund }),
    ];
  }
  return [];
}

/** The entries of the card menu (right click on a channel card). */
export function kartenPunkte(karte) {
  if (karte.art !== 'kanal') return [];
  const punkte = [{ text: 'Spectrum', aktion: 'spektrum' }];
  return punkte;
}

/** The sources of the instrument picker for CHANGE of an instrument slot: every instrument graph as its catalog row (the picker hides the hidden ones, except the loaded one),
 *  and the empty choice (host or Off) as a section above them. A chosen entry has `name` (the graph, '' for the empty choice). */
export function wechselQuellen(kanal, stand) {
  return instrumentQuellen(kanal, stand?.graphen, stand?.geladen?.[kanal] ?? '', stand?.hostNamen?.[kanal]);
}

/** The effects offered on an effect slot; the loaded one is marked, Remove comes last while one is loaded, a device over the place's latency (`stand.latenzMax[kanal]`) is greyed. */
export function effektWahl(kanal, stand) {
  const geladen = stand?.geladen?.[kanal] ?? '';
  const liste = graphWahlOptionen(kanal, stand?.graphen, geladen, undefined, stand?.latenzMax?.[kanal]).filter((x) => x.wert !== '')
    .map((x) => ({ text: x.text, wert: x.wert, aus: x.wert === geladen || x.gesperrt === true, ...(x.gesperrt ? { grund: x.grund } : {}) }));   // a device the place cannot take is greyed with the reason in its text
  if (liste.length && geladen !== '') liste.push({ text: 'Remove', wert: '', aus: false });
  return liste;
}

/** The value of the selector spektrum/kanal for a channel (0 = off when unknown). */
export function spektrumWert(kanal) {
  const i = SPEKTRUM_QUELLEN.indexOf(kanal);
  return i > 0 ? i : 0;
}
