// Tracker effect commands of the playback (split out of playback.ts; playback.ts re-exports everything exported from here).
import { ZIEL_BEREICH, istKettenZiel, istPluginZiel, sendZielVon } from './model.ts';
import { hkWert } from './envelope.ts';
import { hatFxArbeit, rolleFxAus, type FxRahmen } from './fx_ausrollen.ts';
import { geraetFx as geraetFxRegister } from '../devices_parameter.ts';   // default device mode of `uebersetze` (a caller cannot forget it)
import { trackerEinstellung } from '../public/tracker/grid_model.js';   // LPB and TICKS of the project (task 1)
import { ARP_RATEN } from './model.ts';
import { skalaMaske } from '../public/harmonie.js';
import type { MidiStufe, Clip, Ziel, MidiClip, Note, Projekt, Spur } from './model.ts';
import { fuerAusgerollteNoten } from './playback_ausrollen.ts';
import { FORM_NR, sortiereNoten, type GeraetFx, type GeraetFxFn, type WAuto, type WMidi, type WNote } from './playback.ts';

// --- tracker effect commands (task 14, ADR 040) -----------------------------------------------------------------------------
const GLATT: GeraetFx = { stufig: false, rollen: {} };
const bkGraph = (s: Spur): string | null => (s.geraet?.art === 'intern' && s.geraet.name === 'bk' ? s.geraet.graph : null);
// The timing of a track's effects: LPB and TICKS of the project, the device mode of a bk track (every other device runs smooth and has no roles)
export function fxRahmen(p: Projekt, s: Spur, gf?: GeraetFxFn): FxRahmen {
  // a pattern of a SEQ deck that came from a tracker section carries its frame on the deck marker (the live container has no tracker marker)
  const deck = s.ausgang?.art === 'gruppe' ? p.gruppen?.find((x) => x.id === s.ausgang!.id)?.seq : undefined;
  const e = trackerEinstellung(p);
  if (deck?.lpb !== undefined) e.lpb = deck.lpb;
  if (deck?.ticks !== undefined) e.ticks = deck.ticks;
  const graph = bkGraph(s), g = graph !== null && gf ? gf(graph) : GLATT;
  const k = s.geraet?.art === 'intern' && g.rollen.slot !== undefined ? (s.geraet.parameter as Record<string, number>)[`k${g.rollen.slot}`] : undefined;
  // the slot knob stands on the track's knob value (0 when the track holds none: the graph default is not reachable from here), clamped 0..1
  const slotBasis = g.rollen.slot === undefined ? {} : { slotBasis: Math.min(1, Math.max(0, typeof k === 'number' ? k : 0)) };
  return { lpb: e.lpb, ticks: e.ticks, stufig: g.stufig, rollen: g.rollen, ...slotBasis };
}
// What the effect commands of all clips of a track roll out to (absolute beats). `pan`: one span per clip, from its first PAN to the clip end.
export interface SpurFx {
  bend: [number, number, number][]; pegel: [number, number, number][];
  regler: Map<number, [number, number][]>; pan: { von: number; bis: number; punkte: [number, number][] }[];
}
const EPS_FX = 1e-9;
// The clips run one after the other: the pitch, level, start and reverse state of a clip ends with the clip (a neutral point at its end, when it
// ends otherwise), so the notes of the next clip start clean. Panning returns at the clip end, see `fxLanen`.
function sammleFx(fx: SpurFx, c: MidiClip, a: ReturnType<typeof rolleFxAus>, rahmen: FxRahmen): void {
  const ende = c.start_beat + c.laenge_beats;
  fx.bend.push(...a.bend); fx.pegel.push(...a.pegel);
  if (a.bend.length && a.bend[a.bend.length - 1][1] !== 0) fx.bend.push([ende, 0, 0]);
  if (a.pegel.length && a.pegel[a.pegel.length - 1][1] !== 1) fx.pegel.push([ende, 1, 0]);
  for (const [knopf, l] of a.regler) {
    const liste = fx.regler.get(knopf) ?? [];
    liste.push(...l);
    if ((knopf === rahmen.rollen.start || knopf === rahmen.rollen.rueckwaerts) && l.length && l[l.length - 1][1] !== 0) liste.push([ende, 0]);
    fx.regler.set(knopf, liste);
  }
  if (a.pan.length) fx.pan.push({ von: a.pan[0][0], bis: ende, punkte: a.pan });
}
// The stage chain of a track as the core takes it, or null (no chain, `aus`, or no stage left). A scale that follows the project key without a key is left out.
export function midiSchluessel(m: MidiStufe | undefined, tonart: Projekt['tonart'], lane = false): WMidi | null {
  if (!m || m.aus) return null;
  const aus: WMidi = {};
  if (m.akkord) aus.akkord = [...m.akkord.intervalle];
  if (m.skala) {
    // 'projekt' follows the project key; with a lane in the playback the track also follows the lane, and before its first entry it uses
    // the project key (C minor without one)
    const t = 'quelle' in m.skala ? (lane ? tonart ?? { grundton: 0, skala: 'minor' } : tonart) : m.skala;
    if (t) aus.skala = { maske: skalaMaske(t.grundton, t.skala), ...('quelle' in m.skala && lane ? { lane: true } : {}) };
  }
  if (m.arp) {
    aus.arp = { muster: m.arp.muster, ...(m.arp.sync ? { rate: ARP_RATEN[m.arp.rate] } : { hz: m.arp.hz }), oktaven: m.arp.oktaven, gate: m.arp.gate };
  }
  if (m.velocity) aus.velocity = { kurve: m.velocity.kurve, zufall: m.velocity.zufall, fest: m.velocity.fest ?? 0 };
  if (m.chance !== undefined) aus.chance = m.chance;
  const g = m.groove;
  if (g && (g.swing > 50 || g.humanise > 0 || (g.vel ?? 0) > 0)) {
    aus.groove = { swing: g.swing, raster: ARP_RATEN[g.raster], humanise: g.humanise, ...(g.art === 'rosa' ? { art: 'rosa' as const } : {}),
      ...(g.vel ? { vel: g.vel } : {}) };
  }
  if (Object.keys(aus).length === 0) return null;
  return { ...aus, saat: m.saat ?? 0 };
}

