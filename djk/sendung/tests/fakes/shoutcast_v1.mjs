// A fake Shoutcast v1 server for the tests: listeners and admin calls on one loopback port L, sources on L + 1 (as a Shoutcast DNAS does).
// The answers of the source port reproduce what the Shoutcast-compatible listener of Icecast 2.4 sends (recorded by shoutcast_recording.test.mjs, which
// compares them with the constants below, so a change on either side shows). Failure shapes a real DNAS may use are modes of the same fake.
import net from 'node:net';

/** The answer to a good password: `OK2`, `icy-caps:11`, an empty line (spec 4.2). */
export const ANTWORT_OK = 'OK2\r\nicy-caps:11\r\n\r\n';
/** What Icecast sends, after the header block, when the mount already has a source: status line and body (the Date and Server lines vary). */
export const BELEGT_STATUSZEILE = 'HTTP/1.0 403 Forbidden';
export const BELEGT_TEXT = 'Mountpoint in use';

const ENDE_ZEILE = 0x0a;

/** Two consecutive free loopback ports: a listener on port 0, then the next one, again from the start when the next is taken. */
async function bindePaar(listener, quelle) {
  for (let versuch = 0; versuch < 50; versuch++) {
    await new Promise((ok) => listener.listen(0, '127.0.0.1', ok));
    const p = listener.address().port;
    try {
      await new Promise((ok, nein) => { quelle.once('error', nein); quelle.listen(p + 1, '127.0.0.1', () => { quelle.off('error', nein); ok(); }); });
      return p;
    } catch { await new Promise((ok) => listener.close(ok)); }
  }
  throw new Error('no two consecutive free ports');
}

/**
 * Options: `passwort` (the source password, default `fake-quell`), `adminPasswort` (default `fake-admin`), `modus` (how the source port answers):
 *   'ok' (default; a wrong password is a close without a word, as Icecast does), 'passwort_text' (the line `invalid password`, then close),
 *   'schliessen' (close without a word, as Icecast does for a bad password), 'echo' (send the received password back), 'zeile' (send `opt.zeile`, close),
 *   'stille' (never answer), 'belegt' (OK2, then after the header block the 403 text of a taken mount).
 * `halteOk`: milliseconds the OK2 answer is held back. `extraKopf`: more lines inside the OK2 block. `hoerer`: the first field of `/7.html`.
 * `adminStatus`: a function (anfrage) => [status, text] to override the admin answer.
 * The result: `port` (listeners, the target port), `quellPort`, `quellen` (every source connection), `admin` (every admin or status request),
 * `titel` (decoded songs of accepted updates), `setzeHoerer(n)`, `setzeModus(m)`, `schliesse()`.
 */
