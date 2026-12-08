// Wanted state against stick state (plan task 19): both are lists of manifest entries, matched by the track's sha. Pure, no files.
import type { ManifestEintrag } from './manifest.ts';
import { TEILE } from './manifest.ts';

export interface Geaendert { soll: ManifestEintrag; ist: ManifestEintrag; warum: string[] }
export interface Vergleich {
  /** In the wish, not on the stick: in the order of `soll`. */
  neu: ManifestEintrag[];
  /** On both sides with different content: in the order of `soll`. */
  geaendert: Geaendert[];
  /** On the stick, not in the wish: in the order of `ist`. */
  entfernt: ManifestEintrag[];
  /** On both sides and equal: the entry of `soll`, in its order. */
  gleich: ManifestEintrag[];
}

/**
 * The key of an entry: its sha. An entry of an uncertain state (read back from a stick without a manifest, the sha is not known) has the empty sha and
 * is keyed by its track id, so that two of them do not collide.
 */
export const schluessel = (e: ManifestEintrag): string => (e.sha !== '' ? e.sha : `#${e.id}`);

/**
 * Why two entries of one track differ, named by part: `tags`, `cues`, `raster`, `cover`, `welle` (the parts of `teile`), `datei` (the audio size),
 * `pfad` (a name on the stick) and, when nothing else differs but the hash over parts and options, `optionen`. An empty list means equal.
 */
export function warum(soll: ManifestEintrag, ist: ManifestEintrag): string[] {
  const aus: string[] = TEILE.filter((t) => soll.teile[t] !== ist.teile[t]);
  if (soll.groesse !== ist.groesse) aus.push('datei');
  if (soll.stick_pfad !== ist.stick_pfad || soll.anlz_ordner !== ist.anlz_ordner) aus.push('pfad');
  if (aus.length === 0 && soll.inhalt_hash !== ist.inhalt_hash) aus.push('optionen');
  return aus;
}

/** Sorts `soll` (the wish) and `ist` (the stick) into the four groups. A key that occurs twice in one list counts once: the first entry wins. */
export function vergleiche(soll: ManifestEintrag[], ist: ManifestEintrag[]): Vergleich {
  const istNach = new Map<string, ManifestEintrag>();
  for (const e of ist) if (!istNach.has(schluessel(e))) istNach.set(schluessel(e), e);
  const aus: Vergleich = { neu: [], geaendert: [], entfernt: [], gleich: [] };
  const gesehen = new Set<string>();
  for (const e of soll) {
    const k = schluessel(e);
    if (gesehen.has(k)) continue;
    gesehen.add(k);
    const alt = istNach.get(k);
    if (alt === undefined) { aus.neu.push(e); continue; }
    const w = warum(e, alt);
    if (w.length === 0) aus.gleich.push(e); else aus.geaendert.push({ soll: e, ist: alt, warum: w });
  }
  for (const [k, e] of istNach) if (!gesehen.has(k)) aus.entfernt.push(e);
  return aus;
}
