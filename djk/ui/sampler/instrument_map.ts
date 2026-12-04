// Instrument window: the zone table of a stored instrument as the MAP window reads it (no sample data, no pack offsets).
import fsp from 'node:fs/promises';
import { blendenAn, type Blenden, type Instrument, type InstrumentZone } from './instrument.ts';
import { SchnittFehler } from './schnitt.ts';

/** One zone of the table. `nr` is the index into the stored zones, `laenge` = `b - a` frames, `loop` is relative to the zone start. */
export type KartenZone = {
  nr: number; datei: string; laenge: number; grund: number; lo: number; hi: number; vlo: number; vhi: number; gain_db: number; pan: number;
  lage?: string; rr?: number; art?: 'release'; loop?: [number, number];
};

export function zonenKarte(i: Instrument): { id: string; name: string; frames: number; blenden?: Blenden; zonen: KartenZone[] } {
  const zonen = i.zonen.map((z, nr): KartenZone => ({
    nr, datei: z.datei, laenge: z.b - z.a, grund: z.grund, lo: z.lo, hi: z.hi, vlo: z.vlo, vhi: z.vhi, gain_db: z.gain_db, pan: z.pan,
    ...(z.lage !== undefined ? { lage: z.lage } : {}), ...(z.rr !== undefined ? { rr: z.rr } : {}), ...(z.art !== undefined ? { art: z.art } : {}),
    ...(z.loop !== undefined ? { loop: [z.loop[0] - z.a, z.loop[1] - z.a] as [number, number] } : {}),
  }));
  return { id: i.id, name: i.name, frames: i.frames, ...(blendenAn(i.blenden) ? { blenden: i.blenden } : {}), zonen };
}

const CHUNK = 8 << 20;     // bytes per read, a whole number of 8-byte frames

/** Bounded peaks of one zone: `punkte` columns, each the min and max over both channels of its frames (point k covers frames floor(k*n/p) .. floor((k+1)*n/p)). */
export async function zonenSpitzen(pack: string, z: InstrumentZone, punkte: number, id = '?'): Promise<{ laenge: number; punkte: number; min: number[]; max: number[] }> {
  const laenge = z.b - z.a;
  const p = Math.min(punkte, laenge);
  const fehlt = (): SchnittFehler => new SchnittFehler(404, 'pack_fehlt', `the sample pack of instrument ${id} is missing or shorter than its zones`);
  const min = new Array<number>(p).fill(Infinity), max = new Array<number>(p).fill(-Infinity);
  let h;
  try { h = await fsp.open(pack, 'r'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw fehlt();
    throw e;
  }
  try {
    const puffer = Buffer.alloc(CHUNK);
    let k = 0, ende = Math.floor(((k + 1) * laenge) / p), frame = 0;
    while (frame < laenge) {
      const n = Math.min(CHUNK / 8, laenge - frame);
      const g = await h.read(puffer, 0, n * 8, (z.a + frame) * 8);
      if (g.bytesRead !== n * 8) throw fehlt();
      const f = new Float32Array(puffer.buffer, puffer.byteOffset, n * 2);
      for (let i = 0; i < n; i++, frame++) {
        while (frame >= ende) { k++; ende = Math.floor(((k + 1) * laenge) / p); }
        for (let c = 0; c < 2; c++) {
          const v = f[i * 2 + c];
          if (!Number.isFinite(v)) continue;
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
      }
    }
  } finally { await h.close(); }
  const r4 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 : 0);
  return { laenge, punkte: p, min: min.map(r4), max: max.map(r4) };
}

/** A map bounded to `max` entries: the oldest key is dropped when full, a hit moves its key to the end. */
export const neuerSpitzenSpeicher = (max = 64): { hole(k: string): unknown; lege(k: string, v: unknown): void; groesse(): number } => {
  const m = new Map<string, unknown>();
  return {
    hole(k) {
      if (!m.has(k)) return undefined;
      const v = m.get(k);
      m.delete(k); m.set(k, v);
      return v;
    },
    lege(k, v) {
      m.delete(k); m.set(k, v);
      while (m.size > max) m.delete(m.keys().next().value as string);
    },
    groesse: () => m.size,
  };
};
