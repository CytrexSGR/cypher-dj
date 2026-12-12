// The MIDI stage chain of a track for the MIDI file export (Wave 27 P1): the deterministic part of what the core's stage (core/src/midi_stufe.cpp) plays.
// Pure: notes of a track (beats relative to `von`, already cut to the range) and its `MidiStufe` in, the notes the stage would play out.
// Chain order as in the core: chord, scale, arp, velocity, chance, groove. Applied here: chord, scale (also the project key and the harmony lane),
// the synced arp patterns up, down, updown, downup, played and chord (grid on the project beat axis, the immediate first step of D5, gate), velocity
// curve and fixed velocity, and the swing of the groove. Not applied, because the core draws them from a seed over live sample positions: the random
// arp pattern, the free (Hz) arp, velocity `zufall`, `chance` below 100 and groove `humanise`. They are named in `nicht_angewandt`; a skipped arp
// passes the notes on through chord and scale.
import { ARP_RATEN, type MidiStufe, type Projekt } from './model.ts';
import { skalaMaske } from '../public/harmonie.js';
import { tonartBei } from './ear_notes.ts';
import type { SmfSchreibNote } from './smf.ts';

const EPS = 1e-9;

export interface StufenErgebnis { noten: SmfSchreibNote[]; nicht_angewandt: string[] }

/** Which stages of a chain the export cannot apply (names as in the model, e.g. `arp.random`, `chance`). Empty when the chain is exact. */
export function nichtAngewandt(m: MidiStufe): string[] {
  const aus: string[] = [];
  if (m.arp?.muster === 'random') aus.push('arp.random');
  if (m.arp && !m.arp.sync) aus.push('arp.frei');
  if (m.velocity && m.velocity.zufall > 0) aus.push('velocity.zufall');
  if (m.chance !== undefined && m.chance < 100) aus.push('chance');
  if (m.groove && m.groove.humanise > 0) aus.push('groove.humanise');
  if (m.groove && (m.groove.vel ?? 0) > 0) aus.push('groove.vel');
  return aus;
}

type Maske = (beatAbs: number) => number;
function maskeVon(m: MidiStufe, p: Pick<Projekt, 'tonart' | 'harmonie'>): Maske {
  const s = m.skala;
  if (!s) return () => 0;
  if (!('quelle' in s)) { const k = skalaMaske(s.grundton, s.skala); return () => k; }
  // as the playback translation: with a lane the track follows it, before its first entry the project key (C minor without one)
  const lane = p.harmonie !== undefined;
  return (b) => {
    const t = lane ? tonartBei(p, b) ?? { grundton: 0, skala: 'minor' } : p.tonart ?? null;
    return t ? skalaMaske(t.grundton, t.skala) : 0;
  };
}

/** Chord, then scale: the distinct output pitches of one input pitch, the input's first (as `MidiStufe::forme`). */
function forme(ton: number, akkord: readonly number[], maske: number): number[] {
  const roh = [ton];
  for (const i of akkord) { const t = ton + i; if (t >= 0 && t <= 127) roh.push(t); }
  const aus: number[] = [];
  for (let t of roh) {
    if (maske && !((maske >> (t % 12)) & 1)) {   // the nearest pitch in the scale, a tie goes down
      for (let d = 1; d < 128; d++) {
        if (t - d >= 0 && (maske >> ((t - d) % 12)) & 1) { t -= d; break; }
        if (t + d <= 127 && (maske >> ((t + d) % 12)) & 1) { t += d; break; }
      }
    }
    if (!aus.includes(t)) aus.push(t);
  }
  return aus;
}

function velForm(vel: number, v: MidiStufe['velocity']): number {
  if (!v) return vel;
  let x: number;
  if (v.fest !== undefined && v.fest > 0) x = v.fest;
  else {
    const k = Math.max(-1, Math.min(1, v.kurve));
    x = k === 0 ? vel : Math.round(127 * Math.pow(vel / 127, Math.pow(2, -2 * k)));
  }
  return Math.max(1, Math.min(127, x));
}

