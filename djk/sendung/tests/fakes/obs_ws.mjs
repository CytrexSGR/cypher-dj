// A fake obs-websocket v5 server for the tests: a hand-written minimal RFC 6455 endpoint (no dependency) with the OBS protocol on top.
// WebSocket part: HTTP upgrade on node:http (Sec-WebSocket-Accept from node:crypto, the subprotocol `obswebsocket.json` is required, as OBS requires it),
// masked client text frames up to 64 KiB without fragmentation, unmasked server text frames, ping answered by pong, close frames with a chosen code
// (4009 is the authentication failure of obs-websocket), and `kappe()`, which drops every socket without a close frame.
// OBS part: Hello with an optional challenge, Identify with the authentication check, op 6 requests answered with op 7, events as op 5. It binds
// port 0 on loopback and `stopp()` destroys every socket.
//
// The result of `fakeObs(opt)`:
//   `port`, `adresse` (host:port), `verbindungen` (count of identified connections), `versuche` (count of upgrade requests), `protokolle` (the subprotocol
//   lists offered), `identifiziert` (the Identify bodies received), `anfragen` ({requestType, requestData} in order), `zustand` (mutable output state),
//   `sendeEreignis(typ, daten)`, `kappe()`, `schliesse(code, grund)`, `stopp()`.
// Options: `passwort` (null: no authentication), `salt`, `challenge` (fixed values, else random), `rpcVersion` (default 1, `null` omits the field),
//   `obsVersion` (default `30.0.2`), `ignoriere` (request types that get no answer), `szenen` (default `['Main', 'Break']`), `sofortSchliessen`
//   (close code sent right after the upgrade, before any Hello), `stilleAufUpgrade` (accept the TCP connection and never answer the upgrade).
import crypto from 'node:crypto';
import http from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const UNTERPROTOKOLL = 'obswebsocket.json';

/** RFC 6455 accept value for a client key. */
export const akzeptWert = (schluessel) => crypto.createHash('sha1').update(schluessel + GUID).digest('base64');

const sha256b64 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('base64');

