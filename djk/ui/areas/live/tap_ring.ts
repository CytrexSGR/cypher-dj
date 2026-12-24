// Reader of the scope ring the core writes for the live tap (INTERFACES 6.6, core/include/cypherdj/scope_ring.h): plain file reads, no mapping.
import fs from 'node:fs';

const HEAD = 64, SLOT_HEAD = 64, VERSION = 1, RATE = 48000, GUARD = 1024;   // GUARD: one block the writer may be writing right now

export interface RingSlot { kind: number; nr: number; point: number; art: number; state: number; w: number; since: number }
export interface RingRead { slot: RingSlot; l: Float32Array; r: Float32Array }

function readHead(fd: number): { slots: number; cap: number } | null {
  const h = Buffer.alloc(HEAD);
  if (fs.readSync(fd, h, 0, HEAD, 0) < HEAD) return null;
  const slots = h.readUInt32LE(12), cap = h.readUInt32LE(16);
  if (h.toString('ascii', 0, 4) !== 'CDJS' || h.readUInt32LE(4) !== VERSION || h.readUInt32LE(8) !== RATE || slots < 1 || slots > 16 || cap < 4096) return null;
  return { slots, cap };
}

// The slot header under its sequence number: null while the core changes it.
function readSlotHead(fd: number, i: number): (RingSlot & { gen: bigint }) | null {
  const b = Buffer.alloc(SLOT_HEAD);
  fs.readSync(fd, b, 0, SLOT_HEAD, HEAD + i * SLOT_HEAD);
  const gen = b.readBigUInt64LE(0);
  if (gen & 1n) return null;
  return { gen, w: Number(b.readBigUInt64LE(8)), since: Number(b.readBigUInt64LE(16)), kind: b.readInt32LE(24), nr: b.readInt32LE(28),
    point: b.readInt32LE(32), art: b.readInt32LE(36), state: b.readInt32LE(40) };
}

function withRing<T>(file: string, f: (fd: number, head: { slots: number; cap: number }) => T | null): T | null {
  let fd = -1;
  try {
    fd = fs.openSync(file, 'r');
    const head = readHead(fd);
    if (!head || fs.fstatSync(fd).size !== HEAD + head.slots * SLOT_HEAD + head.slots * 2 * head.cap * 4) return null;
    return f(fd, head);
  } catch { return null; } finally { if (fd >= 0) try { fs.closeSync(fd); } catch { /* ignore */ } }
}

/** The slot headers; null without a usable ring. A slot that is changing right now reads as null. */
export function readTapSlots(file: string): (RingSlot | null)[] | null {
  return withRing(file, (fd, { slots }) => Array.from({ length: slots }, (_, i) => readSlotHead(fd, i)));
}

// `n` floats of one channel from frame `from` of a slot ring.
function readChannel(fd: number, base: number, cap: number, from: number, n: number): Float32Array {
  const out = new Float32Array(n), bytes = Buffer.from(out.buffer);
  const start = from % cap, first = Math.min(n, cap - start);
  fs.readSync(fd, bytes, 0, first * 4, base + start * 4);
  if (first < n) fs.readSync(fd, bytes, first * 4, (n - first) * 4, base);
  return out;
}

/** The newest frames of the current selection of slot i, at most `max`; null without a usable ring, or when the writer passed the read twice. */
export function readTapSamples(file: string, i: number, max: number): RingRead | null {
  return withRing(file, (fd, { slots, cap }) => {
    if (i < 0 || i >= slots) return null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const a = readSlotHead(fd, i);
      if (!a) continue;
      const n = Math.max(0, Math.min(max, cap - GUARD, a.w - a.since)), from = a.w - n;
      const base = HEAD + slots * SLOT_HEAD + i * 2 * cap * 4;
      const l = readChannel(fd, base, cap, from, n), r = readChannel(fd, base + cap * 4, cap, from, n);
      const b = readSlotHead(fd, i);
      if (!b || b.gen !== a.gen || b.w - from > cap - GUARD) continue;
      return { slot: a, l, r };
    }
    return null;
  });
}
