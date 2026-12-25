// Three fixed moments of the page as fetch override scripts (pattern: check/deck_sequenz_stub.mjs, vorherSkript). The page record of the generated
// page plan (docs/superpowers/plans/2026-12-21-u2-generated-page.md, task 1) shows each moment in several views and compares rectangles and pixels.
//   M1  A and B hold a track and play, C shows Strudel, D is empty (the moment of draft C)
//   M2  A holds a track folded to mini, B a SEQ deck, C a groove machine, D stems
//   M3  no live project (the banner "The live set is not open.")
// Every time-dependent value is fixed: the clocks stand still (Date.now, performance.now), the one bar event is sent once, no level event comes
// (meters at rest), animations, transitions and the caret are off. The events arrive through a replacement of EventSource, so no stream is needed.
import { bauStub } from './deck_sequenz_stub.mjs';

const kopie = (x) => JSON.parse(JSON.stringify(x));
const EINTRAEGE = [
  { material_id: 'm-a', titel: 'Night Drive', camelot: '8A', quelle_bpm: 126, basis_bpm: 128, fassung: 1, dauer_s: 372, beats: 800, erste_eins_quell_beat: 0, lufs: -9.5, tore_ok: true },
  { material_id: 'm-b', titel: 'Low Orbit', camelot: '9A', quelle_bpm: 127, basis_bpm: 128, fassung: 1, dauer_s: 348, beats: 740, erste_eins_quell_beat: 0, lufs: -10.2, tore_ok: true },
];
const deckZustand = (deck, id, beat) => ({ deck, status: 2, material_id: id, basis_bpm: 128, fassung: 1, quell_beat: beat, beats_bis_ende: 600 - beat, hoerweg: 0 });
const REGLER = { 'deck/1/fader': -3, 'deck/2/fader': -4.5, 'pad/1/fader': -6, 'pad/2/fader': -60, 'master/pegel': -2, 'xfader': 0.5 };

const lageM1 = {
  plaetze: [{ typ: 'track' }, { typ: 'track' }, { typ: 'strudel', gruppe: 'g-strudel' }, { typ: 'leer' }],
  container: [{ art: 'player' }, { art: 'player' }, { art: 'modul' }, { art: 'leer' }], decks: [], studio: { stroeme: [] },
};
const standM1 = {
  regler: REGLER, kern: 'verbunden', geladen: { 1: { material_id: 'm-a' }, 2: { material_id: 'm-b' } },
  decks: { 1: deckZustand(1, 'm-a', 66), 2: deckZustand(2, 'm-b', 130) }, fx: [], fxZuweisung: [],
};
const projektM1 = { gruppen: [{ id: 'g-strudel', name: 'Strudel' }], spuren: [], live: true, rev: 1, name: 'live', plaetze: lageM1.plaetze };

function datenM2() {
  const m = bauStub();   // the machine data of the deck sequence check: group gA is an RB-338 with its tracks
  const lage = {
    plaetze: [{ typ: 'track' }, { typ: 'seq', gruppe: 'g-seq' }, { typ: 'maschine', gruppe: 'gA' }, { typ: 'stems', gruppe: 'g-stems' }],
    container: [{ art: 'player' }, { art: 'modul' }, { art: 'modul' }, { art: 'modul' }], decks: [], studio: { stroeme: [] },
  };
  const noten = [0, 1, 2, 3].map((i) => ({ id: `s${i}`, beat: i, ton: 48 + 2 * i, vel: 100, laenge: 0.5 }));
  const projekt = {
    ...m.projekt, plaetze: lage.plaetze,
    gruppen: [...m.projekt.gruppen, { id: 'g-seq', name: 'SEQ', seq: true }, { id: 'g-stems', name: 'Stems' }],
    spuren: [...m.projekt.spuren,
      { id: 'q0', nr: 1, name: 'Bass line', ausgang: { art: 'gruppe', id: 'g-seq' }, geraet: { art: 'intern', name: 'bk', graph: 'bass' }, clips: [{ id: 'cq', art: 'midi', laenge_beats: 4, noten }] },
      { id: 'st1', nr: 1, name: 'Drums', fader_db: -2, ausgang: { art: 'gruppe', id: 'g-stems' }, clips: [] },
      { id: 'st2', nr: 2, name: 'Vocals', fader_db: -5, mute: true, ausgang: { art: 'gruppe', id: 'g-stems' }, clips: [] }],
  };
  const stand = { 3: m.stand[1] };   // the machine place is place 3 here
  return { lage, projekt, maschineStand: stand };
}

