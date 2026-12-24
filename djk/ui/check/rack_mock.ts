// The mock of the rack routes for the browser tests of the rack view (plan 2026-12-16 W1-D). It answers the routes of the contract
// (areas/rack/contract.ts) over a local HTTP server and imports the SAME types and the SAME route table as the page server (W1-C) will, so the UI
// built against it cannot drift from the server: a route that is not in RACK_ROUTEN is not answered, an answer that does not fit its type does not compile
// (`npm run typen`). The page reaches it through `umleitung()`, a script that sends the rack routes (and the kit list) of the page to this server.
// The state is a small in-memory kit: `techno` (73 sounds), `battery` (24), the additional kit `rec` (5, notes 128 and up).
import http from 'node:http';
import { RACK_ROUTEN } from '../areas/rack/contract.ts';
import { SCHEMA3_SCHLUESSEL } from '../project/kit_schema3.ts';
import type {
  RackPad, RackZustand, PadParameter, KitWaehlenAnfrage, KitWaehlenAntwort, PadEinstellenAnfrage, PadEinstellenAntwort, RueckgaengigAntwort,
  AnspielenAnfrage, AnspielenAntwort, WelleAntwort, AuswahlAnfrage, AuswahlAntwort, ResampleAnfrage, ResampleAntwort,
} from '../areas/rack/contract.ts';

const BANKEN = ['bd', 'sd', 'hh', 'oh', 'cp', 'rim', 'tom', 'perc'];
function baueKit(erste: number, anzahl: number, name: string): RackPad[] {
  const zaehler: Record<string, number> = {};
  const pads: RackPad[] = [];
  for (let i = 0; i < anzahl; i++) {
    const bank = BANKEN[i % BANKEN.length];
    const variante = zaehler[bank] ?? 0;
    zaehler[bank] = variante + 1;
    pads.push({ note: erste + i, name: bank, variante, welle: `${name}-${erste + i}-0`, params: {} });
  }
  return pads;
}
const KITS: Record<string, RackPad[]> = {
  techno: baueKit(36, 73, 'techno'),
  battery: baueKit(36, 24, 'battery'),
  rec: baueKit(128, 5, 'rec'),
};
export const KIT_NAMEN = ['battery', 'rec', 'techno'];

export interface RackAnfrage { methode: string; pfad: string; abfrage: URLSearchParams; koerper: unknown }
export interface RackAttrappe {
  url: string;
  anfragen: RackAnfrage[];
  zustand(): RackZustand;
  setzeKit(ziel: string): void;
  /** The pad a learned pad knob selected on the server side (the answer of GET /rack/zustand carries it). */
  setzeAuswahl(note: number | null): void;
  stoppe(): Promise<void>;
  /** The script for Page.addScriptToEvaluateOnNewDocument: the rack routes, GET /kits and POST /kits/vorhoeren of the page go to this server. */
  umleitung(): string;
}

