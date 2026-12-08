// Shared stack of the /sendung area tests: the real Router, the area on mkdtemp folders and a fake unit runner. No systemd, no core, port 0 only.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Router } from '../../http/router.ts';
import { json, quelleAusKopf } from '../../http/transport.ts';
import { sendungBereich } from '../../areas/sendung/area.ts';
import { tmpOrdner } from './kit_build.mjs';

export const PW = 'Pw-Geheim-7731';
export const ICE = { name: 'lokal', typ: 'icecast', host: '127.0.0.1', port: 8000, mount: '/live.mp3' };
export const SHOUT = { name: 'sc', typ: 'shoutcast', host: 'radio.example.org', port: 8000 };
export const HAND = { 'x-djk-quelle': 'cypher' };

/** A unit runner that only answers `aktiv`: the units named in `laeuft` are active. Everything else is recorded, nothing is started. */
export function attrappeLaeufer() {
  const laeuft = new Set();
  const gestartet = [];
  return {
    laeuft, gestartet,
    async start(unit) { gestartet.push(unit); },
    async aktiv(unit) { return laeuft.has(unit); },
    async ende() { return 0; },
    async stopp(unit) { laeuft.delete(unit); },
  };
}

export async function stapel(t, o = {}) {
  const d = o.ordner ?? tmpOrdner(t, 'sendung-ui-');   // `ordner`: a second page server over the same folders (a page restart)
  const konfig = path.join(d, 'konfig'), shm = path.join(d, 'shm');
  fs.mkdirSync(shm, { recursive: true });
  const laeufer = o.laeufer ?? attrappeLaeufer();
  const log = [];
  let kern = true;
  let port = 0;
  const router = new Router();
  router.melde(sendungBereich({ log: (z) => log.push(z), quelle: () => quelleAusKopf(aktuell) }, {
    konfig: () => konfig, shm: () => shm, instanz: 'c', kernDa: () => kern, port: () => port, laeufer, ...(o.bereich ?? {}),
  }));
  let aktuell = { headers: {} };
  const server = http.createServer(async (q, a) => {
    aktuell = q;
    const url = new URL(q.url ?? '/', 'http://127.0.0.1');
    const r = router.finde(q.method ?? '', url.pathname);
    if (!r) return json(a, 404, { fehler: 'keine_route' });
    await r.handler(q, a, url);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
  t.after(() => server.close());
  const ruf = async (methode, pfad, body, kopf = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${pfad}`, {
      method: methode, headers: { 'content-type': 'application/json', ...kopf },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const text = await r.text();
    let j = null;
    try { j = JSON.parse(text); } catch { /* not JSON */ }
    return { code: r.status, j, text };
  };
  return {
    d, konfig, shm, laeufer, log,
    get: (pfad, kopf) => ruf('GET', pfad, undefined, kopf),
    post: (pfad, body, kopf) => ruf('POST', pfad, body ?? {}, kopf),
    postRoh: (pfad, text) => ruf('POST', pfad, text),
    setzeKern: (v) => { kern = v; },
    /** A start file that names `ziele`; `aktiv` marks the unit as running. */
    startDatei(ziele, aktiv = true) {
      fs.writeFileSync(path.join(shm, 'start.json'), JSON.stringify({ ziele }));
      if (aktiv) laeufer.laeuft.add('cypherdj-sendung-c');
    },
  };
}
