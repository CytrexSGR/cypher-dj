// File system decision for a stick (spec 4.7), pure: the caller reads the mount (type, cluster count, read-only flag) and this function
// decides. FAT16 and FAT32 both show as `vfat` and are told apart by the cluster count (`f_blocks` of the mount, which is clusters on vfat).
// Nothing is guessed: an unknown type or unreadable mount data is refused with `stick_dateisystem`.
// Limits: grenze_bytes is the largest file size that may be written (a file of 4 GiB or more is refused on FAT32, 2 GiB or more on FAT16).
// Sources: the player manual excerpt lists FAT16, FAT32 and HFS+; the FAT12/16/32 cluster thresholds are the Microsoft specification.
// The 2 GiB figure for FAT16 is conservative (cluster sizes differ) and the HFS+ row is untested at the device.

export interface DateisystemEingabe { typ: string; bloecke: number; nurLesen: boolean }
export type DateisystemUrteil =
  | { art: 'fat32' | 'fat16' | 'hfsplus'; grenze_bytes: number; schreibbar: boolean }
  | { grund: 'stick_dateisystem' | 'stick_nur_lesen' };

const GIB = 1024 ** 3;
const FAT12_GRENZE = 4085;            // fewer clusters: FAT12 (refused)
const FAT16_GRENZE = 65525;           // fewer clusters: FAT16, else FAT32

/**
 * Decides whether a stick may be written. A read-only mount of a supported type is `stick_nur_lesen` (also vfat: the guard cannot be
 * forgotten by a caller that forgets to look at a flag, so `schreibbar` is always true on a returned description).
 */
export function dateisystem(e: DateisystemEingabe): DateisystemUrteil {
  const verweigert = { grund: 'stick_dateisystem' } as const;
  if (!e || typeof e.typ !== 'string') return verweigert;
  const typ = e.typ.trim().toLowerCase();
  const nurLesen = e.nurLesen === true;
  if (typ === 'vfat') {
    if (typeof e.bloecke !== 'number' || !Number.isFinite(e.bloecke) || e.bloecke <= 0) return verweigert;
    if (e.bloecke < FAT12_GRENZE) return verweigert;
    if (nurLesen) return { grund: 'stick_nur_lesen' };
    if (e.bloecke < FAT16_GRENZE) return { art: 'fat16', grenze_bytes: 2 * GIB - 1, schreibbar: true };
    return { art: 'fat32', grenze_bytes: 4 * GIB - 1, schreibbar: true };
  }
  if (typ === 'hfsplus') {
    // the Linux driver mounts a journaled volume read-only: then the stick is read-only for us, we neither force a mount nor drop the journal
    if (nurLesen) return { grund: 'stick_nur_lesen' };
    return { art: 'hfsplus', grenze_bytes: Number.MAX_SAFE_INTEGER, schreibbar: true };
  }
  return verweigert;
}
