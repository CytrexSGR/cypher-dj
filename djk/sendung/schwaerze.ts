// Redaction of every outgoing text of the live-streaming feature (state, reasons, events, logs): one function, one place.
// It masks the secrets it is given in every form they take on their way (plain, percent-encoded, as the Basic authorisation value) and, independent of
// any list, the values of the URL parameters `pass`, `password`, `passwort`, `pwd` and the password part of `user:value@` userinfo.

/** User names that are always assumed for the Basic form: the defaults of the source and the admin account. */
const STANDARD_BENUTZER = ['source', 'admin'];

const basic = (benutzer: string, wert: string): string => Buffer.from(`${benutzer}:${wert}`, 'utf8').toString('base64');

/** Every spelling of one secret that can reach a text: plain, percent-encoded (both hex cases), the form-encoded plus form, and Basic base64. */
function formen(wert: string, benutzer: string[]): string[] {
  const enc = encodeURIComponent(wert);
  const aus = new Set<string>([wert, enc, enc.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()), enc.replace(/%20/g, '+'), encodeURI(wert)]);
  for (const b of benutzer) aus.add(basic(b, wert));
  aus.delete('');
  return [...aus];
}

/**
 * Mask `geheim` (and its forms for the user names in `benutzer`, plus `source` and `admin`) in `text`. Longer values go first, so a secret that
 * contains another one is masked whole. Anything that is not text becomes text first; the function never throws.
 */
export function schwaerze(text: unknown, geheim: ReadonlyArray<string | null | undefined>, benutzer: readonly string[] = []): string {
  let t = text === undefined || text === null ? '' : typeof text === 'string' ? text : String(text);
  const namen = [...new Set([...STANDARD_BENUTZER, ...benutzer.filter((b) => typeof b === 'string' && b !== '')])];
  const alle = new Set<string>();
  for (const g of geheim) if (typeof g === 'string' && g !== '') for (const f of formen(g, namen)) alle.add(f);
  for (const f of [...alle].sort((a, b) => b.length - a.length)) t = t.split(f).join('***');
  // URL parameters named like a password, whatever their value (a Shoutcast admin call carries it in the query).
  t = t.replace(/(^|[^A-Za-z0-9_])(pass|password|passwort|pwd)=([^&\s"'#]*)/gi, '$1$2=***');
  // Userinfo of a URL: scheme://user:value@host
  t = t.replace(/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^/\s:@]*):[^/\s@]*@/g, '$1:***@');
  return t;
}