// the same pitch twice at overlapping times: the later one cuts the earlier (an OFF then an ON at one sample) and ends at the later of the two ends
function ueberlappungenKappen(noten: SmfSchreibNote[], teilen: boolean): SmfSchreibNote[] {
  const nachTon = new Map<number, SmfSchreibNote[]>();
  for (const n of noten) (nachTon.get(n.ton) ?? nachTon.set(n.ton, []).get(n.ton)!).push(n);
  const aus: SmfSchreibNote[] = [];
  for (const l of nachTon.values()) {
    l.sort((a, b) => a.beat - b.beat);
    for (let i = 0; i < l.length; i++) {
      const n = { ...l[i] };
      const next = l[i + 1];
      if (next && next.beat < n.beat + n.laenge - EPS) {
        if (teilen) next.laenge = Math.max(next.laenge, n.beat + n.laenge - next.beat);   // shared output: sounds until the last owner ends
        n.laenge = next.beat - n.beat;
      }
      if (n.laenge > EPS) aus.push(n);
    }
  }
  return aus;
}

interface Gehalten { ton: number; vel: number; zahl: number; maske: number }

/** The arp over the notes: the held set is stepped on the grid of the project beat axis (`von` + relative beat). */
function arpLauf(noten: readonly SmfSchreibNote[], m: MidiStufe, maskeBei: Maske, laneAn: boolean, von: number, bis: number): SmfSchreibNote[] {
  const a = m.arp as Extract<NonNullable<MidiStufe['arp']>, { sync: true }>;
  const rate = ARP_RATEN[a.rate], akkord = m.akkord?.intervalle ?? [];
  const laenge = bis - von;
  type Ev = { t: number; an: boolean; ton: number; vel: number };
  const ev: Ev[] = [];
  for (const n of noten) {
    ev.push({ t: von + n.beat, an: true, ton: n.ton, vel: n.vel });
    ev.push({ t: von + n.beat + n.laenge, an: false, ton: n.ton, vel: 0 });
  }
  const zeiten = new Set<number>(ev.map((e) => e.t));
  const gitter: number[] = [];   // grid steps: step number k at beat k * rate
  for (let k = Math.ceil(von / rate - EPS); k * rate < bis - EPS; k++) { gitter.push(k); zeiten.add(k * rate); }
  const alleT = [...zeiten].sort((x, y) => x - y);
  const gehalten: Gehalten[] = [];
  const aus: SmfSchreibNote[] = [];
  const klingt = new Map<number, SmfSchreibNote>();
  let idx = 0, letzt: number | null = null, letztNr = 0, benutzt = false, bekannt = false;
  const liste = (t: number): { ton: number }[] => {
    const ord = a.muster === 'played' ? [...gehalten] : [...gehalten].sort((x, y) => x.ton - y.ton);
    const l: { ton: number; vel: number }[] = [];
    const vorlage = a.muster !== 'played';
    const formen = ord.map((g) => ({ g, f: forme(g.ton, akkord, laneAn ? maskeBei(t) : g.maske) }));
    for (let o = 0; o < a.oktaven; o++) for (const { g, f } of formen) for (const x of f) {
      const ton = x + 12 * o;
      if (ton > 127 || l.some((q) => q.ton === ton)) continue;
      l.push({ ton, vel: g.vel });
    }
    if (vorlage) l.sort((x, y) => x.ton - y.ton);   // stable
    return l;
  };
  const spiele = (t: number, ton: number, vel: number): void => {
    const rel = t - von;
    const alt = klingt.get(ton);
    if (alt) { alt.laenge = Math.max(0, Math.min(alt.laenge, rel - alt.beat)); klingt.delete(ton); }
    const n: SmfSchreibNote = { beat: rel, laenge: Math.min(a.gate * rate, laenge - rel), ton, vel: velForm(vel, m.velocity) };
    if (n.laenge > EPS) { aus.push(n); klingt.set(ton, n); }
  };
  const schritt = (t: number): void => {
    const l = liste(t) as { ton: number; vel: number }[];
    if (!l.length) return;
    if (a.muster === 'chord') { for (const x of l) spiele(t, x.ton, x.vel); idx++; return; }
    const hinHer = a.muster === 'updown' || a.muster === 'downup';
    const len = hinHer ? (l.length < 2 ? 1 : 2 * l.length - 2) : l.length;
    const k = idx % len;
    let i = k;
    if (hinHer && i >= l.length) i = 2 * l.length - 2 - i;
    if (a.muster === 'down' || a.muster === 'downup') i = l.length - 1 - i;
    spiele(t, l[i].ton, l[i].vel);
    idx = k + 1;
  };
  for (const t of alleT) {
    let sofort = false;
    // inputs at t: OFF before ON
    for (const e of ev.filter((x) => Math.abs(x.t - t) < EPS).sort((x, y) => Number(x.an) - Number(y.an))) {
      if (e.t >= bis - EPS) continue;
      if (!e.an) {
        const i = gehalten.findIndex((g) => g.ton === e.ton);
        if (i >= 0 && --gehalten[i].zahl === 0) gehalten.splice(i, 1);
        continue;
      }
      const i = gehalten.findIndex((g) => g.ton === e.ton);
      if (i >= 0) { gehalten[i].zahl++; gehalten[i].vel = e.vel; gehalten[i].maske = maskeBei(e.t); continue; }
      const leer = gehalten.length === 0;
      gehalten.push({ ton: e.ton, vel: e.vel, zahl: 1, maske: maskeBei(e.t) });
      if (leer) {
        idx = 0;
        // D5: up to 1/8 step after an unused grid point the phrase starts at once
        if (letzt !== null && !benutzt && bekannt && e.t >= letzt - EPS && 8 * (e.t - letzt) <= rate + EPS) sofort = true;
      }
    }
    const k = gitter.find((q) => Math.abs(q * rate - t) < EPS);
    if (sofort && k === undefined && gehalten.length) { schritt(t); benutzt = true; }
    if (k !== undefined) {
      if (letzt !== null && k === letztNr + 1) bekannt = true;
      letzt = t; letztNr = k; benutzt = false;
      if (gehalten.length) { schritt(t); benutzt = true; }
    }
  }
  return aus;
}

