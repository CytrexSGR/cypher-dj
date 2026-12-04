// Bausteine der Stapel-Tests des Bereichs proj (D1 S2-Integration): SSE mitlesen, warten, Anfragen mit Kopf.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { vorlauf } from '../../areas/proj/pattern_run.ts';
import { JAM_TAKTE } from '../../project/jam_loop.ts';

export const warte = (ms) => new Promise((r) => setTimeout(r, ms));
// The cap counts 20 ms steps (a loaded runner stretches it, as before); the wall clock bounds it at 10x so a starved timer cannot hold a file for minutes.
export async function bis(pruef, ms = 3000) { for (let t = 0, t0 = Date.now(); t < ms && !pruef() && Date.now() - t0 < ms * 10; t += 20) await warte(20); return pruef(); }

export function sse(url) {
  const ereignisse = [];
  const ac = new AbortController();
  (async () => {
    const r = await fetch(`${url}/strom`, { signal: ac.signal });
    const dec = new TextDecoder();
    let puffer = '';
    for await (const teil of r.body) {
      puffer += dec.decode(teil, { stream: true });
      let i;
      while ((i = puffer.indexOf('\n\n')) >= 0) { ereignisse.push(JSON.parse(puffer.slice(6, i))); puffer = puffer.slice(i + 2); }
    }
  })().catch(() => {});
  return { ereignisse, zu: () => ac.abort() };
}

const RUF_CAP_MS = 180000;
export async function ruf(url, methode, pfad, koerper, kopf = {}) {
  // Hang cap: an answer that never comes (server or stand-in stuck) fails with the request named instead of holding the file forever.
  const signal = AbortSignal.timeout(RUF_CAP_MS);
  const wo = `${methode} ${pfad}`;
  const frage = async () => {
    const r = await fetch(url + pfad, methode === 'GET' ? { headers: kopf, signal }
      : { method: 'POST', headers: { 'content-type': 'application/json', ...kopf }, body: typeof koerper === 'string' ? koerper : JSON.stringify(koerper ?? {}), signal });
    return { r, text: await r.text() };
  };
  const { r, text } = await frage().catch((e) => { throw signal.aborted ? new Error(`ruf: no answer to ${wo} within ${RUF_CAP_MS} ms`) : e; });
  return { code: r.status, j: text ? JSON.parse(text) : null };
}
export const CYPHER = { 'x-djk-quelle': 'cypher' };
export const anKern = (log, adresse) => log.filter((z) => z.typ === 'an_kern' && z.adresse === adresse);

// The jam tests write a pattern right after a bar line and expect the swap about a bar later (the stand-in core runs at 200 BPM: 1.2 s). The first evaluation of a
// pattern starts a child process of the Strudel side; on a loaded machine that takes seconds (CI: up to 5 s for 0.35 s of CPU), longer than the bar, and the swap
// then happens before the second write or the assertion. The load of the machine is not what these tests examine, so the patterns the file writes (every
// 'note("...")' or 's("...")' string literal of its own text) are evaluated once BEFORE the first test, with the 32 bars of the jam: the call in the timed window
// only reads the cache.
export async function musterAnwaermen(dateiUrl) {
  const text = fs.readFileSync(fileURLToPath(dateiUrl), 'utf8');
  const codes = [...new Set([...text.matchAll(/'((?:note|s|n)\("[^'\n]*\))'/g)].map((m) => m[1]))];
  await vorlauf(codes.map((code) => ({ code, takte: JAM_TAKTE })));
}
