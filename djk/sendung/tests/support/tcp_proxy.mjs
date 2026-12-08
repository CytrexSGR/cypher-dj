// A loopback TCP proxy for the reconnect tests: forwards every connection to `ziel`, and can cut the client side of the connections while keeping
// the server side silently open (what a lost network path looks like to the server: no FIN, the source just stops sending).
import net from 'node:net';

/** `await tcpProxy(t, zielPort)`: `{ port, verbindungen, kappeClientSeite(), kappeAlles(), nimmAn }`; `nimmAn = false` refuses new connections. */
export async function tcpProxy(t, zielPort) {
  const p = { verbindungen: [], nimmAn: true };
  p.server = net.createServer((client) => {
    if (!p.nimmAn) { client.destroy(); return; }
    const server = net.connect({ host: '127.0.0.1', port: zielPort });
    const v = { client, server, clientZu: false, serverZu: false, serverHalten: false };
    p.verbindungen.push(v);
    client.on('error', () => {});
    server.on('error', () => {});
    client.on('close', () => { v.clientZu = true; if (!v.serverHalten) server.destroy(); });
    server.on('close', () => { v.serverZu = true; client.destroy(); });
    client.on('data', (d) => { if (!v.serverZu && !v.serverHalten) server.write(d); });
    server.on('data', (d) => { if (!v.clientZu) client.write(d); });
  });
  await new Promise((r) => p.server.listen(0, '127.0.0.1', r));
  p.port = p.server.address().port;
  /** Destroy the sockets towards the client; the sockets towards the server stay open and receive nothing more. */
  p.kappeClientSeite = () => { for (const v of p.verbindungen) { v.serverHalten = true; v.client.destroy(); } };
  p.kappeAlles = () => { for (const v of p.verbindungen) { v.client.destroy(); v.server.destroy(); } };
  t.after(() => { p.kappeAlles(); p.server.close(); });
  return p;
}
