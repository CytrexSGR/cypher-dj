// `strom_kits` of a project (drum rack, ADR 024 freeze): stream number -> the base kit that stream played when the project was saved
// (`techno`, never the composite `techno+rec`: the extra kit follows the stream, not the project). Pure, no imports: the project check
// (model_check_project.ts) and the kit references (kit_bezug.ts) both use it, so it must not pull the kit store in.

/** Stream number (as a string, JSON keys) to base kit name. */
export type StromKits = Record<string, string>;

const KIT = /^[a-z0-9_-]{1,32}$/;
const STROM = /^[1-9][0-9]?$/;

/** null when `x` is a valid `strom_kits`, else the sentence that names the problem. A valid value is never empty (the field is absent instead). */
export function stromKitsFehler(x: unknown): string | null {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return 'an object of stream number to kit name expected';
  const eintraege = Object.entries(x);
  if (eintraege.length === 0) return 'must not be empty (absent when no stream kit is recorded)';
  for (const [strom, kit] of eintraege) {
    if (!STROM.test(strom)) return `${strom}: a stream number from 1 to 99 expected as the key`;
    if (typeof kit !== 'string' || !KIT.test(kit)) return `${strom}: a kit name expected (a-z, 0-9, _ and -, 1 to 32 characters)`;
  }
  return null;
}
