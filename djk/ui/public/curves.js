// Griffe der Oberfläche (Scheibe 60m): welche Ziele die Seite greifen darf, wie ein Regler in der Hand liegt
// (Griff-Kurve, Stellung 0..1 → Wert) und wie der Wert als midi_roh an /test/hand (§19.0) geht (Ziel-Kurve des Kerns).
// Läuft im Browser und in node (Tests, Server-Riegel).
//
// Ziel-Kurve: der Kern macht aus midi_roh (Stellung 0..1) mit der Standard-Kurve des Reglers den Wert
// (djk/core/signalbox/src/controls.cpp: aus_x/zu_x; K_FADER fader_db, K_EQ linear -26..+6 mit Kill, Rest linear).
// Die Seite schickt deshalb die Stellung des Griffs so, dass die ANGEZEIGTE Zahl die WIRKLICHE Kern-Zahl ist
// (Plan M-1 Blocker 4). 'attrappe_linear' ist die Wahl für die Attrappe (13), die ohne Mapping linear
// über den §1.5-Bereich rechnet (djk/contract/mock_core/hand.mjs, Kopf). Für die Seite wählt der Server:
// server.ts --ziel-kurve (Vorgabe kern) meldet sie in /konfig, app.js ruft setzeZielKurve (live binding).
import { CONTAINER, STROEME, stromKanal, bkKanaele, ALIAS_SUFFIXE, playerKanal } from './kanaele.js';
import { pultPlayerNumbers, pultArrTracks, pultGroups, pultArrReturns, pultBkN, pultStreamSendTargets, pultBusPfad, pultPlayerBand, numberPattern, entityAlternation, pultFaderDefault, pultChainStrips, pultChainExtraSlots } from './pult.js';
import { uncaptured } from './pult_derived.js';

export let ZIEL_KURVE = 'kern';
export const ZIEL_KURVEN = ['kern', 'attrappe_linear'];
export function setzeZielKurve(k) {
  if (!ZIEL_KURVEN.includes(k)) throw new Error(`ziel_kurve ${k}: erlaubt sind ${ZIEL_KURVEN.join(', ')}`);
  ZIEL_KURVE = k;
}

export const DECKS = [...pultPlayerNumbers];
export const CONTAINER_PFADE = CONTAINER.map((c) => c.pfad);   // the four channel strips A..D (container core): deck/1, deck/2, pad/1, pad/2
// the bus strips of the player band (page_build.js): fader and PFL, only where the page has a band
export const BAND_BUSSE = pultPlayerBand.length ? [...pultBusPfad] : [];
export const STROM_KANAELE = STROEME.map(stromKanal);   // alias bases of the Strudel streams (the page server resolves erz/<n>/* onto the track of stream n)
const KANALZUG = ['fader', 'trim', 'eq/hoch', 'eq/mitte', 'eq/tief', 'kill/hoch', 'kill/mitte', 'kill/tief', 'filter', 'pfl'];
const DECK_TASTEN = ['play', 'cue'];
const DECK_ZUWEISUNG = ['xseite'];  // Crossfader-Seite A/THRU/B, §1.5 „nur Hand“ (2026-09-27)
export const SPUREN = Array.from({ length: pultArrTracks }, (_, i) => i + 1);   // D1 K1: Spur-Regler des Arrangements (§1.5 spur/<n>/*)
const SPUR_REGLER = ['fader', 'pan', 'mute', 'solo'];
const SPUR_ZIELE = [...SPUR_REGLER, 'filter', 'eq/tief', 'eq/mitte', 'eq/hoch', 'pfl', 'trim', 'kill/tief', 'kill/mitte', 'kill/hoch', 'fx/1', 'fx/2', 'fx/3', 'color/art'];   // loop deck K7a: spur/<n>/filter exists for tracks only, groups have no filter row; container core K7: pfl, trim and kill rows of a track
// S5r (§1.5): graph knobs <kanal>/bk/<1..64> auf den Kanälen, die einen Baukasten-Graphen annehmen (nicht erz/4, erz/8)
export const BK_KANAELE = bkKanaele();
export const BK_SEND_KANAELE = [...pultStreamSendTargets];   // S14: graph knobs of the send returns (global controls fx/<n>/bk/1..64)
export const GRUPPEN = Array.from({ length: pultGroups }, (_, i) => i + 1);   // 1.10 Slice 1: Gruppen-Regler des Arrangements (§1.5 grp/<n>/*)
export const RETURNS = Array.from({ length: pultArrReturns }, (_, i) => i + 1);   // 1.10 Slice 3: return strips with Cypher Hall (§1.5 ret/<r>/*, spur|grp/<n>/send/<r>)
const RET_REGLER = ['fader', 'pan', 'mute', 'solo'];
export const RET_HALL = ['an', 'pre', 'decay', 'groesse', 'tief', 'highcut', 'fahne'];   // ret/<r>/hall/*: normalised 0..1, `an` is a switch

