// Atomic file write for the plain case: the content goes to a temp file next to the target and a rename switches it in, so a reader sees the old
// or the new file and never half of one. Deliberately small: no fsync, no file mode, no exclusive create, no hard link. Writers that need one of
// those keep their own code. Only fs.x(...) is called (never a named import), so a test that patches the fs object still sees every call.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface AtomarOptionen {
  /** Suffix of the temp file (default 'teil'). Cleaners and tests match on it, so each writer keeps the one it always had. */
  endung?: 'neu' | 'teil' | 'tmp';
  /** Temp name: 'pid-endung' = <ziel>.<pid>.<endung> (default); 'endung-pid' = <ziel>.<endung>-<pid>; 'pid-zufall' = <ziel>.<pid>.<3 random bytes hex>.<endung>
   *  (concurrent writers of one folder); 'zufall' = <ziel>.<5 random bytes hex>.<endung>. */
  schema?: 'pid-endung' | 'endung-pid' | 'pid-zufall' | 'zufall';
  /** Create the folder of the target first (default true). */
  mkdir?: boolean;
  /** On a failure remove the temp file and rethrow the original error (default false: the temp file stays, as before). */
  aufraeumen?: boolean;
}

export function tempName(ziel: string, endung: 'neu' | 'teil' | 'tmp', schema: NonNullable<AtomarOptionen['schema']>): string {
  if (schema === 'endung-pid') return `${ziel}.${endung}-${process.pid}`;
  if (schema === 'pid-zufall') return `${ziel}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.${endung}`;
  if (schema === 'zufall') return `${ziel}.${crypto.randomBytes(5).toString('hex')}.${endung}`;
  return `${ziel}.${process.pid}.${endung}`;
}

export function schreibeAtomar(ziel: string, inhalt: string | Buffer, o: AtomarOptionen = {}): void {
  if (o.mkdir !== false) fs.mkdirSync(path.dirname(ziel), { recursive: true });
  const tmp = tempName(ziel, o.endung ?? 'teil', o.schema ?? 'pid-endung');
  if (!o.aufraeumen) { fs.writeFileSync(tmp, inhalt); fs.renameSync(tmp, ziel); return; }
  try { fs.writeFileSync(tmp, inhalt); fs.renameSync(tmp, ziel); } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* the write error is the one to report */ }
    throw e;
  }
}