/** One server frame (never masked). */
export function rahmen(opcode, nutzlast) {
  const n = nutzlast.length;
  let kopf;
  if (n < 126) kopf = Buffer.from([0x80 | opcode, n]);
  else if (n < 65536) { kopf = Buffer.alloc(4); kopf[0] = 0x80 | opcode; kopf[1] = 126; kopf.writeUInt16BE(n, 2); }
  else { kopf = Buffer.alloc(10); kopf[0] = 0x80 | opcode; kopf[1] = 127; kopf.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([kopf, nutzlast]);
}

/** Take complete client frames off the front of `puffer`; returns the frames and the rest. */
function zerlege(puffer) {
  const rahmen_ = [];
  for (;;) {
    if (puffer.length < 2) break;
    const opcode = puffer[0] & 0x0f;
    const maskiert = (puffer[1] & 0x80) !== 0;
    let n = puffer[1] & 0x7f;
    let ab = 2;
    if (n === 126) { if (puffer.length < 4) break; n = puffer.readUInt16BE(2); ab = 4; }
    else if (n === 127) { if (puffer.length < 10) break; n = Number(puffer.readBigUInt64BE(2)); ab = 10; }
    const maske = maskiert ? puffer.subarray(ab, ab + 4) : null;
    if (maskiert) ab += 4;
    if (puffer.length < ab + n) break;
    const daten = Buffer.from(puffer.subarray(ab, ab + n));
    if (maske) for (let i = 0; i < n; i++) daten[i] ^= maske[i % 4];
    rahmen_.push({ opcode, fin: (puffer[0] & 0x80) !== 0, daten });
    puffer = puffer.subarray(ab + n);
  }
  return { rahmen: rahmen_, rest: puffer };
}

export async function fakeObs(opt = {}) {
  const passwort = opt.passwort === undefined ? null : opt.passwort;
  const f = {
    verbindungen: 0, versuche: 0, protokolle: [], identifiziert: [], anfragen: [],
    zustand: { stream: false, aufnahme: false, szene: 'Main', szenen: opt.szenen ?? ['Main', 'Break'] },
  };
  const sockets = new Set();
  const verbunden = new Set();   // identified connections: { socket, sende }
  const ignoriere = new Set(opt.ignoriere ?? []);
  const rpcVersion = opt.rpcVersion === undefined ? 1 : opt.rpcVersion;

  const sendeJson = (socket, objekt) => { if (!socket.destroyed) socket.write(rahmen(1, Buffer.from(JSON.stringify(objekt), 'utf8'))); };
  const schliesseSocket = (socket, code, grund = '') => {
    if (socket.destroyed) return;
    const nutzlast = Buffer.alloc(2 + Buffer.byteLength(grund));
    nutzlast.writeUInt16BE(code, 0);
    nutzlast.write(grund, 2);
    socket.end(rahmen(8, nutzlast));
  };
  const ereignis = (socket, typ, daten) => sendeJson(socket, { op: 5, d: { eventType: typ, eventIntent: 1, eventData: daten } });
  const anAlle = (typ, daten) => { for (const v of verbunden) ereignis(v.socket, typ, daten); };

  const antwort = (typ, daten) => {
    const z = f.zustand;
    const ok = (data) => ({ ok: true, data });
    const fehler = (code, comment) => ({ ok: false, code, comment });
    switch (typ) {
      case 'GetVersion':
        return ok({ obsVersion: opt.obsVersion ?? '30.0.2', obsWebSocketVersion: '5.5.2', rpcVersion: rpcVersion ?? 0, availableRequests: [] });
      case 'GetStreamStatus':
        return ok({ outputActive: z.stream, outputReconnecting: false, outputTimecode: '00:00:00.000', outputDuration: z.stream ? 1234 : 0, outputBytes: 0 });
      case 'StartStream':
        if (z.stream) return fehler(500, 'The output is already running');
        z.stream = true; anAlle('StreamStateChanged', { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED' });
        return ok(undefined);
      case 'StopStream':
        if (!z.stream) return fehler(501, 'The output is not running');
        z.stream = false; anAlle('StreamStateChanged', { outputActive: false, outputState: 'OBS_WEBSOCKET_OUTPUT_STOPPED' });
        return ok(undefined);
      case 'GetRecordStatus':
        return ok({ outputActive: z.aufnahme, outputPaused: false, outputTimecode: '00:00:00.000', outputDuration: z.aufnahme ? 2345 : 0, outputBytes: 0 });
      case 'StartRecord':
        if (z.aufnahme) return fehler(500, 'The output is already running');
        z.aufnahme = true; anAlle('RecordStateChanged', { outputActive: true, outputState: 'OBS_WEBSOCKET_OUTPUT_STARTED', outputPath: null });
        return ok(undefined);
      case 'StopRecord':
        if (!z.aufnahme) return fehler(501, 'The output is not running');
        z.aufnahme = false;
        anAlle('RecordStateChanged', { outputActive: false, outputState: 'OBS_WEBSOCKET_OUTPUT_STOPPED', outputPath: '/fake/aufnahme.mkv' });
        return ok({ outputPath: '/fake/aufnahme.mkv' });
      case 'GetSceneList':
        return ok({
          currentProgramSceneName: z.szene, currentPreviewSceneName: null,
          scenes: z.szenen.map((sceneName, sceneIndex) => ({ sceneName, sceneIndex })),
        });
      case 'SetCurrentProgramScene':
        if (!z.szenen.includes(daten?.sceneName)) return fehler(600, 'No scene was found by that name');
        z.szene = daten.sceneName; anAlle('CurrentProgramSceneChanged', { sceneName: z.szene });
        return ok(undefined);
      default:
        return fehler(204, 'Unknown request type');
    }
  };

  const bediene = (socket, challengeDaten) => {
    let puffer = Buffer.alloc(0);
    let identifiziert = false;
    const eintrag = { socket };
    const behandle = (text) => {
      let m;
      try { m = JSON.parse(text); } catch { schliesseSocket(socket, 4002, 'not JSON'); return; }
      if (m.op === 1) {
        f.identifiziert.push(m.d);
        if (challengeDaten) {
          const geheim = sha256b64(passwort + challengeDaten.salt);
          if (m.d?.authentication !== sha256b64(geheim + challengeDaten.challenge)) { schliesseSocket(socket, 4009, 'Authentication failed.'); return; }
        }
        identifiziert = true;
        f.verbindungen += 1;
        verbunden.add(eintrag);
        sendeJson(socket, { op: 2, d: { negotiatedRpcVersion: Math.min(m.d?.rpcVersion ?? 1, rpcVersion ?? 1) } });
      } else if (m.op === 6 && identifiziert) {
        const { requestType, requestId, requestData } = m.d;
        f.anfragen.push({ requestType, requestData });
        if (ignoriere.has(requestType)) return;
        const a = antwort(requestType, requestData);
        sendeJson(socket, {
          op: 7,
          d: {
            requestType, requestId,
            requestStatus: a.ok ? { result: true, code: 100 } : { result: false, code: a.code, comment: a.comment },
            ...(a.ok && a.data !== undefined ? { responseData: a.data } : {}),
          },
        });
      } else if (!identifiziert) {
        schliesseSocket(socket, 4007, 'Not identified');
      }
    };
    socket.on('data', (d) => {
      puffer = Buffer.concat([puffer, d]);
      const { rahmen: rs, rest } = zerlege(puffer);
      puffer = rest;
      for (const r of rs) {
        if (r.opcode === 1) behandle(r.daten.toString('utf8'));
        else if (r.opcode === 9) socket.write(rahmen(10, r.daten));
        else if (r.opcode === 8) { socket.end(rahmen(8, r.daten.subarray(0, 2))); }
      }
    });
    socket.on('close', () => { verbunden.delete(eintrag); });
  };

  const server = http.createServer((_q, s) => { s.writeHead(426); s.end(); });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); });
  server.on('upgrade', (req, socket) => {
    f.versuche += 1;
    if (opt.stilleAufUpgrade) return;
    const angeboten = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    f.protokolle.push(angeboten);
    const schluessel = req.headers['sec-websocket-key'];
    if (!angeboten.includes(UNTERPROTOKOLL) || typeof schluessel !== 'string') { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return; }
    socket.write([
      'HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${akzeptWert(schluessel)}`, `Sec-WebSocket-Protocol: ${UNTERPROTOKOLL}`, '', '',
    ].join('\r\n'));
    if (opt.sofortSchliessen !== undefined) { schliesseSocket(socket, opt.sofortSchliessen); return; }
    const challengeDaten = passwort === null ? null : {
      salt: opt.salt ?? crypto.randomBytes(32).toString('base64'), challenge: opt.challenge ?? crypto.randomBytes(32).toString('base64'),
    };
    const hello = { obsWebSocketVersion: '5.5.2', ...(rpcVersion === null ? {} : { rpcVersion }) };
    if (challengeDaten) hello.authentication = challengeDaten;
    bediene(socket, challengeDaten);
    sendeJson(socket, { op: 0, d: hello });
  });

  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  return Object.assign(f, {
    port,
    adresse: `127.0.0.1:${port}`,
    sendeEreignis: (typ, daten) => anAlle(typ, daten),
    kappe: () => { for (const v of [...verbunden]) v.socket.destroy(); },
    schliesse: (code, grund) => { for (const v of [...verbunden]) schliesseSocket(v.socket, code, grund); },
    stopp: () => new Promise((ok) => {
      for (const s of sockets) s.destroy();
      server.close(() => ok());
    }),
  });
}