// Jeder Pfad, den die Seite greifen darf; alles andere lehnt der Server ab (unbekanntes_ziel), ohne zu senden.
// 60m-Nachtrag: PFL je Deck, Master-Pegel, Kopfhörer (cue/mix, cue/pegel), alle §1.5 „nur Hand“.
export const ZIELE = new Set([
  ...DECKS.flatMap((n) => DECK_TASTEN.map((p) => `${playerKanal(n)}/${p}`)),   // player keys of decks 1..4 (play, cue)
  ...CONTAINER_PFADE.flatMap((k) => [...KANALZUG, ...DECK_ZUWEISUNG].map((p) => `${k}/${p}`)),   // container strips A..D, no keys
  ...STROM_KANAELE.flatMap((k) => KANALZUG.filter((p) => ALIAS_SUFFIXE.includes(p)).map((p) => `${k}/${p}`)),   // alias strips of the Strudel streams, no keys, no crossfader side
  ...BAND_BUSSE.flatMap((k) => ['fader', 'pfl'].map((p) => `${k}/${p}`)),
  'xfader', 'master/pegel', 'master/kleber', 'cue/mix', 'cue/pegel',   // kleber (K2): Schwelle des Summen-Kompressors, nur Hand
  'master/pfl',   // MASTER CUE (2026-10-10): Master auf die PFL-Seite des Kopfhörers, nur Hand
  ...SPUREN.flatMap((n) => SPUR_ZIELE.map((p) => `spur/${n}/${p}`)),   // D1 K1: Spur-Mixer der Produktion
  ...GRUPPEN.flatMap((n) => SPUR_REGLER.map((p) => `grp/${n}/${p}`)),   // 1.10: Gruppen-Mixer der Produktion
  ...GRUPPEN.map((n) => `grp/${n}/cue`),                               // live modules task 6: headphone cue of a group, hand only
  'pm/fader',                                                          // 1.10: Fader des Produktions-Masters
  ...SPUREN.flatMap((n) => RETURNS.map((r) => `spur/${n}/send/${r}`)),   // 1.10 Slice 3: post-fader sends of a track
  ...GRUPPEN.flatMap((n) => RETURNS.map((r) => `grp/${n}/send/${r}`)),   // ... and of a group
  ...RETURNS.flatMap((r) => RET_REGLER.map((p) => `ret/${r}/${p}`)),     // return strip: fader, balance, mute, solo
  ...RETURNS.flatMap((r) => RET_HALL.map((p) => `ret/${r}/hall/${p}`)),  // return hall: on switch and six normalised values
  ...BK_KANAELE.flatMap((k) => Array.from({ length: pultBkN }, (_, i) => `${k}/bk/${i + 1}`)),   // S5r: graph knobs 1..64
  ...BK_SEND_KANAELE.flatMap((k) => Array.from({ length: pultBkN }, (_, i) => `${k}/bk/${i + 1}`)),   // S14: graph knobs 1..64 of fx/3, fx/4
  ...Array.from({ length: pultBkN }, (_, i) => `master/bk/${i + 1}`),   // graph knobs 1..64 of the effect graph on the DJ master sum
  ...pultChainExtraSlots.flatMap((k) => Array.from({ length: pultBkN }, (_, i) => `${k}/bk/${i + 1}`)),   // effect chains: the knobs of slots 2..
  ...[...pultChainStrips, ...pultChainExtraSlots].flatMap((k) => [`${k}/on`, `${k}/mix`]),   // effect chains: on and dry/wet of every slot
]);

