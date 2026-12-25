// HTTP-Bausteine der Oberfläche (Plan 2026-10-15-d1-s1, Task 8). Wortgleich aus server.ts herausgezogen, kein neues Verhalten.
import type http from 'node:http';
import { grundText } from './reasons.ts';
import { herkunftOk } from '../../contract/lokal_schutz.ts';

// Plan-Review M3: jede Webseite im Browser kann an 127.0.0.1 POSTen. Nur json (erzwingt beim Browser einen Preflight, den
// dieser Server nicht beantwortet → 415 sonst) und nur ohne Origin oder mit der eigenen (→ 403 sonst). Rangfolge: erst Content-Type.
export function fremdePost(q: http.IncomingMessage, port: number, auch?: string): 403 | 415 | null {   // auch: one more own origin (the tablet listener's)
  if (!String(q.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return 415;
  // Review F2: die Seite darf auch unter localhost geöffnet sein (the origin rule lives in contract/lokal_schutz.ts, shared with hub and cue server)
  return herkunftOk(q.headers.origin, port, auch) ? null : 403;
}

// Broadcast page (regie event): what a request carried and what the handler answered, kept per request/response object so a tap
// after the handler can read both. Weak: nothing is held past the request.
const KOERPER_GELESEN = new WeakMap<http.IncomingMessage, Record<string, unknown>>();
const ANTWORT_GESENDET = new WeakMap<http.ServerResponse, unknown>();
export function gelesenerKoerper(q: http.IncomingMessage): Record<string, unknown> | null { return KOERPER_GELESEN.get(q) ?? null; }
/** For body readers outside this file (areas/proj/area.ts leseKoerper): keep the parsed body so the regie tap sees it too. */
export function merkeKoerper(q: http.IncomingMessage, j: Record<string, unknown>): void { KOERPER_GELESEN.set(q, j); }
export function gesendeteAntwort(a: http.ServerResponse): unknown { return ANTWORT_GESENDET.get(a); }

export function json(a: http.ServerResponse, code: number, daten: unknown): void {
  ANTWORT_GESENDET.set(a, daten);
  a.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  a.end(JSON.stringify(daten));
}

// true: abgewiesen und beantwortet (415 nur_json bzw. 403 fremde_herkunft); false: weiter im Handler. Spec 6.34: mit englischem text.
export function postAbgewiesen(q: http.IncomingMessage, a: http.ServerResponse, port: number, auch?: string): boolean {
  const abweisung = fremdePost(q, port, auch);
  if (abweisung === null) return false;
  const grund = { fehler: abweisung === 415 ? 'nur_json' : 'fremde_herkunft' };
  json(a, abweisung, { ...grund, text: grundText(grund.fehler) });
  return true;
}

// The body limit of every route that has no larger one of its own, as large as the project commands (Spec 3.4). It guards the server's memory only: what a
// route accepts it checks itself. 32 KiB was too small for honest requests: the listening bench names every preset of the shown list, about 40 bytes each.
export const BODY_MAX = 1024 * 1024;
/** The body is over that limit (a caller that says so to the client tells it apart from a broken body). */
export class KoerperZuGross extends Error {}
export async function koerper(q: http.IncomingMessage): Promise<Record<string, unknown>> {
  let s = '';
  for await (const teil of q) { s += teil; if (s.length > BODY_MAX) throw new KoerperZuGross('zu groß'); }
  const j = JSON.parse(s || '{}') as unknown;
  if (typeof j !== 'object' || j === null || Array.isArray(j)) throw new Error('kein Objekt');
  KOERPER_GELESEN.set(q, j as Record<string, unknown>);
  return j as Record<string, unknown>;
}

// Plan Hand D1: Kopf x-djk-quelle: cypher → Quelle cypher, sonst andreas
export function quelleAusKopf(q: http.IncomingMessage): 'cypher' | 'andreas' {
  return q.headers['x-djk-quelle'] === 'cypher' ? 'cypher' : 'andreas';
}