// The loop player of M8: tracks 1 to 4 play their first cell, track 6 waits for its second, track 5 takes the recording of channel C.
const LOOP_NAMES = [['drums a', 'drums b', 'hats', 'fill', 'break', 'perc', 'crash', 'sweep'], ['bass 1', 'bass 2', 'sub', 'acid', 'bass 3'],
  ['pad am', 'pad fm', 'stab', 'chords'], ['arp 1', 'arp 2', 'lead', 'pluck', 'riff'], [], ['vox a', 'vox b', 'chop'], ['fx riser', 'fx down', 'impact'], ['texture', 'rain']];
function loopStandM8() {
  const lauf = { 1: { zelle: 1, ab_beat: 64 }, 2: { zelle: 2, ab_beat: 64 }, 3: { zelle: 1, ab_beat: 64 }, 4: { zelle: 3, ab_beat: 64 }, 6: { wartend: { zelle: 2, ab_beat: 68 } } };
  const tracks = LOOP_NAMES.map((names, k) => ({ track: k + 1, spur_id: `l${k + 1}`, nr: k + 21, name: `L${k + 1}`, fader_db: 0, mute: false, filter: 0,
    eq: { tief: 0, mitte: 0, hoch: 0 }, kill: { tief: false, mitte: false, hoch: false }, send: { hall: -200, delay: -200 }, fx: { 1: false, 2: false, 3: false }, effekt: null,
    zellen: Array.from({ length: 8 }, (_, i) => names[i] ? { id: `z${k}${i}`, name: names[i], farbe: (k * 2) % 16, art: 'loop', sha256: `sha${k}${i}`, beats: 8, bpm: 128, gain_db: 0, frames: 1000 } : null),
    lauf: { zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null, ...lauf[k + 1] } }));
  return { player: { group_id: 'g-loops', place: 9, raster: '1', tracks }, beat: 66.5, bpm: 128 };
}
// The same player as GET /session/stand reads it for the large view.
function sessionStandM8() {
  const { player, beat, bpm } = loopStandM8();
  const spalten = player.tracks.map((t) => ({ spur_id: t.spur_id, kurz: t.name, name: `Loop ${t.track}`, art: 'audio', track: t.track, nr: t.nr, zellen: t.zellen, lauf: t.lauf }));
  return { raster: player.raster, szenen: spalten[0].zellen.map(() => ({})), beat, bpm, container: [{ buchstabe: 'L', typ: 'loops', name: 'Loop player', spalten }] };
}
const ORDERS_M8 = { auftraege: [{ id: 'm1', quelle: 'container/3', track: 5, beats: 16, abgriff: 'vor_fader', zustand: 'laeuft', ab_beat: 62 }], belegt: true };

// M8 is the moment of draft C with eight places and the loop player place L: A and B play, C is the Strudel module, D is empty, E and F are groove
// machines, G a SEQ deck, H empty. Places and order are those of the pult table of this moment.
function datenM8() {
  const m = bauStub();   // gB is a TAKT-16 (place E), gA an RB-338 (place F)
  const plaetze = [{ typ: 'track' }, { typ: 'track' }, { typ: 'strudel', gruppe: 'g-strudel' }, { typ: 'leer' },
    { typ: 'maschine', gruppe: 'gB' }, { typ: 'maschine', gruppe: 'gA' }, { typ: 'seq', gruppe: 'g-seq' }, { typ: 'leer' }, { typ: 'loops' }];
  const art = { track: 'player', leer: 'leer' };
  const lage = { plaetze, container: plaetze.map((p) => ({ art: art[p.typ] ?? 'modul' })), decks: [], studio: { stroeme: [] } };
  const noten = [0, 1, 2, 3].map((i) => ({ id: `s${i}`, beat: i, ton: 57 + 3 * i, vel: 100, laenge: 0.5 }));
  const projekt = { ...m.projekt, name: 'live', plaetze,
    gruppen: [...m.projekt.gruppen, { id: 'g-strudel', name: 'Strudel', strudel: true }, { id: 'g-seq', name: 'SEQ', seq: true }],
    spuren: [...m.projekt.spuren,
      { id: 'q0', nr: 1, name: 'Wavetable pad', ausgang: { art: 'gruppe', id: 'g-seq' }, geraet: { art: 'intern', name: 'bk', graph: 'pad' }, clips: [{ id: 'cq', art: 'midi', laenge_beats: 4, noten }] }] };
  const regler = { ...REGLER, 'place/5/fader': -6.5, 'place/6/fader': -6, 'place/7/fader': -9, 'place/8/fader': -90, 'loops/1/fader': -4.5,
    'bus/1/fader': -4.5, 'bus/2/fader': -8, 'bus/3/fader': -6.5, 'bus/4/fader': -12 };
  const stand = { ...standM1, regler };
  const maschineStand = { 5: m.stand[2], 6: m.stand[1] };
  // one level per strip and chip, once: the meters show a fixed moment
  const pegel = [['deck/1', -9], ['deck/2', -11], ['pad/1', -10], ['place/5', -8], ['place/6', -10], ['place/7', -14], ['loops/1', -9], ['bus/1', -12], ['bus/2', -18], ['bus/3', -15], ['bus/4', -22], ['master', -6]];
  return { lage, projekt, stand, maschineStand, ereignisse: pegel.map(([kanal, db]) => ({ a: '/pegel', f: { kanal, spitze_db: db } })) };
}

