// The freeze and the stream record reach the saved projects through the page's session (drum rack, W1-C): the open project is changed in memory, where
// the session holds it, and saved; every other project is read from its file, changed and saved by the store. No project command is involved and the
// revision does not move: repointing a kit is no edit of the arrangement (the playback of the project stays the same sound).
import { schreibeKitBezuege, zaehleKitBezuege } from '../../project/kit_bezug.ts';
import type { ProjektZugriff } from '../../project/kit_rendition.ts';
import type { ProjZugang } from '../proj/area.ts';

export type ZugangFuerKits = Pick<ProjZugang, 'offen' | 'liesProjekt' | 'projektListe' | 'speichereProjekt'>;

export function zugangsZugriff(z: ZugangFuerKits): ProjektZugriff {
  const slugs = (): string[] => z.projektListe().filter((e) => e.fehler === undefined).map((e) => e.slug);
  const lies = (slug: string): unknown => { try { return z.liesProjekt(slug); } catch { return null; } };   // the open project as it is now, others from file
  const benutzer = (name: string): string[] => slugs().filter((s) => zaehleKitBezuege(lies(s), name) > 0);
  return {
    benutzer,
    zeigeUm(alt, neu) {
      const getroffen = benutzer(alt);
      for (const slug of getroffen) {
        const p = z.liesProjekt(slug);
        schreibeKitBezuege(p, alt, neu);
        z.speichereProjekt(slug, p);
      }
      return getroffen;
    },
    merkeStrom(strom, kit) {
      const o = z.offen();
      if (!o) return;
      o.projekt.strom_kits = { ...o.projekt.strom_kits, [String(strom)]: kit };
      z.speichereProjekt(o.slug, o.projekt);
    },
    stromKit: (strom) => z.offen()?.projekt.strom_kits?.[String(strom)] ?? null,
  };
}
