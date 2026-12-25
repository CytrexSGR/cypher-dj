// The field table (spec regler-ueberall 0, 2): which Strudel control of a text (a role name such as `drive`, or `k<n>`) reaches which knob of an instrument
// graph or which CC of the Surge host, with its conversion, whether the knob is latched (genau) and how the measurement classed it. Pure on purpose: the only
// imports are JSON data, so the page server, the generator processes and the clip resolver can all load it without Strudel (same pattern as fields_bekannt.mjs).
//
// felderVon(instrument) -> table
//   graph: { art: 'graph', id, namen: {nr: label}, bereiche: reglerBereiche(graph), klassen?: {nr: klasse} }   (klassen default: regler_klassen.json[id])
//   surge: { art: 'surge', zeilen: [{zeile, cc, param, rolle}] }                                               (rows of hosts/carla/surge_cc.json)
//   table: { v: 1, instrument: {art, id?}, felder: {role: row}, knoepfe: {nr: {label?, genau, klasse?}} (graph) | benannt: {param: {cc, zeile}} (surge) }
//   graph row: { knopf, label, auch: [other knobs of the role], umrechnung, genau, vorgabe, klasse? }; surge row: { cc, zeile, param, umrechnung, genau: false }
//   umrechnung: cutoff {art:'log', min, max} (Hz), resonance {art:'linear', von:[0,40], nach:[0,1]} (both exactly as ui/project/pattern_targets.ts filter() and
//   ui/areas/live/fields.ts did with the old filterziel.json), every other role {art:'position'}: the text value already is the knob position 0..1.
// pruefeFelder(namen, tabelle, art) -> [{feld, grund, text, naechste, hat}], see there.
import ROLLEN_DATEN from './regler_rollen.json' with { type: 'json' };
import KLASSEN from './regler_klassen.json' with { type: 'json' };

export const ROLLEN = ROLLEN_DATEN.rollen;
export const ALIASSE = ROLLEN_DATEN.aliasse;
export const EXTRA_ROLLEN = new Set(ROLLEN_DATEN.extra);
/** Fields that only a kit sound knows (fields_bekannt.mjs PARAMETER_KIT without attack/release, which are roles on an instrument). */
const NUR_KIT = new Set(['speed', 'cut']);
// Rack W2-D/W2-G: room and delay of a kit sound are sends into fx/3 and fx/4. Since W2-G the core carries the stream share through the track strip into those
// buses (ADR 024 "Sends"), so they are no longer reported deaf. They still stay silent while no graph is loaded on fx/3 or fx/4 (the UI shows kein_graph).
// The other FX fields (reverb size, delay time and feedback, orbit) need the stream FX path on every kind of stream.
export const SENDS_AKTIV = true;
export const SENDS = ['room', 'delay'];
export const NUR_STROM_FX = new Set(['roomsize', 'size', 'roomfade', 'roomlp', 'roomdim', 'iresponse', 'delaytime', 'delayfeedback', 'orbit']);
export const istStromFx = (feld, kit) => NUR_STROM_FX.has(feld) || (kit && !SENDS_AKTIV && SENDS.includes(feld));
const ERZ_CTL_MAX = 4;   // controls per event the core takes (core/include/cypherdj/generator.h)
const KNOEPFE = 64;
const SURGE_CUTOFF_HZ = { min: 13.75, max: 25087.7 };   // a_filter1_cutoff: semitones relative to 440 Hz over -60..70 (hosts/carla/surge_bereiche.json)
const RESONANZ = { art: 'linear', von: [0, 40], nach: [0, 1] };
const POSITION = () => ({ art: 'position' });

/** The role a text name stands for (role name or alias: reso -> resonance), null for any other name. */
export function rolleVon(name) {
  if (Object.hasOwn(ROLLEN, name)) return name;
  return Object.hasOwn(ALIASSE, name) ? ALIASSE[name] : null;
}

