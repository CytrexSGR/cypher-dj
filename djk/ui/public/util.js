// Shared page helpers (leaf module: no imports, no DOM, no fetch at import time). The page already loads ES modules, so no bundler is involved.
// Only helpers whose copies were byte-equal are merged here; variants with another contract (null/throw on a network error, other texts) stay in their files.

/** Clamp x into [lo, hi]. Same result as Math.max(lo, Math.min(hi, x)) while lo <= hi. */
export const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** HTML text/attribute escape for & < > " ' (null and undefined give ''). */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Default transport of the bind functions: ruf(method, path, body?) -> { code, j }; an empty or broken body gives j = {}. */
export const standardRuf = async (methode, pfad, body) => {
  const r = await fetch(pfad, {
    method: methode, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { code: r.status, j: await r.json().catch(() => ({})) };
};

/**
 * The POST/GET pair of a page: both give { status, j } and never throw. A network error gives { status: 0, j: { fehler: 'netz', text } }, an empty or broken
 * body gives j = null. post(path, body) -> Response; fetchFn(path) -> Response (default: the global fetch). nachAntwort(result) sees every result
 * (also the network error one) and returns what the caller gets (a hook, e.g. the OFFLINE flag of the production page).
 */
export function neueHolen({ post, fetchFn = (u) => fetch(u), nachAntwort = (r) => r }) {
  const lies = async (r) => { try { return await r.json(); } catch { return null; } };
  const hole = async (anfrage) => {
    try { const r = await anfrage(); return nachAntwort({ status: r.status, j: await lies(r) }); }
    catch (e) { return nachAntwort({ status: 0, j: { fehler: 'netz', text: e.message } }); }
  };
  return { holeJson: (weg, koerper) => hole(() => post(weg, koerper)), holeGet: (weg) => hole(() => fetchFn(weg)) };
}
