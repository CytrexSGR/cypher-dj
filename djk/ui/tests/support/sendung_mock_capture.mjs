// A fake REC MIX recorder for the /sendung tests: a loopback HTTP server on port 0 that answers the three /mitschnitt routes the way the real area does
// (start 200 with the file, 409 mitschnitt_laeuft when one runs, stopp 409 kein_mitschnitt, stand with laeuft) and records every call with its headers.
// The test hands its port to the sendung area as the page server's port, so the area talks to this server instead of the real recorder.
import http from 'node:http';

/**
 * `abgelehnt`: { code, grund } makes the next starts answer that refusal. `beiStopp`: async hook run when a stop call arrives
 * (to look at the world at that moment).
 * `stoppAbgelehnt`: { code, grund } makes stop calls refuse while the recording goes on.
 */
export async function attrappeMitschnitt(t) {
  const m = { aufrufe: [], laeuft: false, datei: null, abgelehnt: null, stoppAbgelehnt: null, beiStopp: null, zaehler: 0 };
  const antwort = (a, code, j) => { a.writeHead(code, { 'content-type': 'application/json' }); a.end(JSON.stringify(j)); };
  const fehler = (a, code, grund) => antwort(a, code, { fehler: grund, grund, text: grund });
  m.server = http.createServer((q, a) => {
    let text = '';
    q.on('data', (d) => { text += d; });
    q.on('end', async () => {
      m.aufrufe.push({ methode: q.method, pfad: q.url, kopf: { ...q.headers }, body: text });
      if (q.method === 'GET' && q.url === '/mitschnitt/stand') {
        return antwort(a, 200, m.laeuft ? { laeuft: true, datei: m.datei, seit: new Date().toISOString() } : { laeuft: false });
      }
      if (q.method === 'POST' && q.url === '/mitschnitt/start') {
        if (m.abgelehnt) return fehler(a, m.abgelehnt.code, m.abgelehnt.grund);
        if (m.laeuft) return fehler(a, 409, 'mitschnitt_laeuft');
        m.zaehler += 1;
        m.laeuft = true;
        m.datei = `/tmp/attrappe/mix-${m.zaehler}.wav`;
        return antwort(a, 200, { ok: true, datei: m.datei, seit: new Date().toISOString() });
      }
      if (q.method === 'POST' && q.url === '/mitschnitt/stopp') {
        if (m.beiStopp) await m.beiStopp();
        if (!m.laeuft) return fehler(a, 409, 'kein_mitschnitt');
        if (m.stoppAbgelehnt) return fehler(a, m.stoppAbgelehnt.code, m.stoppAbgelehnt.grund);
        m.laeuft = false;
        return antwort(a, 200, { ok: true, datei: m.datei, sekunden: 12.5, luecken: 0, spruenge: 0, segmente: [{ datei: m.datei, sekunden: 12.5 }] });
      }
      return fehler(a, 404, 'keine_route');
    });
  });
  await new Promise((r) => m.server.listen(0, '127.0.0.1', r));
  m.port = m.server.address().port;
  /** The calls to one route, in order. */
  m.rufe = (methode, pfad) => m.aufrufe.filter((x) => x.methode === methode && x.pfad === pfad);
  t.after(() => { m.server.closeAllConnections(); m.server.close(); });
  return m;
}
