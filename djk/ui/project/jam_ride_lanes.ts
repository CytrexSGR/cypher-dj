// Studio jam stage 3 (F3, plan PD-A3 to PD-A5): the rides of a take become track lanes in the built song draft. A ride is an absolute value over
// the song time, so it is a lane (not a clip envelope, which is relative and repeats with its loop). Pure: the draft in, the draft changed, the hints out.
import type { Projekt, Spur } from './model.ts';
import { type Lane, MAX_AUTO_PUNKTE, MAX_LANE_PUNKTE, MAX_LANES_PRO_SPUR } from './model_types.ts';
import { alleStraenge, neueId } from './model_ids.ts';
import { hkPunkteZahl } from './envelope.ts';
import type { Punkt } from './lane.ts';
import { toleranzVon, vereinfache } from './simplify.ts';
import type { EntwurfQuelle, Fahrt } from '../areas/proj/jam_read.ts';

const AUS_DB = -200;
const knopfNr = (ziel: string): number | null => { const m = /^geraet\.k(\d+)$/.exec(ziel); return m ? Number(m[1]) : null; };
const istBk = (s: Spur): boolean => s.geraet?.art === 'intern' && s.geraet.name === 'bk';

type Bahn = { spur: Spur; ziel: string; roh: Punkt[]; tol: number; punkte: Punkt[] };

// the lane of one ride: the value at PLAY at beat 0, then the points of the take; thinned once more with the tolerance `tol`
function laneVon(roh: Punkt[], ziel: string, tol: number): Punkt[] {
  return vereinfache(roh, ziel, tol);
}

/** Writes one track lane per ridden target of `q.fahrten` into `p` (the built draft); returns the hints for what was thinned, dropped or not recorded. */
export function legeFahrtenAn(p: Projekt, q: EntwurfQuelle): string[] {
  const hinweise: string[] = [];
  const taktBeats = p.taktart[0] * 4 / p.taktart[1];
  const ende = q.takte * taktBeats;
  const bahnen: Bahn[] = [];
  for (const f of q.fahrten ?? []) {
    const spur = p.spuren.find((s) => s.id === f.spur);
    if (!spur) continue;   // a track the module no longer has: nothing to draw the ride on
    const name = `${spur.name} ${f.ziel}`;
    const k = knopfNr(f.ziel);
    if (f.ziel !== 'fader' && !f.ziel.startsWith('send.') && (k === null || !istBk(spur))) {
      hinweise.push(`${name}: the target does not exist on this track; the ride was dropped`);
      continue;
    }
    if (spur.automation?.some((l) => l.ziel === f.ziel)) {
      hinweise.push(`${name}: the track already has a lane there; the ride was dropped`);
      continue;
    }
    if (f.ziel.startsWith('send.')) {
      const id = f.ziel.slice('send.'.length);
      if (!(p.returns ?? []).some((r) => r.id === id)) { hinweise.push(`${name}: the return is gone from the module; the ride was dropped`); continue; }
    }
    const roh = punkteVon(f, ende);
    if (f.ziel.startsWith('send.') && roh.every((x) => x.wert <= AUS_DB)) continue;   // the jam played no send: nothing to draw
    bahnen.push({ spur, ziel: f.ziel, roh, tol: toleranzVon(f.ziel), punkte: [] });
  }
  for (const b of bahnen) b.punkte = laneVon(b.roh, b.ziel, b.tol);

  // at most MAX_LANE_PUNKTE points per lane: the tolerance doubles until it fits
  for (const b of bahnen) {
    const t0 = b.tol;
    while (b.punkte.length > MAX_LANE_PUNKTE && b.punkte.length > 2) { b.tol *= 2; b.punkte = laneVon(b.roh, b.ziel, b.tol); }
    if (b.tol !== t0) hinweise.push(`${b.spur.name} ${b.ziel}: the ride was thinned with a tolerance of ${b.tol} (${b.punkte.length} points)`);
  }

  // at most MAX_LANES_PRO_SPUR lanes per track (its own lanes count): fader first, then the sends, then the knobs with most points
  const rang = (b: Bahn): number => (b.ziel === 'fader' ? 0 : b.ziel.startsWith('send.') ? 1 : 2);
  const behalten: Bahn[] = [];
  for (const s of p.spuren) {
    const eigene = bahnen.filter((b) => b.spur === s).sort((a, b) => rang(a) - rang(b) || (rang(a) === 2 ? b.punkte.length - a.punkte.length : 0));
    const frei = Math.max(0, MAX_LANES_PRO_SPUR - (s.automation?.length ?? 0));
    behalten.push(...eigene.slice(0, frei));
    const zuViel = eigene.slice(frei).map((b) => b.ziel);
    if (zuViel.length) hinweise.push(`${s.name}: a track holds ${MAX_LANES_PRO_SPUR} lanes; the rides of ${zuViel.join(', ')} were dropped`);
  }

  // the whole playback: lanes plus clip envelopes at most MAX_AUTO_PUNKTE; the largest ride lanes get a coarser tolerance first
  const vorhanden = (): number => {
    let n = 0;
    for (const { strang } of alleStraenge(p)) for (const l of strang.automation ?? []) n += l.punkte.length;
    for (const s of p.spuren) for (const c of s.clips) n += hkPunkteZahl(c);
    return n;
  };
  const fremd = vorhanden();
  const summe = (): number => fremd + behalten.reduce((a, b) => a + b.punkte.length, 0);
  while (summe() > MAX_AUTO_PUNKTE) {
    const gross = [...behalten].sort((a, b) => b.punkte.length - a.punkte.length)[0];
    if (!gross || gross.punkte.length <= 2) throw new Error(`the draft would hold ${summe()} automation points (at most ${MAX_AUTO_PUNKTE})`);
    gross.tol *= 2;
    gross.punkte = laneVon(gross.roh, gross.ziel, gross.tol);
    hinweise.push(`${gross.spur.name} ${gross.ziel}: the ride was thinned with a tolerance of ${gross.tol} (${gross.punkte.length} points)`);
  }

  for (const b of behalten) {
    if (b.ziel.startsWith('send.')) {
      // PD-A5: a send lane needs a send entry; one is added at the lane's first value above -200 dB
      const id = b.ziel.slice('send.'.length);
      if (!b.spur.sends?.some((x) => x.id === id)) {
        const erst = b.punkte.find((x) => x.wert > AUS_DB);
        (b.spur.sends ??= []).push({ id, db: erst ? erst.wert : AUS_DB });
      }
    }
    const lane: Lane = { id: neueId(p, 'lane'), ziel: b.ziel as Lane['ziel'], punkte: b.punkte };
    (b.spur.automation ??= []).push(lane);
  }
  return hinweise;
}

// beat 0 is the value at PLAY, then the take's points; a first point at beat 0 replaces it (no two points on one beat)
function punkteVon(f: Fahrt, ende: number): Punkt[] {
  const rest = f.punkte.filter((x) => x.beat <= ende).map((x) => ({ beat: x.beat, wert: x.wert }));
  if (rest.length > 0 && rest[0].beat <= 0) return rest;
  return [{ beat: 0, wert: f.start }, ...rest];
}
