// Guard for the local servers (page server, leitstand hub, cue server) that listen on 127.0.0.1 only.
// Any web page open in the browser can reach 127.0.0.1: a WebSocket has no same-origin rule, and a text/plain POST or PUT is a simple request
// without a preflight. So a request counts as ours only when it carries no Origin header (curl, node clients, the hand, tests) or an Origin of
// the own page, and when its Host header names the loopback address (a DNS-rebinding page arrives with its own host name).
import type http from 'node:http';

const LOOPBACK_NAMEN = ['127.0.0.1', 'localhost'] as const;

/**
 * Host header guard (DNS rebinding): only the loopback names with the server's own port.
 * @param host value of the Host header (undefined: refused)
 * @param port the port the server listens on
 */
export function hostOk(host: string | undefined, port: number): boolean {
  return LOOPBACK_NAMEN.some((n) => host === `${n}:${port}`);
}

/**
 * Origin guard. No Origin header passes (not a browser page). With `port`, only the page of this server (127.0.0.1 or localhost on that port)
 * and `auch` pass; without `port`, a loopback page on any port passes (a page served by another local server of the studio, e.g. the control
 * page that opens the hub WebSocket). Everything else, including the Origin "null" and any other host name, is foreign.
 * @param herkunft value of the Origin header
 * @param port own port, or undefined for any loopback port
 * @param auch one more accepted origin (exact match), e.g. the tablet listener's
 */
export function herkunftOk(herkunft: string | undefined, port?: number, auch?: string): boolean {
  if (herkunft === undefined) return true;
  if (auch !== undefined && herkunft === auch) return true;
  if (port !== undefined) return LOOPBACK_NAMEN.some((n) => herkunft === `http://${n}:${port}`);
  return /^http:\/\/(127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(herkunft);
}

/** Both guards on one request: the Host header of the own port and an own (or absent) Origin. For a WebSocket upgrade or a state-changing request. */
export function lokalOk(q: http.IncomingMessage, port: number, nurEigenerPort = true): boolean {
  return hostOk(q.headers.host, port) && herkunftOk(q.headers.origin, nurEigenerPort ? port : undefined);
}