export async function fakeShoutcast(t, o = {}) {
  const f = { quellen: [], admin: [], titel: [], hoerer: o.hoerer ?? 0, modus: o.modus ?? 'ok', zeile: o.zeile ?? '', halteOk: o.halteOk ?? 0 };
  const passwort = o.passwort ?? 'fake-quell';
  const adminPasswort = o.adminPasswort ?? 'fake-admin';

  const quelle = net.createServer((s) => {
    const v = { erste: null, passwort: null, sid: null, kopf: [], body: Buffer.alloc(0), zu: false, beantwortet: null, roh: Buffer.alloc(0), socket: s };
    f.quellen.push(v);
    let puffer = Buffer.alloc(0);
    let phase = 'passwort';
    s.on('error', () => {});
    s.on('close', () => { v.zu = true; });
    const antworte = () => {
      const m = f.modus;
      if (m === 'schliessen') { s.destroy(); return; }
      if (m === 'passwort_text') { s.end('invalid password\r\n'); return; }
      if (m === 'zeile') { s.end(`${f.zeile}\r\n`); return; }
      if (m === 'echo') { s.end(`${v.passwort}\r\n`); return; }
      if (m === 'stille') return;
      const extra = (o.extraKopf ?? []).map((l) => `${l}\r\n`).join('');
      const senden = () => {
        if (v.zu) return;
        v.beantwortet = Date.now();
        s.write(ANTWORT_OK.replace('icy-caps:11\r\n', `icy-caps:11\r\n${extra}`));
      };
      if (f.halteOk > 0) setTimeout(senden, f.halteOk); else senden();
      phase = 'kopf';
    };
    s.on('data', (d) => {
      v.roh = Buffer.concat([v.roh, d]);
      if (phase === 'body') { v.body = Buffer.concat([v.body, d]); return; }
      puffer = Buffer.concat([puffer, d]);
      for (;;) {
        const i = puffer.indexOf(ENDE_ZEILE);
        if (i < 0) return;
        const zeile = puffer.subarray(0, i).toString('latin1').replace(/\r$/, '');
        puffer = puffer.subarray(i + 1);
        if (phase === 'passwort') {
          v.erste = zeile;
          const m = /^(.*?)(?::#(\d+))?$/.exec(zeile);
          v.passwort = m[1];
          v.sid = m[2] === undefined ? 1 : Number(m[2]);
          const falsch = v.passwort !== passwort;
          if (falsch && f.modus === 'ok') { s.destroy(); return; }
          antworte();
          if (phase === 'passwort') return;     // a mode that never moves on
        } else if (phase === 'kopf') {
          if (zeile === '') {
            phase = 'body';
            v.body = Buffer.concat([puffer]);
            puffer = Buffer.alloc(0);
            if (f.modus === 'belegt') s.end(`${BELEGT_STATUSZEILE}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${BELEGT_TEXT}`);
            return;
          }
          v.kopf.push(zeile);
        }
      }
    });
  });

  const antwortHttp = (s, status, text, typ = 'text/html') => {
    s.end(`HTTP/1.0 ${status} X\r\nContent-Type: ${typ}\r\nConnection: close\r\n\r\n${text}`);
  };
  const listener = net.createServer((s) => {
    let roh = '';
    s.on('error', () => {});
    s.on('data', (d) => {
      roh += d.toString('latin1');
      if (!roh.includes('\r\n\r\n')) return;
      const zeilen = roh.split('\r\n');
      const [, ziel] = /^GET (\S+) HTTP/.exec(zeilen[0]) ?? [];
      if (ziel === undefined) { s.destroy(); return; }
      const u = new URL(ziel, 'http://x');
      const ua = /^user-agent:\s*(.*)$/mi.exec(roh)?.[1] ?? '';
      const a = { pfad: u.pathname, query: u.searchParams, roh: ziel, ua, header: roh };
      f.admin.push(a);
      if (o.adminStatus !== undefined) { const r = o.adminStatus(a); antwortHttp(s, r[0], r[1]); return; }
      if (u.pathname === '/admin.cgi') {
        if (u.searchParams.get('pass') !== adminPasswort) { antwortHttp(s, 401, 'Login failure'); return; }
        if (u.searchParams.get('mode') !== 'updinfo' || !u.searchParams.has('song')) { antwortHttp(s, 400, 'Missing parameter'); return; }
        f.titel.push({ song: u.searchParams.get('song'), charset: u.searchParams.get('charset'), sid: u.searchParams.get('sid') });
        antwortHttp(s, 200, '<html><body>Metadata update successful</body></html>');
        return;
      }
      if (u.pathname === '/7.html') {
        if (!/^Mozilla/.test(ua)) { antwortHttp(s, 404, 'Not found'); return; }
        const l = f.hoerer;
        antwortHttp(s, 200, `<HTML><meta http-equiv="Pragma" content="no-cache"></head><body>${l},1,${l},100,${l},128,Song</body></HTML>`);
        return;
      }
      antwortHttp(s, 404, 'Not found');
    });
  });

  f.port = await bindePaar(listener, quelle);
  f.quellPort = f.port + 1;
  f.setzeHoerer = (n) => { f.hoerer = n; };
  f.setzeModus = (m, zeile) => { f.modus = m; if (zeile !== undefined) f.zeile = zeile; };
  f.schliesse = () => { for (const v of f.quellen) v.socket.destroy(); };
  t.after(() => { f.schliesse(); listener.close(); quelle.close(); });
  return f;
}