/** Plain Levenshtein distance (no library). */
export function editierDistanz(a, b) {
  let vor = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const jetzt = [i];
    for (let j = 1; j <= b.length; j++) jetzt[j] = Math.min(vor[j] + 1, jetzt[j - 1] + 1, vor[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    vor = jetzt;
  }
  return vor[b.length];
}

const nrSortiert = (o) => Object.keys(o).sort((a, b) => Number(a) - Number(b));

function umrechnungGraph(rolle, b) {
  if (rolle === 'cutoff' || rolle === 'hcutoff') return b.log && b.min > 0 ? { art: 'log', min: b.min, max: b.max } : null;   // today: a Cutoff knob that is no log Hz range gives no target
  if (rolle === 'resonance' || rolle === 'hresonance') return { ...RESONANZ, von: [...RESONANZ.von], nach: [...RESONANZ.nach] };
  // crush: Strudel counts bits (fewer = rougher), the knob has its own range (often 24..4 or 16..1, the low end rougher): the bits of the text map linearly onto it
  if (rolle === 'crush' && Number.isFinite(b.min) && Number.isFinite(b.max) && b.min !== b.max) return { art: 'linear', von: [b.min, b.max], nach: [0, 1] };
  return POSITION();
}

function graphTabelle(i) {
  const namen = i.namen ?? {};
  const bereiche = i.bereiche ?? {};
  const klassen = i.klassen ?? KLASSEN[i.id] ?? {};
  const knoepfe = {};
  for (const nr of nrSortiert(bereiche)) {
    const k = { genau: bereiche[nr].rastet === 1 };
    if (typeof namen[nr] === 'string') k.label = namen[nr].trim();
    if (klassen[nr]) k.klasse = klassen[nr];
    knoepfe[nr] = k;
  }
  const nrn = nrSortiert(namen);
  const felder = {};
  for (const [rolle, { labels, nicht_gerastet: nichtGerastet }] of Object.entries(ROLLEN)) {
    // the lowest knob number of the first tier that has a knob (knopfMit of pattern_targets.ts, with the tiers of regler_rollen.json)
    // nicht_gerastet: a latched knob is a switch or a filter shape, not this role (a TAKT "Shape" is no waveshaper)
    const alle = nrn.filter((nr) => labels.flat().includes(namen[nr].trim().toLowerCase()) && !(nichtGerastet && bereiche[nr]?.rastet === 1));
    const stufe = labels.find((s) => alle.some((nr) => s.includes(namen[nr].trim().toLowerCase())));
    if (!stufe) continue;
    const nr = alle.find((n) => stufe.includes(namen[n].trim().toLowerCase()));
    const b = bereiche[nr];
    if (!b) continue;   // a label without a regler node is no knob
    const umrechnung = umrechnungGraph(rolle, b);
    if (!umrechnung) continue;
    const zeile = { knopf: Number(nr), label: namen[nr].trim(), auch: alle.filter((n) => n !== nr && bereiche[n]).map(Number), umrechnung,
      genau: b.rastet === 1, vorgabe: b.vorgabe };
    if (klassen[nr]) zeile.klasse = klassen[nr];
    felder[rolle] = zeile;
  }
  return { v: 1, instrument: { art: 'graph', id: i.id, ...(i.titel ? { titel: i.titel } : {}) }, felder, knoepfe };
}

function surgeTabelle(i) {
  const felder = {};
  const benannt = {};
  for (const z of i.zeilen ?? []) {
    if (!Number.isInteger(z?.cc) || !Number.isInteger(z?.zeile) || typeof z?.param !== 'string') continue;
    if (!Object.hasOwn(benannt, z.param)) benannt[z.param] = { cc: z.cc, zeile: z.zeile };
    const rolle = typeof z.rolle === 'string' && Object.hasOwn(ROLLEN, z.rolle) ? z.rolle : null;
    if (!rolle || felder[rolle]) continue;
    const umrechnung = rolle === 'cutoff' ? { art: 'log', ...SURGE_CUTOFF_HZ } : rolle === 'resonance' ? { ...RESONANZ, von: [...RESONANZ.von], nach: [...RESONANZ.nach] } : POSITION();
    felder[rolle] = { cc: z.cc, zeile: z.zeile, param: z.param, umrechnung, genau: false };
  }
  return { v: 1, instrument: { art: 'surge' }, felder, benannt };
}

/** The field table of an instrument (shape in the header of this file). */
export function felderVon(instrument) {
  if (instrument?.art === 'graph') return graphTabelle(instrument);
  if (instrument?.art === 'surge') return surgeTabelle(instrument);
  throw new Error(`felderVon: unknown instrument art ${JSON.stringify(instrument?.art)}`);
}

const zielVon = (zeile) => (zeile.knopf !== undefined ? { knopf: zeile.knopf } : { cc: zeile.cc });
const nameDes = (t) => (t.instrument.art === 'graph' ? t.instrument.titel ?? `graph ${t.instrument.id}` : 'Surge');   // titel: the name a person reads

// the names an unknown role could have been meant as: the roles and aliases the instrument has, and (graph) its knob labels
function naechsteVon(feld, t) {
  const kandidaten = new Set();
  for (const rolle of Object.keys(t.felder)) {
    kandidaten.add(rolle);
    for (const [a, r] of Object.entries(ALIASSE)) if (r === rolle) kandidaten.add(a);
  }
  for (const k of Object.values(t.knoepfe ?? {})) if (k.label) kandidaten.add(k.label.toLowerCase());
  kandidaten.delete(feld);
  return [...kandidaten].map((c) => [editierDistanz(feld, c), c]).sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1)).slice(0, 3).map(([, c]) => c);
}