// §1.5-Bereich je Regler-Art (Einheit wie im Vertrag)
const BEREICH = {
  fader: [-200, 0], trim: [-24, 24], eq: [-200, 6], kill: [0, 1], filter: [-1, 1], xfader: [-1, 1],
  pfl: [0, 1], pegel: [-200, 0], mix: [-1, 1], xseite: [0, 2], kleber: [0, 1],
  send: [-200, 6], hall: [0, 1],   // 1.10 Slice 3: send level (own kind: it defaults to off), hall values normalised
  bk: [0, 1], pan: [-1, 1], schalter: [0, 1], spur_fader: [-200, 6],   // D1 K1: spur/<n>/pan, spur/<n>/mute|solo, spur/<n>/fader (Spec 6.16)
  anteil: [0, 1],   // effect chains: <slot>/mix, default 1
};

const maske = (pfade) => pfade.map((k) => k.replace(/[/.]/g, '\\$&')).join('|');
const BK_ART = new RegExp(`^(?:${maske([...BK_KANAELE, ...BK_SEND_KANAELE, ...pultChainExtraSlots])})\\/bk\\/${numberPattern(1, pultBkN)}$`);   // S5r: linear 0..1, default 0.5
const KETTE_ART = new RegExp(`^(?:${maske([...pultChainStrips, ...pultChainExtraSlots])})\\/(on|mix)$`);   // effect chains: a switch (default 1) and a share (default 1)
const KANALZUG_ART = new RegExp(`^(?:${entityAlternation('player')}|${maske([...CONTAINER_PFADE, ...STROM_KANAELE, ...BAND_BUSSE])})\\/(fader|trim|eq|kill|filter|pfl|xseite|play|cue)(\\/|$)`);
/** The strip fader of a Strudel stream (alias erz/<n>/fader). */
export const STROM_FADER = new RegExp(`^(?:${maske(STROM_KANAELE)})\\/fader$`);
const KURVEN_SPUR_EQ =new RegExp(String.raw`^spur\/${uncaptured(numberPattern(1, pultArrTracks))}\/eq\/(?:tief|mitte|hoch)$`);
const KURVEN_SPUR_FILTER = new RegExp(String.raw`^spur\/${uncaptured(numberPattern(1, pultArrTracks))}\/filter$`);
const KURVEN_SPUR = new RegExp(String.raw`^spur\/${uncaptured(numberPattern(1, pultArrTracks))}\/(fader|pan|mute|solo)$`);
const KURVEN_GRP = new RegExp(String.raw`^grp\/${numberPattern(1, pultGroups)}\/(fader|pan|mute|solo|cue)$`);
const KURVEN_SEND = new RegExp(String.raw`^(?:spur\/${uncaptured(numberPattern(1, pultArrTracks))}|grp\/${numberPattern(1, pultGroups)})\/send\/${numberPattern(1, pultArrReturns)}$`);
const KURVEN_RET = new RegExp(String.raw`^ret\/${uncaptured(numberPattern(1, pultArrReturns))}\/(fader|pan|mute|solo|hall\/(an|pre|decay|groesse|tief|highcut|fahne))$`);
export function art(pfad) {
  if (pfad === 'xfader') return 'xfader';
  if (pfad === 'master/pegel' || pfad === 'cue/pegel') return 'pegel';
  if (pfad === 'cue/mix') return 'mix';
  if (pfad === 'master/kleber') return 'kleber';
  if (pfad === 'master/pfl') return 'pfl';
  if (KURVEN_SPUR_EQ.test(pfad)) return 'eq';   // loop deck channel strip KZ1: isolator band of a track, KERN.eq applies
  if (KURVEN_SPUR_FILTER.test(pfad)) return 'filter';   // loop deck K7a: DJ filter of a track, -1..+1, centre neutral
  const sp = KURVEN_SPUR.exec(pfad);   // D1 K1
  if (sp) return sp[1] === 'fader' ? 'spur_fader' : sp[1] === 'pan' ? 'pan' : 'schalter';
  const gp = KURVEN_GRP.exec(pfad);   // 1.10: wie die Spur-Regler
  if (gp) return gp[1] === 'fader' ? 'spur_fader' : gp[1] === 'pan' ? 'pan' : 'schalter';
  if (pfad === 'pm/fader') return 'spur_fader';
  if (KURVEN_SEND.test(pfad)) return 'send';   // 1.10 Slice 3
  const rt = KURVEN_RET.exec(pfad);   // 1.10 Slice 3
  if (rt) return rt[1] === 'fader' ? 'spur_fader' : rt[1] === 'pan' ? 'pan' : rt[1] === 'mute' || rt[1] === 'solo' || rt[2] === 'an' ? 'schalter' : 'hall';
  if (BK_ART.test(pfad)) return 'bk';   // S5r: linear 0..1, Vorgabe 0,5
  if (STROM_FADER.test(pfad)) return 'spur_fader';   // the server resolves erz/<n>/fader onto the strom track fader: its curve (+6 dB) and default (0 dB)
  const k = KETTE_ART.exec(pfad);
  if (k) return k[1] === 'on' ? 'schalter' : 'anteil';
  const m = KANALZUG_ART.exec(pfad);
  if (!m) return null;
  return m[1] === 'play' || m[1] === 'cue' ? 'taste' : m[1];
}