function groove(noten: SmfSchreibNote[], g: NonNullable<MidiStufe['groove']>, von: number, bis: number): SmfSchreibNote[] {
  const r = ARP_RATEN[g.raster], paar = 2 * r;
  const bewegt = noten.map((n) => {
    const t = von + n.beat;
    const s0 = Math.floor(t / paar + EPS) * paar, s1 = s0 + r, s2 = s0 + paar, sw = s0 + paar * g.swing / 100;
    let x = t < s1 - EPS ? s0 + (t - s0) * (sw - s0) / (s1 - s0) : sw + (t - s1) * (s2 - sw) / (s2 - s1);
    if (x < t) x = t;
    return { ...n, beat: n.beat + (x - t) };
  });
  return ueberlappungenKappen(bewegt, false).filter((n) => n.beat < bis - von - EPS).map((n) => ({ ...n, laenge: Math.min(n.laenge, bis - von - n.beat) }));
}

/** The notes of a track as its stage chain plays them (see the head of the file); `m` absent or `aus`: the notes unchanged. */
export function wendeStufenAn(
  noten: readonly SmfSchreibNote[], m: MidiStufe | undefined, p: Pick<Projekt, 'tonart' | 'harmonie'>, von: number, bis: number,
): StufenErgebnis {
  if (!m || m.aus) return { noten: [...noten], nicht_angewandt: [] };
  const nicht = nichtAngewandt(m);
  const maskeBei = maskeVon(m, p);
  let aus: SmfSchreibNote[];
  if (m.arp && m.arp.sync && m.arp.muster !== 'random') {
    aus = arpLauf(noten, m, maskeBei, m.skala !== undefined && 'quelle' in m.skala && p.harmonie !== undefined, von, bis);
  } else {
    const akkord = m.akkord?.intervalle ?? [];
    aus = [];
    for (const n of noten) {
      for (const ton of forme(n.ton, akkord, maskeBei(von + n.beat))) aus.push({ beat: n.beat, laenge: n.laenge, ton, vel: velForm(n.vel, m.velocity) });
    }
    aus = ueberlappungenKappen(aus, true);
  }
  if (m.groove && m.groove.swing > 50) aus = groove(aus, m.groove, von, bis);
  aus.sort((x, y) => x.beat - y.beat || x.ton - y.ton);
  return { noten: aus, nicht_angewandt: nicht };
}
