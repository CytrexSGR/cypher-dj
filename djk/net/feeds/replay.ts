// Sources without a network: a recorded day, nothing, or the recorded day with time, place and strength drawn at random.
import fs from 'node:fs';
import { parseFeed, type QuakeEvent } from './quakes.ts';

export const DAY_MS = 86_400_000;

/** Small seeded generator (mulberry32): the same seed gives the same run. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const fromFile = (file: string): QuakeEvent[] => parseFeed(fs.readFileSync(file, 'utf8'));
export const quiet = (): QuakeEvent[] => [];

/** The same number of events inside the same day, everything else random. */
export function shuffled(day: readonly QuakeEvent[], seed: number): QuakeEvent[] {
  const r = random(seed), end = day.length ? day[day.length - 1].time : 0;
  return day.map((e, i) => ({ id: `shuffled-${i}`, time: Math.round(end - r() * DAY_MS), mag: Math.round(r() ** 3 * 65) / 10, depth_km: Math.round(r() ** 2 * 300),
    lat: r() * 180 - 90, lon: r() * 360 - 180, place: 'a random place' })).sort((a, b) => a.time - b.time);
}