// The notes of a track (sorted) and, when a clip carries effect commands, their events. A clip without `fx` is unrolled as before.
export function noten(s: Spur, rahmen: FxRahmen, clips: readonly Clip[] = s.clips): { noten: WNote[]; fx: SpurFx | null } {
  const aus: WNote[] = [];
  const fx: SpurFx = { bend: [], pegel: [], regler: new Map(), pan: [] };
  let hat = false;
  for (const c of [...clips].sort((a, b) => a.start_beat - b.start_beat)) {
    if (c.art !== 'midi') continue;
    // 1.12 slice 5 (D10): a transpose envelope moves the pitch, read at the note start in the clip and rounded; the same id
    const hk = c.huellkurven?.find((h) => h.ziel === 'transpose');
    const ton = (n: Note, beat: number): number => (hk ? Math.min(127, Math.max(0, n.ton + Math.round(hkWert(hk, beat - c.start_beat, c.loop_beats)))) : n.ton);
    const ruf = (id: string, beat: number, laenge: number, n: Note): void => { aus.push({ id, beat, laenge, ton: ton(n, beat), vel: n.vel }); };
    if (!hatFxArbeit(c, rahmen)) { fuerAusgerollteNoten(c, ruf); continue; }
    hat = true;
    sammleFx(fx, c, rolleFxAus(c, rahmen, ruf), rahmen);
  }
  if (!hat) return { noten: aus.sort(sortiereNoten), fx: null };
  if (bkGraph(s) === null) { fx.bend.length = 0; fx.pegel.length = 0; fx.regler.clear(); }   // spec 6: no pitch, level or role effect off the Baukasten
  const nachBeat = (x: { 0: number }, y: { 0: number }): number => x[0] - y[0];   // Array.sort is stable: equal beats keep the order of the clips
  fx.bend.sort(nachBeat); fx.pegel.sort(nachBeat);
  for (const l of fx.regler.values()) l.sort(nachBeat);
  return { noten: aus.sort(sortiereNoten), fx };
}
// Value of a lane (points [beat, value, formcode]) at a beat: as the core reads it (the form belongs to the segment that ends at a point)
function laneWert(l: readonly [number, number, number][], beat: number): number {
  if (!(beat + EPS_FX >= l[0][0])) return l[0][1];
  let i = 0;
  while (i + 1 < l.length && l[i + 1][0] <= beat + EPS_FX) i++;
  if (i === l.length - 1 || beat <= l[i][0]) return l[i][1];
  const [a, b] = [l[i], l[i + 1]];
  if (b[2] === FORM_NR.sprung) return a[1];
  const u = (beat - a[0]) / (b[0] - a[0]), g = b[2] === FORM_NR.s ? u * u * (3 - 2 * u) : u;
  return a[1] + (b[1] - a[1]) * g;
}
// The absolute lanes a track's effect commands add to its own absolute lanes (D22): `pan` and one `geraet.k<n>` per role knob, all jump points.
// A role lane replaces a lane of the same target. PAN goes from the row to the clip end and then back to the track's own value (its lane value at that
// beat, else its pan setting); inside that span it wins over a pan lane of the track, outside the lane stays. A later clip takes over from its start.
export function fxLanen(panWert: number, lanen: WAuto[], fx: SpurFx): WAuto[] {
  let aus = lanen;
  const setze = (l: WAuto): void => {
    const i = aus.findIndex((x) => x.ziel === l.ziel);
    aus = i >= 0 ? aus.map((x, k) => (k === i ? l : x)) : [...aus, l];
  };
  if (fx.pan.length) {
    const alt = lanen.find((l) => l.ziel === 'pan')?.punkte;
    const basis = (b: number): number => (alt ? laneWert(alt, b) : panWert);
    const spannen = [...fx.pan].sort((x, y) => x.von - y.von).map((x, i, l) => ({ ...x, bis: i + 1 < l.length ? Math.min(x.bis, l[i + 1].von) : x.bis }));
    const punkte: [number, number, number][] = (alt ?? []).filter((q) => !spannen.some((x) => q[0] >= x.von - EPS_FX && q[0] < x.bis - EPS_FX));
    for (const x of spannen) {
      for (const [beat, wert] of x.punkte) if (beat < x.bis - EPS_FX) punkte.push([beat, wert, FORM_NR.sprung]);
      punkte.push([x.bis, basis(x.bis), FORM_NR.sprung]);
    }
    punkte.sort((x, y) => x[0] - y[0]);
    if (punkte[0][0] > EPS_FX) punkte.unshift([0, basis(0), FORM_NR.sprung]);
    setze({ ziel: 'pan', punkte });
  }
  for (const [knopf, l] of [...fx.regler].sort((x, y) => x[0] - y[0])) {
    const ziel = `geraet.k${knopf}` as Ziel;
    if (l.length && ZIEL_BEREICH[ziel] !== undefined) setze({ ziel, punkte: l.map(([beat, wert]): [number, number, number] => [beat, wert, FORM_NR.sprung]) });
  }
  return aus;
}
// The lanes the project itself holds for a track, as the playback writes them (mute and solo always jump)
// A send lane `send.<return id>` is written as the core's `send.<return number>`; `retNr` maps the ids of the returns the playback has to their number.
// A lane whose return the playback does not have (a parked live return) is left out, and without the map (the counting pass) no send lane is written.
// strand 2 slice 1: a plugin lane is never written (a server-side player drives the host)
export const eigeneLanen = (s: Spur, retNr?: ReadonlyMap<string, number>): WAuto[] => (s.automation ?? [])
  .filter((l) => !istKettenZiel(l.ziel) && !istPluginZiel(l.ziel))
  .flatMap((l): WAuto[] => {
  const punkte = (form: (q: { form?: string }) => number): [number, number, number][] =>
    l.punkte.map((q): [number, number, number] => [q.beat, q.wert, form(q)]);
  const rid = sendZielVon(l.ziel);
  if (rid !== null) {
    const nr = retNr?.get(rid);
    return nr === undefined ? [] : [{ ziel: `send.${nr}`, punkte: punkte((q) => FORM_NR[q.form ?? 'linear']) }];
  }
  const sprung = ZIEL_BEREICH[l.ziel as Ziel].nurSprung;
  return [{ ziel: l.ziel as Ziel, punkte: punkte((q) => (sprung ? FORM_NR.sprung : FORM_NR[q.form ?? 'linear'])) }];
});
/** The pitch and level events of one track's effect commands (absolute beats, as the playback writes them); null without any (or off the Baukasten). */
export function fxEreignisse(p: Projekt, s: Spur, gf?: GeraetFxFn): { bend: [number, number, number][]; pegel: [number, number, number][] } | null {
  const rahmen = fxRahmen(p, s, gf);
  const fx = s.clips.some((c) => c.art === 'midi' && hatFxArbeit(c, rahmen)) ? noten(s, rahmen).fx : null;
  return fx && (fx.bend.length || fx.pegel.length) ? { bend: fx.bend, pegel: fx.pegel } : null;
}
/** What the effect commands of a project add to a playback, counted the way `uebersetze` writes it (the command check uses this, at the end of every
 *  list; a project without `fx` costs one pass over its clips). events: bend and pegel events; lanePunkte: points of the generated lanes beyond the
 *  tracks' own; breit: the widest generated lane. */
