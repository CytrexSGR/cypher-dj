// The lock of one track's files in the track store, held shared while a load copies them (page server and conductor). The eviction of the store
// (djk/vorbereitung/storage_cap.py) takes it exclusively without waiting and skips a track that is being loaded. Path rule and lock type are those of
// djk/ablage/track_lock.py (`store_lock`). Node has no flock: the lock is taken by flock(1) on a descriptor this process holds open, so it lasts
// until the release closes it.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const RETRY_MS = 50;

export function storeLockPath(materialId: string): string {
  const usual = `/run/user/${process.getuid?.() ?? 0}`;
  const folder = process.env.XDG_RUNTIME_DIR || (fs.existsSync(usual) ? usual : '/tmp');
  return path.join(folder, `cypherdj-store-${materialId}.lock`);
}

/**
 * Takes the lock shared and answers its release. A load never fails for the lock: without flock(1), without a place for the file or after `waitMs`
 * it goes on without it (the eviction also keeps everything that is in the working stock or being copied there).
 */
export async function storeLock(materialId: string, waitMs = 30_000): Promise<() => void> {
  if (!/^[0-9a-f]{16}$/.test(materialId)) return () => {};
  let fd: number;
  try { fd = fs.openSync(storeLockPath(materialId), 'a'); } catch { return () => {}; }
  const release = (): void => { fs.closeSync(fd); };
  const until = Date.now() + waitMs;
  for (;;) {
    const r = spawnSync('flock', ['-s', '-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd] });
    if (r.status === 0 || r.error || Date.now() >= until) return release;
    await new Promise((ok) => setTimeout(ok, RETRY_MS));
  }
}
