// The USGS earthquake feed as a source of events. This adapter is the only place that knows the source.
// A missing network, a slow answer or a broken file never stops the music: read() then answers with the last good day.
import fs from 'node:fs';
import path from 'node:path';

export type QuakeEvent = { id: string; time: number; mag: number; depth_km: number; lat: number; lon: number; place: string };

export const FEED_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson';
export const MIN_INTERVAL_MS = 60_000;
const TIMEOUT_MS = 15_000;
const USER_AGENT = 'Mozilla/5.0';

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** GeoJSON text -> events sorted by time. Entries without time or position are dropped; anything that is no feed throws. */
export function parseFeed(text: string): QuakeEvent[] {
  const j = JSON.parse(text) as { features?: unknown };
  if (!Array.isArray(j.features)) throw new Error('not a feed: no features');
  const out: QuakeEvent[] = [];
  for (const f of j.features as any[]) {
    const p = f?.properties ?? {}, c = f?.geometry?.coordinates;
    if (typeof f?.id !== 'string' || !num(p.time) || !Array.isArray(c) || !num(c[0]) || !num(c[1])) continue;
    if (p.type !== undefined && p.type !== 'earthquake') continue;
    out.push({ id: f.id, time: p.time, mag: num(p.mag) ? p.mag : 0, depth_km: num(c[2]) ? c[2] : 0, lat: c[1], lon: c[0], place: String(p.place ?? 'unknown place') });
  }
  return out.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
}

export type ReaderOptions = { cache: string; url?: string; now?: () => number; fetcher?: (url: string) => Promise<string> };

async function httpGet(url: string): Promise<string> {
  const r = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`feed answered ${r.status}`);
  return r.text();
}

/** Keeps the last good day in memory and in the cache file; asks the source at most once per 60 s. */
export function feedReader(opt: ReaderOptions): { read(): Promise<QuakeEvent[]>; peek: () => QuakeEvent[]; lastError: () => string | null } {
  const now = opt.now ?? Date.now, fetcher = opt.fetcher ?? httpGet;
  let good: QuakeEvent[] = [], asked = -Infinity, error: string | null = null;
  try { good = parseFeed(fs.readFileSync(opt.cache, 'utf8')); } catch { /* no cache yet, or a broken one */ }
  return {
    lastError: () => error,
    peek: () => good,      // the cached day, at once: nothing is asked
    async read() {
      if (now() - asked < MIN_INTERVAL_MS) return good;
      asked = now();
      try {
        const text = await fetcher(opt.url ?? FEED_URL);
        const day = parseFeed(text);
        if (day.length === 0) throw new Error('feed is empty');
        good = day; error = null;
        fs.mkdirSync(path.dirname(opt.cache), { recursive: true });
        fs.writeFileSync(`${opt.cache}.new`, text);
        fs.renameSync(`${opt.cache}.new`, opt.cache);
      } catch (e) { error = e instanceof Error ? e.message : String(e); }
      return good;
    },
  };
}
