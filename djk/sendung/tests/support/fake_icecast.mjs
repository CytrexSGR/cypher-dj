// A fake Icecast source server for the sender tests: raw `net` on a loopback port 0, records every connection (header block, body bytes),
// answers with a status line the test chose (or holds the answer until the test releases it).
import net from 'node:net';

const ENDE = Buffer.from('\r\n\r\n');
const ADMIN_OK = 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok';

/**
 * `antwort`: the answer text, or a function (verbindung) => text, or an array of those (scripted answers per connect: the n-th source `PUT` gets entry n,
 * the last entry repeats; the string 'kappe' cuts that connection without an answer; other requests such as title GETs get a plain 200).
 * `halten`: keep the answer back until `f.antworte()` is called.
 * The returned object has `port`, `verbindungen` ([{ kopf, body, socket, zu, nr }], `nr` counts the PUTs), `puts` (the PUT connections),
 * `antworte()`, `schliesse()`, `trenne()` (cut every open connection, the server keeps listening) and `nimmAn` (false: every new connection is cut at once).
 */
export async function fakeIcecast(t, { antwort = 'HTTP/1.0 200 OK\r\n\r\n', halten = false } = {}) {
  const f = { verbindungen: [], puts: [], halten, nimmAn: true };
  f.server = net.createServer((s) => {
    if (!f.nimmAn) { s.destroy(); return; }
    const v = { kopf: null, body: Buffer.alloc(0), socket: s, zu: false, beantwortet: false, nr: -1 };
    f.verbindungen.push(v);
    let puffer = Buffer.alloc(0);
    s.on('error', () => {});
    s.on('close', () => { v.zu = true; });
    s.on('data', (d) => {
      if (v.kopf === null) {
        puffer = Buffer.concat([puffer, d]);
        const i = puffer.indexOf(ENDE);
        if (i < 0) return;
        v.kopf = puffer.subarray(0, i).toString('utf8');
        v.body = puffer.subarray(i + ENDE.length);
        if (v.kopf.startsWith('PUT ')) { v.nr = f.puts.length; f.puts.push(v); }
        if (!f.halten) f.antworteAuf(v);
      } else {
        v.body = Buffer.concat([v.body, d]);
      }
    });
  });
  const waehle = (v) => {
    if (!Array.isArray(antwort)) return antwort;
    if (v.nr < 0) return ADMIN_OK;
    return antwort[Math.min(v.nr, antwort.length - 1)];
  };
  f.antworteAuf = (v) => {
    if (v.beantwortet || v.zu) return;
    v.beantwortet = true;
    const a = waehle(v);
    if (a === 'kappe') { v.socket.destroy(); return; }
    v.socket.write(typeof a === 'function' ? a(v) : a);
  };
  f.antworte = () => { f.halten = false; for (const v of f.verbindungen) if (v.kopf !== null) f.antworteAuf(v); };
  await new Promise((r) => f.server.listen(0, '127.0.0.1', r));
  f.port = f.server.address().port;
  f.schliesse = () => { for (const v of f.verbindungen) v.socket.destroy(); };
  f.trenne = () => { for (const v of f.verbindungen) if (!v.zu) v.socket.destroy(); };
  t.after(() => { f.schliesse(); f.server.close(); });
  return f;
}