// the surge.<param> names a Surge table answers (the CCs the host reported): advice must not name a parameter it would refuse
const surgeAdvice = (t) => {
  const namen = Object.keys(t.benannt ?? {});
  return `Use .set({"surge.<param>": v}); this host maps ${namen.length ? namen.join(', ') : 'no parameter'}.`;
};

const hatVon = (t) => Object.entries(t.felder).map(([rolle, z]) => ({ rolle, ...zielVon(z) }));
const hatText = (hat) => hat.map((h) => (h.knopf !== undefined ? `${h.rolle} k${h.knopf}` : `${h.rolle} cc${h.cc}`)).join(', ') || 'no named controls';

function keinKnopf(feld, t, was, hinweis) {
  const hat = hatVon(t);
  const naechste = naechsteVon(feld, t);
  const text = `${feld}: ${nameDes(t)} has no ${was} (has ${hatText(hat)}${naechste.length ? `; closest: ${naechste.join(', ')}` : ''}). ${hinweis}`;
  return { feld, grund: 'kein_knopf', text, naechste, hat };
}

/**
 * Judge the role-namespace names of a text (role names and aliases, `k<n>`, `surge.<param>`, kit-only fields) against the table of the stream's instrument.
 * `art`: 'graph' | 'surge' | 'kit' (kit: tabelle is not read, may be null). Names outside that namespace are left alone: taubeFelder reports those.
 * Returns only the names with a finding, in the order of `namen`:
 *  - kein_knopf: no knob/CC for it (`naechste`: up to 3 closest names, `hat`: [{rolle, knopf|cc}] of the instrument; k0, k65 and any k<n> on Surge too)
 *  - wirkt_nicht: a hint, not a refusal: the knob exists but the measurement classed it as inaudible on this graph
 *  - ueberzaehlig: the fifth and later control of one event (the core takes 4). Judged ONLY with `opt.ereignis` = the names of ONE event in text order; a whole-pattern
 *    list (alphabetical, all events) cannot be counted, so by default nothing is reported (the runtime says status.ueberzaehlig). Names that fall on the same target
 *    (aliases, `k<n>` on a role's knob) count once. A wirkt_nicht hint is never lost to the count.
 *  - nur_strom_fx: a field that needs the stream FX path (roomsize, delaytime, delayfeedback, orbit; only while SENDS_AKTIV is false: room and delay on a kit stream)
 *  - nur_kit: a kit-only field (speed, cut) on an instrument stream; nur_instrument: an extra role control (reso, pos, level, tune, wobble) on a kit stream
 */
