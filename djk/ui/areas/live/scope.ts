// GET /scope/live?channels=<name,..>&since=<w>: the streaming read of the envelope ring (INTERFACES 6.2, one record per ms) for the live
// scopes of the page. The records are condensed to blocks of SCOPE_STEP_MS (maximum of peak and of each band), aligned on the absolute record
// index, so a block is sent once and whole. Per point and channel SCOPE_STRIDE bytes: peak, then the six bands; byte = 255 * sqrt(amplitude).
import { BAENDER, OhrLeser, ringKanal, OSZI_KANAELE, type Satz } from '../../ear.ts';
import { pultPlaces, pultInstrumentStreams } from '../../../contract/pult.ts';

export const SCOPE_STEP_MS = 5;
export const SCOPE_MAX_MS = 1000;   // the most one request returns: a page that fell behind gets the newest second and the size of the gap
export const SCOPE_STRIDE = 1 + BAENDER.length;
export const SCOPE_MAX_CHANNELS = pultPlaces + pultInstrumentStreams.length;   // everything a page can show at once

export type ScopeAnswer = { code: number; j: Record<string, unknown> };
const byte = (x: number): number => (x > 0 ? Math.round(255 * Math.sqrt(Math.min(1, x))) : 0);
const blockStart = (x: number): number => Math.floor(x / SCOPE_STEP_MS) * SCOPE_STEP_MS;

function condense(records: Satz[]): string {
  const n = Math.floor(records.length / SCOPE_STEP_MS);
  const out = Buffer.alloc(n * SCOPE_STRIDE);
  for (let p = 0; p < n; p++) {
    const o = p * SCOPE_STRIDE;
    for (let i = p * SCOPE_STEP_MS; i < (p + 1) * SCOPE_STEP_MS; i++) {
      const s = records[i];
      out[o] = Math.max(out[o], byte(s.spitze));
      for (let b = 0; b < BAENDER.length; b++) out[o + 1 + b] = Math.max(out[o + 1 + b], byte(s.band[b]));
    }
  }
  return out.toString('base64');
}

export function scopeAnswer(params: URLSearchParams, ringPath: string): ScopeAnswer {
  const names = (params.get('channels') ?? '').split(',').filter((x) => x !== '');
  if (names.length === 0 || names.length > SCOPE_MAX_CHANNELS || new Set(names).size !== names.length) return { code: 400, j: { fehler: 'channels' } };
  const unknown = names.find((n) => !Object.hasOwn(OSZI_KANAELE, n));
  if (unknown !== undefined) return { code: 400, j: { fehler: 'channel', channel: unknown } };
  const raw = params.get('since');
  if (raw !== null && !/^\d{1,15}$/.test(raw)) return { code: 400, j: { fehler: 'since' } };
  const since = raw === null ? null : Number(raw);

  const slots = new Map<string, number>(), missing: Record<string, string> = {};
  for (const n of names) {
    const ring = ringKanal(n, ringPath);
    if ('fehler' in ring) missing[n] = ring.fehler; else slots.set(n, ring.slot);
  }
  let gap = 0, restart = false;
  const reader = new OhrLeser(ringPath, [...slots.values()], SCOPE_MAX_MS);
  const r = reader.readRange((w) => {
    const to = blockStart(w);
    restart = since !== null && since > w;   // the write counter went back: the core made the ring anew
    let from = since === null || restart ? to - SCOPE_MAX_MS : blockStart(since);
    if (to - from > SCOPE_MAX_MS) { gap = since === null || restart ? 0 : to - SCOPE_MAX_MS - since; from = to - SCOPE_MAX_MS; }
    from = Math.max(0, from);
    return { from, to: Math.max(from, to) };
  });
  if (r === null) return { code: 200, j: { empty: true, reason: 'no_ring' } };
  const channels: Record<string, string> = {};
  for (const [n, slot] of slots) {
    if (r.missing.includes(slot)) missing[n] = 'kein_ring_kanal'; else channels[n] = condense(reader.alle(slot));
  }
  return { code: 200, j: { empty: false, w: r.to, step_ms: SCOPE_STEP_MS, stride: SCOPE_STRIDE, n: (r.to - r.from) / SCOPE_STEP_MS, gap, restart, missing, channels } };
}
