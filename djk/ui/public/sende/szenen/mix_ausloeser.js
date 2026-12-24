// Trigger rules and small pure helpers of the scenes `mix` and `loop` (no DOM, node-testable).
// An event is { a, f } as on the SSE stream (a regie event is { a: 'regie', f: {...} }, an announcement { a: 'ansage', f: {...} }).
// A bare regie body ({ art, ... }) is accepted too.

import { pultFencedLoopCells, pultFencedLoopTracks } from '../../pult.js';
import { stromKanal } from '../../kanaele.js';

export const WILL_DROP = 95;
export const WILL_KANAELE = 40;
export const WILL_LOOP = 88;
export const KANAL_ANZAHL = 3;
export const FENSTER_TAKTE = 2;

const WORT = /\b(drop|break|breakdown)\b/i;

function koerper(e) {
  if (!e || typeof e !== 'object') return { a: '', f: {} };
  if (e.f && typeof e.f === 'object') return { a: String(e.a ?? ''), f: e.f };
  return { a: e.art ? 'regie' : String(e.a ?? ''), f: e };
}

export function dropWort(text) { return typeof text === 'string' && WORT.test(text); }

// Length of the "changes within 2 bars" window in ms from the clock (default 4/4 at 120 bpm).
export function fensterMs(uhr) {
  const bpm = Number.isFinite(uhr?.bpm) && uhr.bpm > 0 ? uhr.bpm : 120;
  const schlaege = Array.isArray(uhr?.taktart) && uhr.taktart[0] > 0 ? uhr.taktart[0] : 4;
  return FENSTER_TAKTE * schlaege * 60000 / bpm;
}

// The channel (or stream) key an event touches, or null.
export function kanalSchluessel(f) {
  const z = f?.ziel;
  if (z && typeof z.kanal === 'string' && z.kanal) return z.kanal;
  if (z && Number.isInteger(z.strom)) return stromKanal(z.strom).replace(/^erz/, 'strom');   // the trigger key of a stream: strom/<n>
  if (z && Number.isInteger(z.platz)) return `platz/${z.platz}`;
  return null;
}

// How many distinct channels the event and the recent regie events (newest first, zustand.letzte) touched within 2 bars.
export function kanaeleImFenster(f, zustand) {
  const ms = fensterMs(zustand?.uhr);
  const liste = Array.isArray(zustand?.letzte) ? zustand.letzte : [];
  const t0 = Number.isFinite(f?.t) ? f.t : Number.isFinite((liste[0]?.f ?? liste[0])?.t) ? (liste[0].f ?? liste[0]).t : 0;
  const menge = new Set();
  const k0 = kanalSchluessel(f);
  if (k0) menge.add(k0);
  for (const r of liste) {
    const g = r?.f ?? r;
    if (!g || !Number.isFinite(g.t)) continue;
    if (t0 - g.t > ms || g.t > t0 + 1) continue;
    const k = kanalSchluessel(g);
    if (k) menge.add(k);
  }
  return menge.size;
}

export function mixWill(ereignis, zustand) {
  const { a, f } = koerper(ereignis);
  if (a === 'ansage') {
    const hatZiel = !!f.ziel && (Number.isInteger(f.ziel.strom) || Number.isInteger(f.ziel.platz) || Number.isInteger(f.ziel.spur));
    if (dropWort(f.text) && !hatZiel) return WILL_DROP;
    return 0;
  }
  if (a === 'regie') {
    if (f.art !== 'muster' && (dropWort(f.label) || dropWort(f.param))) return WILL_DROP;
    if (f.art === 'loop') return 0;
    if (kanaeleImFenster(f, zustand) >= KANAL_ANZAHL) return WILL_KANAELE;
  }
  return 0;
}

export function loopWill(ereignis) {
  const { a, f } = koerper(ereignis);
  return a === 'regie' && f.art === 'loop' ? WILL_LOOP : 0;
}

// "loopplayer/<track>/<cell>" -> { track, zelle }, else null.
export function recZiel(rec) {
  const m = /^loopplayer\/(\d+)\/(\d+)$/.exec(typeof rec?.ziel === 'string' ? rec.ziel : '');
  return m ? { track: Number(m[1]), zelle: Number(m[2]) } : null;
}

// Fill 0..1 of the recording cell: from ab_beat over takte bars. 0 while waiting for the launch, null if nothing records.
export function recFortschritt(rec, uhr) {
  if (!rec || !rec.laeuft || !Number.isFinite(rec.takte) || rec.takte <= 0 || !Number.isFinite(uhr?.beat)) return null;
  const schlaege = Array.isArray(uhr.taktart) && uhr.taktart[0] > 0 ? uhr.taktart[0] : 4;
  const start = Number.isFinite(rec.ab_beat) ? rec.ab_beat : uhr.beat;
  return Math.min(1, Math.max(0, (uhr.beat - start) / (rec.takte * schlaege)));
}

// The loop player as the scene draws it, read defensively from zustand.player (`player` of GET /loopdeck/stand):
// one row per track, one column per cell, each { zustand: leer|voll|spielt|nimmt, name }.
export function rasterAnsicht(player, rec, uhr) {
  const nimmt = rec?.laeuft ? recZiel(rec) : null;
  return Array.from({ length: pultFencedLoopTracks }, (_, k) => {
    const s = player?.tracks?.[k] ?? {};
    const lauf = s.lauf ?? {};
    return {
      nr: k + 1,
      name: typeof s.name === 'string' ? s.name : '',
      zellen: Array.from({ length: pultFencedLoopCells }, (_, i) => {
        const z = s.zellen?.[i] ?? null;
        let zustand = z ? 'voll' : 'leer';
        if (z && lauf.zelle === i + 1 && !lauf.verwaist) zustand = 'spielt';
        const aufnahme = nimmt && nimmt.track === k + 1 && nimmt.zelle === i + 1;
        if (aufnahme) zustand = 'nimmt';
        return { nr: i + 1, zustand, name: typeof z?.name === 'string' ? z.name : '',
          fuell: aufnahme ? recFortschritt(rec, uhr) ?? 0 : zustand === 'leer' ? 0 : 1 };
      }),
    };
  });
}