export function zaehleFx(
  p: Projekt, gf: GeraetFxFn = geraetFxRegister,
): { events: number; lanePunkte: number; breit: { spur: string; ziel: string; n: number } | null } {
  let events = 0, lanePunkte = 0, breit: { spur: string; ziel: string; n: number } | null = null;
  for (const s of p.spuren) {
    const rahmen = fxRahmen(p, s, gf);
    if (!s.clips.some((c) => c.art === 'midi' && hatFxArbeit(c, rahmen))) continue;
    const fx = noten(s, rahmen).fx;
    if (!fx) continue;
    events += fx.bend.length + fx.pegel.length;
    const eigen = eigeneLanen(s), neu = fxLanen(s.pan, eigen, fx);
    const summe = (l: WAuto[]): number => l.reduce((n, x) => n + x.punkte.length, 0);
    lanePunkte += Math.max(0, summe(neu) - summe(eigen));
    for (const l of neu) {
      if (eigen.includes(l)) continue;
      if (l.punkte.length > (breit?.n ?? 0)) breit = { spur: s.id, ziel: l.ziel, n: l.punkte.length };
    }
  }
  return { events, lanePunkte, breit };
}

/** The role lanes (`geraet.k<n>`) that the effect commands of a track would write over a lane the track already holds, as "spur_id/ziel" keys.
 *  The playback lets the role lane win (D22); the command list check refuses a list that creates such a clash instead of silencing the project lane. */
export function fxKollisionen(p: Projekt, gf: GeraetFxFn = geraetFxRegister): Set<string> {
  const aus = new Set<string>();
  for (const s of p.spuren) {
    const rahmen = fxRahmen(p, s, gf);
    if (!s.clips.some((c) => c.art === 'midi' && hatFxArbeit(c, rahmen))) continue;
    const fx = noten(s, rahmen).fx;
    if (!fx || fx.regler.size === 0) continue;
    for (const [knopf, l] of fx.regler) {
      const ziel = `geraet.k${knopf}`;
      if (l.length && (s.automation ?? []).some((x) => x.ziel === ziel && x.punkte.length > 0)) aus.add(`${s.id}/${ziel}`);
    }
  }
  return aus;
}