// Standard-Kurven des Kerns je Reglerart, Zeile für Zeile aus controls.cpp (Float32 wie dort).
const f = Math.fround;
const STUMM = -200;                        // §1.2
const STUMM_GRENZE = -120;                 // §1.2: jeder Wert <= -120 gilt als stumm
export const KERN = {
  fader: { typ: 'fader_db', min: -200, max: 0, kill: false },     // K_FADER (Fader, Master, Cue)
  eq: { typ: 'linear', min: -26, max: 6, kill: true },            // K_EQ: unter dem Minimum Kill
  trim: { typ: 'linear', min: -24, max: 24, kill: false },
  filter: { typ: 'linear', min: -1, max: 1, kill: false },
  xfader: { typ: 'linear', min: -1, max: 1, kill: false },
  mix: { typ: 'linear', min: -1, max: 1, kill: false },
  kleber: { typ: 'linear', min: 0, max: 1, kill: false },         // K2: master/kleber 0..1, u = Wert
  pan: { typ: 'linear', min: -1, max: 1, kill: false },            // D1 K1: spur/<n>/pan
  spur_fader: { typ: 'fader_db', min: -200, max: 6, kill: false }, // D1 Spec 6.16: K_SPUR_FADER, spur/<n>/fader bis +6 dB
  bk: { typ: 'linear', min: 0, max: 1, kill: false },              // S5r: <kanal>/bk/<n>, linear(0, 1)
  send: { typ: 'fader_db', min: -200, max: 6, kill: false },       // 1.10 Slice 3: K_SPUR_FADER, default -200
  hall: { typ: 'linear', min: 0, max: 1, kill: false },            // 1.10 Slice 3: ret/<r>/hall/*, linear(0, 1)
  anteil: { typ: 'linear', min: 0, max: 1, kill: false },          // effect chains: <slot>/mix
};
KERN.pegel = KERN.fader;
const klemme = (x) => Math.min(1, Math.max(0, x));

