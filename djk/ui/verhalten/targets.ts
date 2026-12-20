// Page targets of the stream behaviour layer: `modul/strudel/verhalten/{kopplung,an}` and `modul/strudel/<n>/verhalten/{an,rolle,eigensinn}`.
// Pure: the list comes from `panel.json` (one place that names the controls), the mapping of a controller value to a `POST /verhalten` body is here.
// Knobs (`kopplung`, `eigensinn`) are art `absolut` (CC 0..127), switches (`an`, `rolle`) are art `taste` (a press is `wert` 1, a release is ignored).
import { readFileSync } from 'node:fs';
import { ALLE_STROEME } from '../../contract/streams.ts';

export type VerhaltenName = 'kopplung' | 'an' | 'eigensinn' | 'rolle';
export type VerhaltenZiel = { strom: number | null; name: VerhaltenName; art: 'absolut' | 'taste' };

const NAMEN: readonly string[] = ['kopplung', 'an', 'eigensinn', 'rolle'];
const ROLLEN = ['aus', 'folgt', 'anker', 'frei'] as const;   // the cycle of a press on `rolle`

type PanelKontrolle = { id: string; type: string; bind?: { ziel?: string } };
type PanelSektion = { stroeme?: number[]; controls: PanelKontrolle[] };

const panel = JSON.parse(readFileSync(new URL('./panel.json', import.meta.url), 'utf8')) as { sections: PanelSektion[] };

const TABELLE = new Map<string, VerhaltenZiel>();
for (const s of panel.sections) {
  for (const c of s.controls) {
    const vorlage = c.bind?.ziel;
    if (!vorlage || !NAMEN.includes(c.id)) continue;
    const art = c.type === 'knob' ? 'absolut' : 'taste';
    if (s.stroeme) {
      for (const n of s.stroeme) {
        if (!(ALLE_STROEME as readonly number[]).includes(n)) continue;
        TABELLE.set(vorlage.replace('{strom}', String(n)), { strom: n, name: c.id as VerhaltenName, art });
      }
    } else {
      TABELLE.set(vorlage, { strom: null, name: c.id as VerhaltenName, art });
    }
  }
}

/** Every path the behaviour layer answers to (global ones first, then per stream in stream order). */
export const VERHALTEN_PFADE: readonly string[] = [...TABELLE.keys()];

/** The target a path names, or null for anything else (an unknown stream, a typo, another `modul/` path). */
export function verhaltenZiel(p: string): VerhaltenZiel | null {
  return TABELLE.get(p) ?? null;
}

const klemme = (x: number): number => Math.min(1, Math.max(0, x));

/**
 * The `POST /verhalten` body for a controller event, or null when it does nothing (an unknown path, a release, a value that is no number).
 * `lage` is the answer of `GET /verhalten` (`an`, `stroeme[]` with `strom`, `an`, `rolle`); a missing entry counts as off / role `aus`.
 */
export function zielZuSetze(ziel: string, wert: number, lage: Record<string, any>): Record<string, unknown> | null {
  const z = verhaltenZiel(ziel);
  if (!z || !Number.isFinite(wert)) return null;
  if (z.art === 'absolut') {
    if (z.name === 'kopplung') return { aktion: 'setze', kopplung: klemme(wert / 127) };
    return { aktion: 'setze', strom: z.strom, eigensinn: klemme(wert / 127) };
  }
  if (wert !== 1) return null;   // switches act on the press only
  if (z.strom === null) return lage?.an ? { aktion: 'stopp' } : { aktion: 'setze', an: true };
  const e = (lage?.stroeme as Array<Record<string, any>> | undefined)?.find((s) => s.strom === z.strom);
  if (z.name === 'an') return { aktion: 'setze', strom: z.strom, an: !e?.an };
  const i = ROLLEN.indexOf((e?.rolle ?? 'aus') as (typeof ROLLEN)[number]);
  return { aktion: 'setze', strom: z.strom, rolle: ROLLEN[(i + 1) % ROLLEN.length] };
}