export async function starteRackAttrappe(opt: { ziel?: string; rueckgaengig?: number; verzoegerungMs?: number } = {}): Promise<RackAttrappe> {
  let ziel = opt.ziel ?? 'techno+rec';
  let rueckgaengig = opt.rueckgaengig ?? 0;
  let auswahl: number | null = null;
  const aenderungen: Array<() => void> = [];   // undo stack: closures that restore the previous params
  const anfragen: RackAnfrage[] = [];
  const teileVon = (z: string) => z.split('+').filter(Boolean);
  const padsVon = (z: string): RackPad[] => teileVon(z).flatMap((t) => KITS[t] ?? []);
  // like the page server: schema 3 only while a pad of the kit carries a schema 3 key, else the schema 2 of the pitch and envelope keys
  const schemaVon = (): 2 | 3 => (padsVon(ziel).some((p) => SCHEMA3_SCHLUESSEL.some((k) => Object.hasOwn(p.params, k))) ? 3 : 2);
  const zustand = (): RackZustand => ({
    ok: true, strom: 1, kit: ziel, teile: teileVon(ziel), fassung: null, schema: schemaVon(), pads: padsVon(ziel), unbekannt: [], rueckgaengig, auswahl,
  });
  const finde = (note: number): RackPad | undefined => padsVon(ziel).find((p) => p.note === note);
  const fehler = (a: http.ServerResponse, code: number, grund: string) => { a.statusCode = code; a.end(JSON.stringify({ ok: false, grund, text: grund, fehler: grund })); };

  const srv = http.createServer((q, a) => {
    const u = new URL(q.url ?? '/', 'http://x');
    a.setHeader('access-control-allow-origin', '*');
    a.setHeader('access-control-allow-headers', 'content-type');
    a.setHeader('content-type', 'application/json');
    if (q.method === 'OPTIONS') { a.statusCode = 204; a.end(); return; }
    let roh = '';
    q.on('data', (d) => { roh += d; });
    q.on('end', () => {
      let koerper: unknown = null;
      try { koerper = roh ? JSON.parse(roh) : null; } catch { koerper = null; }
      anfragen.push({ methode: q.method ?? 'GET', pfad: u.pathname, abfrage: u.searchParams, koerper });
      const antworte = () => {
        if (u.pathname === '/kits' && q.method === 'GET') { a.end(JSON.stringify({ ok: true, kits: KIT_NAMEN.map((name) => ({ name, quelle: 'global', pads: (KITS[name] ?? []).length })) })); return; }
        if (u.pathname === '/kits/klaenge' && q.method === 'GET') { a.end(JSON.stringify({ ok: true, klaenge: (KITS[u.searchParams.get('name') ?? ''] ?? []).map((p) => ({ name: `${p.name}:${p.note}`, note: p.note })) })); return; }
        if (u.pathname === '/kits/vorhoeren' && q.method === 'POST') { a.end(JSON.stringify({ ok: true })); return; }
        if (u.pathname === RACK_ROUTEN.zustand.pfad && q.method === RACK_ROUTEN.zustand.methode) { a.end(JSON.stringify(zustand())); return; }
        if (u.pathname === RACK_ROUTEN.kit_waehlen.pfad && q.method === RACK_ROUTEN.kit_waehlen.methode) {
          const d = koerper as KitWaehlenAnfrage;
          if (!teileVon(d.kit).every((t) => KITS[t])) { fehler(a, 404, 'kit_unbekannt'); return; }
          ziel = d.kit;
          const r: KitWaehlenAntwort = { ok: true, strom: d.strom ?? 1, kit: ziel };
          a.end(JSON.stringify(r)); return;
        }
        if (u.pathname === RACK_ROUTEN.pad_einstellen.pfad && q.method === RACK_ROUTEN.pad_einstellen.methode) {
          const d = koerper as PadEinstellenAnfrage;
          const pad = finde(d.note);
          if (!pad) { fehler(a, 404, 'pad_unbekannt'); return; }
          const vorher: PadParameter = { ...pad.params };
          const neu: Record<string, unknown> = { ...pad.params };
          for (const [k, v] of Object.entries(d)) {
            if (k === 'note' || k === 'strom') continue;
            if (v === null) delete neu[k]; else neu[k] = v;
          }
          pad.params = neu as PadParameter;
          aenderungen.push(() => { pad.params = vorher; });
          rueckgaengig = Math.min(50, rueckgaengig + 1);
          const r: PadEinstellenAntwort = { ok: true, note: d.note, params: pad.params, schema: schemaVon(), fassung: null };
          a.end(JSON.stringify(r)); return;
        }
        if (u.pathname === RACK_ROUTEN.rueckgaengig.pfad && q.method === RACK_ROUTEN.rueckgaengig.methode) {
          const rueck = aenderungen.pop();
          if (!rueck) { fehler(a, 409, 'nichts_rueckgaengig'); return; }
          rueck(); rueckgaengig = Math.max(0, rueckgaengig - 1);
          const r: RueckgaengigAntwort = { ok: true, verbleibend: rueckgaengig };
          a.end(JSON.stringify(r)); return;
        }
        if (u.pathname === RACK_ROUTEN.auswahl.pfad && q.method === RACK_ROUTEN.auswahl.methode) {
          const d = koerper as AuswahlAnfrage;
          if (!finde(d.note) && d.leer !== true) { fehler(a, 404, 'pad_unbekannt'); return; }
          auswahl = finde(d.note) ? d.note : null;
          const r: AuswahlAntwort = { ok: true, note: d.note };
          a.end(JSON.stringify(r)); return;
        }
        if (u.pathname === RACK_ROUTEN.anspielen.pfad && q.method === RACK_ROUTEN.anspielen.methode) {
          void (koerper as AnspielenAnfrage);
          const r: AnspielenAntwort = { ok: true };
          a.end(JSON.stringify(r)); return;
        }
        if (u.pathname === RACK_ROUTEN.resample.pfad && q.method === RACK_ROUTEN.resample.methode) {
          const d = koerper as ResampleAnfrage;
          if (!finde(d.note) && d.note >= 128) { fehler(a, 404, 'pad_unbekannt'); return; }   // an empty cell of the base kit is a target like a pad
          const r: ResampleAntwort = { ok: true, note: d.note, name: 'rec', fassung: null, frames: 90000, takte: d.takte ?? 1, quelle: d.quelle ?? 'master', bpm: 128, abgeschnitten_frames: 0 };
          a.end(JSON.stringify(r)); return;
        }
        if (u.pathname === RACK_ROUTEN.welle.pfad && q.method === RACK_ROUTEN.welle.methode) {
          const n = Number(u.searchParams.get('n') ?? 64);
          const note = Number(u.searchParams.get('note'));
          const min: number[] = [], max: number[] = [];
          for (let i = 0; i < n; i++) { const h = Math.exp(-i / (n / 3)); max.push(Number((h * (0.5 + 0.5 * Math.sin(i + note))).toFixed(3))); min.push(-max[i]); }
          const r: WelleAntwort = { ok: true, name: u.searchParams.get('name') ?? '', note, n, min, max };
          a.end(JSON.stringify(r)); return;
        }
        // the play-in bar (W3-D) asks for its stand; the server side is areas/live/rack_recording.ts, this stand is an idle one (the bar has its own test with a stateful stub)
        if (u.pathname === '/rack/aufnahme') { a.end(JSON.stringify({ ok: true, strom: 1, an: false, art: 'odub', raster: '1/16', vel: 'roh', takte: 1, start: 'sofort', ab_beat: null, einzaehl: null, pass: 0, offen: 0, schritte: 0, letzter_take: false, klick: false, fehler: null })); return; }
        fehler(a, 404, 'nicht_da');
      };
      if (opt.verzoegerungMs) setTimeout(antworte, opt.verzoegerungMs); else antworte();
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', () => ok()));
  const port = (srv.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}`;
  return {
    url, anfragen, zustand,
    setzeKit(z: string) { ziel = z; },
    setzeAuswahl(n: number | null) { auswahl = n; },
    umleitung: () => `(() => { const f = window.fetch.bind(window); window.fetch = (u, o) => { const w = String(u).replace(location.origin, ''); return /^\\/(rack\\/|kits(\\?|\\/vorhoeren|\\/welle|\\/klaenge|$))/.test(w) ? f(${JSON.stringify(url)} + w, o) : f(u, o); }; })();`,
    async stoppe() { await new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); }); },
  };
}