// ReglerTabelle::zu_x: Wert → Stellung
export function kernZuX(k, w) {
  let x;
  if (k.typ === 'fader_db') x = w <= STUMM_GRENZE ? 0 : f(Math.pow(10, (w - k.max) / 20));
  else if (k.kill && w < k.min) x = 0;
  else x = f((w - k.min) / (k.max - k.min));
  return klemme(x);
}
// ReglerTabelle::aus_x: Stellung → Wert
export function kernAusX(k, x) {
  x = f(klemme(x));                          // der Kern sieht x als float32; die Schwellen (0,001, Kill bei 0) entscheiden dort
  if (k.typ === 'fader_db') return x < f(0.001) ? STUMM : f(k.max + 20 * Math.log10(x));   // §7.2: unter −60 dB stumm
  if (k.kill && x <= 0) return STUMM;
  return f(k.min + x * (k.max - k.min));
}

// Griff-Kurven: Stellung 0..1 in der Hand ↔ Wert, den der Kern daraus macht (Anzeige = Kern-Wert)
export const GRIFF = {};
for (const a of ['fader', 'pegel', 'eq', 'trim', 'filter', 'xfader', 'mix', 'kleber', 'pan', 'spur_fader', 'bk', 'send', 'hall', 'anteil']) {
  GRIFF[a] = { wert: (x) => kernAusX(KERN[a], x), stellung: (w) => kernZuX(KERN[a], w) };
}
// EQ-Griff geteilt wie am Pioneer (Andreas 2026-09-28: „die eq an den kanälen sollten grundsätzlich alle immer erstmal
// mitte ausgerichtet sein.“): Mitte = 0 dB, linke Hälfte −26..0, rechte 0..+6, ganz links Kill. Der Kern rechnet weiter
// linear (K_EQ); griffZuMidi schickt ihm die Kern-Stellung des Werts, Anzeige = Kern-Zahl bleibt.
const EQ = KERN.eq;
GRIFF.eq = {
  wert: (x) => { x = f(klemme(x)); if (x <= 0) return STUMM; return x < 0.5 ? f(EQ.min * (1 - 2 * x)) : f(EQ.max * (2 * x - 1)); },
  stellung: (w) => (w < EQ.min ? 0 : w < 0 ? 0.5 * (1 - w / EQ.min) : klemme(0.5 + 0.5 * w / EQ.max)),
};
GRIFF.kill = schalter();
GRIFF.pfl = schalter();
GRIFF.schalter = schalter();   // D1 K1: spur/<n>/mute, spur/<n>/solo
GRIFF.xseite = { wert: (x) => Math.round(2 * x), stellung: (w) => w / 2 };  // FORMAT 22 g: xseite = round(2·midi_roh)

function schalter() {
  return { wert: (x) => (x >= 0.5 ? 1 : 0), stellung: (w) => (w >= 0.5 ? 1 : 0) };
}

export function midiRoh(pfad, wert, kurve = ZIEL_KURVE) {
  const a = art(pfad);
  if (kurve === 'kern' && KERN[a]) return kernZuX(KERN[a], wert);
  const [lo, hi] = BEREICH[a];
  return Math.max(0, Math.min(1, (wert - lo) / (hi - lo)));
}
export function wertAusMidi(pfad, u, kurve = ZIEL_KURVE) {
  const a = art(pfad);
  if (a === 'kill' || a === 'pfl' || a === 'schalter') return u >= 0.5 ? 1 : 0;
  if (a === 'xseite') return Math.round(2 * u);
  if (kurve === 'kern' && KERN[a]) return kernAusX(KERN[a], u);
  const [lo, hi] = BEREICH[a];
  return lo + u * (hi - lo);
}

// Stellung in der Hand → midi_roh an den Kern
export function griffZuMidi(pfad, x) {
  const a = art(pfad);
  if (a === 'taste') return x >= 0.5 ? 1 : 0;
  if (ZIEL_KURVE === 'kern' && a === 'eq') return kernZuX(KERN.eq, GRIFF.eq.wert(x));   // geteilter Griff, linearer Kern
  if (ZIEL_KURVE === 'kern' && KERN[a]) return klemme(x);   // die Stellung der Hand IST midi_roh; der Kern rechnet den Wert
  return midiRoh(pfad, GRIFF[a].wert(x));
}