export function pruefeFelder(namen, tabelle, art, opt = {}) {
  const aus = [];
  const ziele = new Set();   // distinct knobs/CCs of the event so far (opt.ereignis only)
  for (const feld of [...new Set(namen)]) {
    if (istStromFx(feld, art === 'kit')) {
      aus.push({ feld, grund: 'nur_strom_fx', text: `${feld}: needs the stream FX path (reverb size, delay time and feedback, orbit; the room/delay sends too while they are not wired); it does not sound yet`, naechste: [], hat: [] });
      continue;
    }
    if (art === 'kit') {
      if (EXTRA_ROLLEN.has(feld)) aus.push({ feld, grund: 'nur_instrument', text: `${feld}: only instrument streams (graph, Surge) have this control; a kit sound does not`, naechste: [], hat: [] });
      continue;
    }
    const t = tabelle;
    let treffer = null;   // the row or knob entry the name resolves to, for the wirkt_nicht hint
    let fund = null;
    const k = /^k(0|[1-9][0-9]*)$/.exec(feld);
    if (k) {
      const n = Number(k[1]);
      if (art !== 'graph') fund = keinKnopf(feld, t, 'numbered knobs (k<n> exists on graph streams only)', art === 'surge' ? `Use a role name. ${surgeAdvice(t)}` : 'Use a role name.');
      else if (n < 1 || n > KNOEPFE) fund = keinKnopf(feld, t, `knob ${n} (knobs are k1..k${KNOEPFE})`, 'Use .k<n> with n from 1 to 64.');
      else treffer = t.knoepfe?.[String(n)] ?? null;
      if (!fund && !treffer && t.knoepfe) treffer = {};   // a knob without a regler node: valid to send, nothing known about it
    } else if (feld.startsWith('surge.')) {
      if (art === 'surge' && Object.hasOwn(t.benannt ?? {}, feld.slice(6))) treffer = {};
      else fund = keinKnopf(feld, t, `parameter ${feld.slice(6)}`, art === 'surge' ? `Parameter names this host maps: ${Object.keys(t.benannt ?? {}).join(', ') || 'none'}.` : 'surge.<param> exists on Surge streams only.');
    } else {
      const rolle = rolleVon(feld);
      if (rolle) {
        const zeile = t.felder[rolle];
        if (zeile) treffer = zeile;
        else fund = keinKnopf(feld, t, ROLLEN[rolle] && rolle !== feld ? `${rolle} (${feld})` : rolle,
          art === 'graph' ? `Use .k<n>${rolle === 'drive' ? ' or an fx-drive insert' : ''}.` : surgeAdvice(t));
      } else if (NUR_KIT.has(feld)) {
        aus.push({ feld, grund: 'nur_kit', text: `${feld}: only kit sounds have this field; ${nameDes(t)} does not`, naechste: [], hat: [] });
        continue;
      } else continue;
    }
    if (fund) { aus.push(fund); continue; }
    if (treffer?.klasse === 'wirkt_nicht') aus.push({ feld, grund: 'wirkt_nicht', text: `${feld}: exists${treffer.knopf !== undefined ? ` (k${treffer.knopf})` : ''} but measured inaudible on this graph.`, naechste: [], hat: [] });
    if (opt.ereignis) {
      const ziel = k ? `k${Number(k[1])}` : feld.startsWith('surge.') ? `cc${t.benannt[feld.slice(6)].cc}` : treffer?.knopf !== undefined ? `k${treffer.knopf}` : `cc${treffer?.cc}`;
      if (!ziele.has(ziel) && ziele.size >= ERZ_CTL_MAX) aus.push({ feld, grund: 'ueberzaehlig', text: `${feld}: more than ${ERZ_CTL_MAX} controls in one event; this one is counted, not sent`, naechste: [], hat: [] });
      else ziele.add(ziel);
    }
  }
  return aus;
}
