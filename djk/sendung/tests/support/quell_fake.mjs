// A fake source server for the framing tests of the Icecast client: raw `net` (or `tls` when `tls: { key, cert }` is given) on a loopback port 0.
// It records every byte, splits the request at the first blank line and answers when the test says so.
import net from 'node:net';
import tls from 'node:tls';

const ENDE = Buffer.from('\r\n\r\n');

/** `antwort` is sent as soon as the request header block is complete (null: stay silent). `tls`: serve TLS with that key and certificate. */
export async function fake(t, { antwort = 'HTTP/1.0 200 OK\r\n\r\n', tls: zert = null } = {}) {
  const f = { empfangen: Buffer.alloc(0), sockets: [], kopf: null, rest: Buffer.alloc(0), antwort, tlsFehler: 0 };
  const beiVerbindung = (s) => {
    f.sockets.push(s);
    s.on('error', () => {});
    s.on('data', (d) => {
      f.empfangen = Buffer.concat([f.empfangen, d]);
      if (f.kopf === null) {
        const i = f.empfangen.indexOf(ENDE);
        if (i < 0) return;
        f.kopf = f.empfangen.subarray(0, i).toString('utf8');
        f.rest = f.empfangen.subarray(i + ENDE.length);
        if (f.antwort !== null) f.sende(f.antwort);
      } else {
        f.rest = f.empfangen.subarray(f.empfangen.indexOf(ENDE) + ENDE.length);
      }
    });
  };
  if (zert === null) f.server = net.createServer(beiVerbindung);
  else {
    f.server = tls.createServer({ key: zert.key, cert: zert.cert }, beiVerbindung);
    f.server.on('tlsClientError', () => { f.tlsFehler += 1; });
  }
  await new Promise((r) => f.server.listen(0, '127.0.0.1', r));
  f.port = f.server.address().port;
  f.sende = (b) => { for (const s of f.sockets) s.write(b); };
  f.schliesse = () => { for (const s of f.sockets) s.destroy(); };
  f.zeilen = () => f.kopf.split('\r\n');
  f.feld = (name) => {
    const z = f.zeilen().slice(1).find((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`));
    return z === undefined ? undefined : z.slice(z.indexOf(':') + 1).trim();
  };
  t.after(() => { f.schliesse(); f.server.close(); });
  return f;
}