// Vorgaben aus §1.5 (Fader nach dem Laden −200, Kanalzüge je Platz-Art: vorgabe(); cue/mix −1, cue/pegel −12, master/pegel 0)
export const VORGABE = { fader: -200, trim: 0, eq: 0, kill: 0, filter: 0, xfader: 0, pfl: 0, mix: -1, pegel: 0, xseite: 1, kleber: 0,
  pan: 0, schalter: 0, spur_fader: 0, bk: 0.5, send: -200, hall: 0.5, anteil: 1 };   // spur_fader: 0 dB (die Gruppe regelt erz/4); send: off
// 1.10 Slice 3: the hall values default to different points (mapping to units: djk/core/src/arr_returns.cpp), hall/an to on
const VORGABE_HALL = { an: 1, pre: 0.04, decay: 0.5252, groesse: 0.282, tief: 0.5658, highcut: 0.8039, fahne: 0.66667 };
export function vorgabe(pfad) {
  if (pfad === 'cue/pegel') return -12;
  const h = /^ret\/[1-8]\/hall\/(\w+)$/.exec(pfad);
  if (h && VORGABE_HALL[h[1]] !== undefined) return VORGABE_HALL[h[1]];
  if (art(pfad) === 'fader') return pultFaderDefault(pfad.slice(0, -'/fader'.length));   // by place kind: the loop player's strip starts open
  if (KETTE_ART.exec(pfad)?.[1] === 'on') return 1;   // a chain slot starts switched on
  return VORGABE[art(pfad)];
}

export function formatiere(pfad, w) {
  if (pfad.endsWith('/trim_auto')) return w === undefined || w === null || Number.isNaN(w) || Math.abs(w) < 0.05 ? '' : `AUTO ${w >= 0.05 ? '+' : ''}${w.toFixed(1).replace('-', '−')}`;   // read-only auto gain of the player branch in dB; the unit is in the tooltip, the label has the width of one knob
  const a = art(pfad);
  if (w === undefined || w === null || Number.isNaN(w)) return '–';
  if (a === 'kill') return w >= 0.5 ? 'KILL' : '';
  if (a === 'schalter') return w >= 0.5 ? (pfad.endsWith('/mute') ? 'MUTE' : pfad.endsWith('/hall/an') || pfad.endsWith('/on') ? 'ON' : 'SOLO') : '';
  if (a === 'pan') return Math.abs(w) < 0.005 ? 'C' : `${w < 0 ? 'L' : 'R'} ${Math.round(Math.abs(w) * 100)}`;
  if (a === 'pfl') return w >= 0.5 ? 'PFL' : '';
  if (a === 'xseite') return ['A', 'THRU', 'B'][Math.round(w)] ?? '–';
  if (a === 'mix') {
    if (w <= -0.995) return 'CUE';
    if (w >= 0.995) return 'MASTER';
    if (Math.abs(w) < 0.005) return 'MIX';
    return w < 0 ? `CUE ${Math.round(((1 - w) / 2) * 100)}%` : `MST ${Math.round(((1 + w) / 2) * 100)}%`;
  }
  if (a === 'kleber') return w < 0.005 ? 'OFF' : `${Math.round(w * 100)}%`;
  if (a === 'bk' || a === 'hall' || a === 'anteil') return `${Math.round(w * 100)}%`;   // hall: percent for now, units come from hallEinheit (1.10 Slice 3 Task 12)
  if (a === 'filter') return Math.abs(w) < 0.005 ? 'OFF' : `${w < 0 ? 'LP' : 'HP'} ${Math.round(Math.abs(w) * 100)}`;
  if (a === 'xfader') return Math.abs(w) < 0.005 ? 'CENTER' : `${w < 0 ? 'A' : 'B'} ${Math.round(Math.abs(w) * 100)}`;
  if (w <= -199.5) return '−∞ dB';
  const s = w > 0.05 ? '+' : '';
  return `${s}${w.toFixed(1).replace('-', '−')} dB`;
}
