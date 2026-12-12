import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Zeile } from '../../catalog.ts';

// Sources the catalogue does not know yet: a file the import service just stored (project or library folder), or a file that lies in the audio
// folder of the open project. clip_neu asks the catalogue first and this register second, so the sha256 an import answers with is usable at once.
// Identity is the sha256 of the file bytes, the same one the bounce and the import compute.
const AUDIO = /\.(wav|wave|aif|aiff|flac|mp3|ogg|opus|m4a|aac)$/i;

export class ImportRegister {
  private readonly nachSha = new Map<string, string>();                                       // sha256 → path of an imported file
  private readonly gelesen = new Map<string, { groesse: number; mtime: number; sha: string }>();   // scanned files, by path

  merke(sha: string, pfad: string): void { this.nachSha.set(sha, pfad); }

  /** The file for a sha: a registered import that still exists, else a file of `audioOrdner` with that content hash; null = unknown. */
  finde(sha: string, audioOrdner: string | null): string | null {
    const p = this.nachSha.get(sha);
    if (p !== undefined && this.hashVon(p) === sha) return p;   // a file replaced under the same path no longer carries this sha
    if (p !== undefined) this.nachSha.delete(sha);
    if (audioOrdner === null) return null;
    let namen: string[];
    try { namen = fs.readdirSync(audioOrdner); } catch { return null; }
    for (const n of namen) {
      if (!AUDIO.test(n)) continue;
      const pfad = path.join(audioOrdner, n);
      const h = this.hashVon(pfad);
      if (h === sha) { this.nachSha.set(sha, pfad); return pfad; }
    }
    return null;
  }

  private hashVon(pfad: string): string | null {
    let st: fs.Stats;
    try { st = fs.statSync(pfad); } catch { return null; }
    if (!st.isFile()) return null;
    const c = this.gelesen.get(pfad);
    if (c && c.groesse === st.size && c.mtime === st.mtimeMs) return c.sha;
    const h = crypto.createHash('sha256');
    let fd: number | null = null;
    try {
      fd = fs.openSync(pfad, 'r');
      const puffer = Buffer.alloc(1 << 20);
      for (let n = fs.readSync(fd, puffer, 0, puffer.length, null); n > 0; n = fs.readSync(fd, puffer, 0, puffer.length, null)) h.update(puffer.subarray(0, n));
    } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
    const sha = h.digest('hex');
    this.gelesen.set(pfad, { groesse: st.size, mtime: st.mtimeMs, sha });
    return sha;
  }
}

/** Duration of a PCM/float WAV from its header (null for other formats or a damaged header). */
export function wavDauer(pfad: string): number | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(pfad, 'r');
    const b = Buffer.alloc(1 << 16);
    const n = fs.readSync(fd, b, 0, b.length, 0);
    if (n < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
    const gesamt = fs.fstatSync(fd).size;
    let bytesProS = 0;
    for (let o = 12; o + 8 <= n;) {
      const id = b.toString('latin1', o, o + 4), len = b.readUInt32LE(o + 4);
      if (id === 'fmt ' && o + 20 <= n) bytesProS = b.readUInt32LE(o + 16);
      if (id === 'data') {
        const bytes = len === 0xffffffff || o + 8 + len > gesamt ? gesamt - (o + 8) : len;   // a streamed file may carry no size
        return bytesProS > 0 ? bytes / bytesProS : null;
      }
      o += 8 + len + (len & 1);
    }
    return null;
  } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
}

/** A catalogue-shaped row for a file the catalogue does not hold. The type follows the length like the catalogue's own rule (from a minute on a track, so
 *  that auto warp may ask for an analysis; shorter: loop, which has no tempo here, so auto warp reports kein_tempo). */
export function zeileAusDatei(sha: string, pfad: string): Zeile {
  const name = path.basename(pfad, path.extname(pfad));
  const dauer = wavDauer(pfad);
  const typ = dauer !== null && dauer >= 60 ? 'track' : 'loop';
  return { id: 0, typ, werk_id: null, sha, shas: sha, titel: null, kuenstler: null, mix: null, bpm: null, camelot: null, energie: null, genre: null,
    pack: null, instrument: null, kategorie: null, takte: null, schutz: null, label: null, jahr: null, release: null, katalognummer: null, isrc: null,
    remixer: null, dauer_s: dauer, pfad, ordner: path.dirname(pfad), name, alle: null };
}