export const MOMENTE = {
  M8: () => ({ ...datenM8(), bestand: EINTRAEGE, speicher: { 'rec.target.container/3': '5' }, loopStand: loopStandM8(), sessionStand: sessionStandM8(), orders: ORDERS_M8 }),
  M1: () => ({ lage: lageM1, projekt: projektM1, stand: standM1, bestand: EINTRAEGE, maschineStand: {}, speicher: {} }),
  M2: () => {
    const m = datenM2();
    return { lage: m.lage, projekt: m.projekt, stand: { ...standM1, geladen: { 1: { material_id: 'm-a' } }, decks: { 1: deckZustand(1, 'm-a', 66) } }, bestand: EINTRAEGE,
      maschineStand: m.maschineStand, speicher: { 'djk-platz-mini': '[1]' } };
  },
  M3: () => ({ lage: {}, projekt: null, stand: { regler: {}, kern: 'verbunden', geladen: {}, decks: {}, fx: [], fxZuweisung: [] }, bestand: EINTRAEGE, maschineStand: {}, speicher: {} }),
};

// The script that runs before the page: clocks, style, fetch answers, the event stream.
export const momentSkript = (name) => {
  const d = kopie(MOMENTE[name]());
  return `(() => {
  const d = ${JSON.stringify(d)};
  const T = 1767000000000;
  Date.now = () => T;
  performance.now = () => 1000;
  try {   // once per tab: a reload of the same page keeps what the page stored
    if (!sessionStorage.getItem('moment')) { sessionStorage.setItem('moment', '1'); localStorage.clear(); for (const [k, v] of Object.entries(d.speicher)) localStorage.setItem(k, v); }
  } catch { /* no storage */ }
  document.addEventListener('DOMContentLoaded', () => {
    const s = document.createElement('style');
    s.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; scroll-behavior: auto !important; }';
    document.head.append(s);
  });
  const f = window.fetch.bind(window);
  const json = (j, status = 200) => Promise.resolve(new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } }));
  window.fetch = (u, o = {}) => {
    const w = String(u).replace(location.origin, '');
    const m = (o.method || 'GET').toUpperCase();
    if (m === 'GET' && w === '/lage') return json(d.lage);
    if (m === 'GET' && w === '/loopdeck/stand' && d.loopStand) return json(d.loopStand);
    if (m === 'GET' && w === '/session/stand' && d.sessionStand) return json(d.sessionStand);
    if (m === 'GET' && w === '/loopdeck/mitschnitt' && d.orders) return json(d.orders);
    if (m === 'GET' && w === '/konfig') return json({});   // no control centre in the mock: the page opens no socket
    if (m === 'GET' && w === '/bestand') return json(d.bestand);
    if (m === 'GET' && w.startsWith('/strudel?strom=')) return json({ text: 's("bd*4")', status: {}, autonom: true });
    if (m === 'GET' && w === '/maschine/stand') return json(d.maschineStand);
    if (m === 'GET' && w.startsWith('/proj/aktuell')) return d.projekt ? json({ slug: 'live', projekt: d.projekt }) : json({ fehler: 'kein_projekt' }, 404);
    if (m !== 'GET' && w !== '/attrappe') return json({ ok: true });
    return f(u, o);
  };
  const ereignisse = [
    { a: 'stand', f: d.stand }, { a: '/uhr', f: { beat: 66.5, bpm: 128 } },
    ...Object.values(d.stand.decks).map((z) => ({ a: '/zustand/deck', f: z })),
    ...(d.ereignisse ?? []),
  ];
  // window.__ereignis(a, f) lets a test send one more event of the stream
  window.SharedWorker = undefined;   // the replacement below lives in the page: the stream must not go through the worker (public/stream_source.js)
  window.EventSource = class { constructor() { window.__ereignis = (a, f) => this.onmessage?.({ data: JSON.stringify({ a, f }) }); setTimeout(() => { for (const e of ereignisse) this.onmessage?.({ data: JSON.stringify(e) }); }, 700); } close() {} };
})();`;
};
