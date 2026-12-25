// The freeze and the stream record reach the saved projects through the page's session (drum rack, W1-C): the open project is changed in memory, where
// the session holds it, and saved; every other project is read from its file, changed and saved by the store. No project command is involved and the
// revision does not move: repointing a kit is no edit of the arrangement (the playback of the project stays the same sound).
import { schreibeKitBezuege, zaehleKitBezuege } from '../../project/kit_bezug.ts';
import type { ProjektZugriff } from '../../project/kit_rendition.ts';
import { Versionen } from '../../project/versionen.ts';
import type { ProjZugang } from '../proj/area.ts';

export type ZugangFuerKits = Pick<ProjZugang, 'offen' | 'liesProjekt' | 'projektListe' | 'speichereProjekt'>;

/** `wurzel` is the folder of the saved projects; with it the stored versions count as users of a kit too and keep playing it as it was. */
export function zugangsZugriff(z: ZugangFuerKits, wurzel?: () => string): ProjektZugriff {
  const slugs = (): string[] => z.projektListe().filter((e) => e.fehler === undefined).map((e) => e.slug);
  const lies = (slug: string): unknown => { try { return z.liesProjekt(slug); } catch { return null; } };   // the open project as it is now, others from file
  const jetzt = (name: string): string[] => slugs().filter((s) => zaehleKitBezuege(lies(s), name) > 0);
  const versionen = (): Versionen | null => (wurzel ? new Versionen(wurzel()) : null);
  const benutzer = (name: string): string[] => {
    const direkt = new Set(jetzt(name)), v = versionen();
    return z.projektListe().map((e) => e.slug).filter((s) => direkt.has(s) || v?.nenntKit(s, name) === true);
  };
  return {
    async readAhead() {
      const v = versionen();
      if (v) for (const e of z.projektListe()) await v.readAhead(e.slug);
    },
    benutzer,
    zeigeUm(alt, neu) {
      const getroffen = benutzer(alt);
      for (const slug of jetzt(alt)) {
        const p = z.liesProjekt(slug);
        schreibeKitBezuege(p, alt, neu);
        z.speichereProjekt(slug, p);
      }
      for (const slug of getroffen) versionen()?.friereKit(slug, alt, neu);   // after the saves: each of them may have made a version of the old state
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
